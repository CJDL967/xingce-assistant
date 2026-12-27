import { mindLevel } from "./mind-levels.js";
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
    (entry.rotationReview === undefined || entry.game === "rotate" && entry.mode === "level9" &&
      Array.isArray(entry.rotationReview) && entry.rotationReview.length === entry.total && entry.total <= 30 &&
      entry.rotationReview.every(item => item && ["level2", "level3", "level4", "level5", "level6", "level8"].includes(item.mode) &&
        ["right", "wrong", "skipped"].includes(item.outcome) && count(item.elapsed, Number.MAX_SAFE_INTEGER)) &&
      entry.rotationReview.filter(item => item.outcome === "right").length === entry.score) &&
    (entry.game !== "nback" || entry.total === (entry.settings?.amount ?? nBackTrials) && count(entry.wrong, entry.total) &&
      count(entry.missed, entry.total) && entry.score + entry.wrong + entry.missed === entry.total);
}

const connection = openHistory(name, "activities");

export async function readActivities() {
  const db = await connection();
  return new Promise((resolve, reject) => {
    const request = db.transaction("activities").objectStore("activities").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function storeActivities(items, { fromCloud = false } = {}) {
  return trackLocalWrite(saveActivities(items, fromCloud));
}

async function saveActivities(items, fromCloud) {
  if (items.length === 0) return 0;
  const db = await connection();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(["activities", "sync-queue"], "readwrite");
    const store = transaction.objectStore("activities");
    const queue = fromCloud ? null : transaction.objectStore("sync-queue");
    let count = 0;
    transaction.oncomplete = () => resolve(count);
    transaction.onabort = () => reject(transaction.error);
    for (const item of items) addHistoryRecord(store, item, queue, () => count++);
  });
}

export async function pendingActivities() {
  const db = await connection();
  const keys = await requestResult(db.transaction("sync-queue").objectStore("sync-queue").getAllKeys());
  const store = db.transaction("activities").objectStore("activities");
  return (await Promise.all(keys.map(id => requestResult(store.get(id))))).filter(Boolean);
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
