import assert from "node:assert/strict";
import { createHash } from "node:crypto";

export const cloudScopes = ["/cloud/device-a/", "/cloud/device-b/"];

export function cloudFixture() {
  const email = "fixture@example.test";
  const token = "fixture-access-token";
  const records = new Map();
  const logins = new Map();
  let revision = 0;
  const session = { user: { email, id: "fixture-user" }, access_token: token,
    refresh_token: "fixture-refresh-token", expires_in: 3600 };

  async function serve(request, response, url) {
    const reply = (status, value) => response.writeHead(status, { "Content-Type": "application/json" })
      .end(JSON.stringify(value));
    let body;
    if (request.method === "POST") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      body = JSON.parse(Buffer.concat(chunks));
    }
    if (url.pathname === "/auth/v1/otp") {
      assert.equal(body.email, email);
      assert.equal(body.code_challenge_method, "s256");
      const redirect = new URL(url.searchParams.get("redirect_to"));
      logins.set(redirect.pathname, body.code_challenge);
      return reply(200, {});
    }
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "pkce") {
      const challenge = createHash("sha256").update(body.code_verifier).digest("base64url");
      assert.equal(challenge, logins.get(body.auth_code));
      return reply(200, session);
    }
    if (url.pathname === "/auth/v1/verify") {
      assert.equal(body.email, email);
      assert.equal(body.token, "123456");
      return reply(200, session);
    }
    if (request.headers.authorization !== `Bearer ${token}`) return reply(401, {});
    if (url.pathname === "/rest/v1/xingce_sync_records") {
      const cursor = Number(url.searchParams.get("revision").slice(3));
      return reply(200, [...records.values()].filter(row => row.revision > cursor)
        .sort((first, second) => first.revision - second.revision).slice(0, Number(url.searchParams.get("limit"))));
    }
    if (url.pathname === "/rest/v1/rpc/xingce_sync_push") {
      for (const { kind, id, body: value, seed } of body.changes) {
        const key = `${kind}:${id}`;
        const current = records.get(key);
        if (!current || kind === "attempt" && value === null && current.body !== null ||
            kind === "preference" && !seed && JSON.stringify(current.body) !== JSON.stringify(value)) {
          records.set(key, { kind, id, body: value, revision: ++revision });
        }
      }
      return reply(200, null);
    }
    if (url.pathname === "/auth/v1/logout") return reply(200, null);
    reply(404, {});
  }

  return { email, records, logins, serve };
}

export async function checkCloudSync({ js, call, click, contents, exist, until, url, fixture }) {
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
    const { storeActivities } = await import("./activities.js");
    const question = generateQuestion("toFraction");
    const id = ${JSON.stringify(id)};
    const at = Date.now();
    const run = ${mode ? '{ id, mode: "calc", label: "两位数加减", amount: 1, position: 1, started: at, settings: "快速" }' : 'undefined'};
    await storeAttempts([{ id, at, elapsed: 1200, question, selected: question.answer, run }]);
    if (id === "first") await storeActivities([{ id: "grid", game: "schulte", mode: "3", at, elapsed: 660, total: 9, score: 9, passed: true }]);
  })()`);
  const ids = () => js('import("./learning.js").then(async api => (await api.readAttempts()).map(entry => entry.id).sort())');
  const games = () => js('import("./activities.js").then(async api => (await api.readActivities()).map(entry => entry.id))');
  const enter = (name, value) => js(`document.querySelector('input[name="${name}"]').value = ${JSON.stringify(value)}`);
  const status = snippet => until(async () => (await contents("#sync-status"))?.includes(snippet), snippet);

  await navigate(0);
  await seed("first", true);
  await js(`localStorage.setItem(${JSON.stringify(prefKey(0))}, JSON.stringify({ calc: { amount: "15" } }))`);
  await navigate(1);
  await seed("second");
  await navigate(0);
  await enter("email", fixture.email);
  await click('button[name="send"]');
  await status("已申请登录邮件");
  assert.ok(fixture.logins.has(cloudScopes[0]));
  await navigate(0, `?code=${encodeURIComponent(cloudScopes[0])}`);
  await status("已同步");
  assert.equal(await js("location.search"), "");
  assert.ok(fixture.records.has("attempt:first"));

  await navigate(1);
  await enter("email", fixture.email);
  await enter("code", "123456");
  await click('button[name="verify"]');
  await status("已同步");
  assert.deepEqual(await ids(), ["first", "second"]);
  assert.deepEqual(await games(), ["grid"]);
  assert.equal(await js(`JSON.parse(localStorage.getItem(${JSON.stringify(prefKey(1))})).calc.amount`), "15");
  assert.deepEqual([...fixture.records.keys()].sort(), ["activity:grid", "attempt:first", "attempt:second", "preference:calc.amount"]);

  const network = offline => call("Network.emulateNetworkConditions",
    { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await network(true);
  await status("联网后会补传");
  await seed("offline");
  assert.deepEqual(await ids(), ["first", "offline", "second"]);
  assert.equal(fixture.records.has("attempt:offline"), false);
  await network(false);
  await until(() => fixture.records.has("attempt:offline"), "重连后自动补传");
  await status("已同步");

  await navigate(0);
  await until(async () => (await ids()).includes("offline"), "另一台设备拉取离线记录");
  const before = fixture.records.get("attempt:first").revision;
  await exist('button[data-action="sync-now"]:not([disabled])');
  await click('button[data-action="sync-now"]');
  await status("已同步");
  assert.equal(fixture.records.get("attempt:first").revision, before);
  await js('import("./learning.js").then(api => api.clearPractice("calc"))');
  await until(() => fixture.records.get("attempt:first").body === null, "清除操作上传");
  await navigate(1);
  await until(async () => !(await ids()).includes("first"), "另一台设备同步清除");
  await seed("first", true);
  assert.deepEqual(await ids(), ["offline", "second"]);
  await click('button[data-action="sync-logout"]');
  await status("本机学习数据仍可使用");
  assert.deepEqual(await ids(), ["offline", "second"]);
  assert.deepEqual(await games(), ["grid"]);
  console.log("通过 · 两套浏览器本地存储合并，邮箱回跳及验证码，断网记录重连自动补传，去重、偏好、清除及退出保留");
}
