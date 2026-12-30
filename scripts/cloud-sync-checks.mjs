import assert from "node:assert/strict";
import { restoreAttempt, splitAttempt } from "../attempt-record.js";

export const cloudScopes = ["/cloud/device-a/", "/cloud/device-b/"];

export function cloudFixture() {
  const email = "fixture@example.test";
  const token = "fixture-access-token";
  const records = new Map();
  const stored = new Map();
  const groups = new Map();
  const pushes = [];
  let revision = 0;
  let pulls = 0;
  let password;
  let pushFailure;
  let databaseUsage = { used_bytes: 52300000, limit_bytes: 500000000 };
  const session = { user: { email, id: "fixture-user" }, access_token: token,
    refresh_token: "fixture-refresh-token", expires_in: 3600 };

  async function serve(request, response, url) {
    const reply = (status, value) => response.writeHead(status, { "Content-Type": "application/json" })
      .end(JSON.stringify(value));
    let body;
    if (["POST", "PUT"].includes(request.method)) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      body = JSON.parse(Buffer.concat(chunks));
    }
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
      if (!password || body.email !== email || body.password !== password) {
        return reply(400, { error_code: "invalid_credentials" });
      }
      return reply(200, session);
    }
    if (request.headers.authorization !== `Bearer ${token}`) return reply(401, {});
    if (url.pathname === "/rest/v1/rpc/xingce_database_usage" && request.method === "GET") {
      return reply(200, databaseUsage);
    }
    if (url.pathname === "/auth/v1/user" && request.method === "PUT") {
      if (password && body.current_password !== password) {
        return reply(400, { error_code: "current_password_required" });
      }
      password = body.password;
      return reply(200, session.user);
    }
    if (url.pathname === "/rest/v1/xingce_sync_records") {
      pulls++;
      const cursor = Number(url.searchParams.get("revision").slice(3));
      const prefix = /^like\.(draft|mistake|activity-removed)\.\*$/.exec(url.searchParams.get("id"))?.[1];
      return reply(200, [...stored.values()].filter(row => row.revision > cursor &&
          (!prefix || row.kind === "preference" && row.id.startsWith(`${prefix}.`)))
        .sort((first, second) => first.revision - second.revision).slice(0, Number(url.searchParams.get("limit")))
        .map(({ runRef, ...row }) => runRef ? { ...row, body: restoreAttempt(row.body, groups.get(runRef)) } : row));
    }
    if (url.pathname === "/rest/v1/rpc/xingce_sync_push") {
      if (pushFailure) return reply(pushFailure.status, { code: pushFailure.code });
      pushes.push(body.changes.map(row => `${row.kind}:${row.id}`));
      for (const { kind, id, body: value, seed } of body.changes) {
        const key = `${kind}:${id}`;
        const current = records.get(key);
        if (!current || kind === "attempt" && value === null && current.body !== null ||
            kind === "preference" && !seed && JSON.stringify(current.body) !== JSON.stringify(value)) {
          const row = { kind, id, body: value, revision: ++revision };
          records.set(key, row);
          const parts = kind === "attempt" && value ? splitAttempt(value) : {};
          const run = parts.run;
          // Simulate an existing row that predates the storage migration.
          if (run && id !== "first") {
            if (!groups.has(run.id)) groups.set(run.id, run);
            if (JSON.stringify(groups.get(run.id)) === JSON.stringify(run)) {
              const { id: runRef, ...perQuestion } = parts.entry.run;
              stored.set(key, { ...row, runRef, body: { ...parts.entry, run: perQuestion } });
              continue;
            }
          }
          stored.set(key, row);
        }
      }
      return reply(200, null);
    }
    if (url.pathname === "/auth/v1/logout") return reply(200, null);
    reply(404, {});
  }

  return { email, records, stored, groups, pushes, session, serve, pulls: () => pulls,
    hasPassword: () => Boolean(password), setDatabaseUsage: value => { databaseUsage = value; },
    setPushFailure: value => { pushFailure = value; } };
}

