import { validActivity } from "./activities.js";
import { restoreAttempt, splitAttempt } from "./attempt-record.js";
import { acknowledgeHistory, addHistoryRecord, openHistory, requestResult } from "./history-store.js";
import { trackLocalWrite } from "./local-writes.js";
import { deletedAttempts, markDeletedAttempts, matchingDeletedAttempts, syncState } from "./sync-state.js";
import { topics } from "./questions.js";

export const schemaVersion = 1;

const decimalPlaces = 20;
const isDecimal = value => typeof value === "string" && /^-?\d+(?:\.\d{1,20})?$/.test(value);

function scaledDecimal(value) {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  const amount = BigInt(whole + fraction.padEnd(decimalPlaces, "0"));
  return negative ? -amount : amount;
}

function toleranceBounds(question) {
  if (!Number.isInteger(question.tolerance) || question.tolerance < 0 || !isDecimal(question.answer)) return null;
  const expected = scaledDecimal(question.answer);
  const margin = (expected < 0n ? -expected : expected) * BigInt(question.tolerance);
  return { min: expected * 100n - margin, max: expected * 100n + margin };
}

function boundText(value) {
  // The tolerance multiplier adds two more decimal places for percent arithmetic.
  const places = decimalPlaces + 2;
  const digits = (value < 0n ? -value : value).toString().padStart(places + 1, "0");
  const whole = digits.slice(0, -places);
  const fraction = digits.slice(-places).replace(/0+$/, "");
  return (value < 0n ? "-" : "") + whole + (fraction ? `.${fraction}` : "");
}

export function acceptedAnswerRange(question, displayPlaces) {
  const bounds = toleranceBounds(question);
  if (!bounds) return null;
  if (Number.isInteger(displayPlaces) && displayPlaces >= 0 && displayPlaces < decimalPlaces + 2) {
    // Round inward so every displayed endpoint still passes the exact comparison.
    const step = 10n ** BigInt(decimalPlaces + 2 - displayPlaces);
    const lowerRemainder = bounds.min % step;
    const upperRemainder = bounds.max % step;
    const min = bounds.min - lowerRemainder + (lowerRemainder > 0n ? step : 0n);
    const max = bounds.max - upperRemainder - (upperRemainder < 0n ? step : 0n);
    if (min <= max) return { min: boundText(min), max: boundText(max) };
  }
  return { min: boundText(bounds.min), max: boundText(bounds.max) };
}

export function isCorrect(question, selected) {
  if (selected === null) return false;
  if (question.tolerance === undefined) {
    if (question.input === "numeric" && isDecimal(selected) && isDecimal(question.answer)) {
      return scaledDecimal(selected) === scaledDecimal(question.answer);
    }
    return selected === question.answer;
  }
  const bounds = toleranceBounds(question);
  if (!bounds || !isDecimal(selected)) return false;
  const guess = scaledDecimal(selected) * 100n;
  return guess >= bounds.min && guess <= bounds.max;
}

export function summarize(attempts) {
  attempts = attempts.filter(item => item.selected !== null);
  const total = attempts.length;
  const correct = attempts.filter(item => isCorrect(item.question, item.selected)).length;
  const elapsed = attempts.reduce((sum, item) => sum + item.elapsed, 0);
  return { total, correct, accuracy: total ? correct / total : null, average: total ? elapsed / total : null, elapsed };
}

export function reviewQueues(entries) {
  const unique = items => {
    const seen = new Set();
    return items.filter(({ question }) => {
      if (seen.has(question.key)) return false;
      seen.add(question.key);
      return true;
    });
  };
  const wrong = entry => entry.selected !== null && !isCorrect(entry.question, entry.selected);
  const skipped = entry => entry.omitted === "skipped";
  const marked = entry => entry.run?.marked === true;
  return {
    wrong: unique(entries.filter(wrong)),
    skipped: unique(entries.filter(skipped)),
    marked: unique(entries.filter(marked)),
    all: unique(entries.filter(entry => wrong(entry) || skipped(entry) || marked(entry))),
  };
}

const memoryIntervals = [1, 3, 7, 14, 30, 60, 90].map(days => days * 86_400_000);
const retryInterval = 20 * 60_000;
const chronological = (a, b) => a.at - b.at || a.id.localeCompare(b.id);

function removedBefore(attempt, removedThrough) {
  const key = attempt.question.key;
  const cutoff = Object.hasOwn(removedThrough, key) ? removedThrough[key] : undefined;
  return Number.isFinite(cutoff) && attempt.at <= cutoff;
}

