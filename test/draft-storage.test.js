import assert from "node:assert/strict";
import test from "node:test";
import { openDraftSlot } from "../draft-storage.js";

function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

test("接管旧标签页草稿，新标签页可接续，旧快照不能覆盖另一窗口的进度", t => {
  const local = memoryStorage();
  const originalTab = memoryStorage();
  const newTab = memoryStorage();
  const previousLocal = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const previousSession = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: local });
  const useTab = value => Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value });
  t.after(() => {
    if (previousLocal) Object.defineProperty(globalThis, "localStorage", previousLocal);
    else delete globalThis.localStorage;
    if (previousSession) Object.defineProperty(globalThis, "sessionStorage", previousSession);
    else delete globalThis.sessionStorage;
  });

  useTab(originalTab);
  originalTab.setItem("draft", '{"index":1}');
  let warned = 0;
  const original = openDraftSlot("draft", () => warned++);
  assert.equal(original.read(), '{"index":1}');
  assert.equal(local.getItem("draft"), '{"index":1}');
  assert.equal(originalTab.getItem("draft"), null);

  useTab(newTab);
  const next = openDraftSlot("draft");
  assert.equal(next.read(), '{"index":1}');
  next.write('{"index":2}');

  useTab(originalTab);
  original.write('{"index":3}');
  assert.equal(warned, 1);
  assert.equal(openDraftSlot("draft").read(), '{"index":3}');
  original.write(null);
  assert.equal(local.getItem("draft"), '{"index":2}');
});

const draftId = "cafebabe-0000-4000-8000-000000000001";
const localDevice = "cafebabe-0000-4000-8000-000000000002";
const remoteDevice = "cafebabe-0000-4000-8000-000000000003";
const anotherDevice = "cafebabe-0000-4000-8000-000000000004";

test("同一题组选最新的兼容进度，答案冲突列在同一组，交卷标记覆盖迟到快照", async () => {
  const { acceptCloudDraft, draftGroups } = await import("../draft-sync.js");
  const questions = [{}, {}, {}];
  const base = { id: draftId, mode: "calc", index: 0, entries: [], config: { questions } };
  const cloud = {};
  const source = { device: localDevice, readLocal: slot => slot === "round" ? base : undefined, closed: {}, archives: [] };
  const legacy = `draft.slot.${remoteDevice}.round`;
  const newer = `draft.run.${remoteDevice}.${draftId}.round`;
  const conflict = `draft.run.${anotherDevice}.${draftId}.round`;
  const write = (id, entries, index, revision) => acceptCloudDraft({
    id, revision, body: { version: 1, slot: "round",
      draft: { ...base, index, entries: entries.map(selected => ({ selected })) } },
  }, cloud);
  assert.equal(write(legacy, ["1"], 1, 1), true);
  assert.equal(write(newer, ["1", "2"], 2, 2), true);
  let groups = draftGroups(cloud, source);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].hasLocal, true);
  assert.deepEqual(groups[0].choices.map(item => [item.id, item.answered]), [[newer, 2]]);
  assert.equal(write(conflict, ["1", "8"], 2, 3), true);
  groups = draftGroups(cloud, source);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].choices.length, 2);
  assert.equal(acceptCloudDraft({ id: `draft.end.${draftId}`, body: { version: 1, ended: true } }, cloud), true);
  assert.equal(write(newer, ["1", "2"], 2, 4), true);
  assert.deepEqual(draftGroups(cloud, { ...source, archives: [{ slot: "round", draft: base, archive: true }] }), []);
});

test("没有实际作答的草稿留在本地，分散的表格答案、标记和输入可以合并", async () => {
  const { hasDraftWork, mergeDraftProgress } = await import("../draft-sync.js");
  const table = { id: draftId, data: [1, 2, 3, 4], answers: {}, drafts: { 0: "" } };
  assert.equal(hasDraftWork("table", table), false);
  assert.equal(hasDraftWork("table", { ...table, drafts: { 0: "42" } }), true);
  const left = { ...table, answers: { 0: "8" } };
  const right = { ...table, answers: { 1: "9" }, drafts: { 2: "1." } };
  const joined = mergeDraftProgress("table", left, right);
  assert.deepEqual(joined.answers, { 0: "8", 1: "9" });
  assert.deepEqual(joined.drafts, { 2: "1." });
  assert.equal(mergeDraftProgress("table", left, { ...right, drafts: { 0: "2" } }), undefined);

  const plan = { id: draftId, questions: [{}, {}, {}], items: [{}, {}, {}] };
  assert.equal(hasDraftWork("mixed", plan), false);
  const marked = { ...plan, items: [{ marked: true }, {}, {}] };
  assert.equal(hasDraftWork("mixed", marked), true);
  const skipped = { ...plan, items: [{ answer: "3" }, { skipped: true }, { draft: "1." }] };
  const merged = mergeDraftProgress("mixed", marked, skipped);
  assert.equal(merged.items[0].marked, true);
  assert.equal(merged.items[0].answer, "3");
  assert.equal(merged.items[1].skipped, true);
  assert.equal(merged.items[2].draft, "1.");
});
