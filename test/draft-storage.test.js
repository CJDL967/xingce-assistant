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