export function memorySchedule(attempts, removedThrough = {}, now = Date.now()) {
  const cards = new Map();
  const sorted = attempts.filter(attempt => attempt.selected !== null && attempt.at <= now && !removedBefore(attempt, removedThrough))
    .sort(chronological);

  for (const { question, selected, at } of sorted) {
    const card = cards.get(question.key);
    if (!isCorrect(question, selected)) {
      cards.set(question.key, { question, step: 0, dueAt: card ? at + retryInterval : at });
    } else if (card && at >= card.dueAt) {
      // An early repeat can reinforce the answer but does not prove recall after the scheduled interval.
      cards.set(question.key, {
        question, step: Math.min(card.step + 1, memoryIntervals.length - 1),
        dueAt: at + memoryIntervals[card.step],
      });
    }
  }

  const ordered = [...cards.values()].sort((a, b) => a.dueAt - b.dueAt);
  return {
    due: ordered.filter(card => card.dueAt <= now),
    upcoming: ordered.filter(card => card.dueAt > now),
  };
}

export function wrongQuestions(attempts, removedThrough = {}) {
  const records = new Map();
  const sorted = [...attempts].sort(chronological);
  for (const attempt of sorted) {
    if (attempt.selected === null || removedBefore(attempt, removedThrough)) continue;
    const { question } = attempt;
    const record = records.get(question.key);
    if (!isCorrect(question, attempt.selected)) {
      records.set(question.key, { attempt, misses: (record?.misses ?? 0) + 1, resolved: false });
    } else if (record) {
      record.resolved = true;
    }
  }
  return [...records.values()].sort((a, b) => b.attempt.at - a.attempt.at);
}

export function dayKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
}

export function weekActivity(attempts, today = new Date()) {
  const counts = new Map();
  for (const { at, selected } of attempts) {
    if (selected === null) continue;
    const key = dayKey(new Date(at));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + index - 6);
    return { date, count: counts.get(dayKey(date)) ?? 0 };
  });
}

const isText = (value, max = 500) => typeof value === "string" && value.length > 0 && value.length <= max;
const modes = ["calc", "fill", "practical", "reasoning", "daily", "mixed"];
const safeNumber = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

export function validAttempt(item) {
  const question = item?.question;
  if (!question || !Object.hasOwn(topics, question.topic) || !isText(question.key, 200) ||
      !isText(question.prompt) || !isText(question.instruction, 100) || !isText(question.explanation)) return false;
  const omitted = item.selected === null;
  if (omitted ? !["daily", "mixed"].includes(item.run?.mode) || !["skipped", "unanswered"].includes(item.omitted)
    : item.omitted !== undefined) return false;
  if (question.input === "numeric") {
    const values = omitted ? [question.answer] : [question.answer, item.selected];
    if (!values.every(value => isText(value, 20) && /^-?\d+(?:\.\d+)?$/.test(value))) return false;
  } else if (!Array.isArray(question.options) || ![2, 4].includes(question.options.length) ||
      !question.options.every(value => isText(value, 80)) || new Set(question.options).size !== question.options.length ||
      !question.options.includes(question.answer) || !omitted && !question.options.includes(item.selected)) return false;
  if (question.tolerance !== undefined && (question.input !== "numeric" || ![1, 2, 3, 5].includes(question.tolerance))) return false;
  if (question.variant !== undefined && !isText(question.variant, 80)) return false;
  if (question.formula !== undefined && !isText(question.formula)) return false;
  if (question.data !== undefined) {
    const { data } = question;
    if (!data || !isText(data.title) || !Array.isArray(data.columns) || ![2, 3].includes(data.columns.length) ||
        !data.columns.every(value => isText(value, 40)) || !Array.isArray(data.rows) ||
        data.rows.length < 1 || data.rows.length > 12 || !data.rows.every(row => Array.isArray(row) && row.length === data.columns.length &&
          isText(row[0], 40) && row.slice(1).every(value => typeof value === "number" && Math.abs(value) <= 1e9))) return false;
  }
  if (item.run !== undefined) {
    const run = item.run;
    if (!run || !isText(run.id, 100) || !modes.includes(run.mode) || !isText(run.label, 180) ||
        !safeNumber(run.amount, 1, 100) || !safeNumber(run.position, 1, run.amount) ||
        !safeNumber(run.started, 0, 8.64e15) || !isText(run.settings, 250)) return false;
    if (["daily", "mixed"].includes(run.mode) &&
        (!safeNumber(run.finished, run.started, 8.64e15) || typeof run.expired !== "boolean" ||
        typeof run.marked !== "boolean")) return false;
  }
  return isText(item.id, 100) && safeNumber(item.at, 0, 8.64e15) &&
    safeNumber(item.elapsed, 0, Number.MAX_SAFE_INTEGER);
}

