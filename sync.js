import { readActivities, storeActivities, validActivity } from "./activities.js";
import { mergeCloudAttempts, readAttempts, validAttempt } from "./learning.js";
import { acceptCloudPreference, localSyncPreferences } from "./sync-preferences.js";
import { bindSyncAccount, deletedAttempts, saveSyncState, syncState } from "./sync-state.js";

const pageSize = 100;

function isSession(value) {
  return Boolean(value?.user?.id && value?.user?.email && value.access_token && value.refresh_token &&
    Number.isFinite(value.expires_at));
}

function authSession(value) {
  if (value && !Number.isFinite(value.expires_at) && Number.isFinite(value.expires_in)) {
    value.expires_at = Math.floor(Date.now() / 1000) + value.expires_in;
  }
  return value;
}

export function createCloudSync(project, onStatus, onMerge) {
  const origin = new URL(project.url).origin;
  const redirect = new URL("./", import.meta.url);
  const storageKey = `xingce:cloud-session:${redirect.pathname}:${origin}`;
  const loginKey = `${storageKey}:pending-login`;
  let session = readSession();
  let timer;
  let running = false;
  let again = false;
  let retry = 5000;
  let generation = 0;
  let lastSync = null;
  let message = session ? "等待同步" : "各设备用同一个邮箱登录即可合并学习记录。";
  let authBusy = false;

  function readSession() {
    try {
      const value = JSON.parse(localStorage.getItem(storageKey));
      if (isSession(value)) return value;
    } catch { /* Local practice does not require a cloud session. */ }
    return null;
  }

  function status() {
    return { email: session?.user.email, message, busy: running || authBusy, lastSync };
  }

  function report(next = message) {
    message = next;
    onStatus(status());
  }

  function remember(value) {
    if (value) localStorage.setItem(storageKey, JSON.stringify(value));
    else localStorage.removeItem(storageKey);
    session = value;
  }

  async function request(path, body, token) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(origin + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          apikey: project.publishableKey,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        const error = new Error("Cloud request failed");
        error.status = response.status;
        error.code = data.error_code ?? data.code;
        throw error;
      }
      const data = await response.text();
      return data ? JSON.parse(data) : null;
    } finally {
      clearTimeout(timeout);
    }
  }

  function authMessage(error) {
    if (error.code === "otp_expired") return "验证码错误或已过期，请核对后重试。";
    if (error.status === 429) return "请求太频繁，请稍后再试。";
    if (error.code === "email_address_not_authorized") return "项目邮件服务暂不支持这个邮箱。";
    return "登录暂未完成，请检查邮箱、验证码和网络。";
  }

  function pendingLogin() {
    try { return JSON.parse(localStorage.getItem(loginKey)); }
    catch { return null; }
  }

  async function adoptSession(value, email) {
    value = authSession(value);
    if (!isSession(value) || value.user.email.toLowerCase() !== email.toLowerCase()) throw new Error("Invalid session");
    const account = { id: value.user.id, email: value.user.email, project: origin };
    if (!await bindSyncAccount(account)) {
      report("此浏览器已绑定另一个同步账户，请用原邮箱登录。");
      return;
    }
    remember(value);
    localStorage.removeItem(loginKey);
    generation++;
    report("已登录，正在准备合并学习记录…");
    schedule();
  }

  async function authenticate(task) {
    if (authBusy || session) return;
    authBusy = true;
    report("正在处理…");
    try { await task(); }
    catch (error) { report(authMessage(error)); }
    finally {
      authBusy = false;
      report();
    }
  }

  function sendCode(email) {
    return authenticate(async () => {
      const bound = await syncState("account");
      if (bound && (bound.project !== origin || bound.email.toLowerCase() !== email.toLowerCase())) {
        report("此浏览器已绑定另一个同步账户，请用原邮箱登录。");
        return;
      }
      const verifier = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
      const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      localStorage.setItem(loginKey, JSON.stringify({ verifier, email }));
      await request(`/auth/v1/otp?redirect_to=${encodeURIComponent(redirect.href)}`, {
        email, create_user: true, code_challenge: challenge, code_challenge_method: "s256",
      });
      report("已申请登录邮件。可打开邮件链接，或把链接粘贴到这里。");
    });
  }

  async function exchangeCallback(url, expectedEmail) {
    if (url.origin !== redirect.origin || url.pathname !== redirect.pathname || !url.searchParams.has("code")) return false;
    const pending = pendingLogin();
    if (!pending || expectedEmail && pending.email.toLowerCase() !== expectedEmail.toLowerCase()) {
      report("请复制此页地址，回到发起登录的应用窗口粘贴。");
      return true;
    }
    const value = await request("/auth/v1/token?grant_type=pkce", {
      auth_code: url.searchParams.get("code"), code_verifier: pending.verifier,
    });
    await adoptSession(value, pending.email);
    return true;
  }

  function handleRedirect() {
    const current = new URL(location.href);
    if (!current.searchParams.has("code")) return;
    return authenticate(async () => {
      if (await exchangeCallback(current) && session) history.replaceState(history.state, "", `${redirect.pathname}#settings`);
    });
  }

  function verifyCode(email, input) {
    return authenticate(async () => {
      if (/^\d{6,10}$/.test(input)) {
        await adoptSession(await request("/auth/v1/verify", { email, token: input, type: "email" }), email);
        return;
      }
      const url = new URL(input);
      if (await exchangeCallback(url, email)) return;
      const pending = pendingLogin();
      if (pending?.email.toLowerCase() === email.toLowerCase() && url.origin === origin &&
          !url.username && !url.password && url.pathname === "/auth/v1/verify" &&
          url.searchParams.get("redirect_to") === redirect.href && url.searchParams.has("token")) {
        location.assign(url.href);
        return;
      }
      report("请输入验证码，或粘贴本次收到的行测助手登录链接。");
    });
  }

  async function signOut() {
    const previous = session;
    generation++;
    clearTimeout(timer);
    remember(null);
    lastSync = null;
    report("已退出同步，本机学习数据仍可使用。");
    if (previous && navigator.onLine) {
      // Sign out of this device without ending sessions on other devices.
      await request("/auth/v1/logout?scope=local", {}, previous.access_token).catch(() => {});
    }
  }

  function active(expected) {
    return expected === generation && session !== null;
  }

  async function accessToken(expected) {
    const latest = readSession();
    if (!active(expected) || latest?.user.id !== session.user.id) return null;
    session = latest;
    if (session.expires_at > Date.now() / 1000 + 60) return session.access_token;
    try {
      const refreshed = authSession(await request("/auth/v1/token?grant_type=refresh_token", { refresh_token: session.refresh_token }));
      if (!active(expected) || readSession()?.user.id !== latest.user.id) return null;
      if (!isSession(refreshed) || refreshed.user.id !== latest.user.id) throw new Error("Invalid session");
      remember(refreshed);
      return refreshed.access_token;
    } catch (error) {
      if (error.status === 400 || error.status === 401 || error.status === 403) {
        const newer = readSession();
        if (newer?.user.id === latest.user.id && newer.refresh_token !== latest.refresh_token) {
          session = newer;
          return session.access_token;
        }
        if (active(expected)) {
          remember(null);
          report("登录已过期，请用原邮箱重新登录。");
        }
        return null;
      }
      throw error;
    }
  }

  async function syncRecords(expected) {
    const token = await accessToken(expected);
    if (!token || !active(expected)) return;
    const accountKey = `progress:${origin}:${session.user.id}`;
    const checkpoint = await syncState(accountKey);
    let cursor = checkpoint?.cursor ?? 0;
    const known = new Set(checkpoint?.known);
    const preferences = new Map(checkpoint?.preferences);
    const saveProgress = () => saveSyncState(accountKey, { cursor, known: [...known], preferences: [...preferences] });
    let merged = false;

    function recordKey(row) {
      return `${row.kind}:${row.id}${row.body === null ? ":deleted" : ""}`;
    }

    try {
      // Pull first so existing cloud history is merged before uploading this device's history.
      let count;
      do {
        const rows = await request(`/rest/v1/xingce_sync_records?select=kind,id,body,revision&revision=gt.${cursor}&order=revision.asc&limit=${pageSize}`, undefined, token);
        if (!active(expected)) return;
        if (!Array.isArray(rows)) throw new Error("Invalid sync feed");
        const attempts = [], activities = [], removed = [];
        for (const row of rows) {
          if (typeof row.id !== "string" || !Number.isSafeInteger(row.revision) || row.revision <= cursor) throw new Error("Invalid sync row");
          cursor = row.revision;
          if (row.kind === "attempt" && row.body === null) removed.push(row.id);
          else if (row.kind === "attempt" && row.body?.id === row.id && validAttempt(row.body)) attempts.push(row.body);
          else if (row.kind === "activity" && row.body?.id === row.id && validActivity(row.body)) activities.push(row.body);
          else if (row.kind === "preference") {
            if (acceptCloudPreference(row.id, row.body, preferences.get(row.id))) {
              preferences.set(row.id, JSON.stringify(row.body));
              merged = true;
            }
          }
          if (row.kind === "attempt" || row.kind === "activity") known.add(recordKey(row));
        }
        if (attempts.length || removed.length) {
          await mergeCloudAttempts(attempts, removed);
          merged = true;
        }
        if (activities.length) {
          await storeActivities(activities);
          merged = true;
        }
        count = rows.length;
        if (count) await saveProgress();
      } while (count === pageSize && active(expected));

      if (!active(expected)) return;
      const [attempts, activities, removed] = await Promise.all([readAttempts(), readActivities(), deletedAttempts()]);
      const changes = [
        ...attempts.map(body => ({ kind: "attempt", id: body.id, body })),
        ...activities.map(body => ({ kind: "activity", id: body.id, body })),
        ...removed.map(id => ({ kind: "attempt", id, body: null })),
      ].filter(row => !known.has(recordKey(row)));
      for (const row of localSyncPreferences()) {
        const last = preferences.get(row.id);
        if (last !== JSON.stringify(row.body)) changes.push({ ...row, seed: last === undefined });
      }
      for (let index = 0; index < changes.length; index += pageSize) {
        if (!active(expected)) return;
        const batch = changes.slice(index, index + pageSize);
        await request("/rest/v1/rpc/xingce_sync_push", { changes: batch }, token);
        if (!active(expected)) return;
        for (const row of batch) {
          if (row.kind === "preference") preferences.set(row.id, JSON.stringify(row.body));
          else known.add(recordKey(row));
        }
        await saveProgress();
      }
      lastSync = Date.now();
      report("学习记录已同步。");
    } finally {
      if (merged) await onMerge();
    }
  }

  async function run() {
    if (!session || running || !navigator.onLine) return;
    running = true;
    again = false;
    const expected = generation;
    let failed = false;
    report("正在同步学习记录…");
    try {
      const doSync = () => active(expected) ? syncRecords(expected) : undefined;
      if (navigator.locks) await navigator.locks.request(storageKey, doSync);
      else await doSync();
      retry = 5000;
    } catch (error) {
      failed = true;
      if (active(expected)) report(!navigator.onLine ? "离线练习已保存在本机，联网后会补传。" :
        error.code === "PGRST205" || error.code === "PGRST202" ? "云端同步表尚未配置，本机记录继续保留。" :
          "同步暂未完成，本机记录继续保留，稍后自动重试。");
    } finally {
      running = false;
      report();
      if (failed && session) {
        schedule(retry);
        retry = Math.min(120000, retry * 2);
      } else schedule(again ? 300 : 30000);
    }
  }

  function schedule(delay = 0) {
    if (!session || document.hidden) return;
    clearTimeout(timer);
    if (!navigator.onLine) {
      report("离线练习已保存在本机，联网后会补传。");
      return;
    }
    if (running) { again = true; return; }
    timer = setTimeout(run, delay);
  }

  window.addEventListener("online", () => schedule());
  window.addEventListener("offline", () => schedule());
  window.addEventListener("pageshow", () => schedule());
  window.addEventListener("xingce:local-write", () => schedule(300));
  window.addEventListener("xingce:preferences-changed", () => schedule(300));
  document.addEventListener("visibilitychange", () => schedule());
  window.addEventListener("storage", event => {
    if (event.key !== storageKey) return;
    const previous = session?.user.id;
    session = readSession();
    if (previous === session?.user.id) return;
    generation++;
    lastSync = null;
    report(session ? "等待同步" : "已退出同步，本机学习数据仍可使用。");
    schedule();
  });

  return { status, sendCode, verifyCode, handleRedirect, signOut, syncNow: schedule };
}
