const path = new URL("./", import.meta.url).pathname;
const prefix = `xingce:draft-sync:${path}`;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const key = name => `xingce:${name}:${path}`;
const slots = {
  round: ["round-draft", saved => saved.round, "#round"],
  review: ["review-queue", saved => saved.round, "#review-queue"],
  table: ["table-draft", saved => saved.modes?.random, "#one-table/random"],
  reasoning: ["reasoning-draft", saved => saved.session, "#reasoning-run"],
  daily: ["plan-draft", saved => saved.drafts?.daily ?? (saved.round?.mode === "daily" ? saved.round : undefined), "#plan-run/daily"],
  mixed: ["plan-draft", saved => saved.drafts?.mixed ?? (saved.round?.mode === "mixed" ? saved.round : undefined), "#plan-run/mixed"],
};
const read = storageKey => JSON.parse(localStorage.getItem(storageKey));
const notifyChange = () => window.dispatchEvent(new Event("xingce:draft-changed"));
const label = {
  calc: "基础计算", fill: "资料分析填空", practical: "资料分析实战",
  review: "错题复练", table: "一表通算", reasoning: "数字推理专项", daily: "今日训练", mixed: "限时计算",
};

function deviceId() {
  const storageKey = `${prefix}:device`;
  let id = localStorage.getItem(storageKey);
  if (!uuid.test(id ?? "")) {
    id = crypto.randomUUID();
    localStorage.setItem(storageKey, id);
  }
  return id;
}

function validSnapshot(slot, state) {
  if (!Object.hasOwn(slots, slot) || !uuid.test(state?.id ?? "")) return false;
  if (slot === "table") return state.mode === "random" && Array.isArray(state.data) && state.data.length === 4 &&
    state.data.every(Number.isFinite) && !state.confirmed;
  const questions = state.questions ?? state.config?.questions;
  return Array.isArray(questions) && questions.length > 0 && questions.length <= 100 &&
    Number.isInteger(state.index) && state.index >= 0 && state.index < questions.length &&
    (slot === "daily" || slot === "mixed" ? state.mode === slot && Array.isArray(state.items) &&
      state.items.length === questions.length : Array.isArray(state.entries)) && !state.saved;
}

export function localDraft(slot) {
  try {
    const [name, extract] = slots[slot];
    const state = extract(read(key(name)) ?? {});
    return validSnapshot(slot, state) ? state : undefined;
  } catch { return undefined; }
}

function closedLocally() {
  try { return read(`${prefix}:completed`) ?? {}; }
  catch { return {}; }
}

export function closeSyncedDraft(id) {
  if (!uuid.test(id ?? "")) return;
  try {
    const closed = closedLocally();
    if (closed[id] !== undefined) return;
    closed[id] = true;
    localStorage.setItem(`${prefix}:completed`, JSON.stringify(closed));
    notifyChange();
  } catch { /* The submitted history still syncs independently. */ }
}

