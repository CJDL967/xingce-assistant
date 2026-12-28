import { acceptCloudPreset, presetSyncRows } from "./preset-storage.js";
import { acknowledgeActivities, isActivityRemoval, mergeActivityRemovals, pendingActivities, readActivities, storeActivities, validActivity } from "./activities.js";
import { acknowledgeAttempts, mergeCloudAttempts, pendingAttempts, readAttempts, validAttempt } from "./learning.js";
import { acceptCloudPreference, localSyncPreferences } from "./sync-preferences.js";
import { bindSyncAccount, deletedAttempts, saveSyncState, syncState } from "./sync-state.js";
import { acceptCloudDraft, draftSyncChanges } from "./draft-sync.js";
import { isMistakeRemoval, mergeCloudMistakeRemovals, pendingMistakeRemovals } from "./mistake-removals.js";

const pageSize = 100;
const usageRefreshInterval = 300000;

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

export function createCloudSync(project, onStatus, onMerge, onDrafts) {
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
  let pendingCount;
  let pendingHistoryCount;
  let offlineScan = 0;
  let message = session ? "等待同步" : "";
  let authBusy = false;
  let passwordMessage = "";
  let databaseUsage;
  let usageRequestedAt = 0;

  function readSession() {
    try {
      const value = JSON.parse(localStorage.getItem(storageKey));
      if (isSession(value)) return value;
    } catch { /* Local practice does not require a cloud session. */ }
    return null;
  }

  function status() {
    return { email: session?.user.email, message, busy: running || authBusy, lastSync, pendingCount, pendingHistoryCount, passwordMessage, databaseUsage };
  }

  function report(next = message) {
    message = next;
    onStatus(status());
  }

  function remember(value) {
    if (value) localStorage.setItem(storageKey, JSON.stringify(value));
    else localStorage.removeItem(storageKey);
    session = value;
    if (!value) {
      databaseUsage = undefined;
      usageRequestedAt = 0;
    }
  }

  async function request(path, body, token, method = body === undefined ? "GET" : "POST") {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(origin + path, {
        method,
        headers: {
          apikey: project.publishableKey,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        cache: "no-store",
        signal: controller.signal,
      }).catch(error => {
        const failure = new Error("Cloud is unreachable", { cause: error });
        failure.code = controller.signal.aborted ? "network_timeout" : "network_unavailable";
        throw failure;
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        const error = new Error("Cloud request failed");
        error.status = response.status;
        error.code = data.error_code ?? data.code ?? data.error;
        throw error;
      }
      const data = await response.text();
      return data ? JSON.parse(data) : null;
    } finally {
      clearTimeout(timeout);
    }
  }

  function authMessage(error, method) {
    if (!navigator.onLine) return "当前离线，联网后可以登录。";
    if (error.code === "network_timeout") return "连接登录服务超时，请检查网络后重试。";
    if (error.code === "network_unavailable") return "无法连接登录服务，请检查网络后重试。";
    if (error.status >= 500) return "登录服务暂时不可用，请稍后重试。";
    if (error.code === "otp_expired") return "验证码错误或已过期，请核对后重试。";
    if (method === "password" && ["invalid_credentials", "invalid_grant"].includes(error.code)) {
      return "邮箱或密码不正确。也可以使用邮件链接登录。";
    }
    if (error.code === "email_not_confirmed") return "请先通过邮件链接验证邮箱。";
    if (error.code === "signup_disabled" || error.code === "otp_disabled") return "同步只对已开通的账号开放。";
    if (error.status === 429) return "请求太频繁，请稍后再试。";
    if (error.code === "email_address_not_authorized") return "项目邮件服务暂不支持这个邮箱。";
    if (method === "password") return "密码登录暂未完成，可重试或使用邮件链接登录。";
    return "邮件登录暂未完成，请核对邮箱和登录链接或验证码。";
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

  async function authenticate(task, method = "email") {
    if (authBusy || session) return;
    if (!navigator.onLine) {
      report("当前离线，联网后可以登录。");
      return;
    }
    authBusy = true;
    report("正在处理…");
    try { await task(); }
    catch (error) { report(authMessage(error, method)); }
    finally {
      authBusy = false;
      report();
    }
  }

  async function checkBoundEmail(email) {
    const bound = await syncState("account");
    if (!bound || bound.project === origin && bound.email.toLowerCase() === email.toLowerCase()) return true;
    report("此浏览器已绑定另一个同步账户，请用原邮箱登录。");
    return false;
  }

  function signInWithPassword(email, password) {
    return authenticate(async () => {
      if (!await checkBoundEmail(email)) return;
      await adoptSession(await request("/auth/v1/token?grant_type=password", { email, password }), email);
    }, "password");
  }

  async function setPassword(password, currentPassword) {
    if (authBusy || !session) return false;
    const expected = generation;
    authBusy = true;
    passwordMessage = "正在保存密码…";
    report();
    try {
      const update = async () => {
        if (!active(expected)) return false;
        const userId = session.user.id;
        const token = await accessToken(expected);
        if (!token || !active(expected)) return false;
        const user = await request("/auth/v1/user", {
          password, ...(currentPassword ? { current_password: currentPassword } : {}),
        }, token, "PUT");
        if (!active(expected)) return false;
        if (user?.id !== userId) throw new Error("Invalid user");
        passwordMessage = "密码已保存。其他设备可用这个邮箱和密码登录。";
        return true;
      };
      return navigator.locks ? await navigator.locks.request(storageKey, update) : await update();
    } catch (error) {
      if (active(expected)) {
        const messages = {
          weak_password: "密码不符合要求，请换一个更长、更难猜的密码。",
          same_password: "新密码需要与原密码不同。",
          current_password_required: "请填写当前密码。",
          current_password_mismatch: "当前密码不正确。",
          reauthentication_needed: "请退出后用邮件链接重新登录，再设置密码。",
        };
        passwordMessage = "密码暂未保存，请检查网络或重新登录后重试。";
        if (Object.hasOwn(messages, error.code)) passwordMessage = messages[error.code];
        else if (error.status === 429) passwordMessage = "请求太频繁，请稍后再试。";
      }
      return false;
    } finally {
      authBusy = false;
      report();
    }
  }

  function sendCode(email) {
    return authenticate(async () => {
      if (!await checkBoundEmail(email)) return;
      const verifier = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0")).join("");
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
      const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      localStorage.setItem(loginKey, JSON.stringify({ verifier, email }));
      await request(`/auth/v1/otp?redirect_to=${encodeURIComponent(redirect.href)}`, {
        email, create_user: false, code_challenge: challenge, code_challenge_method: "s256",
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
    pendingCount = pendingHistoryCount = undefined;
    passwordMessage = "";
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
          passwordMessage = "";
          report("登录已过期，请用原邮箱重新登录。");
        }
        return null;
      }
      throw error;
    }
  }

  function recordKey(row) {
    return `${row.kind}:${row.id}${row.body === null ? ":deleted" : ""}`;
  }

  async function historyChanges(bootstrap) {
    const [queuedAttempts, queuedActivities] = await Promise.all([pendingAttempts(), pendingActivities()]);
    const queue = [...queuedAttempts, ...queuedActivities];
    if (!bootstrap) return queue;
    const [attempts, activities, removed] = await Promise.all([readAttempts(), readActivities(), deletedAttempts()]);
    const rows = new Map();
    for (const row of [
      ...attempts.map(body => ({ kind: "attempt", id: body.id, body })),
      ...activities.map(body => ({ kind: "activity", id: body.id, body })),
      ...removed.map(id => ({ kind: "attempt", id, body: null })),
      ...queue,
    ]) rows.set(`${row.kind}:${row.id}`, row);
    return [...rows.values()];
  }

  function preferenceChanges(preferences) {
    const changes = [];
    for (const row of [...localSyncPreferences(), ...presetSyncRows()]) {
      const last = preferences.get(row.id);
      if (last !== JSON.stringify(row.body)) changes.push({ ...row, seed: row.seed ?? (last === undefined) });
    }
    return changes;
  }

  async function acknowledgeHistoryRows(rows) {
    await Promise.all([
      acknowledgeAttempts(rows.filter(row => row.kind === "attempt")),
      acknowledgeActivities(rows.filter(row => row.kind === "activity")),
      mergeCloudMistakeRemovals(rows.filter(isMistakeRemoval)),
      mergeActivityRemovals(rows.filter(isActivityRemoval)),
    ]);
  }

  async function measureOffline() {
    const ticket = ++offlineScan;
    const expected = generation;
    const accountKey = `progress:${origin}:${session.user.id}`;
    try {
      const saved = await syncState(accountKey);
      const known = new Set(saved?.known);
      const history = await historyChanges(saved?.recordFormat !== 6);
      const historyCount = history.filter(row => !known.has(recordKey(row))).length;
      const count = historyCount + (await pendingMistakeRemovals()).length +
        preferenceChanges(new Map(saved?.preferences)).length +
        (await draftSyncChanges(new Map(saved?.draftsSent), saved?.drafts ?? {})).length;
      if (ticket === offlineScan && active(expected) && !navigator.onLine) {
        onDrafts(saved?.drafts ?? {});
        lastSync ??= saved?.lastSync ?? null;
        pendingCount = count;
        pendingHistoryCount = historyCount;
        report();
      }
    } catch {
      if (ticket === offlineScan && active(expected) && !navigator.onLine) {
        pendingCount = pendingHistoryCount = undefined;
        report();
      }
    }
  }

  async function syncRecords(expected) {
    const token = await accessToken(expected);
    if (!token || !active(expected)) return;
    const accountKey = `progress:${origin}:${session.user.id}`;
    const checkpoint = await syncState(accountKey);
    if (!active(expected)) return;
    lastSync ??= checkpoint?.lastSync ?? null;
    // Replay records that an older client may have skipped before it supported their format.
    let cursor = [5, 6].includes(checkpoint?.recordFormat) ? checkpoint.cursor : 0;
    let bootstrap = checkpoint?.recordFormat !== 6;
    const known = new Set(checkpoint?.known);
    const preferences = new Map(checkpoint?.preferences);
    const draftsSent = new Map(checkpoint?.draftsSent);
    const drafts = checkpoint?.drafts ?? {};
    let mistakeProtocol = checkpoint?.mistakeProtocol;
    let activityRemovalProtocol = checkpoint?.activityRemovalProtocol;
    const saveProgress = (successfulAt = lastSync) => saveSyncState(accountKey, {
      recordFormat: bootstrap ? 5 : 6, cursor, ...(bootstrap ? { known: [...known] } : {}), preferences: [...preferences],
      draftProtocol: 1, draftsSent: [...draftsSent], drafts, mistakeProtocol, activityRemovalProtocol, lastSync: successfulAt,
    });
    async function readFeed(after, preferencePrefix) {
      const filter = preferencePrefix ? `&kind=eq.preference&id=like.${preferencePrefix}.*` : "";
      const rows = await request(`/rest/v1/xingce_sync_records?select=kind,id,body,revision&revision=gt.${after}${filter}&order=revision.asc&limit=${pageSize}`, undefined, token);
      if (!Array.isArray(rows)) throw new Error("Invalid sync feed");
      return rows;
    }
    let merged = false;

    try {
      // Old clients may already have advanced past draft rows they could not read.
      if (cursor && checkpoint?.draftProtocol !== 1) {
        let draftCursor = 0, rows;
        do {
          rows = await readFeed(draftCursor, "draft");
          if (!active(expected)) return;
          for (const row of rows) {
            if (typeof row.id !== "string" || !Number.isSafeInteger(row.revision) || row.revision <= draftCursor) {
              throw new Error("Invalid draft sync row");
            }
            draftCursor = row.revision;
            if (row.id.startsWith("draft.")) acceptCloudDraft(row, drafts);
          }
        } while (rows.length === pageSize);
      }
      async function replayPreferenceChanges(prefix, accept) {
        let after = 0;
        while (after < cursor) {
          const rows = await readFeed(after, prefix);
          if (!active(expected)) return;
          if (rows.length && (!Number.isSafeInteger(rows.at(-1).revision) || rows.at(-1).revision <= after)) {
            throw new Error("Invalid preference feed");
          }
          const previous = rows.filter(row => row.revision <= cursor);
          if (previous.length) {
            await accept(previous);
            merged = true;
          }
          if (rows.length < pageSize) break;
          after = rows.at(-1).revision;
        }
      }
      // Older clients may have advanced past these newer preference rows.
      if (mistakeProtocol !== 1) await replayPreferenceChanges("mistake", mergeCloudMistakeRemovals);
      if (activityRemovalProtocol !== 1) await replayPreferenceChanges("activity-removed", mergeActivityRemovals);
      mistakeProtocol = activityRemovalProtocol = 1;
      // Pull first so existing cloud history is merged before uploading this device's history.
      let count;
      do {
        const rows = await readFeed(cursor);
        if (!active(expected)) return;
        const attempts = [], activities = [], removed = [], mistakeRemovals = [], activityRemovals = [];
        for (const row of rows) {
          if (typeof row.id !== "string" || !Number.isSafeInteger(row.revision) || row.revision <= cursor) throw new Error("Invalid sync row");
          cursor = row.revision;
          if (row.kind === "attempt" && row.body === null) removed.push(row.id);
          else if (row.kind === "attempt" && row.body?.id === row.id && validAttempt(row.body)) attempts.push(row.body);
          else if (row.kind === "activity" && row.body?.id === row.id && validActivity(row.body)) activities.push(row.body);
          else if (row.kind === "preference") {
            if (isMistakeRemoval(row)) { mistakeRemovals.push(row); continue; }
            if (isActivityRemoval(row)) { activityRemovals.push(row); continue; }
            if (row.id.startsWith("draft.")) {
              acceptCloudDraft(row, drafts);
              continue;
            }
            const accept = row.id.startsWith("preset.") ? acceptCloudPreset : acceptCloudPreference;
            if (accept(row.id, row.body, preferences.get(row.id))) {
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
        if (activityRemovals.length) {
          await mergeActivityRemovals(activityRemovals);
          merged = true;
        }
        if (activities.length) {
          await storeActivities(activities, { fromCloud: true });
          merged = true;
        }
        if (mistakeRemovals.length && await mergeCloudMistakeRemovals(mistakeRemovals)) merged = true;
        count = rows.length;
        if (count) await saveProgress();
      } while (count === pageSize && active(expected));

      if (!active(expected)) return;
      const history = await historyChanges(bootstrap);
      if (!active(expected)) return;
      await acknowledgeHistoryRows(history.filter(row => known.has(recordKey(row))));
      const unsentHistory = history.filter(row => !known.has(recordKey(row)));
      const changes = [...unsentHistory, ...await pendingMistakeRemovals(), ...preferenceChanges(preferences),
        ...await draftSyncChanges(draftsSent, drafts)];
      pendingHistoryCount = unsentHistory.length;
      pendingCount = changes.length;
      report();
      for (let index = 0; index < changes.length; index += pageSize) {
        if (!active(expected)) return;
        const batch = changes.slice(index, index + pageSize);
        await request("/rest/v1/rpc/xingce_sync_push", { changes: batch.map(({ signature, ...row }) => row) }, token);
        if (!active(expected)) return;
        await acknowledgeHistoryRows(batch);
        for (const row of batch) {
          if (row.signature !== undefined) draftsSent.set(row.id, row.signature);
          else if (row.kind === "preference") {
            if (!isMistakeRemoval(row) && !isActivityRemoval(row)) preferences.set(row.id, JSON.stringify(row.body));
          } else known.add(recordKey(row));
        }
        await saveProgress();
        if (navigator.onLine && active(expected)) {
          pendingCount = changes.length - index - batch.length;
          pendingHistoryCount -= batch.filter(row => row.kind === "attempt" || row.kind === "activity").length;
        }
      }
      bootstrap = false;
      const successfulAt = Date.now();
      await saveProgress(successfulAt);
      lastSync = successfulAt;
      report("学习记录已同步。");
    } finally {
      refreshDatabaseUsage(token, expected);
      if (active(expected)) onDrafts(drafts);
      if (merged) await onMerge();
    }
  }

  async function refreshDatabaseUsage(token, expected) {
    const now = Date.now();
    if (!active(expected) || now - usageRequestedAt < usageRefreshInterval) return;
    usageRequestedAt = now;
    try {
      const usage = await request("/rest/v1/rpc/xingce_database_usage", undefined, token);
      if (!active(expected) || usageRequestedAt !== now) return;
      if (!Number.isSafeInteger(usage?.used_bytes) || usage.used_bytes < 0 ||
          !Number.isSafeInteger(usage?.limit_bytes) || usage.limit_bytes <= 0) throw new Error("Invalid database usage");
      const syncTable = Number.isSafeInteger(usage.sync_table_bytes) && usage.sync_table_bytes >= 0 &&
        usage.sync_table_bytes <= usage.used_bytes ? usage.sync_table_bytes : undefined;
      databaseUsage = { used: usage.used_bytes, limit: usage.limit_bytes, syncTable, at: Date.now() };
    } catch {
      if (!active(expected) || usageRequestedAt !== now) return;
      databaseUsage ??= null;
    }
    report();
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
      const quotaBlocked = error.status === 402;
      const readOnly = error.code === "25006";
      if (quotaBlocked || readOnly) retry = 120000;
      if (active(expected)) {
        if (!navigator.onLine) report("离线练习已保存在本机，联网后会补传。");
        else if (quotaBlocked) report("云端额度受限，学习记录已留在本机。额度恢复后会继续同步。");
        else if (readOnly) report("云端处于只读状态，学习记录已留在本机。恢复写入后会继续同步。");
        else if (error.code === "PGRST205" || error.code === "PGRST202") report("云端同步表尚未配置，本机记录继续保留。");
        else report("同步暂未完成，本机记录继续保留，稍后自动重试。");
      }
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
      measureOffline();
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
  window.addEventListener("xingce:draft-changed", () => schedule(700));
  document.addEventListener("visibilitychange", () => schedule());
  window.addEventListener("storage", event => {
    if (event.key !== storageKey) return;
    const previous = session?.user.id;
    session = readSession();
    if (previous === session?.user.id) return;
    generation++;
    lastSync = null;
    pendingCount = pendingHistoryCount = undefined;
    passwordMessage = "";
    databaseUsage = undefined;
    usageRequestedAt = 0;
    report(session ? "等待同步" : "已退出同步，本机学习数据仍可使用。");
    schedule();
  });

  function syncNow() {
    usageRequestedAt = 0;
    schedule();
  }

  return { status, sendCode, verifyCode, signInWithPassword, setPassword, handleRedirect, signOut, syncNow };
}
