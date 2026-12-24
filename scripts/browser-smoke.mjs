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
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, "http://localhost").pathname;
  const scope = [prefix, upgradePrefix].find(value => pathname.startsWith(value));
  const relative = scope && (pathname.slice(scope.length) || "index.html");
  if (!relative || !/^(?:assets\/)?[\w.-]+$/.test(relative) || !types[extname(relative)]) {
    response.writeHead(404).end();
    return;
  }
  try {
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
    `--user-data-dir=${temp}`, "about:blank"], { stdio: "ignore" });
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
  const responses = new Map();
  let id = 0;
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
      errors.push(message.params.entry.text);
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
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const request = ++id;
      responses.set(request, { resolve, reject });
      socket.send(JSON.stringify({ id: request, method, params }));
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
  const pressKey = async (key, code, windowsVirtualKeyCode) => {
    const info = { key, code, windowsVirtualKeyCode };
    await call("Input.dispatchKeyEvent", { type: "keyDown", ...info });
    await call("Input.dispatchKeyEvent", { type: "keyUp", ...info });
  };
  const change = (selector, value) => js(`(() => {const el = ${q(selector)}; el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', {bubbles:true}));})()`);
  const position = expected => until(async () => (await contents(".training-title span"))?.startsWith(expected), expected);
  const page = async hash => {
    await js(`location.hash = ${JSON.stringify(hash)}`);
    await until(() => js(`location.hash === ${JSON.stringify("#" + hash)}`), hash);
  };
  const desktop = { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false };
  const shortPhone = { width: 375, height: 667, deviceScaleFactor: 1, mobile: true };
  const smallPhone = { width: 320, height: 568, deviceScaleFactor: 1, mobile: true };
  const landscape = { width: 844, height: 390, deviceScaleFactor: 1, mobile: true };
  const fitsViewport = selector => js(`(() => {
    const rect = ${q(selector)}.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight + 1 && window.scrollY === 0;
  })()`);
  const box = selector => js(`(() => {
    const { x, y, width, height } = ${q(selector)}.getBoundingClientRect();
    return { x, y, width, height };
  })()`);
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
  const iconSpecs = [...manifestData.icons, { src: "./assets/apple-touch-icon.png", sizes: "180x180" },
    { src: "./assets/icon-32.png", sizes: "32x32" }];
  const decodedSizes = await js(`Promise.all(${JSON.stringify(iconSpecs.map(item => item.src))}.map(async path => {
    const cached = await caches.match(new URL(path, location.href).href);
    if (!cached) return null;
    const icon = await createImageBitmap(await cached.blob());
    const size = icon.width + "x" + icon.height;
    icon.close();
    return size;
  }))`);
  assert.deepEqual(decodedSizes, iconSpecs.map(item => item.sizes));
  if (process.env.XINGCE_SCREENSHOT) {
    const snap = await call("Page.captureScreenshot", { format: "png" });
    await writeFile(process.env.XINGCE_SCREENSHOT, Buffer.from(snap.data, "base64"));
  }

  if (process.argv.includes("--cognition-only")) {
    await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await checkCognition({ js, call, click, contents, exist, page, until, url });
    assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
    assert.deepEqual(errors, []);
  } else {
  const drawerTrigger = '[data-action="analysis-drawer"]';
  const drawer = '#analysis-drawer[open]';
  const drawerClosed = () => until(() => js('!document.querySelector("#analysis-drawer").open'), "资料分析抽屉关闭");
  await js(`${q(drawerTrigger)}.focus()`);
  await click(drawerTrigger);
  await exist(drawer);
  await call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await call("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await drawerClosed();
  assert.equal(await js(`document.activeElement === ${q(drawerTrigger)}`), true);

  await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await call("Emulation.setTouchEmulationEnabled", { enabled: true });
  await click(drawerTrigger);
  await exist(drawer);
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

  await click('a.topic[href="#calc"]');
  assert.equal(await contents('[data-m="preset"][aria-pressed="true"]'), "两位数加减");
  await click('[data-value="custom"]');
  await click('[data-m="custom-tab"][data-value="power"]');
  assert.match(await contents("dialog[open]"), /平方[\s\S]*立方/);
  await click('[data-m="close"]');
  assert.equal(await contents('[data-m="preset"][aria-pressed="true"]'), "两位数加减");
  await change('[name="layout"]', "reverse");
  await click('[data-m="export-set"]');
  await click('[data-m="download-set"]');
  const questionFile = await until(async () => (await readdir(temp)).find(name => name.endsWith(".txt")), "下载题单");
  assert.equal((await readFile(join(temp, questionFile), "utf8")).split("\n").filter(line => /^\d+\./.test(line)).length, 10);
  await call("Emulation.setDeviceMetricsOverride", shortPhone);
  assert.equal(await fitsViewport('[data-m="start"]'), true);
  await click('[data-m="start"]');
  await position("1 / 10");
  assert.equal(await js('document.querySelector(".round-progress").value'), 1);
  assert.equal(await fitsViewport(".keypad-submit"), true);
  assert.equal(await js("document.documentElement.scrollHeight <= innerHeight + 1"), true);
  assert.ok(await js('document.querySelector(".round-reading").getBoundingClientRect().height < 150'));
  await call("Emulation.setDeviceMetricsOverride", landscape);
  assert.equal(await fitsViewport(".keypad-submit"), true);
  await call("Emulation.setDeviceMetricsOverride", desktop);
  await js('location.hash = "calc"');
  await until(() => js('location.hash === "#round"'), "取消退出确认");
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
    const [a, op, b] = (await contents("h1")).split(" ");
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
      assert.deepEqual(await box(".compact-continue .primary"), confirm);
      await tap('.compact-continue .primary');
      await wait(1600);
      assert.match(await contents(".training-title span"), /^2 \/ 10/);
      assert.equal(await contents(".submitted-answer strong"), "9999");
      assert.equal(await js('document.querySelector(".keypad")'), null);
      assert.equal(await contents('.compact-continue .primary'), "下一题");
      await tap('.compact-continue .primary');
      await position("3 / 10");
      await call("Emulation.setTouchEmulationEnabled", { enabled: false });
      await call("Emulation.setDeviceMetricsOverride", desktop);
    } else {
      await change(".numeric-answer", op === "+" ? Number(a) + Number(b) : Number(a) - Number(b));
      if (index === 1) await pressKey("Enter", "Enter", 13);
      else await click('[data-m="numeric-submit"]');
      assert.match(await contents(".feedback"), /答对了/);
    }
  }
  await exist("dialog[open]");
  assert.match(await contents("dialog"), /练习结果[\s\S]*正确题数9[\s\S]*错误题数1/);
  await click('[data-m="finish"]');
  await until(async () => (await contents("h1")) === "本次练习结果", "计算结果");
  assert.equal(await js('document.querySelectorAll(".review-card").length'), 10);
  await page("history/calc");
  await exist(".history-row");
  assert.match(await contents(".history-summary"), /90%/);
  console.log("通过 · 基础计算键盘编辑与 Enter 提交、答对自动切题、答错停留、结果及历史");

  await page("fill");
  await click('[data-value="comprehensive"]');
  assert.equal(await js('document.querySelector("[name=amount]")'), null);
  await click('[data-m="start"]');
  await exist(".one-table");
  await click('[data-m="table-formula"][data-value="0"]');
  assert.match(await contents("dialog[open]"), /A 现期量 ÷/);
  await click('[data-m="close"]');
  await click('[data-m="table-submit"]');
  assert.match(await contents(".table-score"), /0\/0/);
  await click('[data-m="table-reset"]');
  const source = await js('[...document.querySelectorAll(".fields strong")].map(el => parseFloat(el.textContent))');
  for (const [index, answer] of [[0, (source[0] / (1 + source[2] / 100)).toFixed(2)], [1, "1"]]) {
    await click(`[data-m="table-field"][data-value="${index}"]`);
    await change("dialog .numeric-answer", answer);
    await click('[data-m="field-save"]');
  }
  await click('[data-m="table-submit"]');
  assert.match(await contents(".table-score"), /1\/2/);
  assert.equal(await js('[...document.querySelectorAll(".one-table td")].filter(el => el.textContent === "未作答").length'), 11);
  await click('[data-m="table-mode"][data-value="custom"]');
  for (const [index, value] of [100, 200, 10, 20].entries()) {
    await change(`[data-table-source="${index}"]`, value);
  }
  await click('[data-m="table-submit"]');
  assert.match(await contents(".one-table"), /90\.91[\s\S]*166\.67[\s\S]*16\.47[\s\S]*32\.00/);
  await click('[data-m="table-reset"]');
  await click('[data-m="table-submit"]');
  assert.match(await contents(".form-error"), /四项/);
  await page("fill");
  await click('[data-value="annual"]');
  await change('[name="pace"]', "manual");
  assert.match(await contents('[name="amount"] option:checked'), /默认（5 题）/);
  await change('[name="amount"]', "custom");
  for (const amount of [0, 101, 1.5]) {
    await change('[name="customAmount"]', amount);
    await click('[data-m="start"]');
    assert.match(await contents(".form-error"), /1 至 100 之间的整数/);
    assert.equal(await js("location.hash"), "#fill");
  }
  await change('[name="customAmount"]', 3);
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
    }
    await change(".numeric-answer", "-999");
    await click('[data-m="numeric-submit"]');
    assert.match(await contents(".feedback"), /答错了/);
    await click('[data-m="next"]');
  }
  await click('dialog [data-m="finish"]');
  await until(async () => (await contents("h1")) === "本次练习结果", "填空结果");
  assert.equal(await js('document.querySelectorAll(".review-card .question-chart").length'), 3);
  assert.match(await contents(".review-card"), /基期量[\s\S]*末期量[\s\S]*间隔/);
  await page("history/fill");
  await exist(".history-row");
  assert.match(await contents(".history-row"), /答对 0 \/ 3 题/);
  console.log("通过 · 一表通练习、填空自定义题量校验与刷新保留、自定义 3 题的进度、结算和历史");

  await page("practical");
  await change('[name="amount"]', "5");
  await click('[data-m="start"]');
  await position("1 / 5");
  assert.equal(await fitsViewport('[data-m="choice"][data-value="3"]'), true);
  await click('[data-m="tools"]');
  await click('[data-m="formula"]');
  await exist("dialog[open]");
  await click('[data-m="close"]');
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
    if (i === 1) await pressKey(String(correct + 1), `Digit${correct + 1}`, 49 + correct);
    else await click(`[data-m="choice"][data-value="${(correct + 1) % 4}"]`);
  }
  await exist("dialog[open]");
  assert.match(await contents("dialog"), /点击确定提交答案/);
  await click('dialog [data-m="close"]');
  await click('[data-m="tools"]');
  await click('[data-m="submit-round"]');
  await click('dialog [data-m="finish"]');
  await until(async () => (await contents("h1")) === "本次练习结果", "实战结果");
  assert.equal(await js('document.querySelectorAll(".review-card").length'), 5);
  assert.match(await contents(".review-card"), /你的选择：[\s\S]*正确选项/);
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
  await click('[data-action="export"]');
  const backup = await until(async () => (await readdir(temp)).find(name => name.endsWith(".json") && name.startsWith("xingce")), "下载学习备份");
  const raw = await readFile(join(temp, basename(backup)), "utf8");
  assert.equal(JSON.parse(raw).attempts.length, 20);
  async function importFixture(payload) {
    await js(`(() => {const transfer = new DataTransfer(); transfer.items.add(new File([${JSON.stringify(payload)}], "test.json"));
      const input = document.querySelector("#import-file"); input.files = transfer.files; input.dispatchEvent(new Event("change", {bubbles:true}));})()`);
  }
  await importFixture(raw);
  await until(async () => (await contents("#backup-result"))?.includes("新增 0 条，跳过 20 条"), "重复备份导入");

  const original = JSON.parse(raw);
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
  await click(".history-row a");
  await until(async () => (await contents("h1")) === "练习详情", "第二页详情");
  await click(".back-link");
  await exist('.history-row');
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
  await page("history/practical");
  await exist(".history-summary");
  const allSummary = await contents(".history-summary .summary-list");
  assert.match(allSummary, /累计题数10[\s\S]*答对3/);
  await change("[data-history-filter]", "随机");
  assert.equal(await js('document.querySelectorAll(".history-row").length'), 1);
  assert.match(await contents(".history-row"), /1 \/ 5 题/);
  assert.match(await contents(".history-chart"), /20%/);
  assert.equal(await contents(".history-summary .summary-list"), allSummary);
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
  await call("Emulation.setDeviceMetricsOverride", { width: 820, height: 1180, deviceScaleFactor: 1, mobile: true });
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await page("home");
  await until(async () => (await contents("h1")) === "学习工作台", "中等宽度首页");
  assert.equal(await js("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()"), "#f7f8f2");
  assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
  await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await page("home");
  await until(async () => (await contents("h1")) === "学习工作台", "移动端首页");
  assert.equal(await js("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()"), "#171a16");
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

  await call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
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

  release = nextVersion;
  await js('navigator.serviceWorker.getRegistration().then(r => r.update())');
  await exist("#update-notice:not([hidden])");
  assert.equal(await upgradeVersion(), currentVersion);
  await click("#update-notice button");
  await until(async () => await upgradeVersion() === nextVersion, "使用更新提示刷新");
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
  console.log("通过 · 复现 v4 等待，旧标签保持打开时普通刷新升级，历史、偏好和路由保留；验证更新提示与离线重开");

  await call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await page("fill");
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
  assert.deepEqual(errors, []);
  console.log("通过 · 回前台检查更新，答题和结果页延后刷新，回首页自动切换，弹窗及进行中的写入受保护");
  }
} finally {
  socket?.close();
  chrome.kill();
  await new Promise(resolve => server.close(resolve));
  await wait(350);
  await rm(temp, { recursive: true, force: true, maxRetries: 3 });
}