export async function checkCloudSync({ js, call, click, tap, pressKey, contents, exist, until, url, fixture }) {
  const device = cloudScopes.map(path => new URL(path, url).href);
  const prefKey = index => `xingce:preferences:${cloudScopes[index]}`;
  const navigate = async (index, suffix = "#settings") => {
    await call("Page.navigate", { url: device[index] + suffix });
    await until(() => js(`location.href.startsWith(${JSON.stringify(device[index])}) && !!document.querySelector("#sync-status")`)
      .catch(() => false), "设备设置已打开");
  };
  const seed = (id, mode) => js(`(async () => {
    const { generateQuestion } = await import("./questions.js");
    const { storeAttempts } = await import("./learning.js");
    const question = generateQuestion("toFraction");
    const id = ${JSON.stringify(id)};
    const at = Date.now();
    const run = ${mode ? '{ id, mode: "calc", label: "两位数加减", amount: 1, position: 1, started: at, settings: "快速" }' : 'undefined'};
    await storeAttempts([{ id, at, elapsed: 1200, question, selected: question.answer, run }]);
  })()`);
  const ids = () => js('import("./learning.js").then(async api => (await api.readAttempts()).map(entry => entry.id).sort())');
  const games = () => js('import("./activities.js").then(async api => (await api.readActivities()).map(entry => entry.id))');
  const form = mode => `[data-sync-form="${mode}"]`;
  const enter = (mode, name, value) =>
    js(`document.querySelector('${form(mode)} input[name="${name}"]').value = ${JSON.stringify(value)}`);
  const status = snippet => until(async () => (await contents("#sync-status"))?.includes(snippet), snippet);
  const network = offline => call("Network.emulateNetworkConditions",
    { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const passwordStatus = snippet => until(async () => (await contents("#password-status"))?.includes(snippet), snippet);
  const password = "fixture-password-123!";
  const nextPassword = "fixture-password-456!";
  const loginPassword = async value => {
    await enter("password", "email", fixture.email);
    await enter("password", "password", value);
    await click(`${form("password")} button`);
  };

  const legacy = await call("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    if (location.pathname !== ${JSON.stringify(cloudScopes[0])}) return;
    const at = Date.now();
    const session = ${JSON.stringify(fixture.session)};
    localStorage.setItem("xingce:cloud-session:" + location.pathname + ":" + location.origin,
      JSON.stringify({ ...session, expires_at: Math.floor(at / 1000) + session.expires_in }));
    localStorage.setItem(${JSON.stringify(prefKey(0))}, JSON.stringify({ calc: { amount: "15" } }));
    const question = { key: "legacy", topic: "toFraction", prompt: "50%", instruction: "换算", explanation: "一半",
      options: ["1/2", "1/3"], answer: "1/2" };
    const run = { id: "first", mode: "calc", label: "两位数加减", amount: 1, position: 1, started: at, settings: "快速" };
    for (const [prefix, name, item] of [["", "attempts", { id: "first", at, elapsed: 1200, question, selected: question.answer, run }],
      [":activities", "activities", { id: "grid", game: "schulte", mode: "3", at, elapsed: 660, score: 9, total: 9, passed: true }]]) {
      const request = indexedDB.open("xingce-assistant" + prefix + ":" + location.pathname, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(name, { keyPath: "id" }).add(item);
      request.onsuccess = () => request.result.close();
    }
  })()` });
  await navigate(0);
  await call("Page.removeScriptToEvaluateOnNewDocument", { identifier: legacy.identifier });
  await js(`import("./sync-state.js").then(({ bindSyncAccount }) => bindSyncAccount({
    ...${JSON.stringify(fixture.session.user)}, project: location.origin
  }))`);
  assert.deepEqual(await ids(), ["first"]);
  assert.deepEqual(await games(), ["grid"]);
  assert.equal(await js(`JSON.parse(localStorage.getItem(${JSON.stringify(prefKey(0))})).calc.amount`), "15");
  await navigate(1);
  await seed("second");
  assert.equal(await contents(`${form("password")} label:first-child span`), "账号");
  assert.equal(await contents(`${form("password")} button`), "登录");
  assert.equal(await js('document.querySelectorAll("[data-sync-form]").length'), 1);
  await navigate(0);
  await status("已同步");
  const space = snippet => until(async () => (await contents("#cloud-space-details"))?.includes(snippet), snippet);
  await space("约剩 447.7 MB");
  assert.ok(fixture.records.has("attempt:first"));
  const settingsBeforePassword = await js(`localStorage.getItem(${JSON.stringify(prefKey(0))})`);
  await click(".sync-details summary");
  await enter("set-password", "password", password);
  await enter("set-password", "confirmation", "different-password");
  await click(`${form("set-password")} button`);
  assert.equal(fixture.hasPassword(), false);
  await enter("set-password", "confirmation", password);
  await click(`${form("set-password")} button`);
  await passwordStatus("密码已保存");
  assert.deepEqual(await ids(), ["first"]);
  assert.deepEqual(await games(), ["grid"]);
  assert.equal(await js(`localStorage.getItem(${JSON.stringify(prefKey(0))})`), settingsBeforePassword);
  assert.equal(await js(`JSON.stringify(localStorage).includes(${JSON.stringify(password)})`), false);
  assert.equal(await js(`document.querySelector('${form("set-password")} input[name="password"]').value`), "");

  await navigate(1);
  await network(true);
  await loginPassword(password);
  await status("当前离线，联网后可以登录");
  await network(false);
  await until(() => js("navigator.onLine"), "网络恢复");
  await js(`window.restoreFixtureFetch = window.fetch;
    window.fetch = (path, ...args) => path.includes("grant_type=password")
      ? Promise.reject(new TypeError("Fixture connection failure"))
      : window.restoreFixtureFetch(path, ...args)`);
  await loginPassword(password);
  await status("无法连接登录服务");
  await js("window.fetch = window.restoreFixtureFetch; delete window.restoreFixtureFetch");
  await loginPassword("wrong-password");
  await status("账号或密码不正确");
  assert.deepEqual(await ids(), ["second"]);
  await loginPassword(password);
  await status("已同步");
  assert.deepEqual(await ids(), ["first", "second"]);
  assert.deepEqual(await games(), ["grid"]);
  assert.equal(await js(`JSON.parse(localStorage.getItem(${JSON.stringify(prefKey(1))})).calc.amount`), "15");
  assert.deepEqual([...fixture.records.keys()].sort(), ["activity:grid", "attempt:first", "attempt:second", "preference:calc.amount"]);

  await network(true);
  await status("联网后会补传");
  await space("约剩 447.7 MB");
  const beforeOfflinePush = fixture.pushes.length;
  await seed("offline");
  assert.deepEqual(await ids(), ["first", "offline", "second"]);
  assert.equal(fixture.records.has("attempt:offline"), false);
  await call("Page.reload", { ignoreCache: false });
  await status("待同步 1 项");
  assert.deepEqual(await ids(), ["first", "offline", "second"]);
  await network(false);
  await until(() => fixture.records.has("attempt:offline"), "重连后自动补传");
  await status("已同步");
  assert.deepEqual(fixture.pushes.slice(beforeOfflinePush).flat(), ["attempt:offline"]);

  await navigate(0);
  await until(async () => (await ids()).includes("offline"), "另一台设备拉取离线记录");
  const before = fixture.records.get("attempt:first").revision;
  const beforePushes = fixture.pushes.length;
  await exist('button[data-action="sync-now"]:not([disabled])');
  fixture.setDatabaseUsage({ used_bytes: 55000000, limit_bytes: 500000000 });
  await click('button[data-action="sync-now"]');
  await status("已同步");
  await space("约剩 445 MB");
  assert.equal(fixture.records.get("attempt:first").revision, before);
  assert.equal(fixture.pushes.length, beforePushes, "无本地变化时不调用上传接口");
  await js(`window.fullHistoryReads = 0;
    const getAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...args) {
      if (["attempts", "activities"].includes(this.name)) window.fullHistoryReads++;
      return getAll.apply(this, args);
    };`);
  const previousPull = fixture.pulls();
  await click('[data-action="sync-now"]');
  await until(() => fixture.pulls() > previousPull, "增量同步请求完成");
  await status("已同步");
  assert.equal(await js("window.fullHistoryReads"), 0, "正常增量同步不扫描历史表");
  await js('location.hash = "#history/calc"');
  await click('[data-m="clear-history"]');
  await click('[data-m="confirm-delete-history"]');
  await until(() => fixture.records.get("attempt:first").body === null, "清除操作上传");
  await navigate(1);
  await until(async () => !(await ids()).includes("first"), "另一台设备同步清除");
  await seed("first", true);
  assert.deepEqual(await ids(), ["offline", "second"]);
  await click('button[data-action="sync-logout"]');
  await status("本机学习数据仍可使用");
  assert.equal(await js('Boolean(document.querySelector("#cloud-space-details"))'), false);
  assert.deepEqual(await ids(), ["offline", "second"]);
  assert.deepEqual(await games(), ["grid"]);
  await loginPassword(password);
  await status("已同步");
  await click(".sync-details summary");
  await enter("set-password", "password", nextPassword);
  await enter("set-password", "confirmation", nextPassword);
  await click(`${form("set-password")} button`);
  await passwordStatus("请填写当前密码");
  await enter("set-password", "currentPassword", password);
  await click(`${form("set-password")} button`);
  await passwordStatus("密码已保存");
  await click('button[data-action="sync-logout"]');
  fixture.setDatabaseUsage(null);
  await loginPassword(nextPassword);
  await status("已同步");
  await space("暂时无法读取数据库用量");
  assert.deepEqual(await ids(), ["offline", "second"]);
  assert.deepEqual(await games(), ["grid"]);
  console.log("通过 · 已有会话继续同步、设置和修改密码、账号密码登录、两端记录和设置合并、去重及断网自动补传");
  console.log("通过 · 云端容量计算、立即刷新、离线显示上次测量、退出隐藏和读取失败时照常同步");
  await network(true);
  await js('location.hash = "#mixed"');
  await click("[data-plan-form] button[type=submit]");
  await click('[data-plan-action="skip"]');
  const wrongIndex = await js(`(() => {
    const key = Object.keys(localStorage).find(name => name.startsWith("xingce:plan-draft:"));
    const run = JSON.parse(localStorage.getItem(key)).drafts.mixed;
    const question = run.questions[run.index];
    return question.options.findIndex(option => option !== question.answer);
  })()`);
  await click(`[data-plan-action="select"][data-value="${wrongIndex}"]`);
  await until(() => js('document.querySelector(".training-title span")?.textContent.includes("已答 1")'), "撤销期结束后计入提交");
  await click('[data-plan-action="finish"]');
  await click('[data-plan-action="submit"]');
  await exist(".plan-results");
  const resultHash = await js("location.hash");
  const mixedRows = () => [...fixture.records.values()].filter(row => row.body?.run?.mode === "mixed");
  assert.equal(mixedRows().length, 0);
  await js(`import("./activities.js").then(({ storeActivities }) => storeActivities([{
    id: "offline-nback", game: "nback", mode: "4", elapsed: 52800, at: Date.now(),
    score: 15, total: 24, wrong: 1, missed: 8, passed: false,
    settings: { depth: 4, amount: 24, interval: 1400 },
  }, {
    id: "offline-span", game: "span", mode: "reverse", elapsed: 43200, at: Date.now(),
    score: 6, total: 8, passed: true, settings: { mode: "reverse", amount: 8, digits: 6, interval: 700 },
  }]))`);
  await js('location.hash = "#settings"');
  await status("待同步 10 项");
  await network(false);
  await until(() => mixedRows().length === 8, "限时练习离线记录补传");
  await status("待同步 0 项");
  const mixedRun = mixedRows()[0].body.run.id;
  assert.equal(fixture.groups.get(mixedRun).amount, 8);
  assert.equal([...fixture.stored.values()].filter(row => row.runRef === mixedRun).length, 8);
  assert.ok(mixedRows().every(row => !Object.hasOwn(fixture.stored.get(`attempt:${row.id}`).body.run, "settings")));
  assert.equal(mixedRows().filter(row => row.body.omitted === "skipped").length, 1);
  assert.equal(mixedRows().filter(row => row.body.omitted === "unanswered").length, 6);
  await navigate(0);
  await until(() => js(`(async () => {
    const { readAttempts } = await import("./learning.js");
    return (await readAttempts()).filter(entry => entry.run?.id === ${JSON.stringify(mixedRun)}).length === 8;
  })()`), "另一端恢复同组全部题目");
  const rawRun = await js(`new Promise((resolve, reject) => {
    const request = indexedDB.open("xingce-assistant:" + location.pathname);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(["attempts", "runs"]);
      const group = tx.objectStore("runs").get(${JSON.stringify(mixedRun)});
      const entries = tx.objectStore("attempts").getAll();
      tx.oncomplete = () => {
        db.close();
        resolve({ group: group.result, compact: entries.result.filter(item =>
          item.run?.id === ${JSON.stringify(mixedRun)} && item.sharedRun && !item.run.settings).length });
      };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  })`);
  assert.equal(rawRun.group.amount, 8);
  assert.equal(rawRun.compact, 8);
  await until(async () => (await games()).includes("offline-nback"), "另一端拉取 N 步回溯成绩");
  await until(async () => (await games()).includes("offline-span"), "另一端拉取数字广度成绩");
  assert.deepEqual(await js(`import("./activities.js").then(async api => {
    const records = await api.readActivities();
    const back = records.find(entry => entry.id === "offline-nback");
    const span = records.find(entry => entry.id === "offline-span");
    return [back.score, back.wrong, back.missed, back.settings.interval, span.settings.digits, span.mode];
  })`), [15, 1, 8, 1400, 6, "reverse"]);
  await js(`location.hash = ${JSON.stringify(resultHash)}`);
  await exist(".plan-results");
  assert.equal(await js('document.querySelectorAll(".plan-review summary").length'), 8);
  await js('location.hash = "#memory"');
  await exist('[data-action="start-memory"]');
  assert.match(await contents(".memory-summary h2"), /1 题到期/);
  console.log("通过 · 限时综合练习离线提交、联网补传，另一端保留跳过和未答状态，并为同步后的错题排期");

  await network(true);
  await js('location.hash = "#fill"');
  await click('[data-m="preset"][data-value="annual"]');
  await click('[data-m="save-preset"]');
  await js('location.hash = "#presets"');
  await exist(".preset-library li");
  assert.match(await contents(".preset-library"), /年均增长率/);
  const presetRows = () => [...fixture.records.values()].filter(row => row.kind === "preference" && row.id.startsWith("preset."));
  assert.equal(presetRows().length, 0);
  await network(false);
  await until(() => presetRows().length === 1, "离线预设补传");

  await navigate(1);
  await js('location.hash = "#presets"');
  await until(async () => /年均增长率/.test(await contents(".preset-library") ?? ""), "预设出现在第二台设备");
  await click('[data-preset-start]');
  await exist(".configured-round .question-chart");
  await js('location.hash = "#calc"');
  await click('[data-m="save-preset"]');
  await until(() => presetRows().length === 2, "第二台设备上传自己的预设");
  await js('location.hash = "#presets"');
  await until(() => js('document.querySelectorAll(".preset-library li").length === 2'), "两端预设并存");
  await click('[data-preset-remove][aria-label*="年均增长率"]');
  await until(() => presetRows().some(row => row.body.deleted === true), "删除预设传播");
  await navigate(0);
  await js('location.hash = "#presets"');
  await until(async () => {
    const list = await contents(".preset-library");
    return /两位数加减/.test(list ?? "") && !/年均增长率/.test(list ?? "");
  }, "另一端收到删除且保留新建预设");
  console.log("通过 · 预设离线补传、跨端直接开练、并存及删除同步");

  fixture.setDatabaseUsage({ used_bytes: 479000000, limit_bytes: 500000000, sync_table_bytes: 425000000 });
  await js('location.hash = "#settings"');
  await click('[data-action="sync-now"]');
  await space("已达 90%");
  await space("约剩 21 MB");
  await space("425 MB");
  await space("54 MB");
  await exist(".cloud-space-notice [data-action=export]");
  fixture.setPushFailure({ status: 402, code: "quota_exceeded" });
  await seed("quota-held");
  await click('[data-action="sync-now"]');
  await status("云端额度受限");
  assert.ok((await ids()).includes("quota-held"));
  assert.equal(fixture.records.has("attempt:quota-held"), false);
  fixture.setPushFailure(null);
  await click('[data-action="sync-now"]');
  await until(() => fixture.records.has("attempt:quota-held"), "云端恢复后补传本地待同步记录");
  await status("已同步");
  console.log("通过 · 旧版容量接口兼容，同步表占用拆分、90% 备份入口及额度恢复后补传");

  const draftRow = (slot, id) => [...fixture.records.values()]
    .filter(row => row.id.startsWith("draft.") && row.body?.slot === slot && row.body.draft?.id === id)
    .sort((a, b) => b.revision - a.revision)[0];
  const localRound = () => js('JSON.parse(localStorage.getItem("xingce:round-draft:" + location.pathname))?.round');
  const roundPosition = index => until(async () => (await contents(".training-title span")) === `${index} / 10`, `第 ${index} 题`);
  const typeAnswer = async (explicit) => {
    const round = await localRound();
    const answer = explicit ?? round.config.questions[round.index].answer;
    await js(`(() => {
      const input = document.querySelector(".numeric-answer");
      input.value = ${JSON.stringify(answer)};
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await click('[data-m="numeric-submit"]');
    await exist('[data-m="next"]');
    await click('[data-m="next"]');
  };
  await js('location.hash = "#calc"');
  await click(".practice-more summary");
  await click('[name="amount"][value="10"]');
  await click('[name="pace"][value="manual"]');
  await click('[data-m="start"]');
  await roundPosition(1);
  const blank = await localRound();
  await js('location.hash = "#home"');
  await until(() => js(`!!document.querySelector('[data-draft-group="round.${blank.id}"]')`), "空白题组保留本机入口");
  await js('location.hash = "#settings"');
  await click('[data-action="sync-now"]');
  await until(async () => /已同步/.test(await contents("#sync-status") ?? ""), "空白题组同步检查完成");
  assert.equal(draftRow("round", blank.id), undefined);
  await network(true);
  await js('location.hash = "#round"');
  await roundPosition(1);
  for (let index = 1; index <= 4; index++) {
    await typeAnswer();
    await roundPosition(index + 1);
  }
  const phoneDraft = await localRound();
  assert.equal(draftRow("round", phoneDraft.id), undefined);
  assert.ok(![...fixture.records.values()].some(row => row.body?.run?.id === phoneDraft.id));
  await js('location.hash = "#home"');
  await exist('.home-resume a[href="#round"]');
  await call("Page.reload", { ignoreCache: false });
  await exist('.home-resume a[href="#round"]');
  assert.equal((await localRound()).entries.length, 4);
  await network(false);
  await until(() => draftRow("round", phoneDraft.id)?.body.draft.entries.length === 4, "第一台设备补传四题草稿");

  await navigate(1);
  const previousTablet = await localRound();
  await js(`(async () => {
    const { syncState, saveSyncState } = await import("./sync-state.js");
    const key = "progress:" + location.origin + ":fixture-user";
    const { draftProtocol, drafts, ...checkpoint } = await syncState(key);
    await saveSyncState(key, { ...checkpoint, cursor: ${Math.max(...[...fixture.records.values()].map(row => row.revision))} });
  })()`);
  await call("Page.reload", { ignoreCache: false });
  await exist("#sync-status");
  await js('location.hash = "#home"');
  const remoteRound = '.cloud-draft-group a[data-resume-draft$=".round"]';
  await until(async () => /4\/10/.test(await contents(remoteRound) ?? ""), "第二台设备看到四题进度");
  await network(true);
  await call("Page.reload", { ignoreCache: false });
  await exist(remoteRound);
  assert.equal(await js('document.querySelector(".cloud-draft-group").open'), false);
  await click(".cloud-draft-group summary");
  assert.equal(await js('document.querySelector(".cloud-draft-group").open'), true);
  await click(remoteRound);
  await roundPosition(5);
  const resumed = await localRound();
  assert.equal(resumed.id, phoneDraft.id);
  assert.deepEqual(resumed.config.questions, phoneDraft.config.questions);
  assert.deepEqual(resumed.entries, phoneDraft.entries);
  if (previousTablet) assert.equal(await js(`Object.keys(localStorage).some(key => key.includes(":archive:") &&
    JSON.parse(localStorage.getItem(key))?.draft.id === ${JSON.stringify(previousTablet.id)})`), true);
  for (let index = 5; index <= 10; index++) {
    await roundPosition(index);
    await typeAnswer();
  }
  await click('dialog [data-m="finish"]');
  await exist(".review-card");
  assert.equal(await js('document.querySelectorAll(".review-card").length'), 10);
  assert.ok(![...fixture.records.values()].some(row => row.body?.run?.id === phoneDraft.id));
  await network(false);
  await until(() => fixture.records.has(`preference:draft.end.${phoneDraft.id}`), "同步交卷状态");
  await until(() => [...fixture.records.values()].filter(row => row.body?.run?.id === phoneDraft.id).length === 10,
    "第二台设备补传完整十题成绩");
  await navigate(0);
  await until(async () => (await ids()).includes(`${phoneDraft.id}:10`), "第一台设备收到完整练习");
  await js('location.hash = "#home"');
  const finishedGroup = `[data-draft-group="round.${phoneDraft.id}"]`;
  await until(() => js(`!document.querySelector('${finishedGroup}')`), "旧设备隐藏已完成题组");
  await call("Page.reload", { ignoreCache: false });
  await exist(".home-daily");
  assert.equal(await js(`Boolean(document.querySelector('${finishedGroup}'))`), false);
  await js('location.hash = "#calc"');
  await exist('[data-m="start"]');
  assert.equal(await js('Boolean(document.querySelector(".config-actions a[href=\\"#round\\"]"))'), false);
  console.log("通过 · 空白题组留本机；离线答四题后补传，另一端离线从第五题续练，交卷后旧版入口消失");

  await click('[data-m="start"]');
  const replaceRound = 'dialog [data-m="confirm-new"]';
  if (await js(`Boolean(document.querySelector(${JSON.stringify(replaceRound)}))`)) await click(replaceRound);
  await roundPosition(1);
  await typeAnswer();
  await roundPosition(2);
  const shared = await localRound();
  await js('location.hash = "#home"');
  await until(() => draftRow("round", shared.id)?.body.draft.entries.length === 1, "同步分歧测试的共同起点");

  await navigate(1);
  await js('location.hash = "#home"');
  await until(async () => /1\/10/.test(await contents(remoteRound) ?? ""), "第二台设备看见共同起点");
  await network(true);
  await click(remoteRound);
  await roundPosition(2);
  await typeAnswer();
  await roundPosition(3);
  const correctBranch = await localRound();

  // Both browser scopes are still offline and can advance independently.
  await call("Page.navigate", { url: device[0] + "#round" });
  await roundPosition(2);
  await typeAnswer("-9999");
  await roundPosition(3);
  await js('location.hash = "#home"');
  await network(false);
  await until(() => draftRow("round", shared.id)?.body.draft.entries[1]?.selected === "-9999", "同步第一台设备的独立答案");

  await navigate(1);
  await js('location.hash = "#home"');
  const conflict = `[data-draft-conflict="round.${shared.id}"]`;
  await until(async () => /2 份不同进度/.test(await contents(`${conflict} summary`) ?? ""), "同一题组内保留两份离线进度");
  assert.equal(await js(`document.querySelectorAll('[data-draft-group="round.${shared.id}"]').length`), 1);
  await click(`${conflict} summary`);
  const conflicting = `${conflict} [data-resume-draft]`;
  await until(async () => /另存继续/.test(await contents(conflicting) ?? ""), "分歧版本可选");
  await click(conflicting);
  await roundPosition(3);
  const copied = await localRound();
  assert.notEqual(copied.id, shared.id);
  assert.equal(copied.entries[1].selected, "-9999");
  assert.equal(await js(`Object.keys(localStorage).some(key => key.includes(":archive:") &&
    JSON.parse(localStorage.getItem(key))?.draft.entries[1]?.selected === ${JSON.stringify(correctBranch.entries[1].selected)})`), true);
  console.log("通过 · 同一题组两台设备离线填写不同答案，恢复联网后保留两份草稿，并可另存为独立题组");

  const readDraft = (name, expression) => js(`JSON.parse(localStorage.getItem("xingce:${name}:" + location.pathname))${expression}`);
  await js('location.hash = "#reasoning"');
  await click('[data-reason="start"]');
  await click('[data-reason="choice"][data-value="0"]');
  await click('[data-reason="confirm"]');
  await click('[data-reason="next"]');
  const reasoning = await readDraft("reasoning-draft", ".session");
  assert.equal(reasoning.index, 1);
  await js('location.hash = "#one-table/random"');
  await exist(".one-table-guided");
  await js(`(() => {
    const input = document.querySelector(".numeric-answer");
    input.value = "123";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await click('[data-m="field-save-next"]');
  const table = await readDraft("table-draft", ".modes.random");
  await js('location.hash = "#mixed"');
  await click("[data-plan-form] button[type=submit]");
  await click('[data-plan-action="skip"]');
  const timed = await readDraft("plan-draft", ".drafts.mixed");
  await js('location.hash = "#home"');
  await until(() => draftRow("reasoning", reasoning.id)?.body.draft.index === 1 &&
    draftRow("table", table.id)?.body.draft.answers[0] === "123" &&
    draftRow("mixed", timed.id)?.body.draft.deadline === timed.deadline, "同步数字推理、一表通算及限时草稿");
  await navigate(0);
  await js('location.hash = "#home"');
  await exist(".cloud-draft-group");
  await until(() => js('Number(document.querySelector(".cloud-draft-group > summary .cloud-draft-count").textContent.split(" ")[0]) >= 3'),
    "同步草稿分组按题组计数");
  await click(".cloud-draft-group summary");
  await click('[data-resume-draft$=".reasoning"]');
  await exist('[data-reason="choice"]');
  const restoredReasoning = await readDraft("reasoning-draft", ".session");
  assert.deepEqual([restoredReasoning.id, restoredReasoning.index, restoredReasoning.entries], [reasoning.id, 1, reasoning.entries]);
  await js('location.hash = "#home"');
  await click('[data-resume-draft$=".table"]');
  await exist(".one-table-guided");
  const restoredTable = await readDraft("table-draft", ".modes.random");
  assert.deepEqual([restoredTable.id, restoredTable.data, restoredTable.answers, restoredTable.index],
    [table.id, table.data, table.answers, table.index]);
  await js('location.hash = "#home"');
  await click('[data-resume-draft$=".mixed"]');
  await exist("#plan-clock");
  const restoredTimed = await readDraft("plan-draft", ".drafts.mixed");
  assert.deepEqual([restoredTimed.id, restoredTimed.index, restoredTimed.deadline, restoredTimed.items[0].skipped],
    [timed.id, timed.index, timed.deadline, true]);
  console.log("通过 · 跨端恢复数字推理题组、一表通算数据和输入，以及限时组原截止时间");

  const deleteGroup = `[data-draft-group="round.${shared.id}"]`;
  const savedBefore = await ids();
  await js('location.hash = "#home"');
  await exist(deleteGroup);
  const conflictSummary = `${deleteGroup} summary`;
  if (await js(`Boolean(document.querySelector('${conflictSummary}'))`)) await click(conflictSummary);
  const deleteDraft = `${deleteGroup} [data-remove-draft]`;
  await call("Emulation.setTouchEmulationEnabled", { enabled: true });
  await js(`document.querySelector('${deleteDraft}').scrollIntoView({ block: "center", behavior: "instant" })`);
  await tap(deleteDraft);
  await exist("#discard-draft-label");
  assert.equal(await js('document.activeElement.id'), "discard-draft-label", "触屏删除弹层聚焦标题");
  assert.equal(await js('getComputedStyle(document.querySelector("[data-cancel-draft]")).outlineStyle'), "none");
  await tap("[data-cancel-draft]");
  await until(() => js(`document.querySelector('${deleteDraft}').dataset.dialogReturnFocus === "pointer"`),
    "触屏关闭确认框后返回删除按钮");
  assert.deepEqual(await js(`(() => {
    const button = document.querySelector('${deleteDraft}');
    return [document.activeElement === button, getComputedStyle(button).outlineStyle];
  })()`), [true, "none"]);
  await exist(deleteGroup);
  assert.equal(fixture.records.has(`preference:draft.end.${shared.id}`), false);
  await call("Emulation.setTouchEmulationEnabled", { enabled: false });
  await network(true);
  await call("Emulation.setFocusEmulationEnabled", { enabled: true });
  await js(`document.querySelector('${deleteDraft}').focus()`);
  await pressKey("Enter", "Enter", 13, "\r");
  await exist("[data-cancel-draft]");
  assert.deepEqual(await js(`(() => {
    const button = document.querySelector("[data-cancel-draft]");
    const { outlineWidth, outlineOffset } = getComputedStyle(button);
    return [document.activeElement === button, outlineWidth, outlineOffset];
  })()`), [true, "1px", "-3px"], "键盘打开时取消是默认安全选项，焦点线在按钮内部");
  await pressKey("Escape", "Escape", 27);
  await until(() => js(`document.querySelector('${deleteDraft}').dataset.dialogReturnFocus === "keyboard"`),
    "键盘关闭确认框后返回删除按钮");
  assert.deepEqual(await js(`(() => {
    const button = document.querySelector('${deleteDraft}');
    const { outlineWidth, outlineOffset } = getComputedStyle(button);
    return [document.activeElement === button, outlineWidth, outlineOffset];
  })()`), [true, "1px", "-3px"]);
  await pressKey("Enter", "Enter", 13, "\r");
  await call("Emulation.setFocusEmulationEnabled", { enabled: false });
  await click("[data-confirm-draft]");
  assert.equal(await js(`Boolean(document.querySelector('${deleteGroup}'))`), false);
  await call("Page.reload", { ignoreCache: false });
  await exist(".home-daily");
  assert.equal(await js(`Boolean(document.querySelector('${deleteGroup}'))`), false);
  assert.ok((await ids()).includes(savedBefore[0]));
  await network(false);
  await until(() => fixture.records.get(`preference:draft.end.${shared.id}`)?.body.discarded === true &&
    ![...fixture.records.values()].some(row => row.body?.draft?.id === shared.id), "联网后同步删除并清空云端草稿内容");
  await navigate(1);
  await js('location.hash = "#home"');
  const independentGroup = `[data-draft-group="round.${copied.id}"]`;
  await exist(independentGroup);
  await until(() => js(`!document.querySelector('${deleteGroup}')`), "另一台设备隐藏已删除组");
  const savedAfter = await ids();
  assert.ok(savedBefore.every(id => savedAfter.includes(id)));
  console.log("通过 · 草稿删除可取消，离线删除刷新保留，联网后双端移除，历史与另存的独立题组保留");

  const wrong = (key, id = key) => js(`(async () => {
    const { generateQuestion } = await import("./questions.js");
    const { storeAttempts } = await import("./learning.js");
    const question = { ...generateQuestion("toFraction"), key: ${JSON.stringify(key)} };
    const selected = question.options.find(option => option !== question.answer);
    const at = Date.now();
    await storeAttempts([{ id: ${JSON.stringify(id)}, question, at, elapsed: 1000, selected }]);
    return at;
  })()`);
  const wrongButton = id => `[data-action="remove-mistake"][data-id="${id}"]`;
  const removedInList = id => until(() => js(`!document.querySelector('${wrongButton(id)}')`), `${id} 已从错题本移除`);
  const localOnly = "v74-local-removal";
  const sharedWrong = "v75-synced-removal";
  const legacyAt = await wrong(localOnly);
  await wrong(sharedWrong);
  await js(`localStorage.setItem("xingce:removed-mistakes:" + location.pathname, ${JSON.stringify(JSON.stringify({ [localOnly]: legacyAt }))})`);
  await until(() => fixture.records.has(`attempt:${localOnly}`) && fixture.records.has(`attempt:${sharedWrong}`), "两道原作答已同步");
  await navigate(0);
  await js('location.hash = "#mistakes"');
  await exist(wrongButton(localOnly));
  await exist(wrongButton(sharedWrong));

  await navigate(1);
  await js('location.hash = "#stats"');
  await until(async () => /上次同步/.test(await contents("#stats-sync-status") ?? ""), "学习统计显示上次同步");
  const metrics = await contents(".metric-grid");
  await network(true);
  await js('location.hash = "#mistakes"');
  await exist(wrongButton(sharedWrong));
  await removedInList(localOnly);
  await click(wrongButton(sharedWrong));
  await click("[data-confirm-mistake]");
  await removedInList(sharedWrong);
  assert.ok((await ids()).includes(sharedWrong));
  await js('location.hash = "#stats"');
  await exist("#stats-sync-status");
  assert.equal(await contents(".metric-grid"), metrics);
  assert.ok(![...fixture.records.values()].some(row => row.id.startsWith("mistake.")));

  const offlineAnswer = "v75-offline-stat-attempt";
  await wrong(offlineAnswer);
  await until(async () => /待上传 1 条学习记录/.test(await contents("#stats-sync-status") ?? ""), "学习统计显示离线记录待上传");
  await call("Page.reload", { ignoreCache: false });
  await until(async () => /上次同步.*待上传 1 条学习记录/.test(await contents("#stats-sync-status") ?? ""), "离线重开保留同步时间和待上传数");
  await network(false);
  await until(() => fixture.records.has(`attempt:${offlineAnswer}`) &&
    [...fixture.records.values()].some(row => row.id.startsWith("mistake.") && row.body?.id === sharedWrong), "重连补传作答和新版移除");
  await until(async () => /上次同步/.test(await contents("#stats-sync-status") ?? "") &&
    !/待上传/.test(await contents("#stats-sync-status") ?? ""), "补传后清除提示");
  assert.ok(![...fixture.records.values()].some(row => row.id.startsWith("mistake.") && row.body?.id === localOnly));
  assert.ok(fixture.records.get(`attempt:${sharedWrong}`)?.body);

  // Replay the removal if that device's old client had already passed this revision.
  await network(true);
  await navigate(0);
  await js(`(async () => {
    const { syncState, saveSyncState } = await import("./sync-state.js");
    const key = "progress:" + location.origin + ":fixture-user";
    const { mistakeProtocol, ...progress } = await syncState(key);
    await saveSyncState(key, { ...progress, cursor: ${Math.max(...[...fixture.records.values()].map(row => row.revision))} });
  })()`);
  await network(false);
  await status("已同步");
  await js('location.hash = "#mistakes"');
  await exist(wrongButton(localOnly));
  await removedInList(sharedWrong);
  assert.ok((await ids()).includes(sharedWrong));
  await wrong(sharedWrong, "v75-synced-removal-new-miss");
  await js('window.dispatchEvent(new Event("focus"))');
  await exist(wrongButton("v75-synced-removal-new-miss"));
  await until(() => fixture.records.has("attempt:v75-synced-removal-new-miss"), "新一次答错已上传");
  await navigate(1);
  await until(async () => (await ids()).includes("v75-synced-removal-new-miss"), "原端收到新答错记录");
  await js('location.hash = "#mistakes"');
  await exist(wrongButton("v75-synced-removal-new-miss"));
  await removedInList(localOnly);
  console.log("通过 · 本机旧移除不上传、新移除断网补传及旧游标补读，保留历史与统计，再答错双端重收录");


  const activityIds = ["v78-text-delete", "v78-rotation-one", "v78-rotation-two"];
  const activityFixtures = activityIds.map((id, index) => ({
    id, game: index === 0 ? "text" : "rotate", mode: index === 0 ? "standard" : "level2",
    score: 4, total: 5, elapsed: 5000, at: 1700000000000 + index, passed: true,
  }));
  activityFixtures[0].review = [{ prompt: "找出不同的字", answer: "第 2 格", expected: "第 2 格", elapsed: 1200, outcome: "right" }];
  await js(`import("./activities.js").then(api => api.storeActivities(${JSON.stringify(activityFixtures)}))`);
  await until(() => activityIds.every(id => fixture.records.has(`activity:${id}`)), "三条训练历史已上传");
  await navigate(0);
  await until(async () => { const records = await games(); return activityIds.every(id => records.includes(id)); }, "另一设备已保存这三条训练历史");
  assert.deepEqual(await js(`import("./activities.js").then(async api => (await api.readActivities())
    .find(item => item.id === "${activityIds[0]}").review)`), activityFixtures[0].review);
  await navigate(1);
  await network(true);
  await js('location.hash = "#mind-history"');
  const single = '[data-mind="history-delete"][data-value="v78-text-delete"]';
  await click(single);
  await click("[data-mind-history-cancel]");
  await exist(single);
  await click(single);
  await click("[data-mind-history-confirm]");
  await until(async () => !(await games()).includes(activityIds[0]), "单条删除留在本机");
  await js(`(() => {
    const select = document.querySelector("[data-mind-filter]");
    select.value = "rotate";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await click('[data-mind="history-manage"]');
  await click('[data-mind="history-select-all"]');
  assert.equal(await contents("#mind-history-selected"), "已选 2 条");
  await click('[data-mind="history-select-all"]');
  assert.equal(await contents("#mind-history-selected"), "已选 0 条");
  await click('[data-mind="history-select-all"]');
  await click('[data-mind="history-delete-selected"]');
  await click("[data-mind-history-confirm]");
  await until(async () => { const remaining = await games(); return activityIds.every(id => !remaining.includes(id)); }, "筛选后批量删除两条图形旋转");
  await call("Page.reload", { ignoreCache: false });
  await exist(".mind-history-tools");
  assert.ok((await games()).includes("grid"));
  assert.equal(await js(`import("./activities.js").then(api => api.storeActivities(${JSON.stringify(activityFixtures)}))`), 0);
  assert.ok(![...fixture.records.values()].some(row => row.id.startsWith("activity-removed.")));
  await network(false);
  await until(() => [...fixture.records.values()].filter(row => row.id.startsWith("activity-removed.") &&
    activityIds.includes(row.body.id)).length === 3, "联网后补传三条训练历史删除标记");
  await navigate(0);
  await until(async () => { const remaining = await games(); return activityIds.every(id => !remaining.includes(id)); }, "另一设备收到删除");
  assert.equal(await js(`import("./activities.js").then(api => api.storeActivities(${JSON.stringify(activityFixtures)}, { fromCloud: true }))`), 0);
  assert.ok((await games()).includes("grid"));
  console.log("通过 · 思维作答明细跨端同步，历史删除可取消、筛选后批量删除及断网补传，旧备份和迟到成绩不复活");

  const [firstDelete, secondDelete, keep] = ["v81-calc-delete-a", "v81-calc-delete-b", "v81-calc-keep"];
  const deleted = [firstDelete, secondDelete];
  for (const id of [...deleted, keep]) await seed(id, true);
  await until(() => [...deleted, keep].every(id => fixture.records.has(`attempt:${id}`)), "批量删除前原作答已上传");
  await navigate(1);
  await until(async () => {
    const saved = await ids();
    return [...deleted, keep].every(id => saved.includes(id));
  }, "另一设备已接收待删除和保留题组");
  await network(true);
  await js('location.hash = "#history/calc"');
  await click('[data-m="manage-history"]');
  for (const id of deleted) await click(`[data-history-select][value="${id}"]`);
  await click('[data-m="delete-selected-history"]');
  assert.equal(await contents("dialog[open] h2"), "删除 2 组练习？");
  assert.match(await contents(".history-deletion-impact"), /2 条作答/);
  await click('[data-m="confirm-delete-history"]');
  const filtered = async () => {
    const saved = await ids();
    return saved.includes(keep) && deleted.every(id => !saved.includes(id));
  };
  await until(filtered, "断网删除选中的两个题组");
  await call("Page.reload", { ignoreCache: false });
  await exist("[data-history-filter]");
  await until(filtered, "断网重开保留删除结果");
  assert.ok(deleted.every(id => fixture.records.get(`attempt:${id}`).body));
  await network(false);
  await until(() => deleted.every(id => fixture.records.get(`attempt:${id}`).body === null), "重连补传题组删除");
  await navigate(0);
  await until(filtered, "另一设备应用删除并保留未选题组");
  console.log("通过 · 题组批量删除断网重开、联网补传与双端合并，保留未选作答");
}
