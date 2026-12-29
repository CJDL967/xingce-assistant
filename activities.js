import { mindLevel } from "./mind-levels.js";
import { validMindReview } from "./mind-session.js";
import { mindNames, nBackLevels, nBackTrials } from "./mind-model.js";
import { validMindRecordSettings } from "./mind-settings.js";
import { trackLocalWrite } from "./local-writes.js";
import { acknowledgeHistory, addHistoryRecord, openHistory, requestResult } from "./history-store.js";

const name = `xingce-assistant:activities:${new URL("./", import.meta.url).pathname}`;
const modeKeys = { schulte: ["3", "4", "5", "6", "7", "8", "9"], memory: ["3", "4", "5"], twentyfour: ["normal", "challenge"],
  nback: nBackLevels, span: ["forward", "reverse"] };

export function validActivity(entry) {
  const count = (value, max) => Number.isSafeInteger(value) && value >= 0 && value <= max;
  return entry && typeof entry.id === "string" && entry.id.length > 0 && entry.id.length <= 100 &&
    Object.hasOwn(mindNames, entry.game) && ((modeKeys[entry.game] ?? ["standard"]).includes(entry.mode) || Boolean(mindLevel(entry.game, entry.mode))) &&
    count(entry.at, 8.64e15) && count(entry.elapsed, Number.MAX_SAFE_INTEGER) &&
    count(entry.total, 10000) && count(entry.score, 10000) &&
    typeof entry.passed === "boolean" && (entry.total === 0 || entry.score <= entry.total) &&
    (entry.settings === undefined || validMindRecordSettings(entry.game, entry.mode, entry.settings)) &&
    (entry.settings?.amount === undefined || entry.total === entry.settings.amount) &&
    (entry.review === undefined || validMindReview(entry.review)) &&
    (entry.rotationReview === undefined || entry.game === "rotate" && entry.mode === "level9" &&
      Array.isArray(entry.rotationReview) && entry.rotationReview.length === entry.total && entry.total <= 30 &&
      entry.rotationReview.every(item => item && ["level2", "level3", "level4", "level5", "level6", "level8"].includes(item.mode) &&
        ["right", "wrong", "skipped"].includes(item.outcome) && count(item.elapsed, Number.MAX_SAFE_INTEGER)) &&
      entry.rotationReview.filter(item => item.outcome === "right").length === entry.score) &&
    (entry.game !== "nback" || entry.total === (entry.settings?.amount ?? nBackTrials) && count(entry.wrong, entry.total) &&
      count(entry.missed, entry.total) && entry.score + entry.wrong + entry.missed === entry.total);
}

const connection = openHistory(name, "activities");

const removalKey = id => ["removed-activity", id];
const removalPrefix = "activity-removed.";
const validId = id => typeof id === "string" && id.length > 0 && id.length <= 100;

export async function readActivities() {
  const db = await connection();
  const transaction = db.transaction(["activities", "sync-queue"]);
  const [activities, keys] = await Promise.all([
    requestResult(transaction.objectStore("activities").getAll()),
    requestResult(transaction.objectStore("sync-queue").getAllKeys()),
  ]);
  // The marker also hides records a still-open older version might restore.
  const removed = new Set(keys.filter(key => Array.isArray(key) && key[0] === "removed-activity").map(key => key[1]));
  return activities.filter(item => !removed.has(item.id));
}

export function storeActivities(items, { fromCloud = false } = {}) {
  return trackLocalWrite(saveActivities(items, fromCloud));
}

async function saveActivities(items, fromCloud) {
  if (!items.length) return 0;
  const db = await connection();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(["activities", "sync-queue"], "readwrite");
    const store = transaction.objectStore("activities");
    const queue = transaction.objectStore("sync-queue");
    let count = 0;
    transaction.oncomplete = () => resolve(count);
    transaction.onabort = () => reject(transaction.error);
    for (const item of items) {
      const removed = queue.getKey(removalKey(item.id));
      removed.onsuccess = () => {
        if (removed.result === undefined) addHistoryRecord(store, item, fromCloud ? null : queue, () => count++);
      };
    }
  });
}

async function removeActivities(ids, fromCloud) {
  const keys = [...new Set(ids.filter(validId))];
  if (!keys.length) return;
  const db = await connection();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(["activities", "sync-queue"], "readwrite");
    const store = transaction.objectStore("activities");
    const queue = transaction.objectStore("sync-queue");
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
    for (const id of keys) {
      const key = removalKey(id);
      const marker = queue.get(key);
      marker.onsuccess = () => {
        if (fromCloud || !marker.result) queue.put({ id: key, sent: fromCloud });
        store.delete(id);
        queue.delete(id);
      };
    }
  });
}

export const deleteActivities = ids => trackLocalWrite(removeActivities(ids, false));

async function removalWireId(id) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
  return removalPrefix + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export const isActivityRemoval = row =>
  row.kind === "preference" && typeof row.id === "string" && row.id.startsWith(removalPrefix);

export async function mergeActivityRemovals(rows) {
  const ids = await Promise.all(rows.map(async row =>
    validId(row.body?.id) && row.id === await removalWireId(row.body.id) ? row.body.id : undefined));
  return removeActivities(ids.filter(Boolean), true);
}

export async function pendingActivities() {
  const db = await connection();
  const transaction = db.transaction(["activities", "sync-queue"]);
  const { queued, items } = await new Promise((resolve, reject) => {
    const request = transaction.objectStore("sync-queue").getAll();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const queued = request.result;
      const store = transaction.objectStore("activities");
      const removed = new Set(queued.filter(item => Array.isArray(item.id) && item.id[0] === "removed-activity").map(item => item.id[1]));
      const reads = queued.filter(item => typeof item.id === "string" && !removed.has(item.id))
        .map(item => requestResult(store.get(item.id)));
      Promise.all(reads).then(items => resolve({ queued, items }), reject);
    };
  });
  const additions = items.filter(Boolean).map(body => ({ kind: "activity", id: body.id, body }));
  const deletions = await Promise.all(queued.filter(item => Array.isArray(item.id) && item.id[0] === "removed-activity" && !item.sent)
    .map(async ({ id: [, id] }) => ({ kind: "preference", id: await removalWireId(id), body: { id }, seed: true })));
  return [...additions, ...deletions];
}

export const acknowledgeActivities = entries => acknowledgeHistory(connection, entries);

export function bestTimes(entries, game, mode, today = new Date()) {
  const matches = entries.filter(entry => entry.game === game && entry.mode === mode && entry.passed);
  const best = list => list.length ? Math.min(...list.map(entry => entry.elapsed)) : null;
  return {
    best: best(matches),
    today: best(matches.filter(entry => new Date(entry.at).toDateString() === today.toDateString())),
  };
}
