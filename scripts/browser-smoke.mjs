import { checkCloudSync, cloudFixture, cloudScopes } from "./cloud-sync-checks.mjs";
import { checkCognition } from "./cognitive-checks.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, readdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const temp = await mkdtemp(join(tmpdir(), "xingce-smoke-"));
const prefix = "/demo/xingce-assistant/";
const upgradePrefix = "/upgrade/xingce-assistant/";
const cloud = process.argv.includes("--sync-only") ? cloudFixture() : null;
const standalone = process.argv.includes("--standalone");
let release = "v3";
const currentVersion = /<meta name="app-version" content="([^"]+)">/
  .exec(await readFile(join(root, "index.html"), "utf8"))[1];
const nextVersion = `v${Number(currentVersion.slice(1)) + 1}`;
const foregroundVersion = `v${Number(currentVersion.slice(1)) + 2}`;
const idleVersion = `v${Number(currentVersion.slice(1)) + 3}`;

function upgradeAsset(relative, content) {
  const legacy = ["v3", "v4"].includes(release);
  if (relative === "sw.js") {
    let worker = content.replace(`const version = "${currentVersion}";`, `const version = "${release}";`);
    if (legacy) worker = worker.replace("    await self.skipWaiting();\n", "");
    return worker;
  }
  if (relative === "index.html") return content.replace(`content="${currentVersion}"`, `content="${release}"`);
  if (legacy && relative === "app.js") {
    const start = content.indexOf("async function enableOffline()");
    const end = content.indexOf("\nrender();", start);
    return content.slice(0, start) + `async function enableOffline() {
      await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
      await navigator.serviceWorker.ready;
    }
    ` + content.slice(end);
  }
  if (release === "v3" && relative === "migration.js") {
    return content.replace(/      <div class="history-controls">[\s\S]*?<\/select>`\)\}<\/div>\n/, "");
  }
  return content;
}

const types = { ".html": "text/html; charset=utf-8", ".webmanifest": "application/manifest+json",
  ".css": "text/css", ".js": "text/javascript; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg" };
const upgradeRequests = new Map();
const server = createServer(async (request, response) => {
  const requestURL = new URL(request.url, `http://${request.headers.host}`);
  const { pathname } = requestURL;
  if (cloud && /^\/(auth|rest)\/v1\//.test(pathname)) {
    try { await cloud.serve(request, response, requestURL); }
    catch (error) {
      console.error(error.message);
      response.writeHead(500).end();
    }
    return;
  }
  const scope = [prefix, upgradePrefix, ...(cloud ? cloudScopes : [])].find(value => pathname.startsWith(value));
  const relative = scope && (pathname.slice(scope.length) || "index.html");
  if (!relative || !/^(?:assets\/)?[\w.-]+$/.test(relative) || !types[extname(relative)]) {
    response.writeHead(404).end();
    return;
  }
  if (scope === upgradePrefix) upgradeRequests.set(relative, (upgradeRequests.get(relative) ?? 0) + 1);
  try {
    if (relative === "sync-config.js" && cloudScopes.includes(scope)) {
      response.writeHead(200, { "Content-Type": types[".js"], "Cache-Control": "no-store" });
      response.end(`export const syncProject = ${JSON.stringify({ url: requestURL.origin, publishableKey: "fixture" })};`);
      return;
    }
    const bytes = await readFile(join(root, relative));
    response.writeHead(200, { "Content-Type": types[extname(relative)], "Cache-Control": "no-store" });
    response.end(scope === upgradePrefix && !relative.startsWith("assets/") ? upgradeAsset(relative, bytes.toString()) : bytes);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}${prefix}`;
const chrome = spawn(process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check",
    `--user-data-dir=${temp}`, standalone ? `--app=${url}` : "about:blank"], { stdio: "ignore" });
let chromeError;
chrome.on("error", error => { chromeError = error; });
let socket;
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
async function until(task, description) {
  const end = Date.now() + 9000;
  while (Date.now() < end) {
    const value = await task();
    if (value) return value;
    await wait(90);
  }
  throw new Error(`等待超时：${description}`);
}
try {
  const port = await until(async () => {
    if (chromeError) throw chromeError;
    try { return (await readFile(join(temp, "DevToolsActivePort"), "utf8")).split("\n")[0]; }
    catch { return null; }
  }, "Chrome DevTools");
  const [tab] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  const errors = [];
  const expectedAuthErrors = new Set(cloud ? ["/auth/v1/token?grant_type=password", "/auth/v1/user"] : []);
  let expectedQuotaError = Boolean(cloud);
  const responses = new Map();
  let id = 0;
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
      const entry = message.params.entry;
      const localOrigin = new URL(url).origin;
      const expected = entry.source === "network" && entry.url?.startsWith(localOrigin + "/") &&
        entry.text === "Failed to load resource: the server responded with a status of 400 (Bad Request)" &&
        expectedAuthErrors.delete(entry.url.slice(localOrigin.length));
      const quota = expectedQuotaError && entry.source === "network" &&
        entry.url === localOrigin + "/rest/v1/rpc/xingce_sync_push" && entry.text.includes("status of 402");
      if (quota) expectedQuotaError = false;
      if (!expected && !quota) errors.push(entry.text);
    }
    if (message.method === "Page.javascriptDialogOpening") {
      call("Page.handleJavaScriptDialog", { accept: false }).catch(error => errors.push(error.message));
    }
    const callback = responses.get(message.id);
    if (callback) {
      responses.delete(message.id);
      if (message.error) callback.reject(new Error(message.error.message));
      else callback.resolve(message.result);
    }
  });
  function call(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const request = ++id;
      responses.set(request, { resolve, reject });
      socket.send(JSON.stringify({ id: request, method, params, sessionId }));
    });
  }
  async function js(expression) {
    const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
    return result.result.value;
  }
  const q = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const exist = selector => until(() => js(`Boolean(${q(selector)})`), selector);
  const contents = selector => js(`${q(selector)}?.textContent.trim()`);
  const click = async selector => { await exist(selector); await js(`${q(selector)}.click()`); };
  const pressKey = async (key, code, windowsVirtualKeyCode, text) => {
    const info = { key, code, windowsVirtualKeyCode };
    await call("Input.dispatchKeyEvent", { type: "keyDown", ...info, text });
    await call("Input.dispatchKeyEvent", { type: "keyUp", ...info });
  };
  const checkFocusRing = async (selector, offset, focus = ":focus-visible", width = "2px") => {
    const ring = await js(`(() => {
      const control = ${q(selector)};
      const { outlineColor, outlineWidth, outlineStyle, outlineOffset } = getComputedStyle(control);
      return [control.matches(${JSON.stringify(focus)}), outlineColor, outlineWidth, outlineStyle, outlineOffset];
    })()`);
    const dark = await js('matchMedia("(prefers-color-scheme: dark)").matches');
    assert.deepEqual(ring, [true, dark ? "rgb(163, 163, 173)" : "rgb(115, 115, 124)", width, "solid", offset], selector);
  };
  const change = (selector, value) => js(`(() => {
    const el = ${q(selector)};
    const value = ${JSON.stringify(value)};
    if (el.type === "radio") {
      [...document.getElementsByName(el.name)].find(field => field.value === value).click();
    } else {
      el.value = value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  })()`);
  const position = expected => until(async () => (await contents(".training-title span"))?.startsWith(expected), expected);
  const page = async hash => {
    await js(`location.hash = ${JSON.stringify(hash)}`);
    await until(() => js(`location.hash === ${JSON.stringify("#" + hash)}`), hash);
  };
  const desktop = { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false };
  const shortPhone = { width: 375, height: 667, deviceScaleFactor: 1, mobile: true };
  const smallPhone = { width: 320, height: 568, deviceScaleFactor: 1, mobile: true };
  const reducedPhone = { ...smallPhone, height: 450 };
  const reducedLandscape = { ...smallPhone, width: 667, height: 320 };
  const landscape = { width: 844, height: 390, deviceScaleFactor: 1, mobile: true };
  const tabletPortrait = { width: 820, height: 1180, deviceScaleFactor: 1, mobile: true };
  const tabletLandscape = { width: 1180, height: 820, deviceScaleFactor: 1, mobile: true };
  const fitsViewport = selector => js(`(() => {
    const rect = ${q(selector)}.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight + 1 && window.scrollY === 0;
  })()`);
  const pageFits = () => js("document.scrollingElement.scrollHeight <= innerHeight + 1 && scrollY === 0");
  const pageOverscroll = () => js("getComputedStyle(document.documentElement).overscrollBehaviorY");
  const clockBlendsWithSurface = selector => js(`(() => {
    const clock = getComputedStyle(${q(selector)});
    return clock.backgroundColor === "rgba(0, 0, 0, 0)" &&
      clock.color === getComputedStyle(document.body).color &&
      clock.fontVariantNumeric.includes("tabular-nums");
  })()`);
  const box = selector => js(`(() => {
    const { x, y, width, height } = ${q(selector)}.getBoundingClientRect();
    return { x, y, width, height };
  })()`);
  const checkDialogButtons = async (selector) => {
    const buttons = await js(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(button => {
      const { x, y, width, height, right, bottom } = button.getBoundingClientRect();
      return { x, y, width, height, right, bottom };
    })`);
    assert.equal(buttons.length, 2);
    for (const button of buttons) {
      assert.ok(button.width >= 44 && button.height >= 44);
      assert.ok(button.x >= 0 && button.right <= await js("innerWidth"));
      assert.ok(button.y >= 0 && button.bottom <= await js("innerHeight"));
    }
    const [first, second] = buttons;
    assert.deepEqual([first.width, first.height, first.y], [second.width, second.height, second.y], selector);
  };
  const touchSegment = async (type, selector, offsetY = 0, offsetX = 0) => {
    const touchPoints = [];
    if (selector) {
      const { x, y, width, height } = await box(selector);
      touchPoints.push({ x: x + width / 2 + offsetX, y: y + height / 2 + offsetY });
    }
    await call("Input.dispatchTouchEvent", { type, touchPoints });
  };
  const mouseDragSegment = async (from, to) => {
    await exist(from);
    await exist(to);
    await js(`${q(from)}.parentElement.scrollIntoView({ block: "center", behavior: "instant" })`);
    const start = await box(from);
    const end = await box(to);
    const point = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });
    await call("Input.dispatchMouseEvent", { type: "mousePressed", ...point(start), button: "left", buttons: 1, clickCount: 1 });
    await call("Input.dispatchMouseEvent", { type: "mouseMoved", ...point(end), buttons: 1 });
    await exist(`${to}[data-segment-drag-target]`);
    assert.equal(await js(`${q(from)}.getAttribute("aria-pressed") === "true" || !!${q(from)}.querySelector(":checked")`), true);
    await call("Input.dispatchMouseEvent", { type: "mouseReleased", ...point(end), button: "left", buttons: 0, clickCount: 1 });
    await until(() => js(`!document.querySelector("[data-segment-dragging]")`), "松手后结束分段滑块拖动");
  };
  const alignedRows = async (selector, pairs) => {
    await exist(selector);
    const cards = await js(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(el => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return { left, top, right, bottom };
    })`);
    assert.equal(cards.length, pairs * 2);
    for (let i = 0; i < cards.length; i += 2) {
      assert.ok(cards[i].right < cards[i + 1].left);
      assert.ok(Math.abs(cards[i].top - cards[i + 1].top) < 1);
      assert.ok(Math.abs(cards[i].bottom - cards[i + 1].bottom) < 1);
    }
  };
  const tap = async selector => {
    await exist(selector);
    const { x, y, width, height } = await box(selector);
    await call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
    await call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await call("Page.enable");
  await call("Runtime.enable");
  await call("Log.enable");
  await call("Network.enable");
  await call("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: temp });
  await call("Emulation.setDeviceMetricsOverride", desktop);
  await call("Page.navigate", { url });
  await until(() => js("Boolean(navigator.serviceWorker.controller)"), "Service Worker");
  assert.equal(await contents("h1"), "学习工作台");
  const manifest = await call("Page.getAppManifest");
  assert.equal(manifest.errors?.length, 0);
  const manifestData = JSON.parse(manifest.data);
  assert.equal(manifestData.start_url, "./");
  assert.equal(manifestData.display, "standalone");
  if (standalone) {
    assert.equal(await js('matchMedia("(display-mode: standalone)").matches'), true);
    await call("Emulation.setTouchEmulationEnabled", { enabled: true });
    const insets = { top: 32, right: 52, bottom: 27, left: 52 };
    await call("Emulation.setSafeAreaInsetsOverride", { insets });
    for (const screen of [tabletPortrait, tabletLandscape]) {
      await call("Emulation.setDeviceMetricsOverride", screen);
      await page("home");
      await exist(".dashboard-head");
      const title = await box(".dashboard-head");
      const nav = await box(".nav");
      assert.ok(title.x >= insets.left && title.x + title.width <= screen.width - insets.right + 1);
      assert.ok(nav.y >= insets.top);
      assert.equal(await js('getComputedStyle(document.querySelector(".nav")).display'), "flex");
      await page("train/toFraction");
      await exist(".conversion-training #next");
      const toolbar = await box(".training-toolbar");
      const next = await box(".conversion-training #next");
      assert.ok(toolbar.y >= insets.top && next.y + next.height <= screen.height - insets.bottom);
      assert.ok(next.x >= insets.left && next.x + next.width <= screen.width - insets.right + 1);
    }
    await call("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, right: 0, bottom: 0, left: 0 } });
    await call("Emulation.setTouchEmulationEnabled", { enabled: false });
    await call("Emulation.setDeviceMetricsOverride", desktop);
    await page("home");
    await exist(".home-grid");
    console.log("通过 · 独立窗口模式模拟 iPad 横竖屏安全区，顶部导航和答题按钮都保持可见");
  }
  const largeIcons = manifestData.icons.filter(icon => icon.sizes === "512x512");
  assert.equal(largeIcons.length, 1);
  assert.deepEqual(largeIcons[0].purpose.split(" ").sort(), ["any", "maskable"]);
  const themeTokens = () => js(`(() => {
    const style = getComputedStyle(document.documentElement);
    return Object.fromEntries(["bg", "surface", "muted-surface", "ink", "muted", "accent", "on-accent", "active",
      "hero-start", "hero-end", "hero-ink", "hero-muted"]
      .map(role => [role, style.getPropertyValue("--" + role).trim()]));
  })()`);
  const luminance = hex => {
    const digits = hex.slice(1);
    const channels = digits.length === 3 ? [...digits].map(digit => digit.repeat(2)) : digits.match(/../g);
    const [r, g, b] = channels.map(channel => {
      const fraction = parseInt(channel, 16) / 255;
      return fraction <= .04045 ? fraction / 12.92 : ((fraction + .055) / 1.055) ** 2.4;
    });
    return .2126 * r + .7152 * g + .0722 * b;
  };
  for (const scheme of ["light", "dark"]) {
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
    const tokens = await themeTokens();
    const theme = await js(`document.querySelector('meta[media="(prefers-color-scheme: ${scheme})"]').content`);
    assert.equal(tokens.bg, theme);
    assert.equal(await js(`(() => {
      const fill = getComputedStyle(document.querySelector(".nav-selection")).backgroundColor;
      const [red, green, blue] = fill.match(/\\d+/g).map(Number);
      return red === green && green === blue;
    })()`), true, `${scheme} 底栏胶囊使用中性色`);
    if (scheme === "light") assert.equal(manifestData.background_color, theme);
    const themePairs = [["ink", "bg"], ["ink", "surface"], ["muted", "muted-surface"], ["accent", "active"], ["on-accent", "accent"]];
    const heroPairs = ["hero-ink", "hero-muted", "accent"].flatMap(text =>
      ["hero-start", "hero-end"].map(background => [text, background]));
    for (const [text, background] of [...themePairs, ...heroPairs]) {
      const pair = [luminance(tokens[text]), luminance(tokens[background])];
      assert.ok((Math.max(...pair) + .05) / (Math.min(...pair) + .05) >= 4.5, `${scheme}: ${text} / ${background}`);
    }
  }
  const documentIcons = await js(`[...document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]')]
    .map(link => ({ src: link.getAttribute("href"), sizes: link.sizes.value }))`);
  assert.deepEqual(documentIcons.map(icon => icon.sizes).sort(), ["180x180", "32x32"]);
  const iconSpecs = [...manifestData.icons, ...documentIcons];
  const brandIcon = await js('document.querySelector(".brand img").getAttribute("src")');
  assert.equal(brandIcon, manifestData.icons.find(icon => icon.sizes === "192x192").src);
  await until(() => js('document.querySelector(".brand img").naturalWidth === 192'), "侧栏图标加载");
  const decodedSizes = await js(`Promise.all(${JSON.stringify(iconSpecs.map(item => item.src))}.map(async path => {
    const cached = await caches.match(new URL(path, location.href).href);
    if (!cached) return null;
    const icon = await createImageBitmap(await cached.blob());
    const size = icon.width + "x" + icon.height;
    icon.close();
    return size;
  }))`);
  assert.deepEqual(decodedSizes, iconSpecs.map(item => item.sizes));
  assert.match(await js('getComputedStyle(document.querySelector(".hero-art"), "::before").backgroundImage'), /linear-gradient/);
  if (process.env.XINGCE_SCREENSHOT) {
    await wait(200);
    const snap = await call("Page.captureScreenshot", { format: "png" });
    await writeFile(process.env.XINGCE_SCREENSHOT, Buffer.from(snap.data, "base64"));
  }
  assert.equal(await js('getComputedStyle(document.querySelector(".home-grid")).gridTemplateColumns.split(" ").length'), 2);
  const homeColumnsAligned = async () => {
    const overview = await box(".home-overview");
    const top = await box(".hero");
    const last = await box(".home-modules > :last-child");
    assert.ok(Math.abs(top.y - overview.y) < 1, "双列首页顶边对齐");
    assert.ok(Math.abs(last.y + last.height - overview.y - overview.height) < 1, "双列首页底边对齐");
  };
  await homeColumnsAligned();
  assert.match(await contents(".home-overview .activity-empty"), /暂无答题记录/);
  assert.equal(await js('Boolean(document.querySelector(".home-overview .activity"))'), false);
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  const glassStyles = selector => js(`(() => {
    const style = getComputedStyle(${q(selector)});
    return [style.backdropFilter, style.backgroundImage];
  })()`);
  const lensAlpha = (selector = ".nav-selection") => js(`(() => {
    const fill = getComputedStyle(${q(selector)}).backgroundColor;
    return fill.startsWith("rgba(") ? Number(fill.slice(5, -1).split(",").at(-1)) : 1;
  })()`);
  const pillRadius = selector => js(`getComputedStyle(${q(selector)}).borderTopLeftRadius`);
  const glassTextContrast = async (text, ...layers) => {
    const [ink, backgrounds] = await js(`[
      getComputedStyle(${q(text)}).color,
      ${JSON.stringify(layers)}.map(selector => getComputedStyle(document.querySelector(selector)).backgroundColor)
    ]`);
    const channels = color => color.match(/[\d.]+/g).map(Number);
    const tone = values => luminance("#" + values.map(value => Math.round(value).toString(16).padStart(2, "0")).join(""));
    const foreground = tone(channels(ink));
    return Math.min(...[0, 255].map(shade => {
      const background = tone(backgrounds.reduce((base, color) => {
        const [r, g, b, alpha = 1] = channels(color);
        return [r, g, b].map((value, index) => value * alpha + base[index] * (1 - alpha));
      }, [shade, shade, shade]));
      return (Math.max(background, foreground) + .05) / (Math.min(background, foreground) + .05);
    }));
  };
  assert.match((await glassStyles(".nav"))[0], /blur\(24px\)/);
  assert.match((await glassStyles(".nav"))[1], /radial-gradient/);
  assert.deepEqual(await glassStyles(".quick-card"), ["none", "none"]);
  for (const [scheme, expected] of [["light", "rgb(245, 245, 247)"], ["dark", "rgb(22, 22, 24)"]]) {
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
    assert.deepEqual(await js("[document.documentElement, document.body].map(el => getComputedStyle(el).backgroundColor)"),
      [expected, expected], `${scheme} 根背景与主背景一致`);
    const colors = await js(`[...document.querySelectorAll('.nav a')].map(link => [
      link.hasAttribute("aria-current"), getComputedStyle(link).color, getComputedStyle(link.querySelector(".icon")).color
    ])`);
    const [labelBlue, iconBlue, ink] = scheme === "light"
      ? ["rgb(0, 93, 207)", "rgb(0, 122, 255)", "rgb(29, 29, 31)"]
      : ["rgb(144, 202, 255)", "rgb(86, 170, 255)", "rgb(245, 245, 247)"];
    assert.deepEqual(colors.filter(([selected]) => selected), [[true, labelBlue, iconBlue]], scheme);
    assert.deepEqual(colors.filter(([selected]) => !selected), Array(3).fill([false, ink, ink]), scheme);
  }
  const mobileNav = await box(".nav");
  assert.ok(smallPhone.height - mobileNav.y - mobileNav.height >= 11.9, "底栏留出屏幕边缘间距");
  const glisseLens = ".nav-selection > .nav-glisse-lens";
  await exist(`${glisseLens}[data-rim]`);
  for (const name of ["prefers-reduced-transparency", "prefers-contrast"]) {
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" },
      { name, value: name === "prefers-contrast" ? "more" : "reduce" }] });
    assert.deepEqual(await glassStyles(".nav"), ["none", "none"], name);
    assert.deepEqual(await glassStyles("#analysis-drawer"), ["none", "none"], name);
    assert.equal(await lensAlpha("#analysis-drawer"), 1, name);
    assert.equal(await js('getComputedStyle(document.querySelector("#analysis-drawer")).borderTopWidth'),
      name === "prefers-contrast" ? "1px" : "0px");
    assert.equal(await lensAlpha("#analysis-drawer .drawer-option"), 1, name);
    assert.equal(await js('getComputedStyle(document.querySelector(".nav-optics")).display'), "none", name);
    await until(() => js(`!${q(glisseLens)}`), `${name} 使用实色底栏`);
    await js('document.querySelector(".nav").dataset.dragging = ""');
    assert.equal(await lensAlpha(), 1, name);
    await js('delete document.querySelector(".nav").dataset.dragging');
    assert.equal(await js('getComputedStyle(document.querySelector(".hero-art")).display'), "none", name);
  }
  await call("Emulation.setEmulatedMedia", { features: [
    { name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-transparency", value: "no-preference" },
    { name: "prefers-contrast", value: "no-preference" },
  ] });
  const homeEntries = await js(`[...document.querySelectorAll(".quick-card, .topic-grid .topic")].map(entry => {
    const { left, width, top, height, bottom } = entry.getBoundingClientRect();
    return width >= 44 && height >= 44 && bottom < document.querySelector(".nav").getBoundingClientRect().top &&
      entry.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  })`);
  if (process.env.XINGCE_PHONE_SCREENSHOT) {
    const snap = await call("Page.captureScreenshot", { format: "png" });
    await writeFile(process.env.XINGCE_PHONE_SCREENSHOT, Buffer.from(snap.data, "base64"));
  }
  assert.deepEqual(homeEntries, Array(6).fill(true), "小屏首页的六个训练入口都位于首屏底栏上方");
  for (const scheme of ["light", "dark"]) {
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
    for (const hash of ["mistakes", "stats", "settings"]) {
      await page(hash);
      await exist(`#view[data-page="${hash}"]`);
      assert.equal(await js("getComputedStyle(document.body).backgroundImage"), "none", `${scheme} ${hash} 使用纯色背景`);
      assert.equal(await js('getComputedStyle(document.querySelector("#view > .page-heading")).backgroundColor'),
        "rgba(0, 0, 0, 0)", `${scheme} ${hash} 标题与页面使用同一背景`);
    }
  }
  await page("home");
  await exist(".home-grid");
  assert.equal(await js("getComputedStyle(document.body).backgroundImage"), "none");
  for (const [selector, count] of [[".quick-links", 2], [".home-modules .topic-grid", 4]]) {
    assert.equal(await js(`${q(selector)}.children.length`), count);
    assert.equal(await js(`getComputedStyle(${q(selector)}.firstElementChild).backgroundColor`), "rgba(0, 0, 0, 0)");
    assert.notEqual(await js(`getComputedStyle(${q(selector)}).backgroundColor`), "rgba(0, 0, 0, 0)");
  }
  const fontSize = selector => js(`getComputedStyle(${q(selector)}).fontSize`);
  assert.equal(await fontSize(".quick-panel h2"), await fontSize("#modules-title"));
  assert.equal(await fontSize(".quick-copy strong"), await fontSize(".topic-copy strong"));
  await js('document.documentElement.style.fontSize = "200%"');
  for (const hash of ["home", "stats", "settings"]) {
    await page(hash);
    await exist(hash === "home" ? ".home-grid" : `.${hash}-grid`);
    assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true, `${hash} 放大文字没有横向溢出`);
    const gap = await js(`(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      const gap = document.querySelector(".nav").getBoundingClientRect().top - document.querySelector("#view").getBoundingClientRect().bottom;
      window.scrollTo(0, 0);
      return gap;
    })()`);
    assert.ok(gap >= -1, `${hash} 放大文字后末尾内容至底栏间距为 ${gap}px`);
  }
  for (const [hash, reading, controls] of [
    ["train/toFraction", ".round-reading", ".answer-dock"],
    ["one-table", ".one-table-reading", ".one-table-entry"],
  ]) {
    await page(hash);
    await exist(reading);
    assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
    const question = await box(reading);
    const dock = await box(controls);
    assert.ok(question.height >= 100 && question.y + question.height <= dock.y + 1, `${hash} 放大文字后题目有可读区域`);
  }
  await js('document.documentElement.style.removeProperty("font-size")');
  await page("home");
  await exist(".home-grid");
  await call("Emulation.setDeviceMetricsOverride", desktop);
  console.log("通过 · 桌面双栏，小屏首屏六个入口可点，首页、统计和设置放大文字无横向溢出");

  const navAligned = () => js(`(() => {
    const tab = document.querySelector('.nav [aria-current="page"]').getBoundingClientRect();
    const pill = document.querySelector(".nav-selection").getBoundingClientRect();
    return ["x", "y", "width", "height"].every(key => Math.abs(tab[key] - pill[key]) < 1);
  })()`);
  for (const [screen, axis] of [[desktop, "y"], [smallPhone, "x"]]) {
    await call("Emulation.setDeviceMetricsOverride", screen);
    await until(navAligned, "导航胶囊跟随当前布局");
    const from = await box(".nav-selection");
    const target = axis === "x" ? '.nav [href="#settings"]' : '.nav [href="#stats"]';
    if (axis === "x") {
      await call("Emulation.setTouchEmulationEnabled", { enabled: true });
      await tap(target);
    } else await click(target);
    await exist(`${target}[aria-current="page"]`);
    assert.equal(await js(`(() => {
      const pill = document.querySelector(".nav-selection").getAnimations().find(animation => !animation.transitionProperty);
      const [page] = document.querySelector("#view").getAnimations();
      return !!pill && !!page && pill.startTime === page.startTime &&
        pill.effect.getTiming().duration === page.effect.getTiming().duration;
    })()`), true, "导航滑块和页面共用动画起点和时长");
    if (axis === "x") {
      assert.equal(await js(`(() => {
        const pill = document.querySelector(".nav-selection");
        const animation = pill.getAnimations().find(item => !item.transitionProperty);
        const frames = animation.effect.getKeyframes().map(frame => new DOMMatrixReadOnly(frame.transform));
        const centers = frames.map(frame => frame.m41 + frame.a * pill.offsetWidth / 2);
        const overshoot = centers[2] - centers.at(-1);
        return frames[1].a > 1.05 && frames[1].d < 1 && frames[2].a < 1 && frames[2].d > 1 &&
          overshoot > 1 && overshoot <= 7 && centers[3] < centers.at(-1) && frames.at(-1).a === 1;
      })()`), true, "手机点按后胶囊拉伸、越过落点再回弹");
      await call("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
    await until(navAligned, "切换后对齐目标入口");
    assert.ok((await box(".nav-selection"))[axis] > from[axis]);
    await click('.nav [href="#home"]');
    await exist('.nav [href="#home"][aria-current="page"]');
    await until(navAligned, "滑回训练入口");
  }
  const rapid = await js(`(async () => {
    const pill = document.querySelector(".nav-selection");
    const view = document.querySelector("#view");
    const results = [];
    for (const hash of ["#settings", "#mistakes", "#stats", "#home"]) {
      await new Promise(resolve => {
        let before;
        window.addEventListener("hashchange", () => {
          const style = getComputedStyle(view);
          const { left: x, width } = pill.getBoundingClientRect();
          before = { x, width, opacity: Number(style.opacity),
            offset: new DOMMatrixReadOnly(style.transform === "none" ? undefined : style.transform).m41,
            running: view.getAnimations().length === 1 };
        }, { once: true, capture: true });
        window.addEventListener("hashchange", () => {
          const slider = pill.getAnimations().find(animation => !animation.transitionProperty);
          const motions = view.getAnimations();
          const firstFrame = motions[0].effect.getKeyframes()[0];
          const { left, width } = pill.getBoundingClientRect();
          results.push({ placement: Math.abs(left - before.x), widthDelta: Math.abs(width - before.width),
            opacityDelta: before.running ? Math.abs(Number(firstFrame.opacity) - before.opacity) : 0,
            offsetDelta: before.running ? Math.abs(new DOMMatrixReadOnly(firstFrame.transform).m41 - before.offset) : 0,
            synced: slider.startTime === motions[0].startTime, count: motions.length });
          resolve();
        }, { once: true });
        document.querySelector('.nav a[href="' + hash + '"]').click();
      });
      await new Promise(resolve => setTimeout(resolve, 35));
    }
    return results;
  })()`);
  for (const { placement, widthDelta, opacityDelta, offsetDelta, synced, count } of rapid) {
    assert.ok(placement < 1, "连点时滑块从当前位置继续");
    assert.ok(widthDelta < 1, "连点时滑块沿用当前拉伸宽度");
    assert.ok(opacityDelta < .02 && offsetDelta < .2, `连点时页面沿用当前过渡状态（透明度差 ${opacityDelta}，位移差 ${offsetDelta}px）`);
    assert.equal(synced, true);
    assert.equal(count, 1);
  }
  await until(navAligned, "连点结束后底栏对齐最后一个标签");
  await call("Emulation.setTouchEmulationEnabled", { enabled: true });
  await exist(`${glisseLens}[data-rim]`);
  const touchNav = async (type, hash, offsetY = 0, offsetX = 0) => {
    const touchPoints = [];
    if (hash) {
      const { x, y, width, height } = await box(`.nav [href="#${hash}"]`);
      touchPoints.push({ x: x + width / 2 + offsetX, y: y + height / 2 + offsetY });
    }
    await call("Input.dispatchTouchEvent", { type, touchPoints });
  };
  const navColors = hash => js(`(() => {
    const link = document.querySelector('.nav a[href="#' + ${JSON.stringify(hash)} + '"]');
    return [link, link.querySelector(".icon")].map(el => getComputedStyle(el).color);
  })()`);
  const checkClearNavLens = async () => {
    assert.equal(await lensAlpha(), 0);
    assert.equal((await glassStyles(".nav-selection"))[1], "none");
    const shadow = await js('getComputedStyle(document.querySelector(".nav-selection")).boxShadow');
    assert.equal(shadow.match(/inset/g)?.length, 2, "只保留贴边的光影");
  };
  const selectedNavColors = await navColors("home");
  const idleNavColors = await navColors("stats");
  await until(async () => await lensAlpha() > .1 && await lensAlpha() < .3, "深色底栏滑块静止时保持半透明");
  await touchNav("touchStart", "home");
  const fingerLightX = () => js('parseFloat(document.querySelector(".nav-optics").style.getPropertyValue("--light-x"))');
  await exist(".nav-optics[data-lit]");
  const lightStart = await fingerLightX();
  await touchNav("touchMove", "stats");
  await exist(".nav[data-dragging]");
  await checkClearNavLens();
  assert.equal(await pillRadius(".nav-selection"), "999px");
  assert.equal(await pillRadius(glisseLens), "999px");
  await exist("#content[data-glisse-backdrop]");
  assert.equal(await js(`getComputedStyle(${q(glisseLens)}).opacity`), "1");
  await exist('.nav a[href="#stats"][data-drag-target]');
  assert.deepEqual(await navColors("stats"), selectedNavColors, "拖过学习统计时图标和标签立刻变蓝");
  assert.deepEqual(await navColors("home"), idleNavColors, "原页的图标和标签在拖动时恢复中性色");
  await exist('.nav a[href="#home"][aria-current="page"]');
  await until(async () => await fingerLightX() > lightStart + 80, "高光随手指移动");
  assert.equal(await js("location.hash"), "#home");
  assert.ok(Math.abs((await box(".nav-selection")).x - (await box('.nav [href="#stats"]')).x) < 1);
  await touchNav("touchMove", "settings");
  await exist('.nav a[href="#settings"][data-drag-target]');
  assert.deepEqual(await navColors("settings"), selectedNavColors);
  assert.deepEqual(await navColors("stats"), idleNavColors);
  await touchNav("touchEnd");
  await exist('.nav [href="#settings"][aria-current="page"]');
  assert.equal(await js('Boolean(document.querySelector(".nav [data-drag-target]"))'), false);
  assert.deepEqual(await navColors("settings"), selectedNavColors);
  assert.equal(await js(`(() => {
    const pill = document.querySelector(".nav-selection").getAnimations().find(animation => !animation.transitionProperty);
    const [page] = document.querySelector("#view").getAnimations();
    return !!pill && !!page && pill.startTime === page.startTime && pill.effect.getTiming().duration === 310;
  })()`), true, "拖动松手沿用原有动画时长，页面与滑块在同一帧开始");
  assert.equal(await js('document.querySelector("#content").hasAttribute("data-glisse-backdrop")'), false);
  await until(() => js('!document.querySelector(".nav-optics[data-lit]")'), "松手后高光淡出");
  await until(navAligned, "从训练拖到设置");
  await touchNav("touchStart", "settings");
  await touchNav("touchMove", "home");
  await exist('.nav a[href="#home"][data-drag-target]');
  await touchNav("touchCancel");
  assert.equal(await js('Boolean(document.querySelector(".nav-optics[data-lit]"))'), false, "取消手势后不残留高光");
  await until(navAligned, "取消拖动后复位");
  assert.deepEqual(await navColors("settings"), selectedNavColors);
  assert.deepEqual(await navColors("home"), idleNavColors);
  assert.equal(await js("location.hash"), "#settings");
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await until(async () => await lensAlpha() > .2 && await lensAlpha() < .3, "浅色底栏滑块静止时保持半透明");
  await touchNav("touchStart", "settings");
  await touchNav("touchMove", "stats");
  await exist(".nav[data-dragging]");
  await checkClearNavLens();
  await touchNav("touchCancel");
  await until(async () => await lensAlpha() > .2 && await lensAlpha() < .3, "松手后恢复静止质感");
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await touchNav("touchStart", "settings");
  await touchNav("touchMove", "home");
  await touchNav("touchEnd");
  await exist('.nav [href="#home"][aria-current="page"]');
  await until(navAligned, "从设置拖回训练");
  const checkGrip = async (move, item, pill) => {
    const initial = (await box(item)).x;
    await move("touchStart", -18);
    for (const offset of [0, 14, 5]) {
      await move("touchMove", offset);
      await until(async () => Math.abs((await box(pill))?.x - initial - (18 + offset)) < 1.5, "按住滑块边缘，滑块逐步跟随位移");
    }
    await move("touchMove", -31);
    await until(async () => {
      const overflow = initial - (await box(pill)).x;
      return overflow > 2 && overflow < 8;
    }, "拖过边缘时保持轻微弹性");
    await move("touchEnd");
  };
  await checkGrip((type, offset) => touchNav(type, offset === undefined ? null : "home", 0, offset),
    '.nav [href="#home"]', ".nav-selection");
  await until(navAligned, "边缘松手后对齐训练入口");
  for (const hash of ["settings", "stats", "mistakes", "home"]) {
    const link = `.nav [href="#${hash}"]`;
    await tap(link);
    await exist(`${link}[aria-current="page"]`);
  }
  await until(navAligned, "触屏连点后滑块对齐最后一个标签");
  await until(() => js('document.querySelectorAll(".nav-optics").length === 1 && !document.querySelector(".nav-optics[data-lit]")'),
    "触屏连点只使用一个高光层，松手后清除");
  await touchNav("touchStart", "stats");
  await touchNav("touchMove", "stats", -36);
  await touchNav("touchEnd");
  assert.equal(await js("location.hash"), "#home");
  await tap('.nav [href="#mistakes"]');
  await exist('.nav [href="#mistakes"][aria-current="page"]');
  for (const hash of ["home", "mistakes", "stats", "settings"]) {
    await click(`.nav [href="#${hash}"]`);
    await exist(`.nav [href="#${hash}"][aria-current="page"]`);
    assert.equal(await pageOverscroll(), "auto", `${hash} 保留浏览器原生滑动`);
  }
  const handSegment = value => `.hand-settings [data-value="${value}"]`;
  await until(() => js('document.querySelector("#view").getAnimations().length === 0'), "设置页入场完成");
  await checkGrip((type, offset) => touchSegment(type, offset === undefined ? null : handSegment("right"), 0, offset),
    handSegment("right"), ".hand-settings .segment-glass-selection");
  await exist(`${handSegment("right")}[aria-pressed="true"]`);
  await tap(handSegment("left"));
  await exist(".hand-settings .segment-glass-selection");
  await tap(handSegment("stacked"));
  await tap(handSegment("right"));
  await exist(`${handSegment("right")}[aria-pressed="true"]`);
  assert.equal(await pillRadius(handSegment("right")), "999px");
  await until(() => js('!document.querySelector(".hand-settings .segment-glass-selection")'), "玻璃滑块完成切换");
  assert.deepEqual((await glassStyles(handSegment("right")))[1], (await glassStyles(".nav-selection"))[1]);
  assert.ok(await lensAlpha(handSegment("right")) > .1 && await lensAlpha(handSegment("right")) < .3);
  assert.deepEqual(await js(`[...document.querySelectorAll('.hand-settings [data-action="answer-hand"]')].map(el =>
    [el.getAttribute("aria-pressed"), getComputedStyle(el).color])`),
  [["true", "rgb(144, 202, 255)"], ["false", "rgb(245, 245, 247)"], ["false", "rgb(245, 245, 247)"]]);
  await touchSegment("touchStart", handSegment("right"));
  await touchSegment("touchMove", handSegment("stacked"));
  await exist(`${handSegment("stacked")}[data-segment-drag-target]`);
  await exist(".hand-settings .segment-glisse-lens[data-rim]");
  assert.equal(await pillRadius(".hand-settings .segment-glisse-lens"), "999px");
  assert.ok(await lensAlpha(".hand-settings .segment-glass-selection") < .05);
  assert.match((await glassStyles(".hand-settings .segment-glass-selection"))[1], /radial-gradient/);
  assert.equal(await js(`${q(".layout")}.dataset.answerHand`), "right");
  assert.equal(await js(`getComputedStyle(${q(handSegment("stacked"))}).color`), "rgb(144, 202, 255)");
  assert.equal(await js(`getComputedStyle(${q(handSegment("right"))}).color`), "rgb(245, 245, 247)");
  await touchSegment("touchEnd");
  await exist(`${handSegment("stacked")}[aria-pressed="true"]`);
  await until(() => js('!document.querySelector(".hand-settings .segment-glass-selection")'), "松手后分段滑块恢复静止质感");
  assert.ok(await lensAlpha(handSegment("stacked")) > .1 && await lensAlpha(handSegment("stacked")) < .3);
  await touchSegment("touchStart", handSegment("stacked"));
  await touchSegment("touchMove", handSegment("left"));
  await exist(`${handSegment("left")}[data-segment-drag-target]`);
  await touchSegment("touchCancel");
  await exist(`${handSegment("stacked")}[aria-pressed="true"]`);
  assert.equal(await js('Boolean(document.querySelector("[data-segment-drag-target]"))'), false);
  await tap(handSegment("right"));
  const readingSegment = value => `.reading-size [data-value="${value}"]`;
  await touchSegment("touchStart", readingSegment("standard"));
  await touchSegment("touchMove", readingSegment("extra"));
  await exist(`${readingSegment("extra")}[data-segment-drag-target]`);
  await touchSegment("touchEnd");
  await exist(`${readingSegment("extra")}[aria-pressed="true"]`);
  await tap(readingSegment("standard"));
  await call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 160, y: 415 }] });
  for (const y of [387, 349, 305, 258, 213, 169]) {
    await call("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 160, y }] });
  }
  await call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await until(() => js("scrollY > 0"), "设置页仍可用手势向下滚动");
  await call("Emulation.setTouchEmulationEnabled", { enabled: false });
  console.log("通过 · 手机底栏仍可拖动切换，普通页面保留手势滚动");
  await click('.nav [href="#home"]');
  await exist('.nav [href="#home"][aria-current="page"]');
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await click('.nav [href="#settings"]');
  await exist('.nav [href="#settings"][aria-current="page"]');
  assert.equal(await js('document.querySelector(".nav-selection").getAnimations().length'), 0);
  assert.equal(await js('document.querySelector("#view").getAnimations().length'), 0);
  assert.equal(await js('getComputedStyle(document.querySelector(".nav-optics"), "::after").display'), "none");
  assert.equal(await navAligned(), true);
  await click(handSegment("left"));
  await exist(`${handSegment("left")}[aria-pressed="true"]`);
  assert.equal(await js('Boolean(document.querySelector(".segment-glass-selection"))'), false);
  await click(handSegment("right"));
  await click('.nav [href="#home"]');
  await exist('.nav [href="#home"][aria-current="page"]');
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  for (const [screen, touch, axis] of [
    [tabletPortrait, true, "x"], [{ ...tabletLandscape, width: 1366 }, true, "x"],
    [{ ...desktop, width: 1000 }, false, "x"], [desktop, false, "y"],
  ]) {
    await call("Emulation.setDeviceMetricsOverride", screen);
    await call("Emulation.setTouchEmulationEnabled", { enabled: touch });
    await until(navAligned, "宽屏导航对齐当前入口");
    const from = await box(".nav-selection");
    if (touch) {
      await touchNav("touchStart", "home");
      await touchNav("touchMove", "stats");
    } else {
      const mouseNav = async (type, hash) => {
        const { x, y, width, height } = await box(`.nav [href="#${hash}"]`);
        await call("Input.dispatchMouseEvent", { type, x: x + width / 2, y: y + height / 2,
          button: type === "mouseMoved" ? "none" : "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
      };
      await mouseNav("mousePressed", "home");
      await mouseNav("mouseMoved", "stats");
    }
    await exist('.nav [href="#stats"][data-drag-target]');
    assert.ok((await box(".nav-selection"))[axis] > from[axis], "玻璃滑块沿当前导航方向移动");
    assert.equal(await js("location.hash"), "#home", "拖动时预览目标，松手后切换页面");
    if (touch) await touchNav("touchEnd");
    else {
      const { x, y, width, height } = await box('.nav [href="#stats"]');
      await call("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + width / 2, y: y + height / 2,
        button: "left", buttons: 0, clickCount: 1 });
    }
    await exist('.nav [href="#stats"][aria-current="page"]');
    await until(navAligned, "松手后玻璃滑块对齐目标入口");
    await (touch ? tap : click)('.nav [href="#home"]');
    await exist('.nav [href="#home"][aria-current="page"]');
  }
  console.log("通过 · 手机底栏、iPad 横栏和电脑侧栏可拖动；减少动态效果时直接切换");

  if (cloud) {
    await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await checkCloudSync({ js, call, click, tap, pressKey, contents, exist, until, url, fixture: cloud });
    assert.equal(expectedAuthErrors.size, 0);
    assert.deepEqual(errors, []);
  } else if (process.argv.includes("--experience-only")) {
    await page("settings");
    await mouseDragSegment(handSegment("right"), handSegment("stacked"));
    await exist(`${handSegment("stacked")}[aria-pressed="true"]`);
    await mouseDragSegment(handSegment("stacked"), handSegment("right"));
    await mouseDragSegment(readingSegment("standard"), readingSegment("extra"));
    await exist(`${readingSegment("extra")}[aria-pressed="true"]`);
    await mouseDragSegment(readingSegment("extra"), readingSegment("standard"));
    await call("Emulation.setDeviceMetricsOverride", tabletPortrait);
    await call("Emulation.setTouchEmulationEnabled", { enabled: true });
    await touchSegment("touchStart", readingSegment("standard"));
    await touchSegment("touchMove", readingSegment("extra"));
    await exist(`${readingSegment("extra")}[data-segment-drag-target]`);
    await touchSegment("touchEnd");
    await exist(`${readingSegment("extra")}[aria-pressed="true"]`);
    await tap(readingSegment("standard"));
    await exist(`${readingSegment("standard")}[aria-pressed="true"]`);
    await call("Emulation.setTouchEmulationEnabled", { enabled: false });
    await call("Emulation.setDeviceMetricsOverride", desktop);
    await page("mistakes");
    await mouseDragSegment('[data-filter="open"]', '[data-filter="resolved"]');
    await exist('[data-filter="resolved"][aria-pressed="true"]');
    await mouseDragSegment('[data-filter="resolved"]', '[data-filter="open"]');
    await page("calc");
    await click(".practice-more summary");
    const amountChoice = value => `.preference-option:has([name="amount"][value="${value}"])`;
    await mouseDragSegment(amountChoice("10"), amountChoice("custom"));
    await exist(`${amountChoice("custom")}:has(:checked)`);
    await mouseDragSegment(amountChoice("custom"), amountChoice("10"));
    await click('.preset-custom');
    await mouseDragSegment('[data-m="custom-tab"][data-value="standard"]', '[data-m="custom-tab"][data-value="power"]');
    await exist('dialog[open] [name="baseMode"]');
    await click('dialog[open] [data-close-modal]');
    await page("one-table");
    const tableMode = value => `[data-m="table-mode"][data-value="${value}"]`;
    await mouseDragSegment(tableMode("random"), tableMode("custom"));
    await exist('[data-table-source="0"]');
    await mouseDragSegment(tableMode("custom"), tableMode("random"));
    await exist(`${tableMode("random")}[aria-pressed="true"]`);
    console.log("通过 · 鼠标拖动设置、错题筛选、题量、自定义运算弹层和一表通模式，iPad 触摸拖动阅读字号");
    await page("stats");
    const overviewGlass = ".stats-overview .workspace-glisse-surface";
    await exist(overviewGlass);
    assert.ok(await glassTextContrast("#stats-sync-status", overviewGlass) >= 4.5);
    assert.deepEqual(await glassStyles(".stats-panel"), ["none", "none"]);
    await exist(".skill-card");
    assert.equal(await js('document.querySelectorAll(".skill-card").length'), 7);
    const emptySkill = '.skill-card[data-skill="share"]';
    assert.match(await contents(emptySkill), /比重和平均量[\s\S]*暂无作答[\s\S]*测新题/);
    assert.equal(await js(`Boolean(document.querySelector('${emptySkill} .skill-metrics'))`), false);
    for (const [screen, count] of [[smallPhone, 1], [tabletPortrait, 2], [desktop, 3]]) {
      await call("Emulation.setDeviceMetricsOverride", screen);
      assert.equal(await js('getComputedStyle(document.querySelector(".skill-grid")).gridTemplateColumns.trim().split(" ").length'), count);
      assert.equal(await js('document.querySelector(".plan-stats").scrollWidth <= document.querySelector(".plan-stats").clientWidth'), true);
      const title = await box(`${emptySkill} h3`);
      const action = await box(`${emptySkill} button`);
      assert.ok(action.height >= 44 && action.width >= 44);
      assert.ok(action.x >= title.x + title.width, "题型与测新题在同一张卡片的同一行");
    }
    await call("Emulation.setDeviceMetricsOverride", smallPhone);
    await js('document.documentElement.style.fontSize = "200%"');
    assert.equal(await js('document.querySelector(".plan-stats").scrollWidth <= document.querySelector(".plan-stats").clientWidth'), true);
    await js('document.documentElement.style.removeProperty("font-size")');
    await page("fill");
    await click('[data-m="preset"][data-value="base"]');
    await click('[data-m="start"]');
    await position("1 / 10");
    await call("Emulation.setFocusEmulationEnabled", { enabled: true });
    await click('[data-m="tools"]');
    await exist("dialog[open] .practice-tools button");
    await exist("dialog[open] .dialog-glisse-surface");
    const toolWidths = await js('[...document.querySelectorAll(".practice-tools button")].map(button => button.offsetWidth)');
    assert.ok(toolWidths.every(width => width >= 44 && Math.abs(width - toolWidths[0]) <= 1));
    await click('[data-m="native"]');
    assert.equal(await js('document.querySelector(".numeric-answer").inputMode'), "decimal");
    await checkFocusRing(".numeric-answer", "-2px", ":focus");
    await call("Emulation.setFocusEmulationEnabled", { enabled: false });
    await change(".numeric-answer", "886");
    await click(".training-toolbar a");
    const fresh = await call("Target.createTarget", { url: url + "#home", background: true });
    const { sessionId } = await call("Target.attachToTarget", { targetId: fresh.targetId, flatten: true });
    const other = async expression => (await call("Runtime.evaluate", { expression, returnByValue: true }, sessionId)).result.value;
    try {
      await until(() => other(`!!document.querySelector('.resume-card[href="#round"]')`), "新标签页读取本机草稿");
      assert.equal(await other('Object.keys(sessionStorage).some(key => key.startsWith("xingce:round-draft:"))'), false);
      await other(`document.querySelector('.resume-card[href="#round"]').click()`);
      await until(() => other('document.querySelector(".numeric-answer")?.value === "886"'), "恢复原题输入");
      assert.equal(await other('document.querySelector(".numeric-answer").inputMode'), "decimal");
    } finally {
      await call("Target.closeTarget", { targetId: fresh.targetId });
    }
    await click('[href="#round"].primary');
    await position("1 / 10");
    const exact = await js(`(() => {
      const key = Object.keys(localStorage).find(name => name.startsWith("xingce:round-draft:"));
      return JSON.parse(localStorage.getItem(key)).round.config.questions[0].answer;
    })()`);
    await change(".numeric-answer", exact);
    await click('[data-m="numeric-submit"]');
    await exist(".answer-range");
    await wait(1100);
    await position("1 / 10");
    assert.ok(await contents(".answer-range"));
    await position("2 / 10");

    await js(`(async () => {
      const {calculationQuestion} = await import("./calculation.js");
      const {storeAttempts} = await import("./learning.js");
      const question = calculationQuestion("calc", "times21");
      const at = Date.now();
      await storeAttempts([
        {id:"seen-test", question, at:at-2, elapsed:5000, selected:"0"},
        {id:"repeat-test", question, at:at-1, elapsed:1800, selected:question.answer, reviewed:true},
      ]);
    })()`);
    await page("stats");
    await call("Page.reload", { ignoreCache: false });
    await until(async () => /首次作答1 题 · 0%[\s\S]*原题复练1 题 · 100%/.test(await contents(".practice-comparison") ?? ""), "新题与复练分开统计");
    const populatedSkill = '.skill-card[data-skill="multiply"]';
    assert.match(await contents(populatedSkill), /新题正确率0%[\s\S]*新题平均用时5.0 秒[\s\S]*复练正确率100%/);
    assert.equal(await js(`document.querySelector('${populatedSkill}').scrollWidth <= document.querySelector('${populatedSkill}').clientWidth`), true);
    await click('[data-action="start-skill"][data-value="multiply"]');
    await click('dialog [data-m="confirm-new"]');
    await position("1 / 5");
    assert.match(await contents(".training-title strong"), /乘法 · 新题/);
    assert.equal(await js(`import("./learning.js").then(async ({readAttempts}) => {
      const key = Object.keys(localStorage).find(name => name.startsWith("xingce:round-draft:"));
      const seen = new Set((await readAttempts()).map(item => item.question.key));
      return JSON.parse(localStorage.getItem(key)).round.config.questions.every(question => !seen.has(question.key));
    })`), true);

    await page("daily");
    await call("Emulation.setDeviceMetricsOverride", { ...smallPhone, height: 430 });
    await exist('[data-mode="daily"] [name="minutes"][value="20"]');
    await click('[data-mode="daily"] label:has([name="minutes"][value="20"])');
    await click('[data-mode="daily"] button[type="submit"]');
    await position("第 1/24");
    await click('[data-plan-action="mark"]');
    await click('[data-plan-action="skip"]');
    await click('[data-plan-action="sheet"]');
    assert.equal(await js('document.querySelectorAll(".plan-sheet-tile").length'), 24);
    assert.equal(await js('getComputedStyle(document.querySelector(".plan-sheet")).gridTemplateColumns.split(" ").length'), 5);
    assert.ok((await box('.plan-sheet-tile[data-value="0"]')).width >= 44);
    assert.match(await contents('.plan-sheet-tile[data-value="0"]'), /已跳过.*标记/);
    assert.equal(await contents('.plan-sheet-counts [data-state="skipped"] dd'), "1");
    await checkDialogButtons(".plan-sheet-footer button");
    assert.equal(await js(`(() => {
      const grid = document.querySelector(".plan-sheet");
      const footer = document.querySelector(".plan-sheet-footer").getBoundingClientRect();
      grid.scrollTop = grid.scrollHeight;
      return grid.scrollTop > 0 && footer.bottom <= innerHeight && footer.top === document.querySelector(".plan-sheet-footer").getBoundingClientRect().top;
    })()`), true, "短屏只滚动题号，底部按钮始终可见");
    await click('[data-plan-action="marked-only"]');
    assert.equal(await js('document.querySelectorAll(".plan-sheet-tile:not([hidden])").length'), 1);
    await click('.plan-sheet-footer [data-plan-action="close"]');
    await exist('.plan-training:not(:has(dialog[open]))');
    await call("Emulation.setDeviceMetricsOverride", desktop);

    await page("mixed");
    await click("[data-plan-form] button[type=submit]");
    await exist("#plan-clock");
    await click('[data-plan-action="mark"]');
    await click('[data-plan-action="sheet"]');
    await click('[data-plan-action="marked-only"]');
    assert.equal(await js('document.querySelectorAll(".plan-sheet button:not([hidden])").length'), 1);
    await click('[data-plan-action="next-unanswered"]');
    await position("第 2/8");
    await click('[data-plan-action="finish"]');
    assert.match(await contents("dialog[open]"), /8 题未答/);
    await click('dialog [data-plan-action="close"]');
    await page("home");
    await exist(".resume-progress time");
    assert.match(await contents(".resume-progress time"), /剩 [0-5]:[0-5][0-9]/);
    await page("one-table");
    await click('.keypad [data-value="1"]');
    await click('[data-m="table-mode"][data-value="custom"]');
    await exist('[data-table-source="0"]');
    await page("home");
    await click('.resume-card[href="#one-table/random"]');
    await exist(".one-table-guided");
    assert.equal(await js('document.querySelector(".numeric-answer").value'), "1");
    assert.deepEqual(errors, []);
    await call("Emulation.setDeviceMetricsOverride", smallPhone);
    await until(async () => (await contents("#offline-status")) === "离线可用", "Service Worker 已缓存玻璃资源");
    await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await page("home");
    await call("Page.reload", { ignoreCache: false });
    await exist(`${glisseLens}[data-rim]`);
    assert.equal(await js('navigator.onLine'), false);
    await call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await page("fill");
    await click('[data-m="preset"][data-value="percent"]');
    await click('[data-m="start"]');
    if (await js('Boolean(document.querySelector("[data-m=confirm-new]"))')) await click('[data-m="confirm-new"]');
    const blank = ".word-problem .formula-blank";
    await exist(`${blank} + mo`);
    assert.equal(await contents(`${blank} + mo`), "%");
    assert.doesNotMatch(await contents(".word-problem"), /□/);
    assert.ok((await box(blank)).width > 0);
    assert.equal(await fitsViewport(".numeric-answer"), true);
    const percent = await js(`(() => {
      const [numerator, denominator] = [...document.querySelectorAll(".word-problem mfrac mn")].map(node => Number(node.textContent));
      return (numerator / denominator * 100).toFixed(1);
    })()`);
    await change(".numeric-answer", percent);
    await click('[data-m="numeric-submit"]');
    await until(async () => /答对了/.test(await contents(".feedback") ?? ""), "填写横线所示的百分数");
    await page("fill");
    await click('[data-m="preset"][data-value="compareGrowth"]');
    await click('[data-m="start"]');
    if (await js('Boolean(document.querySelector("[data-m=confirm-new]"))')) await click('[data-m="confirm-new"]');
    await exist(".word-problem .formula-relation .formula-blank");
    assert.equal(await js('document.querySelectorAll(".word-problem mfrac").length'), 2);
    assert.doesNotMatch(await contents(".word-problem"), /□/);
    console.log("通过 · 计算题型卡片适配手机、平板和桌面，新题检测、键盘、本机续练、答题卡及玻璃离线加载正常");
  } else if (process.argv.includes("--memory-only")) {
    await call("Emulation.setDeviceMetricsOverride", smallPhone);
    const startReview = '[data-action="start-memory"]';
    await page("memory");
    assert.match(await contents(".memory-summary h2"), /暂无到期/);

    await js(`(async () => {
      const { generateQuestion } = await import("./questions.js");
      const { storeAttempts } = await import("./learning.js");
      const now = Date.now();
      await storeAttempts(["toFraction", "toPercent"].map((type, index) => {
        const question = {...generateQuestion(type), key: "memory-fixture-" + index };
        return { id: question.key, question, at: now - 5000 + index, elapsed: 1000,
          selected: question.options.find(option => option !== question.answer) };
      }));
    })()`);
    await page("home");
    await call("Page.reload", { ignoreCache: false });
    await exist(".memory-shortcut");
    assert.match(await contents(".memory-shortcut"), /2 题到期/);
    await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await click(".memory-shortcut");
    await exist(startReview);
    assert.equal(await fitsViewport(startReview), true);
    await js('document.documentElement.style.fontSize = "200%"');
    assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
    await js('document.documentElement.style.removeProperty("font-size")');
    await click(startReview);
    await position("1 / 2");

    async function recordRecall(correct) {
      const index = await js(`(() => {
        const key = Object.keys(localStorage).find(name => name.startsWith("xingce:review-queue:"));
        const round = JSON.parse(localStorage.getItem(key)).round;
        const question = round.config.questions[round.index];
        return question.options.findIndex(option => (option === question.answer) === ${correct});
      })()`);
      await click(`[data-m="choice"][data-value="${index}"]`);
      await until(async () => (await contents(".feedback"))?.includes(correct ? "答对了" : "答错了"), "检查复习判分");
    }
    await recordRecall(true);
    await position("2 / 2");
    await click('.training-toolbar a[href="#memory"]');
    await call("Page.reload", { ignoreCache: false });
    await click('.config-actions a[href="#review-queue"]');
    await position("2 / 2");
    await recordRecall(false);
    await click('[data-m="next"]');
    await until(async () => (await contents("h1")) === "复练结果", "复习完成");
    assert.match(await contents(".summary-list"), /本次答对1 \/ 2/);
    await click('a[href="#memory"].secondary');
    await exist(".memory-questions time");
    assert.match(await contents(".memory-summary h2"), /暂无到期/);
    const slots = await js('[...document.querySelectorAll(".memory-questions time")].map(el => Date.parse(el.dateTime))');
    assert.equal(slots.length, 2);
    assert.ok(slots[1] - slots[0] > 23 * 60 * 60_000);
    await js(`window.realNowForMemory = Date.now; Date.now = () => ${slots[0] + 1}`);
    await page("home");
    await exist(".memory-shortcut");
    assert.match(await contents(".memory-shortcut"), /1 题到期/);
    await click(".memory-shortcut");
    assert.match(await contents(startReview), /1 题/);
    await js("Date.now = window.realNowForMemory");

    await js(`(async () => {
      const { generateQuestion } = await import("./questions.js");
      const { storeAttempts } = await import("./learning.js");
      const question = generateQuestion("toFraction");
      const now = Date.now();
      await storeAttempts(Array.from({length: 21}, (_, index) => {
        const id = "memory-long-" + index;
        return { id, question: {...question, key: id}, at: now - 5000 + index, elapsed: 1000,
          selected: question.options.find(option => option !== question.answer) };
      }));
      window.dispatchEvent(new Event("focus"));
    })()`);
    await until(async () => /21 题到期/.test(await contents(".memory-summary h2") ?? ""), "历史记录自动加入复习计划");
    assert.match(await contents(startReview), /20 题/);
    await page("mistakes");
    await click('[data-action="remove-mistake"][data-id="memory-long-0"]');
    await click("[data-confirm-mistake]");
    await until(() => js('!document.querySelector("dialog[open]")'), "旧错题移除已保存在本机");
    await click('.mistake-tools a[href="#memory"]');
    assert.match(await contents(".memory-summary h2"), /20 题到期/);
    assert.deepEqual(errors, []);
    console.log("通过 · 错题导入排期，小屏离线复习，暂停刷新，按对错安排下次复习，到期出现、题量上限及本机删除");
  } else if (process.argv.includes("--cognition-only")) {
    await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await checkCognition({ js, call, click, contents, exist, page, until, url, pressKey, box, fitsViewport, smallPhone });
    assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
    assert.deepEqual(errors, []);
  } else {
  const drawerTrigger = '[data-action="analysis-drawer"]';
  const drawer = '#analysis-drawer[open]';
  const drawerGlass = `${drawer} .dialog-glisse-surface`;
  const drawerClosed = () => until(() => js('!document.querySelector("#analysis-drawer").open'), "资料分析抽屉关闭");
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await js(`${q(drawerTrigger)}.focus()`);
  await pressKey("Enter", "Enter", 13, "\r");
  await exist(drawer);
  assert.equal(await js('document.activeElement.id'), "analysis-drawer-title");
  assert.equal(await js(`getComputedStyle(${q(`${drawer} [data-close-drawer]`)}).outlineStyle`), "none");
  await pressKey("Tab", "Tab", 9);
  await checkFocusRing(`${drawer} [data-close-drawer]`, "-3px", ":focus-visible", "1px");
  assert.equal(await js(`getComputedStyle(${q(drawer)}).borderTopWidth`), "0px");
  assert.doesNotMatch(await js(`getComputedStyle(${q(drawer)}).boxShadow`), /inset/);
  assert.equal((await box(`${drawer} [data-close-drawer]`)).height, 44);
  await exist(drawerGlass);
  assert.match((await glassStyles(drawerGlass))[0], /blur\(24px\)/);
  assert.ok(await lensAlpha(drawerGlass) < .9);
  assert.ok(await glassTextContrast(`${drawer} small`, drawerGlass, `${drawer} .drawer-option`) >= 4.5);
  await call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await call("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await drawerClosed();
  assert.equal(await js('getComputedStyle(document.querySelector("#analysis-drawer")).display'), "none");
  assert.equal(await js(`document.activeElement === ${q(drawerTrigger)}`), true);
  await until(() => js(`${q(drawerTrigger)}.dataset.dialogReturnFocus === "keyboard"`), "关闭后恢复标题入口焦点");
  await checkFocusRing(drawerTrigger, "-3px", ":focus-visible", "1px");
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });

  await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await call("Emulation.setTouchEmulationEnabled", { enabled: true });
  await tap(drawerTrigger);
  await exist(drawer);
  await exist(drawerGlass);
  assert.equal(await js(`getComputedStyle(${q(`${drawer} [data-close-drawer]`)}).outlineStyle`), "none");
  assert.ok(await lensAlpha(drawerGlass) < .9);
  assert.ok(await glassTextContrast(`${drawer} small`, drawerGlass, `${drawer} .drawer-option`) >= 4.5);
  if (process.env.XINGCE_DRAWER_SCREENSHOT) {
    await js(`Promise.allSettled(${q(drawer)}.getAnimations().map(animation => animation.finished))`);
    const snap = await call("Page.captureScreenshot", { format: "png" });
    await writeFile(process.env.XINGCE_DRAWER_SCREENSHOT, Buffer.from(snap.data, "base64"));
  }
  const [x, y] = await js(`Promise.allSettled(${q(drawer)}.getAnimations().map(animation => animation.finished)).then(() => {
    const area = document.querySelector(".drawer-handle").getBoundingClientRect();
    return [area.x + area.width / 2, area.y + area.height / 2];
  })`);
  await call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await call("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + 90 }] });
  await call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await drawerClosed();
  for (const [hash, title] of [["fill", "资料分析填空题"], ["practical", "资料分析实战题"]]) {
    await click(drawerTrigger);
    await click(`${drawer} a[href="#${hash}"]`);
    await drawerClosed();
    await until(async () => (await contents("h1")) === title, title);
    await page("home");
    await exist(drawerTrigger);
  }
  await call("Emulation.setTouchEmulationEnabled", { enabled: false });
  await call("Emulation.setDeviceMetricsOverride", desktop);
  console.log("通过 · 资料分析抽屉键盘关闭、焦点恢复、手机下拉和两个专项入口");

  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  await call("Emulation.setTouchEmulationEnabled", { enabled: true });
  const splitPhone = { width: 390, height: 844, deviceScaleFactor: 1, mobile: true };
  const trainingGlass = ".training-toolbar .workspace-glisse-surface";
  const checkChoiceSplit = async screen => {
    const question = await box(".round-reading");
    const controls = await box(".answer-dock");
    const questionShare = question.height / (question.height + controls.height);
    assert.ok(question.y + question.height <= controls.y + 1, "题目在选项上方");
    assert.ok(Math.abs(questionShare - 0.6) < 0.025, `${screen.width}×${screen.height} 题目区占 ${questionShare}`);
    const firstOption = await box("[data-choice]");
    assert.ok(firstOption.y > screen.height * .53, "选项位于下半屏");
    assert.equal(await fitsViewport("#next"), true);
  };
  for (const topic of ["toFraction", "toPercent"]) {
    await page(`train/${topic}`);
    await exist(".conversion-training");
    await exist(`#question-title .math-${topic === "toFraction" ? "percent" : "fraction"}`);
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: topic === "toFraction" ? "light" : "dark" }] });
    await exist(trainingGlass);
    assert.match((await glassStyles(trainingGlass))[0], /blur\(18px\)/);
    assert.deepEqual(await glassStyles(".round-reading"), ["none", "none"]);
    assert.equal((await glassStyles(".answer-dock"))[0], "none");
    await js(`void (window.currentTrainingGlass = ${q(trainingGlass)})`);
    assert.equal(await clockBlendsWithSurface(".question-timer"), true);
    assert.equal(await js("getComputedStyle(document.body).backgroundImage"), "none", "作答页画布及状态栏备用底色一致");
    const notation = topic === "toFraction" ? ".math-fraction" : ".math-percent";
    assert.equal(await js(`document.querySelectorAll(".answers ${notation}").length`), 4);
    const correctOption = await js(`(() => {
      const percentage = element => parseFloat(element.querySelector(".math-percent").textContent);
      const fraction = element => Number(element.querySelector(".fraction-top").textContent) /
        Number(element.querySelector(".fraction-bottom").textContent) * 100;
      const [promptValue, optionValue] = ${JSON.stringify(topic)} === "toFraction" ? [percentage, fraction] : [fraction, percentage];
      const expected = promptValue(document.querySelector("#question-title"));
      return [...document.querySelectorAll("[data-choice]")].findIndex(option => Math.abs(optionValue(option) - expected) < 1e-8);
    })()`);
    assert.ok(correctOption >= 0);
    const coordinates = [];
    for (let index = 0; index < 4; index++) {
      const selector = `[data-choice="${index}"]`;
      const location = await box(selector);
      assert.ok(location.height >= 64 && location.width >= 110);
      assert.equal(await fitsViewport(selector), true);
      coordinates.push(location);
    }
    const advance = await box("#next");
    assert.equal(await js('document.querySelector("#next").disabled'), true);
    const chosen = topic === "toFraction" ? (correctOption + 1) % 4 : correctOption;
    await tap(`[data-choice="${chosen}"]`);
    assert.match(await contents(".feedback"), topic === "toFraction" ? /回答错误/ : /回答正确/);
    assert.equal(await js(`window.currentTrainingGlass === ${q(trainingGlass)}`), true);
    assert.equal(await js(`document.querySelector('[data-choice="${correctOption}"]').classList.contains("correct")`), true);
    for (let index = 0; index < 4; index++) assert.deepEqual(await box(`[data-choice="${index}"]`), coordinates[index]);
    assert.deepEqual(await box("#next"), advance);
    await tap("#next");
    await until(async () => /第 2 题/.test(await contents(".training-title span") ?? ""), "百分数速练下一题");
    await call("Emulation.setDeviceMetricsOverride", splitPhone);
    await checkChoiceSplit(splitPhone);
    await call("Emulation.setDeviceMetricsOverride", smallPhone);
  }
  await page("home");
  await call("Emulation.setTouchEmulationEnabled", { enabled: false });
  await call("Emulation.setDeviceMetricsOverride", desktop);
  console.log("通过 · 百化分和分化百在小屏用大选项触点作答、反馈前后位置一致、下一题可直接点击");

  await click('a.topic[href="#calc"]');
  assert.equal(await contents('[data-m="preset"][aria-pressed="true"]'), "两位数加减");
  await click('[data-value="custom"]');
  await click('[data-m="custom-tab"][data-value="power"]');
  await exist("dialog[open] .segment-glass-selection");
  assert.match(await contents("dialog[open]"), /平方[\s\S]*立方/);
  await click('[data-m="close"]');
  assert.equal(await contents('[data-m="preset"][aria-pressed="true"]'), "两位数加减");
  assert.equal(await js('document.querySelector(".practice-more").open'), false);
  await click(".practice-more summary");
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  await call("Emulation.setTouchEmulationEnabled", { enabled: true });
  const keyboardOrder = value => `.preference-option:has([name="layout"][value="${value}"])`;
  const selectedOrder = '.preference-option:has([name="layout"]:checked)';
  await js(`${q(selectedOrder)}.scrollIntoView({ block: "center", behavior: "instant" })`);
  const originalOrder = await js(`${q('[name="layout"]:checked')}.value`);
  await touchSegment("touchStart", selectedOrder);
  await touchSegment("touchMove", keyboardOrder("reverse"));
  await exist(`${keyboardOrder("reverse")}[data-segment-drag-target]`);
  assert.equal(await pillRadius(".practice-more .segment-glass-selection"), "999px");
  assert.ok(await lensAlpha(".practice-more .segment-glass-selection") < .05);
  assert.equal(await js(`${q('[name="layout"]:checked')}.value`), originalOrder);
  await touchSegment("touchEnd");
  await exist('[name="layout"][value="reverse"]:checked');
  await exist(".practice-more .segment-glass-selection");
  await call("Emulation.setTouchEmulationEnabled", { enabled: false });
  await call("Emulation.setDeviceMetricsOverride", desktop);
  await change('[name="layout"]', "reverse");
  await click('[data-m="export-set"]');
  await click('[data-m="download-set"]');
  const questionFile = await until(async () => (await readdir(temp)).find(name => name.endsWith(".txt")), "下载题单");
  assert.equal((await readFile(join(temp, questionFile), "utf8")).split("\n").filter(line => /^\d+\./.test(line)).length, 10);
  await call("Emulation.setDeviceMetricsOverride", shortPhone);
  assert.equal(await fitsViewport('[data-m="start"]'), true);
  assert.equal(await js('getComputedStyle(document.querySelector(".nav")).display'), "none");
  await click(".skip");
  assert.equal(await js('location.hash === "#calc" && document.activeElement.id === "content"'), true);
  await click('[data-m="start"]');
  await position("1 / 10");
  assert.equal(await clockBlendsWithSurface(".configured-round .run-timer"), true);
  await exist(`.configured-round ${trainingGlass}`);
  await call("Emulation.setEmulatedMedia", { features: [
    { name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-transparency", value: "reduce" },
  ] });
  await until(() => js(`!${q(trainingGlass)}`), "减少透明度时答题顶部用实色");
  assert.deepEqual(await glassStyles(".training-toolbar"), ["none", "none"]);
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await exist(trainingGlass);
  assert.ok((await box(".training-toolbar")).y >= 11.9, "训练工具栏与屏幕边缘留出间距");
  assert.equal(await js('document.querySelector(".round-progress").value'), 1);
  assert.equal(await fitsViewport(".keypad-submit"), true);
  assert.equal(await js("document.documentElement.scrollHeight <= innerHeight + 1"), true);
  assert.equal(await js(`(() => {
    const reading = document.querySelector(".round-reading");
    const equation = reading.querySelector("h1").getBoundingClientRect();
    return equation.top >= reading.getBoundingClientRect().top &&
      equation.bottom <= document.querySelector(".answer-dock").getBoundingClientRect().top &&
      reading.scrollHeight <= reading.clientHeight + 1;
  })()`), true, "短屏计算题的算式与数字键盘同时完整可见");
  await call("Emulation.setDeviceMetricsOverride", landscape);
  assert.equal(await fitsViewport(".keypad-submit"), true);
  assert.equal(await js('getComputedStyle(document.querySelector(".sidebar")).display'), "none");
  assert.ok((await box(".round-reading")).x < (await box(".answer-dock")).x);
  await call("Emulation.setDeviceMetricsOverride", tabletPortrait);
  assert.ok((await box(".round-reading")).x < (await box(".answer-dock")).x);
  assert.equal(await fitsViewport(".keypad-submit"), true);
  assert.ok((await box(".keypad-submit")).y > tabletPortrait.height * .55, "平板竖屏确认键靠近下半屏");
  assert.ok((await box(".numeric-answer")).width >= 158, "平板竖屏数字输入宽度充足");
  await click(".workspace-pen");
  await exist(".round-reading .ink-area canvas");
  await click(".workspace-pen");
  assert.equal(await js('Boolean(document.querySelector(".round-reading .ink-area"))'), false);
  await page("settings");
  await click('[data-action="answer-hand"][data-value="left"]');
  assert.equal(await js('document.querySelector("#layout").dataset.answerHand'), "left");
  await call("Page.reload", { ignoreCache: false });
  await exist('.hand-settings [aria-pressed="true"][data-value="left"]');
  await page("home");
  await exist(".resume-card progress");
  assert.deepEqual(await js('(() => { const bar = document.querySelector(".resume-card progress"); return [bar.value, bar.max]; })()'), [0, 10]);
  await click('.resume-card[href="#round"]');
  await position("1 / 10");
  await call("Emulation.setDeviceMetricsOverride", tabletLandscape);
  assert.ok((await box(".answer-dock")).x < (await box(".round-reading")).x);
  assert.equal(await fitsViewport(".keypad-submit"), true);
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  assert.ok((await box('.keypad [data-value="backspace"]')).x < (await box('.keypad [data-value="9"]')).x);
  assert.ok((await box(".keypad-submit")).width >= (await box(".keypad")).width - 1);
  assert.equal(await fitsViewport(".keypad-submit"), true);
  await page("settings");
  await click('[data-action="answer-hand"][data-value="stacked"]');
  await call("Page.reload", { ignoreCache: false });
  await exist('.hand-settings [aria-pressed="true"][data-value="stacked"]');
  await page("home");
  await click('.resume-card[href="#round"]');
  await position("1 / 10");
  for (const screen of [smallPhone, landscape, tabletPortrait, tabletLandscape, desktop]) {
    await call("Emulation.setDeviceMetricsOverride", screen);
    const reading = await box(".round-reading");
    const controls = await box(".answer-dock");
    const submit = await box(".keypad-submit");
    assert.ok(reading.y + reading.height <= controls.y + 1, `题目在答题区上方（${screen.width}×${screen.height}）`);
    assert.equal(await fitsViewport(".keypad-submit"), true);
    assert.ok(submit.y + submit.height >= screen.height * .85, `确认键靠近底部（${screen.width}×${screen.height}）`);
  }
  for (const screen of [reducedPhone, reducedLandscape]) {
    await call("Emulation.setDeviceMetricsOverride", screen);
    assert.equal(await fitsViewport(".keypad-submit"), true);
    assert.equal(await pageFits(), true, "短视口计算题可直接提交，页面无纵向滚动");
    assert.equal(await pageOverscroll(), "none", "只在答题时关闭整页回弹");
  }
  await call("Emulation.setDeviceMetricsOverride", landscape);
  await call("Emulation.setTouchEmulationEnabled", { enabled: true });
  await tap('.keypad [data-value="9"]');
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "9");
  await tap('.keypad [data-value="clear"]');
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "");
  await call("Emulation.setTouchEmulationEnabled", { enabled: false });
  await page("train/toFraction");
  await exist(".conversion-training");
  for (const screen of [splitPhone, tabletPortrait, desktop]) {
    await call("Emulation.setDeviceMetricsOverride", screen);
    await checkChoiceSplit(screen);
  }
  for (const screen of [smallPhone, landscape]) {
    await call("Emulation.setDeviceMetricsOverride", screen);
    assert.equal(await fitsViewport('[data-choice="3"]'), true);
    assert.equal(await fitsViewport("#next"), true);
    const next = await box("#next");
    assert.ok(next.height >= 44 && next.y + next.height > screen.height * .85);
  }
  console.log("通过 · 上下选择题在常规屏按 6:4 排布，小屏及横屏选项与下一题可在首屏点击");
  await page("settings");
  await click('[data-action="answer-hand"][data-value="right"]');
  await page("home");
  await click('.resume-card[href="#round"]');
  await position("1 / 10");
  await call("Emulation.setDeviceMetricsOverride", desktop);
  const pausedPrompt = await contents(".round-reading h1");
  assert.equal(await js('document.querySelector(".numeric-answer").inputMode'), "none");
  assert.equal(await js(`Boolean(${q('[data-m="native"]')})`), false);
  for (const mode of ["decimal", "none"]) {
    await click('[data-m="tools"]');
    await click('dialog [data-m="native"]');
    await until(() => js(`document.activeElement.matches(".numeric-answer") &&
      document.activeElement.inputMode === ${JSON.stringify(mode)}`), "工具切换系统键盘并聚焦答案");
  }
  await change(".numeric-answer", "17");
  await click('.training-toolbar a[href="#calc"]');
  await exist('.config-actions a[href="#round"]');
  assert.match(await contents('.config-actions a[href="#round"]'), /继续练习 0\/10/);
  await click('[data-m="start"]');
  assert.match(await contents("dialog[open] h2"), /新开一组练习/);
  await click('dialog [data-m="close"]');
  await page("home");
  await click('.resume-card[href="#round"]');
  await position("1 / 10");
  assert.equal(await contents(".round-reading h1"), pausedPrompt);
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "17");
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await call("Page.reload", { ignoreCache: false });
  await position("1 / 10");
  assert.equal(await contents(".round-reading h1"), pausedPrompt);
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "17");
  await click('[data-m="key"][data-value="2"]');
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "172", "续做后数字键默认接在原输入末尾");
  await call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await click('[data-m="key"][data-value="clear"]');
  assert.equal(await contents(".keypad button"), "9");
  await click('[data-m="numeric-submit"]');
  assert.match(await contents(".form-error"), /先输入/);
  assert.equal(await js('document.querySelector(".numeric-answer").getAttribute("aria-invalid")'), "true");
  await click('[data-m="key"][data-value="1"]');
  assert.equal(await contents(".form-error"), "");
  await click('[data-m="key"][data-value="2"]');
  await click('[data-m="key"][data-value="backspace"]');
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "1");
  await click('[data-m="key"][data-value="clear"]');
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "");
  await js('document.querySelector("h1").focus()');
  await pressKey("3", "Digit3", 51);
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "3");
  await click('[data-m="key"][data-value="clear"]');
  for (let index = 1; index <= 10; index++) {
    await position(`${index} / 10`);
    const expression = await js('document.querySelector("h1 math").getAttribute("aria-label")');
    const [a, op, b] = expression.split(" ");
    if (index === 2) {
      await call("Emulation.setDeviceMetricsOverride", shortPhone);
      await call("Emulation.setTouchEmulationEnabled", { enabled: true });
      const confirm = await box(".keypad-submit");
      const keyboardArea = await box(".keypad");
      assert.ok(confirm.width >= keyboardArea.width - 1 && confirm.height >= 44);
      assert.ok(confirm.y + confirm.height >= shortPhone.height - 34);
      for (let i = 0; i < 4; i++) await tap('.keypad [data-value="9"]');
      assert.equal(await js('document.querySelector(".numeric-answer").value'), "9999");
      await tap('[data-m="numeric-submit"]');
      assert.match(await contents(".feedback"), /答错了/);
      assert.deepEqual(await box(".keypad-submit"), confirm);
      await tap('.keypad-submit');
      await wait(1600);
      assert.match(await contents(".training-title span"), /^2 \/ 10/);
      assert.equal(await js('document.querySelector(".numeric-answer[readonly]").value'), "9999");
      await call("Page.reload", { ignoreCache: false });
      await position("2 / 10");
      assert.equal(await js('document.querySelector(".numeric-answer[readonly]").value'), "9999");
      assert.match(await contents(".feedback"), /答错了/);
      assert.equal(await js('Array.from(document.querySelectorAll(".keypad .number-key")).every(key => key.disabled)'), true);
      assert.equal(await contents('.keypad-submit'), "下一题");
      await tap('.keypad-submit');
      await position("3 / 10");
      await call("Emulation.setTouchEmulationEnabled", { enabled: false });
      await call("Emulation.setDeviceMetricsOverride", desktop);
    } else {
      await change(".numeric-answer", op === "+" ? Number(a) + Number(b) : Number(a) - Number(b));
      if (index === 1) {
        await pressKey("Enter", "Enter", 13);
        await exist('[data-m="undo"]');
        assert.match(await contents(".pending-answer"), /待确认/);
        await click('[data-m="undo"]');
        assert.equal(await js('document.querySelector(".numeric-answer").readOnly'), false);
        await position("1 / 10");
        await pressKey("Enter", "Enter", 13);
      } else await click('[data-m="numeric-submit"]');
      await until(async () => /答对了/.test(await contents(".feedback") ?? ""), "撤销期结束后显示正确反馈");
    }
  }
  await exist("dialog[open]");
  assert.match(await contents("dialog"), /练习结果[\s\S]*正确题数9[\s\S]*错误题数1/);
  await click('[data-m="finish"]');
  await until(async () => (await contents("h1")) === "本次练习结果", "计算结果");
  assert.equal(await js('document.querySelectorAll(".review-card").length'), 10);
  assert.equal(await js("location.hash.startsWith('#result/')"), true);
  assert.match(await contents('[data-review-kind="wrong"]'), /1 题/);
  await call("Page.reload", { ignoreCache: false });
  await until(async () => (await contents("h1")) === "本次练习结果", "刷新后恢复结果");
  assert.equal(await fitsViewport('[data-m="repeat-result"]'), true);
  await mouseDragSegment('[data-m="filter-result"][data-value="all"]', '[data-m="filter-result"][data-value="wrong"]');
  assert.equal(await js('document.querySelectorAll(".review-card").length'), 1);
  assert.match(await contents(".review-card"), /回答错误/);
  assert.equal(await fitsViewport('[data-m="repeat-result"]'), true);
  await click('[data-m="filter-result"][data-value="all"]');
  assert.equal(await js('document.querySelectorAll(".review-card").length'), 10);
  await page("history/calc");
  await exist(".history-row");
  assert.match(await contents(".history-summary"), /90%/);
  console.log("通过 · 基础计算暂停、首页继续、断网刷新恢复当前输入与反馈，结果刷新可回看、筛错题及历史");

  await page("fill");
  await click('[data-value="comprehensive"]');
  assert.equal(await js('document.querySelector("[name=amount]")'), null);
  await click('[data-m="start"]');
  await exist(".one-table-guided");
  await exist(".one-table-toolbar .workspace-glisse-surface");
  for (const screen of [reducedPhone, reducedLandscape]) {
    await call("Emulation.setDeviceMetricsOverride", screen);
    for (const selector of ['[data-m="table-submit"]', '[data-m="field-save-next"]', '.keypad [data-value="9"]']) {
      assert.equal(await fitsViewport(selector), true, `一表通 ${screen.width}×${screen.height} 的 ${selector} 在首屏`);
    }
    assert.equal(await pageFits(), true, "短视口一表通的整个页面不用滑动");
  }
  await call("Emulation.setDeviceMetricsOverride", reducedPhone);
  await click('.keypad [data-value="9"]');
  await click('[data-m="table-tools"]');
  await click('dialog [data-m="table-mode"][data-value="custom"]');
  await exist('[data-table-source="3"]');
  await click('[data-m="table-mode"][data-value="random"]');
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "9");
  await click('.keypad [data-value="clear"]');
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  assert.equal(await fitsViewport('[data-m="table-submit"]'), true);
  assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
  assert.equal(await js('document.querySelectorAll(".table-sources math msub").length'), 4);
  await click('[data-m="table-overview"]');
  await exist(".one-table");
  assert.equal(await js('document.querySelector(".one-table-data").scrollHeight > document.querySelector(".one-table-data").clientHeight'), true);
  await click('[data-m="table-formula"][data-value="0"]');
  await exist("dialog[open] math mfrac");
  assert.ok((await box("dialog mfrac > :first-child")).y < (await box("dialog mfrac > :last-child")).y);
  assert.match(await js('document.querySelector("dialog math").getAttribute("aria-label")'), /A 现期量 ÷/);
  await click('[data-m="close"]');
  await click('[data-m="table-submit"]');
  assert.match(await contents(".table-score"), /0\/0/);
  await click('[data-m="table-reset"]');
  const source = await js('[...document.querySelectorAll(".fields strong")].map(el => parseFloat(el.textContent))');
  assert.match(await contents(".one-table-step h2"), /A 基期量/);
  const continueButton = '[data-m="field-save-next"]';
  const saveBox = await box(continueButton);
  assert.equal(await fitsViewport(continueButton), true);
  assert.equal(await js(`Boolean(${q('[data-m="native"]')})`), false);
  await click('[data-m="table-tools"]');
  await click('dialog [data-m="native"]');
  assert.equal(await js("document.activeElement.inputMode"), "decimal");
  await click('[data-m="table-tools"]');
  await click('dialog [data-m="native"]');
  assert.equal(await js("document.activeElement.inputMode"), "none");
  await click(".one-table-hint summary");
  await exist(".one-table-hint[open] math mfrac");
  assert.deepEqual(await box(continueButton), saveBox);
  await click(continueButton);
  assert.match(await contents("#numeric-error"), /请先输入答案/);
  await call("Emulation.setTouchEmulationEnabled", { enabled: true });
  await tap('.keypad [data-value="9"]');
  await tap('.keypad [data-value="backspace"]');
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "");
  const firstAnswer = (source[0] / (1 + source[2] / 100)).toFixed(2);
  await change(".numeric-answer", firstAnswer);
  await click('[data-m="field-save-next"]');
  assert.match(await contents(".one-table-step h2"), /B 基期量/);
  assert.deepEqual(await box(continueButton), saveBox);
  assert.equal(await js('Boolean(document.querySelector("dialog[open]"))'), false);
  await click('[data-m="table-step"][data-value="-1"]');
  assert.equal(await js('Number(document.querySelector(".numeric-answer").value)'), Number(firstAnswer));
  await click('[data-m="table-step"][data-value="1"]');
  await click('[data-m="table-overview"]');
  assert.match(await contents(".table-progress"), /1\/13/);
  await click('.one-table [data-m="table-field"][data-value="1"]');
  await tap('.keypad [data-value="1"]');
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "1");
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await call("Page.reload", { ignoreCache: false });
  await exist(".one-table-guided");
  assert.deepEqual(await js('[...document.querySelectorAll(".fields strong")].map(el => parseFloat(el.textContent))'), source);
  assert.match(await contents(".one-table-step h2"), /B 基期量/);
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "1");
  await js(`(() => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, ...options) {
      if ((stores === "attempts" || Array.isArray(stores) && stores.includes("attempts")) && mode === "readwrite") {
        IDBDatabase.prototype.transaction = transaction;
        throw new DOMException("Test: failed history write", "QuotaExceededError");
      }
      return transaction.call(this, stores, mode, ...options);
    };
  })()`);
  await click('[data-m="table-submit"]');
  await call("Emulation.setTouchEmulationEnabled", { enabled: false });
  await exist(".one-table-workspace:not([inert]) .one-table-actions");
  assert.equal(await contents('[data-m="table-submit"]'), "重试保存");
  await call("Page.reload", { ignoreCache: false });
  await exist('.one-table-workspace:not([inert]) [data-m="table-submit"]');
  assert.equal(await contents('[data-m="table-submit"]'), "重试保存");
  await click('[data-m="table-submit"]');
  await exist(".table-score");
  assert.match(await contents(".table-score"), /1\/2/);
  assert.match(await contents(".one-table thead"), /标准答案/);
  assert.match(await contents(".one-table tbody tr .one-table-range"), /可接受 [0-9.]+ 至 [0-9.]+/);
  assert.equal(await js('document.querySelector(".one-table-data").scrollWidth <= document.querySelector(".one-table-data").clientWidth'), true);

  assert.match(await contents('[data-review-kind="wrong"]'), /1 题/);
  assert.equal(await js('[...document.querySelectorAll(".one-table td")].filter(el => el.textContent === "未作答").length'), 11);
  // Replay a pending checkpoint left by a reload immediately after the database committed.
  const readTableAttempts = `async () => {
    const { readAttempts } = await import("./learning.js");
    return (await readAttempts()).filter(entry => entry.run?.label === "综合（一表通算）").map(entry => entry.id).sort();
  }`;
  const recordedIds = await js(`(${readTableAttempts})()`);
  assert.equal(recordedIds.length, 2);
  await js(`(() => {
    const key = Object.keys(localStorage).find(key => key.startsWith("xingce:table-draft:"));
    const draft = JSON.parse(localStorage.getItem(key));
    draft.modes.random.confirmed = false;
    localStorage.setItem(key, JSON.stringify(draft));
  })()`);
  await call("Page.reload", { ignoreCache: false });
  await click('[data-m="table-submit"]');
  await exist(".table-score");
  assert.match(await contents(".table-score"), /1\/2/);
  assert.deepEqual(await js(`(${readTableAttempts})()`), recordedIds);
  await call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await click('[data-m="table-mode"][data-value="custom"]');
  for (const [index, value] of [100, 200, "10%", "20％"].entries()) {
    await js(`(() => {
      const input = ${q(`[data-table-source="${index}"]`)};
      input.value = ${JSON.stringify(String(value))};
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
  }
  await call("Page.reload", { ignoreCache: false });
  await exist('[data-table-source="0"]');
  assert.deepEqual(await js('[...document.querySelectorAll("[data-table-source]")].map(input => input.value)'), ["100", "200", "10%", "20％"]);
  await js('document.querySelector(\'[data-table-source="2"]\').focus()');
  await pressKey("Enter", "Enter", 13);
  assert.equal(await js("document.activeElement.dataset.tableSource"), "3");
  await pressKey("Enter", "Enter", 13);
  assert.match(await contents(".one-table"), /90\.909[\s\S]*166\.667[\s\S]*16\.471[\s\S]*32/);
  assert.equal(await js('document.querySelectorAll(".one-table math").length'), 13);
  assert.equal(await js('document.querySelector(".one-table-data").scrollWidth <= document.querySelector(".one-table-data").clientWidth'), true);
  await click('[data-m="table-mode"][data-value="random"]');
  assert.match(await contents(".table-score"), /1\/2/);
  await click('[data-m="table-mode"][data-value="custom"]');
  assert.equal(await contents("[data-table-result]"), "90.909");
  await js(`(() => {
    const input = document.querySelector('[data-table-source="0"]');
    input.value = "110";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  assert.equal(await contents("[data-table-result]"), "—");
  await click('[data-m="table-submit"]');
  assert.equal(await contents("[data-table-result]"), "100");
  await click('[data-m="table-reset"]');
  await click('[data-m="table-submit"]');
  assert.match(await contents(".form-error"), /四项/);
  await click('[data-m="table-mode"][data-value="random"]');
  await click('[data-m="table-reset"]');
  assert.equal(await contents('.one-table-guided [data-m="table-submit"]'), "提交并看全表");
  const [currentA, , growthA] = await js('[...document.querySelectorAll(".fields strong")].map(el => parseFloat(el.textContent))');
  await change(".numeric-answer", (currentA / (1 + growthA / 100)).toFixed(3));
  await click('.one-table-guided [data-m="table-submit"]');
  await exist(".table-score");
  assert.match(await contents(".table-score"), /1\/1/);
  assert.equal(await js('document.activeElement.classList.contains("one-table-data")'), true);
  assert.equal(await js('document.querySelectorAll(".one-table-standard .one-table-range").length'), 13);
  assert.equal(await js('[...document.querySelectorAll(".one-table tbody tr")].filter(row => row.lastElementChild.textContent === "未作答").length'), 12);
  assert.equal(await js(`[...document.querySelectorAll(".one-table-standard")].every(cell =>
    cell.textContent.match(/\\.\\d+/g)?.every(fraction => fraction.length <= 4) ?? true)`), true);
  assert.equal((await js(`(${readTableAttempts})()`)).length, 3);
  console.log("通过 · 一表通算断网刷新恢复随机数据和输入，保存失败后重试，重复提交去重，自定义刷新恢复");
  await call("Emulation.setDeviceMetricsOverride", desktop);
  await page("fill");
  await click('[data-value="annual"]');
  if (await js('!document.querySelector(".practice-more")?.open')) await click(".practice-more summary");
  await change('[name="pace"]', "manual");
  assert.match(await contents('.preference-option:has([name="amount"]:checked) .preference-caption'), /默认\s*5 题/);
  await change('[name="amount"]', "custom");
  for (const amount of [0, 101, 1.5]) {
    await change('[name="customAmount"]', amount);
    await click('[data-m="start"]');
    assert.match(await contents(".form-error"), /1 至 100 之间的整数/);
    assert.equal(await js("location.hash"), "#fill");
  }
  const quantityInput = '[name="customAmount"]';
  const quantityDown = '.quantity-step[data-value="down"]';
  const quantityUp = '.quantity-step[data-value="up"]';
  await js(`${q(quantityInput)}.focus({ preventScroll: true })`);
  await checkFocusRing(quantityInput, "-2px");
  await change(quantityInput, 100);
  await exist(`${quantityUp}[aria-disabled="true"]`);
  await click(quantityUp);
  assert.equal(await js(`${q(quantityInput)}.value`), "100");
  await change(quantityInput, 1);
  await exist(`${quantityDown}[aria-disabled="true"]`);
  await click(quantityDown);
  assert.equal(await js(`${q(quantityInput)}.value`), "1");
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  await call("Emulation.setTouchEmulationEnabled", { enabled: true });
  await js(`${q(".quantity-stepper")}.scrollIntoView({ block: "center", behavior: "instant" })`);
  assert.equal(await js(`${q(quantityInput)}.inputMode`), "numeric");
  assert.ok((await box(quantityUp)).width >= 44 && (await box(quantityUp)).height >= 44);
  await tap(quantityUp);
  await until(() => js(`${q(quantityInput)}.value === "2"`), "点击加号增加题量");
  await tap(quantityDown);
  await until(() => js(`${q(quantityInput)}.value === "1"`), "点击减号减少题量");
  await click(quantityUp);
  await click(quantityUp);
  assert.match(await contents(".practice-more-value"), /3 题/);
  await js('window.scrollTo({ top: 0, behavior: "instant" })');
  await call("Emulation.setTouchEmulationEnabled", { enabled: false });
  await call("Page.reload", { ignoreCache: false });
  await exist('[name="customAmount"]');
  assert.equal(await js('document.querySelector("[name=customAmount]").value'), "3");
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  assert.equal(await fitsViewport('[data-m="start"]'), true);
  await click('[data-m="start"]');
  for (let i = 1; i <= 3; i++) {
    await position(`${i} / 3`);
    await exist(".question-chart");
    if (i === 1) {
      assert.equal(await fitsViewport(".keypad-submit"), true);
      const scroll = await js(`(() => {
        const reading = document.querySelector(".round-reading");
        const previous = document.querySelector(".keypad-submit").getBoundingClientRect().bottom;
        reading.scrollTop = reading.scrollHeight;
        return [reading.scrollTop > 0, window.scrollY, document.querySelector(".keypad-submit").getBoundingClientRect().bottom === previous];
      })()`);
      assert.deepEqual(scroll, [true, 0, true]);
      await call("Emulation.setDeviceMetricsOverride", tabletPortrait);
      assert.ok((await box(".material")).x < (await box(".answer-dock")).x);
      assert.equal(await fitsViewport(".keypad-submit"), true);
      await call("Emulation.setDeviceMetricsOverride", smallPhone);
    }
    const boundary = await js(`import("./learning.js").then(({ acceptedAnswerRange }) => {
      const key = Object.keys(localStorage).find(name => name.startsWith("xingce:round-draft:"));
      const { index, config } = JSON.parse(localStorage.getItem(key)).round;
      return acceptedAnswerRange(config.questions[index], 3);
    })`);
    const guess = i === 1 ? boundary.min : i === 2 ? boundary.max : "-999";
    await change(".numeric-answer", guess);
    await click('[data-m="numeric-submit"]');
    assert.match(await contents(".feedback"), i === 3 ? /答错了/ : /答对了/);
    assert.match(await contents(".answer-comparison"), /你的答案[\s\S]*标准答案[\s\S]*可接受范围[\s\S]*至/);
    assert.equal(await contents(".answer-comparison .answer-range dd"), `${boundary.min} 至 ${boundary.max}`);
    assert.match(await contents(".answer-comparison .answer-range dd"), /^−?\d+(?:\.\d{1,3})? 至 −?\d+(?:\.\d{1,3})?$/);
    assert.match(await contents(".answer-comparison > div:nth-child(2) dd"), /^−?\d+(?:\.\d{1,3})?$/);
    assert.equal(await fitsViewport(".keypad-submit"), true);
    await click('[data-m="next"]');
  }
  await click('dialog [data-m="finish"]');
  await until(async () => (await contents("h1")) === "本次练习结果", "填空结果");
  assert.equal(await js('document.querySelectorAll(".review-answers .answer-range").length'), 3);

  assert.equal(await js('document.querySelectorAll(".review-card .question-chart").length'), 3);
  assert.match(await contents('[data-review-kind="wrong"]'), /1 题/);
  assert.match(await contents(".review-card"), /基期量[\s\S]*末期量[\s\S]*间隔/);
  await exist(".review-explanation math mroot");
  await page("history/fill");
  await exist(".history-row");
  assert.match(await contents(".history-row"), /答对 2 \/ 3 题/);
  console.log("通过 · 一表通、填空自定义题量、两端边界判对和越界判错，结算、复盘和历史一致");

  await page("practical");
  const practicalType = '[data-m="practical-types"]';
  const typeDialog = ".type-dialog[open]";
  assert.doesNotMatch(await contents(".config-panel"), /规则与核验说明|待核验/);
  assert.match((await glassStyles(practicalType))[1], /linear-gradient/);
  assert.ok((await box(practicalType)).height >= 44);
  await call("Emulation.setTouchEmulationEnabled", { enabled: true });
  await tap(practicalType);
  await exist(typeDialog);
  assert.equal(await js(`getComputedStyle(${q(typeDialog)}).borderTopWidth`), "0px");
  assert.equal(await js('document.querySelectorAll(".type-option").length'), 8);
  assert.equal(await contents('.type-option[aria-pressed="true"]'), "随机");
  await exist('.type-option[aria-pressed="true"] .i-check');
  const typeGlass = `${typeDialog} .dialog-glisse-surface`;
  await exist(typeGlass);
  await exist(`${typeDialog} .type-glisse-lens[data-rim]`);
  for (const scheme of ["light", "dark"]) {
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
    assert.ok(await lensAlpha(typeGlass) < .9, scheme);
    for (const selected of ["true", "false"]) {
      const option = `.type-option[aria-pressed="${selected}"]`;
      const contrast = await glassTextContrast(option, typeGlass, ".type-menu", option);
      assert.ok(contrast >= 4.5, `${scheme} ${option} 对比度 ${contrast.toFixed(2)}`);
      assert.ok((await box(option)).height >= 44);
    }
  }
  await js('document.querySelector(".type-dialog").getAnimations().forEach(animation => animation.finish())');
  await tap('.type-option[data-value="average"]');
  await until(async () => await contents(practicalType) === "平均数增长率", "触控选择题型");
  await call("Emulation.setTouchEmulationEnabled", { enabled: false });
  await call("Emulation.setDeviceMetricsOverride", desktop);
  let picker = await box(practicalType);
  assert.ok(picker.width <= 370 && picker.width < (await box(".config-panel")).width / 2);
  await call("Page.reload", { ignoreCache: false });
  await exist(practicalType);
  assert.equal(await contents(practicalType), "平均数增长率");
  await js(`${q(practicalType)}.focus()`);
  await pressKey("Enter", "Enter", 13, "\r");
  await exist(typeDialog);
  assert.equal(await js('document.activeElement.dataset.value'), "average");
  await checkFocusRing('.type-option[data-value="average"]', "-3px", ":focus-visible", "1px");
  assert.ok(await lensAlpha('.type-option[aria-pressed="true"]') > .1 && await lensAlpha('.type-option[aria-pressed="true"]') < .3);
  assert.deepEqual(await js(`[...document.querySelectorAll(".type-option")].map(el => {
    const reference = el.getAttribute("aria-pressed") === "true" ? document.querySelector(".nav [aria-current]") : document.body;
    return getComputedStyle(el).color === getComputedStyle(reference).color;
  })`), Array(8).fill(true));
  await pressKey("Escape", "Escape", 27);
  await until(() => js(`!document.querySelector(".type-dialog[open]") && document.activeElement === ${q(practicalType)}`), "取消选题型时恢复焦点");
  await until(() => js(`${q(practicalType)}.dataset.dialogReturnFocus === "keyboard"`), "恢复题型入口细焦点线");
  await checkFocusRing(practicalType, "-3px", ":focus-visible", "1px");
  assert.equal(await contents(practicalType), "平均数增长率");
  await pressKey("Enter", "Enter", 13, "\r");
  await exist(typeDialog);
  await pressKey("Home", "Home", 36);
  await pressKey("Enter", "Enter", 13, "\r");
  assert.equal(await contents(practicalType), "随机");
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  picker = await box(practicalType);
  assert.ok(picker.x >= 0 && picker.x + picker.width <= smallPhone.width);
  if (await js('!document.querySelector(".practice-more")?.open')) await click(".practice-more summary");
  await change('[name="amount"]', "5");
  await click('[data-m="start"]');
  await position("1 / 5");
  assert.equal(await fitsViewport('[data-m="choice"][data-value="3"]'), true);
  await call("Emulation.setDeviceMetricsOverride", tabletPortrait);
  assert.ok((await box(".round-reading")).x < (await box(".answer-dock")).x);
  assert.equal(await fitsViewport('[data-m="choice"][data-value="3"]'), true);
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  await click('[data-m="tools"]');
  await click('[data-m="formula"]');
  await exist("dialog[open] .formula-content math");
  await pressKey("Escape", "Escape", 27);
  await until(() => js('!document.querySelector("dialog[open]") && document.activeElement.dataset.m === "tools"'), "从公式弹窗回到工具按钮");
  for (let i = 1; i <= 5; i++) {
    await position(`${i} / 5`);
    assert.equal(await js('document.querySelectorAll("[data-m=choice]").length'), 4);
    await click('[data-m="tools"]');
    await click('[data-m="show-answer"]');
    const answer = (await contents("dialog[open] h2")).replace("正确答案：", "");
    await click('dialog [data-m="close"]');
    const options = await js('[...document.querySelectorAll("[data-m=choice] strong")].map(el => el.textContent)');
    const correct = options.indexOf(answer);
    assert.notEqual(correct, -1);
    if (i === 1) {
      await click(`[data-m="choice"][data-value="${(correct + 1) % 4}"]`);
      await exist('[data-m="undo"]');
      assert.equal(await fitsViewport('[data-m="undo"]'), true);
      const draftCount = () => js(`JSON.parse(localStorage.getItem(Object.keys(localStorage)
        .find(key => key.startsWith("xingce:round-draft:")))).round.entries.length`);
      assert.equal(await draftCount(), 0);
      await click('[data-m="undo"]');
      await wait(1600);
      await position("1 / 5");
      assert.equal(await draftCount(), 0);
    }
    if (i === 1) await pressKey(String(correct + 1), `Digit${correct + 1}`, 49 + correct);
    else await click(`[data-m="choice"][data-value="${(correct + 1) % 4}"]`);
  }
  await exist("dialog[open]");
  assert.match(await contents("dialog"), /点击确定提交答案/);
  await checkDialogButtons("dialog[open] .action-row button");
  await click('dialog [data-m="close"]');
  assert.equal(await contents('.answer-dock [data-m="next"]'), "提交答案");
  assert.equal(await js('document.querySelectorAll(".answer-dock .answer.correct").length'), 0);
  await call("Page.reload", { ignoreCache: false });
  await position("5 / 5");
  await click('.answer-dock [data-m="next"]');
  await click('dialog [data-m="finish"]');
  await until(async () => (await contents("h1")) === "本次练习结果", "实战结果");
  assert.match(await contents('[data-review-kind="wrong"]'), /4 题/);
  assert.equal(await js('document.querySelectorAll(".review-card").length'), 5);
  assert.match(await contents(".review-answers"), /你的选择[\s\S]*正确选项[\s\S]*单题用时/);
  await page("history/practical");
  await exist(".history-row");
  assert.match(await contents(".history-summary"), /累计题数5[\s\S]*答对[\s\S]*平均每题/);
  await click(".history-row a");
  await until(async () => (await contents("h1")) === "练习详情", "历史详情");
  await click(".review-ink summary");
  await click('.review-ink [data-m="ink-clear"]');
  console.log("通过 · 短屏与横屏的做题按钮、材料内部滚动、实战工具、提交、复盘及历史详情");
  await call("Emulation.setDeviceMetricsOverride", desktop);

  await page("settings");
  const updateGlass = ".settings-update .workspace-glisse-surface";
  await exist(updateGlass);
  assert.ok(await glassTextContrast("#update-status", updateGlass) >= 4.5);
  assert.deepEqual(await glassStyles(".sync-login input"), ["none", "none"]);
  await click('[data-action="export"]');
  const backup = await until(async () => (await readdir(temp)).find(name => name.endsWith(".json") && name.startsWith("xingce")), "下载学习备份");
  const raw = await readFile(join(temp, basename(backup)), "utf8");
  const original = JSON.parse(raw);
  assert.equal(original.attempts.length, 23);
  async function importFixture(payload) {
    await js(`(() => {const transfer = new DataTransfer(); transfer.items.add(new File([${JSON.stringify(payload)}], "test.json"));
      const input = document.querySelector("#import-file"); input.files = transfer.files; input.dispatchEvent(new Event("change", {bubbles:true}));})()`);
  }
  await importFixture(raw);
  await until(async () => (await contents("#backup-result"))?.includes(`新增 0 条，跳过 ${original.attempts.length} 条`), "重复备份导入");

  const calcSample = original.attempts.find(entry => entry.run?.mode === "calc");
  const practicalSample = original.attempts.find(entry => entry.run?.mode === "practical");
  const fixtureTime = Date.now() - 100000;
  const fixture = (sample, id, label, amount, hits, wrong, started) =>
    Array.from({ length: amount }, (_, i) => ({ ...sample, id: `${id}-${i}`, selected: i < hits ? sample.question.answer : wrong,
      elapsed: 1600, at: started, run: { ...sample.run, id, label, amount, started, position: i + 1 } }));
  const extra = [
    ...fixture(calcSample, "test-calc-match", "两位数加减", 10, 1, "9999", fixtureTime),
    ...Array.from({ length: 11 }, (_, index) =>
      fixture(calcSample, `test-calc-other-${index}`, "三位数加法", 1, 1, "9999", fixtureTime - index)).flat(),
    ...fixture(practicalSample, "test-practical-base", "基期量", 5, 2,
      practicalSample.question.options.find(value => value !== practicalSample.question.answer), fixtureTime),
  ];
  await importFixture(JSON.stringify({ ...original, attempts: extra }));
  await until(async () => (await contents("#backup-result"))?.includes("新增 26 条"), "导入隔离测试数据");
  await page("history/calc");
  await exist('.history-row');
  assert.equal(await js('document.querySelectorAll(".history-row").length'), 10);
  await click('[data-m="next-history"]');
  assert.equal(await js('document.querySelectorAll(".history-row").length'), 3);
  const inspected = await js('document.querySelector(".history-row a").hash');
  await click(".history-row a");
  await until(async () => (await contents("h1")) === "练习详情", "第二页详情");
  await click(".back-link");
  await exist('.history-row');
  await until(() => js(`document.activeElement.hash === ${JSON.stringify(inspected)}`), "返回记录后焦点回到详情入口");
  assert.equal(await js('document.querySelectorAll(".history-row").length'), 3);
  await change("[data-history-filter]", "两位数加减");
  assert.equal(await js('document.querySelectorAll(".history-row").length'), 2);
  assert.match(await contents(".history-summary"), /50%/);
  await click(".history-row a");
  await until(async () => (await contents("h1")) === "练习详情", "基础筛选详情");
  await click(".back-link");
  assert.equal(await js('document.querySelector("[data-history-filter]").value'), "两位数加减");
  await change("[data-history-filter]", "凑整百练习");
  assert.match(await contents(".empty"), /暂无数据/);
  assert.equal(await js('document.querySelectorAll(".history-row").length'), 0);
  assert.match(await contents(".history-summary"), /—/);
  await click('[data-m="reset-history-filter"]');
  assert.equal(await js('document.querySelector("[data-history-filter]").value'), "");
  assert.equal(await js('document.querySelectorAll(".history-row").length'), 10);
  await page("history/practical");
  await exist(".history-summary");
  const allSummary = await contents(".history-summary .summary-list");
  assert.match(allSummary, /累计题数10[\s\S]*答对3/);
  await change("[data-history-filter]", "随机");
  assert.equal(await js('document.querySelectorAll(".history-row").length'), 1);
  assert.match(await contents(".history-row"), /1 \/ 5 题/);
  assert.match(await contents(".history-chart"), /20%/);
  assert.equal(await contents(".history-summary .summary-list"), allSummary);
  assert.equal(await contents(".history-summary .training-note"), "累计数据包含全部题型。");
  await click(".history-row a");
  await until(async () => (await contents("h1")) === "练习详情", "实战筛选详情");
  await click(".back-link");
  assert.equal(await js('document.querySelector("[data-history-filter]").value'), "随机");
  await change("[data-history-filter]", "拉动增长");
  assert.match(await contents(".empty"), /暂无数据/);
  assert.equal(await contents(".history-summary .summary-list"), allSummary);
  await change("[data-history-filter]", "");
  assert.equal(await js('document.querySelectorAll(".history-row").length'), 2);
  console.log("通过 · 基础历史筛选 2 条/50%、10 条分页与空结果，实战随机 1/5/20% 与拉动增长空结果，详情返回，累计文字保留");
  await call("Emulation.setDeviceMetricsOverride", tabletPortrait);
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await page("home");
  await until(async () => (await contents("h1")) === "学习工作台", "中等宽度首页");
  assert.equal(await js("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()"), "#f5f5f7");
  assert.equal(await js('getComputedStyle(document.querySelector(".sidebar")).position'), "sticky");
  assert.equal(await js('getComputedStyle(document.querySelector(".nav")).display'), "flex");
  assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
  const modules = await box(".home-modules");
  const overview = await box(".home-overview");
  const hero = await box(".hero");
  assert.ok(Math.abs(hero.y - overview.y) < 1);
  assert.ok(modules.y >= hero.y + hero.height);
  assert.ok(Math.abs(modules.x - hero.x) < 1 && Math.abs(modules.width - hero.width) < 1);
  assert.ok(modules.x + modules.width < overview.x);
  await exist(".home-overview .activity");
  const chartColors = () => js(`(() => {
    const [icon, ...rest] = document.querySelectorAll("#view .metric-icon, #view .panel-symbol");
    const color = getComputedStyle(icon).color;
    return [rest.every(item => getComputedStyle(item).color === color),
      [...document.querySelectorAll("#view .activity-track > span")].every(bar => getComputedStyle(bar).backgroundColor === color)];
  })()`);
  assert.deepEqual(await chartColors(), [true, true], "首页统计图标和答题量使用同一种蓝色");
  if (process.env.XINGCE_LIGHT_SCREENSHOT) {
    await wait(200);
    const snap = await call("Page.captureScreenshot", { format: "png" });
    await writeFile(process.env.XINGCE_LIGHT_SCREENSHOT, Buffer.from(snap.data, "base64"));
  }
  for (const size of [desktop, tabletPortrait, smallPhone]) {
    await call("Emulation.setDeviceMetricsOverride", size);
    const narrow = size === smallPhone;
    const metricDividers = await js(`[...document.querySelectorAll(".home-overview .metric")].map(el => {
      const style = getComputedStyle(el);
      return [style.borderBlockStartWidth, style.borderInlineStartWidth, style.borderRadius];
    })`);
    assert.deepEqual(metricDividers, [["0px", "0px", "0px"],
      ...Array(2).fill(narrow ? ["0px", "1px", "0px"] : ["1px", "0px", "0px"])]);
    if (size === smallPhone) {
      const overview = await box(".home-overview");
      const last = await box(".home-modules > :last-child");
      assert.ok(overview.y > last.y + last.height, "手机首页纵向排列");
      const bottomEdges = await js(`[...document.querySelectorAll(".home-overview .metric dd")]
        .map(value => value.getBoundingClientRect().bottom)`);
      assert.ok(Math.max(...bottomEdges) - Math.min(...bottomEdges) < 1, "窄屏指标数值对齐");
    } else {
      await homeColumnsAligned();
    }
    const positions = await js(`[...document.querySelectorAll(".home-overview .activity-track")]
      .map(bar => bar.getBoundingClientRect().bottom)`);
    assert.equal(positions.length, 7);
    assert.ok(Math.max(...positions) - Math.min(...positions) < 1, "隐藏部分日期后七天柱状图保持同一基线");
  }
  await call("Emulation.setDeviceMetricsOverride", tabletPortrait);
  await page("settings");
  await alignedRows(".settings-grid > .settings-panel:not(.cloud-panel)", 2);
  await until(async () => (await contents("#settings-offline-status")) === "离线可用", "设置中直接显示离线状态");
  assert.equal(await js('document.querySelector(".install-help").open'), false);
  assert.equal(await contents('[aria-labelledby="backup-title"] > p:first-of-type'), "导入时会合并记录，跳过重复项。");
  assert.equal(await js(`document.querySelectorAll('[aria-labelledby="backup-title"] .settings-actions button').length`), 2);
  await click(".install-help summary");
  assert.ok((await box(".install-steps")).height > 0);
  assert.equal(await contents("#settings-offline-status"), "离线可用");
  await click(".install-help summary");
  assert.equal(await fontSize("#hand-title"), await fontSize("#version-title"));
  assert.equal(await fontSize(".sync-login label > span"), await fontSize(".settings-actions .secondary"));
  const email = await box('[data-sync-form="password"] [name="email"]');
  const password = await box('[data-sync-form="password"] [name="password"]');
  const login = await box('[data-sync-form="password"] button');
  assert.ok(email.x < password.x && password.x < login.x);
  assert.ok(Math.abs(email.y - password.y) < 1 && Math.abs(email.y - login.y) < 1);
  await call("Emulation.setDeviceMetricsOverride", desktop);
  await alignedRows(".settings-grid > .settings-panel:not(.cloud-panel)", 2);
  await page("stats");
  await alignedRows(".stats-grid > .stats-panel:not(.plan-stats)", 1);
  await exist(".stats-panel .activity-track");
  const overviewGlass = ".stats-overview .workspace-glisse-surface";
  await exist(overviewGlass);
  for (const scheme of ["dark", "light"]) {
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
    assert.deepEqual(await chartColors(), [true, true], `${scheme} 统计图标和答题量使用同一种蓝色`);
    assert.ok(await glassTextContrast("#stats-sync-status", overviewGlass) >= 4.5, scheme);
  }
  assert.ok(Math.abs((await box(".plan-stats")).width - (await box(".stats-grid")).width) < 1);
  await page("fill");
  await alignedRows(".practice-config-split > .config-panel", 1);
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  await page("settings");
  await exist(".settings-grid");
  await exist(updateGlass);
  assert.ok(await glassTextContrast("#update-status", updateGlass) >= 4.5);
  const first = await box(".settings-grid .settings-panel:first-child");
  const second = await box(".settings-grid .settings-panel:nth-child(2)");
  assert.ok(first.y + first.height < second.y && Math.abs(first.x - second.x) < 1);
  assert.ok((await box('[data-action="answer-hand"]')).width >= 44);
  assert.ok((await box('[data-action="check-update"]')).height >= 44);
  await page("train/toFraction");
  await exist(".conversion-training");
  const readingFont = () => js('parseFloat(getComputedStyle(document.querySelector("#question-title")).fontSize)');
  const standard = await readingFont();
  const nextPosition = await box("#next");
  await page("settings");
  await click('[data-action="reading-size"][data-value="extra"]');
  await call("Page.reload", { ignoreCache: false });
  await exist('[data-action="reading-size"][data-value="extra"][aria-pressed="true"]');
  await page("train/toFraction");
  await exist(".conversion-training");
  assert.ok(Math.abs(await readingFont() / standard - 1.32) < .015);
  assert.deepEqual(await box("#next"), nextPosition);
  assert.equal(await fitsViewport("[data-choice]"), true);
  await page("settings");
  await click('[data-action="reading-size"][data-value="standard"]');
  console.log("通过 · iPad 并排登录表单、首页分区排列、阅读字号放大并跨刷新保留，答题按钮位置固定");
  await page("home");
  await exist(".home-grid");
  await call("Emulation.setDeviceMetricsOverride", { width: 744, height: 1133, deviceScaleFactor: 1, mobile: true });
  assert.equal(await js('getComputedStyle(document.querySelector(".nav")).display'), "flex");
  await call("Emulation.setDeviceMetricsOverride", { width: 1366, height: 1024, deviceScaleFactor: 1, mobile: true });
  await call("Emulation.setTouchEmulationEnabled", { enabled: true });
  assert.equal(await js('matchMedia("(any-pointer: coarse)").matches && getComputedStyle(document.querySelector(".nav")).display === "flex"'), true);
  await call("Emulation.setTouchEmulationEnabled", { enabled: false });
  await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await page("home");
  await until(async () => (await contents("h1")) === "学习工作台", "移动端首页");
  assert.equal(await js("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()"), "#161618");
  assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await call("Page.navigate", { url: url + "index.html#history/practical" });
  await exist(".history-row");
  await click(".history-row a");
  await until(async () => (await contents("h1")) === "练习详情", "离线详情");
  assert.equal(await js('document.querySelectorAll(".review-card").length'), 5);
  await page("calc");
  await click('[data-m="start"]');
  await position("1 / 10");
  assert.deepEqual(errors, []);
  console.log("通过 · 子路径安装清单、备份幂等导入、820px 浅色与 390px 深色布局、断网重开历史与生成新题");

  const mistake = await js(`(async () => {
    const { generateQuestion } = await import("./questions.js");
    const { storeAttempts } = await import("./learning.js");
    const question = { ...generateQuestion("toFraction"), key: "remove-mistake-fixture" };
    const entry = { id: "remove-mistake-fixture", question, at: Date.now(), elapsed: 1000,
      selected: question.options.find(answer => answer !== question.answer) };
    await storeAttempts([entry]);
    return entry;
  })()`);
  const removeMistake = '[data-action="remove-mistake"][data-id="remove-mistake-fixture"]';
  const sourceRun = "来源/原练习";
  const sourceId = "source-mistake-fixture";
  const withSource = { ...mistake, id: sourceId, question: { ...mistake.question, key: sourceId },
    run: { id: sourceRun, mode: "calc", label: "错题来源样本", settings: "快速", amount: 3, position: 2, started: mistake.at } };
  const sourceEntries = [
    { ...withSource, id: "source-other-correct", selected: withSource.question.answer, run: { ...withSource.run, position: 1 } },
    withSource,
    { ...withSource, id: "source-later-correct", selected: withSource.question.answer,
      at: mistake.at + 1, run: { ...withSource.run, position: 3 } },
  ];
  // Make the resolved list scrollable even when earlier random questions leave few resolved mistakes.
  const resolvedEntries = Array.from({ length: 8 }, (_, index) => {
    const id = `source-scroll-${index}`;
    const question = { ...mistake.question, key: id };
    return [
      { ...mistake, id, question, at: mistake.at - 200 },
      { ...mistake, id: `${id}-correct`, question, at: mistake.at - 100, selected: question.answer },
    ];
  }).flat();
  await js(`import("./learning.js").then(model => model.storeAttempts(${JSON.stringify([...sourceEntries, ...resolvedEntries])}))`);
  await page("mistakes");
  await call("Page.reload", { ignoreCache: false });
  await exist(removeMistake);
  assert.equal(await js(`!!${q(removeMistake)}.closest("li").querySelector('a[href^="#detail/"]')`), false);
  await click('[data-filter="resolved"]');
  const sourceLink = `a[href="#detail/${encodeURIComponent(sourceRun)}/${sourceId}"]`;
  assert.equal(await contents(sourceLink), "查看原练习");
  const savedTop = await js(`(() => {
    const link = ${q(sourceLink)};
    window.scrollTo(0, link.closest("li").getBoundingClientRect().top + window.scrollY);
    return window.scrollY;
  })()`);
  assert.ok(savedTop > 0);
  await click(sourceLink);
  await exist(".review-card[data-review-source]");
  assert.match(await contents(".review-card[data-review-source]"), /第 2 题[\s\S]*回答错误/);
  assert.equal(await js('document.activeElement.matches(".review-card[data-review-source]")'), true);
  await until(() => js('document.querySelector("[data-review-source]").getBoundingClientRect().top < innerHeight / 2'),
    "原练习滚动定位到第二题");
  await js("history.back()");
  await exist(sourceLink);
  assert.equal(await js(`document.querySelector('[data-filter="resolved"]').getAttribute("aria-pressed")`), "true");
  await until(() => js(`Math.abs(window.scrollY - ${savedTop}) <= 2`), "返回恢复错题本滚动位置");
  assert.equal(await js(`document.activeElement === ${q(sourceLink)}`), true);
  await click(sourceLink);
  await click('.config-actions a[href="#mistakes"]');
  await exist(sourceLink);
  await click(`[data-action="remove-mistake"][data-id="${sourceId}"]`);
  await click("[data-confirm-mistake]");
  await until(() => js(`!${q(sourceLink)}`), "来源错题移出后入口消失");
  await click('[data-filter="open"]');
  assert.equal(await contents(removeMistake), "移出错题本");
  await click(removeMistake);
  assert.match(await contents("#remove-mistake-title"), /移出错题本/);
  await click("[data-close-mistake]");
  assert.equal(await js(`Boolean(${q(removeMistake)})`), true);
  await click(removeMistake);
  await click("[data-confirm-mistake]");
  await until(() => js(`!${q(removeMistake)}`), "错题移除已保存在本机");
  await call("Page.reload", { ignoreCache: false });
  await exist(".records");
  assert.equal(await js(`Boolean(${q(removeMistake)})`), false);
  assert.equal(await js(`import("./learning.js").then(async model =>
    (await model.readAttempts()).some(entry => entry.id === "remove-mistake-fixture"))`), true);
  await js(`import("./learning.js").then(model => model.storeAttempts([${JSON.stringify({
    ...mistake, id: "remove-mistake-new-miss", at: mistake.at + 1000,
  })}]))`);
  await call("Page.reload", { ignoreCache: false });
  const newMistake = '[data-action="remove-mistake"][data-id="remove-mistake-new-miss"]';
  await exist(newMistake);
  assert.match(await js(`${q(newMistake)}.closest("li").textContent`), /错 1 次/);
  console.log("通过 · 取消删除、离线删除及刷新保留、练习记录完整，再答错重新收录");

  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  const batchFixtures = ["batch-a", "batch-b", "batch-keep"].map((id, index) => ({
    ...mistake, id, at: Date.now() + index, question: { ...mistake.question, key: id },
  }));
  const masteredFixture = {
    ...batchFixtures[2], id: "batch-mastered", at: batchFixtures[2].at + 1, selected: batchFixtures[2].question.answer,
  };
  await js(`import("./learning.js").then(model => model.storeAttempts(${JSON.stringify([...batchFixtures, masteredFixture])}))`);
  await call("Page.reload", { ignoreCache: false });
  await exist('[data-id="batch-a"]');
  const mistakeGlass = ".mistake-filters .workspace-glisse-surface";
  await exist(mistakeGlass);
  const originalScheme = await js('matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"');
  for (const scheme of ["light", "dark"]) {
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
    assert.match((await glassStyles(mistakeGlass))[0], /blur\(18px\)/);
    assert.ok(await lensAlpha(mistakeGlass) < .9);
    assert.deepEqual(await glassStyles(".records > li"), ["none", "none"]);
    assert.equal(await lensAlpha(".records > li"), 1);
    assert.ok(await glassTextContrast(".records > li p", ".records > li") >= 4.5, scheme);
  }
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: originalScheme }] });
  const manageMistakes = '[data-action="manage-mistakes"]';
  const selectAllMistakes = '[data-action="mistake-select-all"]';
  const deleteSelected = '[data-action="remove-selected-mistakes"]';
  const pickMistake = id => `[data-mistake-select][value="${id}"]`;
  await click(manageMistakes);
  assert.equal(await js(`${q(deleteSelected)}.disabled`), true);
  assert.equal(await fitsViewport(deleteSelected), true);
  assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
  await click(selectAllMistakes);
  assert.equal(await js('[...document.querySelectorAll("[data-mistake-select]")].every(field => field.checked)'), true);
  assert.equal(await js(`Boolean(${q(pickMistake("batch-keep"))})`), false);
  await click(selectAllMistakes);
  assert.equal(await js(`${q(deleteSelected)}.disabled`), true);
  await click(pickMistake("batch-a"));
  await click('[data-filter="resolved"]');
  await exist(mistakeGlass);
  assert.equal(await js(`${q(pickMistake("batch-keep"))}.checked`), false);
  assert.equal(await js(`${q(deleteSelected)}.disabled`), true);
  await click('[data-filter="open"]');
  await click(pickMistake("batch-a"));
  await click(pickMistake("batch-b"));
  assert.equal(await contents(".mistake-selected"), "已选 2 道");
  assert.equal(await contents(deleteSelected), "移出错题本");
  await click(deleteSelected);
  assert.match(await contents("dialog[open] h2"), /2 道题移出错题本/);
  await click("[data-close-mistake]");
  assert.equal(await contents(".mistake-selected"), "已选 2 道");
  await click(deleteSelected);
  await click("[data-confirm-mistake]");
  await until(() => js('!document.querySelector("dialog[open]")'), "批量移除保存完成");
  await call("Page.reload", { ignoreCache: false });
  await exist(".records");
  assert.equal(await js(`Boolean(document.querySelector('[data-id="batch-a"], [data-id="batch-b"]'))`), false);
  await click('[data-filter="resolved"]');
  await exist('[data-id="batch-keep"]');
  assert.equal(await js(`import("./learning.js").then(async ({readAttempts}) =>
    (await readAttempts()).filter(entry => entry.id.startsWith("batch-")).length)`), 4);
  await click('[data-filter="open"]');
  await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  console.log("通过 · 小屏批量管理、全选当前列表、切换筛选清空选择、离线确认删除两题且原作答仍保留");


  const planAction = action => `[data-plan-action="${action}"]`;
  await page("home");
  await click('a[href="#daily"]');
  await exist(".plan-focus");
  assert.equal(await js('document.querySelectorAll(\'[data-mode="daily"] [name="minutes"]\').length'), 3);
  assert.match(await contents('[data-mode="daily"] label:has([name="minutes"][value="5"])'), /8 题.*约 5 分钟/);
  await change('[data-mode="daily"] [name="minutes"]', "5");
  await call("Page.reload", { ignoreCache: false });
  await exist('[data-mode="daily"] [name="minutes"][value="5"]:checked');
  await click("[data-plan-form] button[type=submit]");
  await exist(".plan-training");
  assert.match(await contents(".training-title span"), /1\/8/);
  await click(planAction("select"));
  await exist(planAction("undo"));
  assert.match(await contents(".training-title span"), /已答 0/);
  await click(planAction("undo"));
  await wait(1600);
  assert.match(await contents(".training-title span"), /1\/8.*已答 0/);
  await click(planAction("select"));
  await position("第 2/8");
  await click(".plan-training a.tool-button");
  await js(`(() => {
    const key = Object.keys(localStorage).find(name => name.startsWith("xingce:plan-draft:"));
    const current = JSON.parse(localStorage.getItem(key));
    localStorage.removeItem(key);
    sessionStorage.setItem(key, JSON.stringify({ version: 1, round: current.drafts.daily }));
  })()`);
  await call("Page.reload", { ignoreCache: false });
  await click('[href="#plan-run/daily"]');
  await exist(".plan-training");
  assert.match(await contents(".training-title span"), /2\/8/);
  await click(".training-toolbar " + planAction("finish"));
  await click(planAction("submit"));
  await exist(".plan-results");
  assert.match(await contents(".plan-results"), /未作答7/);
  await page("daily");
  await exist(".plan-history a");
  assert.match(await contents(".plan-focus"), /今天已完成 1 组/);
  await change('[data-mode="daily"] [name="minutes"]', "10");

  await page("home");
  await click('a[href="#mixed"]');
  await click("[data-plan-form] button[type=submit]");
  await exist("#plan-clock");
  assert.equal(await clockBlendsWithSurface("#plan-clock"), true);
  await exist(`.plan-training ${trainingGlass}`);
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  assert.equal(await fitsViewport(planAction("finish")), true);
  assert.equal(await js(`${q(planAction("finish"))}.closest(".training-toolbar") !== null`), true);
  const utilityRow = await box(".plan-actions");
  for (const utility of ["skip", "mark", "sheet"]) {
    const button = await box(planAction(utility));
    assert.equal(button.y, utilityRow.y);
    assert.ok(button.width >= 44 && button.height >= 44);
  }
  await click(planAction("mark"));
  await click(planAction("skip"));
  assert.match(await contents(".training-title span"), /2\/8/);
  const wrongChoice = await js(`(() => {
    const key = Object.keys(localStorage).find(name => name.startsWith("xingce:plan-draft:"));
    const { mixed } = JSON.parse(localStorage.getItem(key)).drafts;
    const question = mixed.questions[1];
    return question.options.findIndex(choice => choice !== question.answer);
  })()`);
  await click(planAction("select") + `[data-value="${wrongChoice}"]`);
  await exist("#plan-answer");
  await click(planAction("digit") + '[data-value="1"]');
  assert.equal(await fitsViewport(planAction("save")), true);
  for (const screen of [reducedPhone, reducedLandscape]) {
    await call("Emulation.setDeviceMetricsOverride", screen);
    for (const action of ["finish", "skip", "mark", "sheet", "save"]) {
      assert.equal(await fitsViewport(planAction(action)), true, `限时计算 ${action} 可直接操作`);
    }
    assert.equal(await pageFits(), true);
  }
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  await call("Page.reload", { ignoreCache: false });
  await exist("#plan-answer");
  assert.equal(await js('document.querySelector("#plan-answer").value'), "1");
  await page("home");
  await exist('.resume-card[href="#plan-run/mixed"]');
  assert.match(await contents('.resume-card[href="#plan-run/mixed"]'), /1\/8 题/);
  await click(planAction("daily-start"));
  await click(planAction("select"));
  await position("第 2/16");
  await page("home");
  await exist('.resume-card[href="#plan-run/daily"]');
  assert.match(await contents('.resume-card[href="#plan-run/daily"]'), /1\/16 题/);
  await click(planAction("daily-start"));
  await exist("dialog[open]");
  await click('dialog [data-plan-action="close"]');
  await click('.resume-card[href="#plan-run/mixed"]');
  await exist("#plan-answer");
  assert.equal(await js('document.querySelector("#plan-answer").value'), "1");
  await click(planAction("mark"));
  const planConfirm = await box(".plan-primary");
  assert.ok(planConfirm.y >= smallPhone.height * .55);
  const correctNumeric = await js(`(() => {
    const key = Object.keys(localStorage).find(name => name.startsWith("xingce:plan-draft:"));
    return JSON.parse(localStorage.getItem(key)).drafts.mixed.questions[2].answer;
  })()`);
  await js(`(() => {
    const input = document.querySelector("#plan-answer");
    input.value = ${JSON.stringify(correctNumeric)};
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await click(planAction("save"));
  await position("第 4/8");
  await click(planAction("sheet"));
  await click(planAction("jump") + '[data-value="2"]');
  assert.equal(await contents(".plan-primary"), "下一题");
  assert.deepEqual(await box(".plan-primary"), planConfirm);
  await call("Emulation.setDeviceMetricsOverride", tabletPortrait);
  assert.equal(await fitsViewport(".plan-primary"), true);
  assert.ok((await box(".plan-training .round-reading")).x < (await box(".plan-dock")).x);
  await call("Emulation.setDeviceMetricsOverride", desktop);
  assert.equal(await fitsViewport(planAction("finish")), true);
  await click(planAction("sheet"));
  assert.match(await contents(".plan-sheet"), /已跳过 · 标记/);
  await click(planAction("jump") + '[data-value="0"]');
  assert.match(await contents(".training-title span"), /1\/8/);
  await js('window.planRealNow = Date.now; Date.now = () => window.planRealNow() + 301000');
  await exist(".plan-results");
  await js("Date.now = window.planRealNow");
  assert.match(await contents(".page-heading"), /到时自动交卷/);
  assert.deepEqual(await js('[...document.querySelectorAll(".plan-results dd")].map(el => Number(el.textContent))'), [1, 1, 1, 5]);
  assert.equal(await contents(".plan-summary-accuracy strong"), "50%");
  assert.deepEqual(await js('[...document.querySelectorAll(".plan-distribution span")].map(el => Number(el.style.getPropertyValue("--share")))'), [1, 1, 1, 5]);
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  assert.ok(Math.abs((await box('[data-plan-review="filter"]')).y - (await box('[data-plan-review="order"]')).y) < 1);
  await js('document.documentElement.style.fontSize = "200%"');
  assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true, "成绩及复盘放大后可查看");
  await js('document.documentElement.style.removeProperty("font-size")');
  if (process.env.XINGCE_RESULT_SCREENSHOT) {
    const snap = await call("Page.captureScreenshot", { format: "png" });
    await writeFile(process.env.XINGCE_RESULT_SCREENSHOT, Buffer.from(snap.data, "base64"));
  }
  await call("Emulation.setDeviceMetricsOverride", desktop);
  const displayedReview = () => js('[...document.querySelectorAll(".plan-review li:not([hidden])")].map(el => el.dataset.outcome)');
  await change('[data-plan-review="filter"]', "wrong");
  assert.deepEqual(await displayedReview(), ["wrong"]);
  await change('[data-plan-review="filter"]', "skipped");
  assert.deepEqual(await displayedReview(), ["skipped"]);
  await change('[data-plan-review="filter"]', "unanswered");
  assert.deepEqual(await displayedReview(), Array(5).fill("unanswered"));
  await change('[data-plan-review="filter"]', "marked");
  assert.deepEqual(await displayedReview(), ["skipped", "correct"]);
  await change('[data-plan-review="filter"]', "");
  await change('[data-plan-review="order"]', "elapsed");
  const elapsedOrder = await js('[...document.querySelectorAll(".plan-review li")].map(el => Number(el.dataset.elapsed))');
  assert.deepEqual(elapsedOrder, [...elapsedOrder].sort((a, b) => b - a));
  await change('[data-plan-review="order"]', "position");
  await click(".plan-review details:nth-of-type(1) summary");
  assert.match(await contents(".plan-review details[open]"), /正确答案/);
  const rangeItem = '.plan-review li:has(.answer-range)';
  await click(`${rangeItem} summary`);
  assert.match(await contents(`${rangeItem} details[open] .answer-range`), /可接受范围[\s\S]*至/);
  await call("Page.reload", { ignoreCache: false });
  await exist(".plan-results");

  const mixedResult = await js("location.hash");
  const runEntries = () => js(`import("./learning.js").then(async model =>
    (await model.readAttempts()).filter(entry => entry.run?.id === location.hash.split("/")[1])
      .sort((a, b) => a.run.position - b.run.position))`);
  const originalRun = await runEntries();
  const timedWrong = originalRun.find(entry => entry.selected !== null && entry.selected !== entry.question.answer);
  assert.ok(timedWrong);
  await page("mistakes");
  await click(`a[href="${mixedResult}/${encodeURIComponent(timedWrong.id)}"]`);
  await exist(".plan-review [data-review-source] details[open]");
  assert.equal(await contents(".plan-review [data-review-source] .plan-review-number"), String(timedWrong.run.position));
  await click('.page-heading a[href="#mistakes"]');
  await exist(`a[href="${mixedResult}/${encodeURIComponent(timedWrong.id)}"]`);
  await page(mixedResult.slice(1));
  const keyFor = index => originalRun[index].question.key;
  const queueState = () => js(`JSON.parse(localStorage.getItem(Object.keys(localStorage)
    .find(key => key.startsWith("xingce:review-queue:")))).round`);
  const queueButton = kind => `[data-review-kind="${kind}"]`;
  const replaceQueue = '[data-m="replace-review"]';
  for (const [kind, keys] of [
    ["wrong", [keyFor(1)]], ["skipped", [keyFor(0)]],
    ["marked", [keyFor(0), keyFor(2)]], ["all", [keyFor(0), keyFor(1), keyFor(2)]],
  ]) {
    await click(queueButton(kind));
    if (kind !== "wrong") await click(replaceQueue);
    await position(`1 / ${keys.length}`);
    assert.deepEqual((await queueState()).config.questions.map(question => question.key), keys);
    if (kind !== "all") {
      await click(".training-toolbar a");
      await exist(".plan-results");
      assert.equal(await js("location.hash"), mixedResult);
    }
  }

  const submitReview = async correct => {
    const state = await queueState();
    const question = state.config.questions[state.index];
    if (question.input === "numeric") {
      await change(".numeric-answer", correct ? question.answer : "-12345");
      await click('[data-m="numeric-submit"]');
    } else {
      const index = question.options.findIndex(value => (value === question.answer) === correct);
      await click(`[data-m="choice"][data-value="${index}"]`);
    }
    await until(async () => (await queueState()).entries.length === state.index + 1, "复练答题确认");
  };
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  await submitReview(true);
  await position("2 / 3");
  await submitReview(false);
  assert.match(await contents(".feedback"), /答错了/);
  assert.equal(await fitsViewport('[data-m="next"]'), true);
  await click('[data-m="next"]');
  await position("3 / 3");
  await change(".numeric-answer", "123");
  await page("home");
  await exist('.resume-card[href="#review-queue"]');
  await call("Page.reload", { ignoreCache: false });
  await click('.resume-card[href="#review-queue"]');
  await position("3 / 3");
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "123");
  await submitReview(true);
  await click('[data-m="next"]');
  await until(async () => (await contents("h1")) === "复练结果", "合并复练结果");
  assert.match(await contents(".summary-list"), /本次答对2 \/ 3[\s\S]*仍需复练1 题/);
  await call("Page.reload", { ignoreCache: false });
  await exist('[data-m="retry-review"]');
  await click('[data-m="retry-review"]');
  await position("1 / 1");
  assert.equal((await queueState()).config.questions[0].key, keyFor(1));
  await submitReview(true);
  await click('[data-m="next"]');
  await until(async () => (await contents("h1")) === "复练结果", "错题二次复练结果");
  await click(`a[href="${mixedResult}"].primary`);
  await exist(".plan-results");
  assert.deepEqual(await runEntries(), originalRun);
  await call("Emulation.setDeviceMetricsOverride", desktop);

  await page("mistakes");
  await exist('[data-action="review-mistakes"]');
  await click('[data-action="review-mistakes"]');
  await exist(".configured-round");
  assert.ok((await queueState()).config.amount > 1);
  await click(".training-toolbar a");
  await click(manageMistakes);
  await click(pickMistake("remove-mistake-new-miss"));
  await click('[data-action="review-selected-mistakes"]');
  await click(replaceQueue);
  await position("1 / 1");
  assert.equal((await queueState()).config.questions[0].key, "remove-mistake-fixture");
  await submitReview(true);
  await click('[data-m="next"]');
  await until(async () => (await contents("h1")) === "复练结果", "所选错题复练结果");
  await click('a[href="#mistakes"].primary');
  await click('[data-filter="resolved"]');
  await exist('[data-id="remove-mistake-new-miss"]');
  console.log("通过 · 断网从结果直接开练错题、跳过和标记队列，合并去重、暂停刷新、补练剩余错题和错题本掌握状态");

  await page("mixed");
  await click("[data-plan-form] button[type=submit]");
  await exist("#plan-clock");
  await page("home");
  await click('.resume-card[href="#plan-run/daily"]');
  await exist(".plan-training");
  assert.match(await contents(".training-title span"), /2\/16/);
  await js('window.planRealNow = Date.now; Date.now = () => window.planRealNow() + 301000');
  await until(() => js(`import("./learning.js").then(async model =>
    (await model.readAttempts()).filter(entry => entry.run?.mode === "mixed").length === 16)`), "后台限时组自动交卷");
  await js("Date.now = window.planRealNow");
  assert.equal(await js("location.hash"), "#plan-run/daily");
  await page("stats");
  await exist(".plan-stats");
  assert.match(await contents(".plan-stats"), /正确率[\s\S]*平均用时/);
  console.log("通过 · 继续与今日训练独立，草稿共存，按钮位置固定，前台与后台自动交卷，按结果筛选和按耗时排序");

  // Replay loads the recorded layout and question count independently of current preferences.
  await page("fill");
  if (await js('!document.querySelector(".practice-more")?.open')) await click(".practice-more summary");
  await change('[name="customAmount"]', 4);
  await page("history/fill");
  await click(".history-row a");
  await exist('[data-m="repeat-result"]');
  const oldQuestions = await js(`import("./learning.js").then(async model => {
    const id = location.hash.split("/")[1];
    return (await model.readAttempts()).filter(item => item.run?.id === id).map(item => item.question.key).sort();
  })`);
  assert.equal(oldQuestions.length, 3);
  await click('[data-m="repeat-result"]');
  await click('dialog [data-m="confirm-new"]');
  await position("1 / 3");
  const roundState = () => js(`JSON.parse(localStorage.getItem(Object.keys(localStorage)
    .find(key => key.startsWith("xingce:round-draft:")))).round`);
  let savedRound = await roundState();
  assert.equal(savedRound.config.pace, "manual");
  assert.notDeepEqual(savedRound.config.questions.map(item => item.key).sort(), oldQuestions);
  await page("fill");
  if (await js('!document.querySelector(".practice-more")?.open')) await click(".practice-more summary");
  await change('[name="customAmount"]', 15);
  await click('[data-m="save-preset"]');
  await change('[name="customAmount"]', 4);
  await page("home");
  await click('[data-preset-start]');
  await click('dialog [data-m="close"]');
  await click('a[href="#presets"]');
  await call("Page.reload", { ignoreCache: false });
  await exist(".preset-library");
  assert.match(await contents(".preset-library"), /资料分析填空题.*15 题/);
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await click("[data-preset-start]");
  await click('dialog [data-m="close"]');
  assert.equal((await roundState()).id, savedRound.id);
  await click("[data-preset-start]");
  await click('dialog [data-m="confirm-new"]');
  await position("1 / 15");
  savedRound = await roundState();
  assert.equal(savedRound.config.selected, "annual");
  assert.equal(savedRound.config.pace, "manual");
  await page("presets");
  await click("[data-preset-remove]");
  await until(async () => (await contents("h2")) === "还没有预设", "删除后预设为空");
  assert.equal((await roundState()).id, savedRound.id);
  console.log("通过 · 分层设置、撤销不计成绩、历史按原配置生成新题、离线启动预设及取消替换保留草稿");

  await call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const fixtureLabel = "批量管理测试题型";
  const batchRun = (mode, group, amount) => fixture(
    { ...practicalSample, run: { ...practicalSample.run, mode } }, `history-batch-${mode}-${group}`,
    fixtureLabel, amount, amount, "", fixtureTime + group
  );
  const batch = [
    ...Array.from({ length: 11 }, (_, group) => batchRun("calc", group, group === 10 ? 2 : 1)).flat(),
    ...["fill", "practical", "reasoning"].flatMap(mode => batchRun(mode, 1, 2)),
  ];
  await page("settings");
  await importFixture(JSON.stringify({ ...original, attempts: batch }));
  await until(async () => (await contents("#backup-result"))?.includes("新增 18 条"), "导入批量管理测试题组");
  const readBatchIds = () => js('import("./learning.js").then(async api => (await api.readAttempts()).map(entry => entry.id).filter(id => id.startsWith("history-batch-")))');
  const selectRun = (mode, group) => click(`[data-history-select][value="history-batch-${mode}-${group}"]`);
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  for (const mode of ["calc", "fill", "practical", "reasoning"]) {
    await page(`history/${mode}`);
    await exist("[data-history-filter]");
    await change("[data-history-filter]", fixtureLabel);
    await click('[data-m="manage-history"]');
    if (mode === "calc") {
      await selectRun(mode, 10);
      await change("[data-history-filter]", "凑整百练习");
      await exist(".empty");
      await change("[data-history-filter]", fixtureLabel);
      assert.equal(await contents("#history-selected"), "已选 0 组");
      await selectRun(mode, 10);
      await click('[data-m="next-history"]');
      await click('[data-m="history-select-page"]');
      assert.equal(await contents("#history-selected"), "已选 2 组");
    } else await selectRun(mode, 1);
    await click('[data-m="delete-selected-history"]');
    const groups = mode === "calc" ? 2 : 1;
    assert.equal(await contents("dialog[open] h2"), `删除 ${groups} 组练习？`);
    assert.match(await contents(".history-deletion-impact"), mode === "calc" ? /3 条作答/ : /2 条作答/);
    assert.match(await contents(".history-impact-values"), /累计答题.*→.*正确率.*→.*平均用时.*→.*待复习错题.*→.*已掌握错题.*→/s);
    assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
    await click('dialog [data-m="close"]');
    assert.equal(await contents("#history-selected"), `已选 ${groups} 组`);
    const before = (await readBatchIds()).length;
    await click('[data-m="delete-selected-history"]');
    await click('[data-m="confirm-delete-history"]');
    await until(async () => (await readBatchIds()).length === before - (mode === "calc" ? 3 : 2), `只删除选中的 ${mode} 作答`);
    await until(() => js('!document.querySelector("dialog[open]")'), "删除完成后关闭确认窗口");
  }
  assert.deepEqual((await readBatchIds()).sort(), Array.from({ length: 9 }, (_, i) => `history-batch-calc-${i + 1}-0`));
  await call("Emulation.setDeviceMetricsOverride", desktop);
  console.log("通过 · 四类练习历史批量管理、跨页选择、切换筛选清空选择、取消删除、手机宽度及逐组删除");

  const upgradeURL = new URL(upgradePrefix, url).href;
  const historyURL = upgradeURL + "#history/practical";
  await call("Page.navigate", { url: upgradeURL + "#settings" });
  const upgradeVersion = async () => js('document.querySelector(\'meta[name="app-version"]\')?.content');
  await until(async () => await upgradeVersion() === "v3" && await js("Boolean(navigator.serviceWorker.controller)"), "旧 worker");
  await exist("#import-file");
  const existing = original.attempts.filter(item => item.run?.mode === "practical");
  await importFixture(JSON.stringify({ ...original, attempts: existing }));
  await until(async () => (await contents("#backup-result"))?.includes("新增 5 条"), "旧版保存历史");
  await page("practical");
  await exist('[name="difficulty"]');
  await change('[name="difficulty"]', "hard");
  await change('[name="amount"]', "5");
  const preferencesKey = `xingce:preferences:${upgradePrefix}`;
  const preferences = () => js(`localStorage.getItem(${JSON.stringify(preferencesKey)})`);
  const storedPreferences = await preferences();
  const records = () => js('import("./learning.js").then(module => module.readAttempts())');
  const storedRecords = await records();
  assert.equal(storedRecords.length, 5);
  await js('caches.open("other-local-app")');
  await page("history/practical");
  await exist(".history-row");
  assert.equal(await js('Boolean(document.querySelector("[data-history-filter]"))'), false);

  const keeper = await call("Target.createTarget", { url: historyURL, background: true });
  release = "v4";
  await call("Page.reload", { ignoreCache: false });
  await until(() => js('navigator.serviceWorker.getRegistration().then(r => Boolean(r?.waiting))'), "复现旧更新停在 waiting");
  assert.equal(await upgradeVersion(), "v3");
  assert.equal(await js('Boolean(document.querySelector("[data-history-filter]"))'), false);

  release = currentVersion;
  await call("Page.reload", { ignoreCache: false });
  await until(() => js(`caches.keys().then(keys => keys.includes(${JSON.stringify(`xingce-assistant:${upgradeURL}:${currentVersion}`)})
    && !keys.includes(${JSON.stringify(`xingce-assistant:${upgradeURL}:v3`)}))`), "新 worker 接管并替换旧资源缓存");
  await call("Page.reload", { ignoreCache: false });
  await exist("[data-history-filter]");
  await exist(".history-row");
  assert.equal(await upgradeVersion(), currentVersion);
  assert.equal(await js("location.href"), historyURL);
  assert.deepEqual(await records(), storedRecords);
  assert.equal(await preferences(), storedPreferences);
  assert.equal(await js('caches.has("other-local-app")'), true);
  await call("Target.closeTarget", { targetId: keeper.targetId });

  await page("settings");
  await exist('[data-action="check-update"]');
  assert.equal(await contents("#app-version"), currentVersion);
  await click('[data-action="check-update"]');
  await until(async () => (await contents("#update-status")).includes("已是最新版本"), "手动检查当前已是最新版");
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await until(() => js("!navigator.onLine"), "浏览器进入离线");
  await click('[data-action="check-update"]');
  await until(async () => (await contents("#update-status")).includes("当前离线"), "离线时提示检查状态");
  await call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await until(() => js("navigator.onLine"), "浏览器恢复在线");
  const mainIcon = "assets/icon-512.png";
  const missingIcon = "assets/apple-touch-icon.png";
  const countRequest = relative => upgradeRequests.get(relative) ?? 0;
  const [mainRequests, missingRequests, styleRequests] = [mainIcon, missingIcon, "styles.css"].map(countRequest);
  const activeCache = `xingce-assistant:${upgradeURL}:${currentVersion}`;
  assert.equal(await js(`caches.open(${JSON.stringify(activeCache)}).then(cache =>
    cache.delete(${JSON.stringify(new URL(missingIcon + "?v=63", upgradeURL).href)}))`), true);
  release = nextVersion;
  await click('[data-action="check-update"]');
  await until(async () => (await contents("#update-status")).includes(`新版 ${nextVersion} 已准备好`), "手动检查发现新版");
  assert.equal(countRequest(mainIcon), mainRequests, "版本未变的安装图标直接复用");
  assert.equal(countRequest(missingIcon), missingRequests + 1, "旧离线包缺失的安装图标会补下载");
  assert.ok(countRequest("styles.css") > styleRequests, "新版样式从服务器读取");
  await exist("#update-notice:not([hidden])");
  assert.equal(await upgradeVersion(), currentVersion);
  await click("#update-notice button");
  await until(async () => await upgradeVersion() === nextVersion, "使用更新提示刷新");
  await exist("#app-version");
  assert.equal(await contents("#app-version"), nextVersion);
  assert.equal(await js("location.hash"), "#settings");
  await page("history/practical");
  await exist("[data-history-filter]");
  await exist(".history-row");
  assert.equal(await js("location.href"), historyURL);
  assert.deepEqual(await records(), storedRecords);
  assert.equal(await preferences(), storedPreferences);
  assert.equal(await js('document.querySelector("#update-notice").hidden'), true);
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await call("Page.reload", { ignoreCache: false });
  await exist("[data-history-filter]");
  await exist(".history-row");
  assert.deepEqual(await records(), storedRecords);
  assert.equal(await preferences(), storedPreferences);
  assert.deepEqual(errors, []);
  console.log("通过 · 普通刷新升级、手动检查最新版及离线状态、发现并刷新新版，历史、偏好及路由保留，离线重开正常");

  await call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await page("fill");
  if (await js('!document.querySelector(".practice-more")?.open')) await click(".practice-more summary");
  await exist('[name="amount"]');
  await change('[name="amount"]', "custom");
  await change('[name="customAmount"]', 1);
  await change('[name="pace"]', "manual");
  const customPreferences = await preferences();
  await click('[data-m="start"]');
  await position("1 / 1");
  await change(".numeric-answer", "-999");

  release = foregroundVersion;
  const returnToForeground = () => js(`(() => {
    const now = Date.now;
    Date.now = () => now() + 31000;
    document.dispatchEvent(new Event("visibilitychange"));
    Date.now = now;
  })()`);
  await returnToForeground();
  await exist("#update-notice:not([hidden])");
  assert.equal(await upgradeVersion(), nextVersion);
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "-999");
  await click('[data-m="numeric-submit"]');
  await click('[data-m="next"]');
  await click('dialog [data-m="finish"]');
  await until(async () => (await contents("h1")) === "本次练习结果", "更新期间完成练习");
  assert.equal(await upgradeVersion(), nextVersion);
  assert.equal((await records()).length, storedRecords.length + 1);
  const recordsAfterPractice = await records();

  await page("home");
  await until(async () => await upgradeVersion() === foregroundVersion, "返回首页自动更新");
  assert.deepEqual(await records(), recordsAfterPractice);
  assert.equal(await preferences(), customPreferences);
  assert.equal(await js('document.querySelector("#update-notice").hidden'), true);

  await page("fill");
  await click('[data-m="start"]');
  await position("1 / 1");
  const pendingQuestion = await contents(".round-reading h1");
  await change(".numeric-answer", "886");
  await page("home");
  await exist('.resume-card[href="#round"]');

  release = idleVersion;
  await exist('[data-action="analysis-drawer"]');
  await click('[data-action="analysis-drawer"]');
  await returnToForeground();
  await exist("#update-notice:not([hidden])");
  assert.equal(await upgradeVersion(), foregroundVersion);
  await js(`import("./local-writes.js").then(({trackLocalWrite}) => {
    trackLocalWrite(new Promise(resolve => { window.finishTestWrite = resolve; }));
  })`);
  await click('#analysis-drawer [data-close-drawer]');
  assert.equal(await upgradeVersion(), foregroundVersion);
  await js("window.finishTestWrite()");
  await until(async () => await upgradeVersion() === idleVersion, "关闭抽屉并等待写入后自动更新");
  assert.deepEqual(await records(), recordsAfterPractice);
  assert.equal(await preferences(), customPreferences);
  await click('.resume-card[href="#round"]');
  await position("1 / 1");
  assert.equal(await contents(".round-reading h1"), pendingQuestion);
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "886");
  await page("calc");
  await click('[data-m="start"]');
  assert.match(await contents("dialog[open]"), /资料分析填空题/);
  await click('[data-m="confirm-new"]');
  await position("1 / 10");
  await page("fill");
  await exist('[data-m="start"]');
  assert.equal(await js(`Boolean(${q('.config-actions a[href="#round"]')})`), false);
  assert.deepEqual(await records(), recordsAfterPractice);
  await page("one-table");
  await exist(".one-table-guided");
  await click('.keypad [data-value="8"]');
  const tableSource = await contents(".table-sources");
  release = `v${Number(idleVersion.slice(1)) + 1}`;
  await page("home");
  await returnToForeground();
  await until(async () => await upgradeVersion() === release, "返回首页后更新一表通算");
  await page("one-table");
  await exist(".one-table-guided");
  assert.equal(await contents(".table-sources"), tableSource);
  assert.equal(await js('document.querySelector(".numeric-answer").value'), "8");
  assert.deepEqual(await records(), recordsAfterPractice);
  assert.equal(await preferences(), customPreferences);
  assert.deepEqual(errors, []);
  console.log("通过 · 回前台检查更新，弹窗及写入受保护，暂停的题组及一表通算输入跨版本更新可恢复");
  }
} finally {
  socket?.close();
  chrome.kill();
  await new Promise(resolve => server.close(resolve));
  await wait(350);
  await rm(temp, { recursive: true, force: true, maxRetries: 3 });
}