export function decodeBackup(raw) {
  let backup;
  try {
    backup = JSON.parse(raw);
  } catch {
    throw new Error("无法读取 JSON 文件，请选择行测助手导出的备份。");
  }
  if (backup?.app !== "xingce-assistant" || backup.version !== schemaVersion ||
      !Array.isArray(backup.attempts) || !backup.attempts.every(validAttempt)) {
    throw new Error("备份格式或版本不受支持，学习记录未改动。");
  }
  if (backup.activities !== undefined && (!Array.isArray(backup.activities) || !backup.activities.every(validActivity))) {
    throw new Error("思维训练记录格式不受支持，学习记录未改动。");
  }
  return { attempts: backup.attempts, activities: backup.activities ?? [] };
}

export const parseBackup = raw => decodeBackup(raw).attempts;

export function serializeBackup(attempts, activities = []) {
  return JSON.stringify({ app: "xingce-assistant", version: schemaVersion, exportedAt: new Date().toISOString(), attempts,
    ...(activities.length ? { activities } : {}) }, null, 2);
}

const dbName = `xingce-assistant:${new URL("./", import.meta.url).pathname}`;
const storeConnection = openHistory(dbName, "attempts", db => db.createObjectStore("runs", { keyPath: "id" }));

function expandAttempt(entry, run) {
  if (!entry.sharedRun) return entry;
  if (!run) throw new Error("Missing practice group");
  const { sharedRun, ...compact } = entry;
  return restoreAttempt(compact, run);
}

export async function readAttempts() {
  const db = await storeConnection();
  const transaction = db.transaction(["attempts", "runs"]);
  const [items, runs, removed] = await Promise.all([
    requestResult(transaction.objectStore("attempts").getAll()),
    requestResult(transaction.objectStore("runs").getAll()),
    deletedAttempts().catch(() => []),
  ]);
  const hidden = new Set(removed);
  const byId = new Map(runs.map(run => [run.id, run]));
  return items.filter(item => !hidden.has(item.id)).map(item => expandAttempt(item, byId.get(item.run?.id)));
}

export function storeAttempts(attempts) {
  return trackLocalWrite(saveAttempts(attempts));
}

async function saveAttempts(attempts, fromCloud = false) {
  if (!attempts.length) return 0;
  const deleted = await matchingDeletedAttempts(attempts.map(item => item.id));
  const db = await storeConnection();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(["attempts", "runs", "sync-queue"], "readwrite");
    const store = transaction.objectStore("attempts");
    const runs = transaction.objectStore("runs");
    const queue = transaction.objectStore("sync-queue");
    let added = 0;
    transaction.oncomplete = () => resolve(added);
    transaction.onabort = () => reject(transaction.error);
    function add(entry) {
      const pending = queue.get(entry.id);
      pending.onsuccess = () => {
        if (!pending.result?.removed) addHistoryRecord(store, entry, fromCloud ? null : queue, () => added++);
      };
    }
    const groups = new Map();
    for (const item of attempts) {
      if (deleted.has(item.id)) continue;
      if (!item.run) add(item);
      else {
        if (!groups.has(item.run.id)) groups.set(item.run.id, []);
        groups.get(item.run.id).push(item);
      }
    }
    for (const [id, items] of groups) {
      const stored = runs.get(id);
      stored.onsuccess = () => {
        const shared = stored.result ?? splitAttempt(items[0]).run;
        if (!stored.result) runs.add(shared);
        const encoded = JSON.stringify(shared);
        for (const original of items) {
          const { entry, run } = splitAttempt(original);
          add(JSON.stringify(run) === encoded ? { ...entry, sharedRun: true } : original);
        }
      };
    }
  });
}

export async function pendingAttempts() {
  const db = await storeConnection();
  const pending = await requestResult(db.transaction("sync-queue").objectStore("sync-queue").getAll());
  const transaction = db.transaction("attempts");
  const records = transaction.objectStore("attempts");
  const items = await Promise.all(pending.filter(item => !item.removed).map(item => requestResult(records.get(item.id))));
  const runs = db.transaction("runs").objectStore("runs");
  const byId = new Map();
  for (const item of items) {
    if (item?.sharedRun && !byId.has(item.run.id)) byId.set(item.run.id, requestResult(runs.get(item.run.id)));
  }
  const changes = pending.filter(item => item.removed).map(({ id }) => ({ kind: "attempt", id, body: null }));
  for (const item of items) {
    if (item) changes.push({ kind: "attempt", id: item.id, body: expandAttempt(item, await byId.get(item.run?.id)) });
  }
  return changes;
}

