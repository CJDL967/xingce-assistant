import { openHistory, requestResult } from "./history-store.js";
import { trackLocalWrite } from "./local-writes.js";

const path = new URL("./", import.meta.url).pathname;
const connection = openHistory(`xingce-assistant:mistake-removals:${path}`, "removals");
const prefix = "mistake.";
const valid = item => typeof item?.id === "string" && item.id.length > 0 && item.id.length <= 200 &&
  Number.isSafeInteger(item.at) && item.at > 0 && item.at <= 8.64e15;

export async function readMistakeRemovals() {
  const db = await connection();
  const rows = await requestResult(db.transaction("removals").objectStore("removals").getAll());
  return Object.fromEntries(rows.map(({ id, at }) => [id, at]));
}

function mergeRecords(rows, fromCloud) {
  const latest = new Map();
  for (const row of rows.filter(valid)) {
    if (!latest.has(row.id) || latest.get(row.id).at < row.at) latest.set(row.id, row);
  }
  if (!latest.size) return Promise.resolve(false);
  return connection().then(db => new Promise((resolve, reject) => {
    const transaction = db.transaction(["removals", "sync-queue"], "readwrite");
    const removals = transaction.objectStore("removals");
    const queue = transaction.objectStore("sync-queue");
    let changed = false;
    transaction.oncomplete = () => resolve(changed);
    transaction.onabort = () => reject(transaction.error);
    for (const row of latest.values()) {
      const stored = removals.get(row.id);
      stored.onsuccess = () => {
        const newer = !stored.result || stored.result.at < row.at;
        if (newer) {
          removals.put(row);
          changed = true;
        }
        if (fromCloud) {
          const pending = queue.get(row.id);
          pending.onsuccess = () => {
            if (pending.result?.at <= row.at) queue.delete(row.id);
          };
        } else if (newer) queue.put(row);
      };
    }
  }));
}

export const removeMistakesLocally = rows => trackLocalWrite(mergeRecords(rows, false));

async function wireId({ id, at }) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  // Separate, immutable IDs keep two devices from overwriting each other's cutoff.
  return `${prefix}${hash}.${at}`;
}

export async function pendingMistakeRemovals() {
  const db = await connection();
  const queued = await requestResult(db.transaction("sync-queue").objectStore("sync-queue").getAll());
  return Promise.all(queued.map(async body => ({ kind: "preference", id: await wireId(body), body, seed: true })));
}

export const isMistakeRemoval = row => row.kind === "preference" && typeof row.id === "string" && row.id.startsWith(prefix);

export async function mergeCloudMistakeRemovals(rows) {
  const verified = await Promise.all(rows.map(async row =>
    valid(row.body) && row.id === await wireId(row.body) ? row.body : undefined));
  return mergeRecords(verified.filter(Boolean), true);
}