function normalized(slot, draft) {
  const { active, opened, scrollTop, answeredAt, reveal, ...state } = draft;
  // Timer-only checkpoints should not upload the full question set again.
  return slot === "daily" || slot === "mixed" ? {
    ...state, items: state.items.map(({ elapsed, ...item }) => item),
  } : state;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

function snapshotKey(slot, draft, includeHandoff = false) {
  const state = normalized(slot, draft);
  if (!includeHandoff) delete state.handoffFrom;
  return JSON.stringify(canonical(state));
}

export async function draftSyncChanges(sent, cloud) {
  let device;
  try { device = deviceId(); }
  catch { return []; }
  const closed = closedLocally();
  const changes = [];
  for (const slot of Object.keys(slots)) {
    const id = `draft.slot.${device}.${slot}`;
    const draft = localDraft(slot);
    const live = draft && !closed[draft.id] && !cloud[`draft.end.${draft.id}`] &&
      !(slot === "table" && !Object.keys(draft.answers ?? {}).length && !Object.keys(draft.drafts ?? {}).length);
    // A receiving device only needs slots that actually contain a resumable draft.
    if (!live && !sent.has(id)) continue;
    const body = live ? { version: 1, slot, draft } : { version: 1, slot, empty: true };
    const description = live ? snapshotKey(slot, draft, true) : "empty";
    if (description.length > 512_000) continue;
    const digest = live ? await crypto.subtle.digest("SHA-256", new TextEncoder().encode(description)) : null;
    const signature = digest ? `${draft.id}:${Array.from(new Uint8Array(digest),
      value => value.toString(16).padStart(2, "0")).join("")}` : description;
    if (sent.get(id) !== signature) changes.push({ kind: "preference", id, body, seed: false, signature });
  }
  const published = new Set([...Object.values(cloud).map(row => row.draft?.id),
    ...[...sent.values()].map(signature => signature.split(":")[0])]);
  for (const id of Object.keys(closed)) {
    const rowId = `draft.end.${id}`;
    if (published.has(id) && !cloud[rowId] && !sent.has(rowId)) {
      changes.push({ kind: "preference", id: rowId, body: { version: 1, ended: true }, seed: false, signature: "ended" });
    }
  }
  return changes;
}

export function acceptCloudDraft(row, cloud) {
  const [, type, device, slot, extra] = row.id.split(".");
  if (row.body?.version !== 1 || extra !== undefined || !uuid.test(device ?? "")) return false;
  if (type === "end" && slot === undefined && row.body.ended === true) {
    cloud[row.id] = { ended: true };
    return true;
  }
  if (type !== "slot" || !Object.hasOwn(slots, slot) || row.body.slot !== slot) return false;
  if (row.body.empty === true) {
    delete cloud[row.id];
    return true;
  }
  if (!validSnapshot(slot, row.body.draft) || JSON.stringify(row.body).length > 520_000) return false;
  cloud[row.id] = { slot, device, draft: row.body.draft, revision: row.revision };
  return true;
}

function responseMap(slot, draft) {
  if (slot === "table") return new Map(Object.entries(draft.answers ?? {}));
  if (slot === "daily" || slot === "mixed") {
    return new Map(draft.items.flatMap((item, index) => item.answer === undefined ? [] : [[String(index), item.answer]]));
  }
  return new Map(draft.entries.map((entry, index) => [String(index), entry.selected]));
}

function draftInputs(slot, draft) {
  if (slot === "table") return new Map(Object.entries(draft.drafts ?? {}).filter(([, value]) => value !== ""));
  if (slot === "daily" || slot === "mixed") return new Map(draft.items.flatMap((item, index) =>
    item.draft && item.draft !== item.answer ? [[String(index), item.draft]] : []));
  if (draft.entries[draft.index] || (slot === "reasoning" ? draft.selection === undefined : !draft.display)) return new Map();
  const value = slot === "reasoning" ? draft.questions[draft.index].options[draft.selection] : draft.display;
  return new Map([[String(draft.index), value]]);
}

export function compareDrafts(slot, left, right) {
  const a = responseMap(slot, left), b = responseMap(slot, right);
  for (const [index, value] of a) if (b.has(index) && b.get(index) !== value) return "conflict";
  const aInputs = draftInputs(slot, left), bInputs = draftInputs(slot, right);
  for (const [index, value] of aInputs) {
    if (bInputs.has(index) && bInputs.get(index) !== value || b.has(index) && b.get(index) !== value) return "conflict";
  }
  for (const [index, value] of bInputs) if (a.has(index) && a.get(index) !== value) return "conflict";
  if (a.size < b.size && [...a.keys()].every(index => b.has(index))) return "ahead";
  if (a.size > b.size && [...b.keys()].every(index => a.has(index))) return "behind";
  if (a.size !== b.size || [...a.keys()].some(index => !b.has(index))) return "conflict";
  if (["round", "review", "reasoning"].includes(slot) && left.index !== right.index) {
    return left.index < right.index ? "ahead" : "behind";
  }
  return snapshotKey(slot, left) === snapshotKey(slot, right) ? "same" : "parallel";
}

export function archiveDraft(slot, draft) {
  const id = `${prefix}:archive:${crypto.randomUUID()}`;
  localStorage.setItem(id, JSON.stringify({ slot, draft }));
  return id;
}

export function removeDraftArchive(id) {
  if (id.startsWith(`${prefix}:archive:`)) localStorage.removeItem(id);
}

function archives() {
  return Object.keys(localStorage).filter(id => id.startsWith(`${prefix}:archive:`)).flatMap(id => {
    try {
      const item = read(id);
      return validSnapshot(item?.slot, item?.draft) ? [{ ...item, id, archive: true }] : [];
    } catch { return []; }
  });
}

function asCard(item, needsCopy) {
  const { slot, draft } = item;
  return [{ ...item, needsCopy, href: slots[slot][2],
    title: slot === "round" ? label[draft.mode] ?? "练习" : label[slot],
    answered: responseMap(slot, draft).size,
    amount: slot === "table" ? 13 : (draft.questions ?? draft.config.questions).length,
    deadline: draft.deadline }];
}

export function draftCards(cloud) {
  try {
    const device = deviceId();
    const candidates = [...Object.entries(cloud).flatMap(([id, item]) =>
      item.device && item.device !== device && !cloud[`draft.end.${item.draft.id}`] ? [{ ...item, id }] : []), ...archives()];
    const unique = new Set();
    return candidates.sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0)).flatMap(item => {
      const { slot, draft } = item;
      const local = localDraft(slot);
      const signature = snapshotKey(slot, draft);
      const superseded = !item.archive && candidates.some(other => other !== item && !other.archive && other.slot === slot &&
        other.draft.id === draft.id && compareDrafts(slot, draft, other.draft) === "ahead");
      if (superseded || unique.has(signature) || !item.archive && local?.id === draft.id &&
          ["same", "behind"].includes(compareDrafts(slot, local, draft))) return [];
      unique.add(signature);
      const needsCopy = Boolean(cloud[`draft.end.${draft.id}`]) ||
        local?.id === draft.id && ["conflict", "parallel"].includes(compareDrafts(slot, local, draft));
      return asCard(item, needsCopy);
    });
  } catch { return []; }
}