export const acknowledgeAttempts = entries => acknowledgeHistory(storeConnection, entries);


export function deletePracticeRuns(mode, groups, expectedIds) {
  return trackLocalWrite((async () => {
    if (!groups.size || !expectedIds.size) return false;
    const linked = Boolean(await syncState("account"));
    const db = await storeConnection();
    const ids = await new Promise((resolve, reject) => {
      const transaction = db.transaction(["attempts", "runs", "sync-queue"], "readwrite");
      const store = transaction.objectStore("attempts");
      const queue = transaction.objectStore("sync-queue");
      const attempts = store.getAll();
      const runs = transaction.objectStore("runs").getAll();
      let deleted;
      transaction.oncomplete = () => resolve(deleted);
      transaction.onabort = () => reject(transaction.error);
      attempts.onsuccess = runs.onsuccess = () => {
        if (attempts.readyState !== "done" || runs.readyState !== "done") return;
        const runModes = new Map(runs.result.map(run => [run.id, run.mode]));
        const matching = attempts.result.filter(entry => groups.has(entry.run?.id) &&
          (entry.sharedRun ? runModes.get(entry.run.id) : entry.run.mode) === mode).map(entry => entry.id);
        // Confirm the reviewed snapshot before deleting anything.
        if (matching.length !== expectedIds.size || matching.some(id => !expectedIds.has(id))) return;
        deleted = matching;
        for (const id of matching) {
          store.delete(id);
          if (linked) queue.put({ id, removed: true });
          else queue.delete(id);
        }
      };
    });
    if (!ids) return false;
    if (linked) await markDeletedAttempts(ids);
    return true;
  })());
}

export function mergeCloudAttempts(entries, removed) {
  return trackLocalWrite((async () => {
    await markDeletedAttempts(removed);
    await eraseAttempts(removed);
    return saveAttempts(entries, true);
  })());
}

async function eraseAttempts(ids, enqueue = false) {
  if (!ids.length) return;
  const db = await storeConnection();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(["attempts", "sync-queue"], "readwrite");
    const store = transaction.objectStore("attempts");
    const queue = transaction.objectStore("sync-queue");
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    for (const id of ids) {
      store.delete(id);
      if (enqueue) queue.put({ id, removed: true });
      else queue.delete(id);
    }
  });
}

export function practiceRuns(attempts, mode) {
  const grouped = new Map();
  for (const entry of attempts) {
    const run = entry.run;
    if (!run || (mode && run.mode !== mode)) continue;
    if (!grouped.has(run.id)) grouped.set(run.id, { ...run, entries: [] });
    grouped.get(run.id).entries.push(entry);
  }
  return [...grouped.values()].sort((a, b) => b.started - a.started).map(run => ({
    ...run, entries: run.entries.sort((a, b) => a.run.position - b.run.position),
  }));
}


export function practiceDeletionImpact(attempts, mode, selected, removedThrough) {
  const groups = practiceRuns(attempts, mode).filter(run => selected.has(run.id));
  const entries = groups.flatMap(run => run.entries);
  const ids = new Set(entries.map(entry => entry.id));
  const remaining = attempts.filter(entry => !ids.has(entry.id));
  const mistakeCounts = items => {
    const records = wrongQuestions(items, removedThrough);
    const mastered = records.filter(item => item.resolved).length;
    return { open: records.length - mastered, mastered };
  };
  return {
    groups, ids, answered: entries.filter(entry => entry.selected !== null).length,
    before: summarize(attempts), after: summarize(remaining),
    mistakesBefore: mistakeCounts(attempts), mistakesAfter: mistakeCounts(remaining),
  };
}


export function practiceHistory(attempts, mode, label = "", requested = 1) {
  const all = practiceRuns(attempts, mode);
  const matching = label ? all.filter(run => run.label === label) : all;
  const size = 10;
  const pages = Math.max(1, Math.ceil(matching.length / size));
  const page = Math.min(pages, Math.max(1, requested));
  return {
    all, matching, page, pages,
    visible: matching.slice((page - 1) * size, page * size),
    filteredStats: summarize(matching.flatMap(run => run.entries)),
    overallStats: summarize(all.flatMap(run => run.entries)),
  };
}