export function completedLocalDraftCards(cloud, attempts) {
  return Object.keys(slots).flatMap(slot => {
    const draft = localDraft(slot);
    if (!draft || !cloud[`draft.end.${draft.id}`]) return [];
    const completed = attempts.filter(entry => entry.run?.id === draft.id || entry.id.startsWith(`${draft.id}:`));
    const identical = [...responseMap(slot, draft)].every(([index, answer]) => completed.some(entry =>
      entry.id === `${draft.id}:${slot === "table" ? Number(index) : Number(index) + 1}` && entry.selected === answer));
    return [{ slot, href: slots[slot][2], cards: identical && !draftInputs(slot, draft).size ? [] :
      asCard({ slot, draft, id: `local.${slot}`, archive: true }, true) }];
  });
}

export function deferDraftSettlement(slot, draft, cloud) {
  try {
    if (cloud[`draft.end.${draft.id}`]) return true;
    const device = deviceId();
    return Object.values(cloud).some(item => item.slot === slot && item.device !== device &&
      item.draft.id === draft.id && item.draft.handoffFrom === device &&
      !["behind", "conflict"].includes(compareDrafts(slot, draft, item.draft)));
  } catch { return false; }
}

export function copyDraft(draft) {
  const id = crypto.randomUUID();
  return {
    ...draft, id,
    ...(draft.entries ? { entries: draft.entries.map((entry, index) => ({
      ...entry, id: `${id}:${index + 1}`, ...(entry.run ? { run: { ...entry.run, id } } : {}),
    })) } : {}),
  };
}
