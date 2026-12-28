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
      state.items.length === questions.length && state.items.every(item => item && typeof item === "object") &&
      state.finished === undefined : Array.isArray(state.entries) && state.entries.every(item => item && typeof item === "object")) && !state.saved;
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

function endLocalDraft(id, state) {
  if (!uuid.test(id ?? "")) return false;
  const closed = closedLocally();
  if (closed[id] !== undefined) return closed[id] === state;
  closed[id] = state;
  localStorage.setItem(`${prefix}:completed`, JSON.stringify(closed));
  notifyChange();
  return true;
}

export function closeSyncedDraft(id) {
  try { endLocalDraft(id, true); }
  catch { /* The submitted history still syncs independently. */ }
}

export function discardSyncedDraft(id) {
  return endLocalDraft(id, "discarded");
}

export function isDiscardedDraft(draft, cloud) {
  return Boolean(draft?.id && (closedLocally()[draft.id] === "discarded" || cloud[`draft.end.${draft.id}`]?.discarded));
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
  const current = Object.keys(slots).flatMap(slot => {
    const draft = localDraft(slot);
    return draft ? [{ slot, draft }] : [];
  });
  const visited = new Set();
  for (const { slot, draft } of [...current, ...archives().reverse()]) {
    if (closed[draft.id] || cloud[`draft.end.${draft.id}`]) continue;
    const id = `draft.run.${device}.${draft.id}.${slot}`;
    if (visited.has(id)) continue;
    visited.add(id);
    const live = hasDraftWork(slot, draft);
    if (!live && !sent.has(id)) continue;
    const body = live ? { version: 1, slot, draft } : { version: 1, slot, empty: true };
    const description = live ? snapshotKey(slot, draft, true) : "empty";
    if (description.length > 512_000) continue;
    const digest = live ? await crypto.subtle.digest("SHA-256", new TextEncoder().encode(description)) : null;
    const signature = digest ? `${draft.id}:${Array.from(new Uint8Array(digest),
      value => value.toString(16).padStart(2, "0")).join("")}` : description;
    if (sent.get(id) !== signature) changes.push({ kind: "preference", id, body, seed: false, signature });
    const legacyId = `draft.slot.${device}.${slot}`;
    if (cloud[legacyId]?.draft.id === draft.id && sent.get(legacyId) !== "empty") {
      changes.push({ kind: "preference", id: legacyId, body: { version: 1, slot, empty: true }, seed: false, signature: "empty" });
    }
  }
  const published = new Set([...Object.values(cloud).map(row => row.draft?.id),
    ...[...sent.values()].map(signature => signature.split(":")[0])]);
  for (const [id, state] of Object.entries(closed)) {
    const rowId = `draft.end.${id}`;
    if (published.has(id) && !cloud[rowId] && !sent.has(rowId)) {
      changes.push({ kind: "preference", id: rowId, body: { version: 1, ended: true,
        ...(state === "discarded" ? { discarded: true } : {}) }, seed: false, signature: "ended" });
    }
  }
  for (const [id, row] of Object.entries(cloud)) {
    if (row.draft && (closed[row.draft.id] === "discarded" || cloud[`draft.end.${row.draft.id}`]?.discarded)) {
      changes.push({ kind: "preference", id, body: { version: 1, slot: row.slot, empty: true }, seed: false, signature: "empty" });
    }
  }
  return changes;
}

export function acceptCloudDraft(row, cloud) {
  const [namespace, type, device, part, tail, extra] = row.id.split(".");
  if (namespace !== "draft" || row.body?.version !== 1 || extra !== undefined || !uuid.test(device ?? "")) return false;
  if (type === "end" && part === undefined && row.body.ended === true) {
    cloud[row.id] = { ended: true, ...(row.body.discarded === true ? { discarded: true } : {}) };
    return true;
  }
  const legacy = type === "slot" && tail === undefined;
  const run = type === "run" && uuid.test(part ?? "");
  const slot = legacy ? part : tail;
  if ((!legacy && !run) || !Object.hasOwn(slots, slot) || row.body.slot !== slot) return false;
  if (row.body.empty === true) {
    delete cloud[row.id];
    return true;
  }
  if (!validSnapshot(slot, row.body.draft) || (run && row.body.draft.id !== part) ||
      JSON.stringify(row.body).length > 520_000) return false;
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

const isPlan = slot => slot === "daily" || slot === "mixed";
const meaningful = value => (typeof value === "string" ? value.trim().length > 0 : value !== undefined && value !== null);

function draftInputs(slot, draft) {
  if (slot === "table") return new Map(Object.entries(draft.drafts ?? {}).filter(([, value]) => meaningful(value)));
  if (isPlan(slot)) {
    return new Map(draft.items.flatMap((item, index) =>
      meaningful(item.draft) && item.answer === undefined ? [[String(index), item.draft]] : []));
  }
  if (draft.entries[draft.index]) return new Map();
  const value = slot === "reasoning" ? draft.questions?.[draft.index]?.options?.[draft.selection] : draft.display;
  return meaningful(value) ? new Map([[String(draft.index), value]]) : new Map();
}

export function hasDraftWork(slot, draft) {
  return responseMap(slot, draft).size > 0 || draftInputs(slot, draft).size > 0 ||
    isPlan(slot) && draft.items.some(item => item.marked || item.skipped);
}

function sameValue(left, right) {
  return left === right || meaningful(left) && meaningful(right) && String(left).trim() === String(right).trim();
}

// An answer takes precedence over matching unfinished input for that question.
export function mergeDraftProgress(slot, preferred, other) {
  const definition = draft => JSON.stringify(canonical(slot === "table" ? draft.data : draft.questions ?? draft.config.questions));
  if (preferred.id !== other.id || preferred.deadline !== other.deadline || definition(preferred) !== definition(other)) return;
  const left = responseMap(slot, preferred), right = responseMap(slot, other);
  const leftInputs = draftInputs(slot, preferred), rightInputs = draftInputs(slot, other);
  for (const [i, answer] of left) {
    if ((right.has(i) && !sameValue(answer, right.get(i))) || (rightInputs.has(i) && !sameValue(answer, rightInputs.get(i)))) return;
  }
  for (const [i, input] of leftInputs) {
    if ((right.has(i) && !sameValue(input, right.get(i))) || (rightInputs.has(i) && !sameValue(input, rightInputs.get(i)))) return;
  }

  if (slot === "table") {
    const answers = { ...other.answers, ...preferred.answers };
    const drafts = Object.fromEntries([...rightInputs, ...leftInputs].filter(([index]) => !Object.hasOwn(answers, index)));
    return { ...preferred, answers, drafts };
  }
  if (isPlan(slot)) {
    const items = preferred.items.map((item, index) => {
      const extra = other.items[index];
      const selected = item.answer === undefined && extra.answer !== undefined ? extra : item;
      return { ...selected, elapsed: Math.max(item.elapsed ?? 0, extra.elapsed ?? 0),
        marked: Boolean(item.marked || extra.marked),
        skipped: selected.answer === undefined && Boolean(item.skipped || extra.skipped),
        draft: selected.answer === undefined ? leftInputs.get(String(index)) ?? rightInputs.get(String(index)) : selected.draft };
    });
    return { ...preferred, items };
  }

  // Sequential rounds store only one unconfirmed answer. Keep both versions
  // if combining them would put an unfinished input on a different question.
  const farther = other.entries.length > preferred.entries.length ||
    other.entries.length === preferred.entries.length && other.index > preferred.index ? other : preferred;
  const inputs = [...leftInputs, ...rightInputs].filter(([i]) => !farther.entries[Number(i)]);
  if (inputs.some(([i]) => Number(i) !== farther.index)) return;
  if (!inputs.length || draftInputs(slot, farther).size) return farther;
  const value = inputs[0][1];
  return slot === "reasoning" ? { ...farther, selection: farther.questions[farther.index].options.indexOf(value) } :
    { ...farther, display: value };
}

function comparableProgress(slot, draft) {
  return JSON.stringify(canonical({
    index: draft.index, entries: [...responseMap(slot, draft)], inputs: [...draftInputs(slot, draft)],
    flags: isPlan(slot) ? draft.items.map(item => [Boolean(item.marked), Boolean(item.skipped)]) : undefined,
  }));
}

export function compareDrafts(slot, left, right) {
  const combined = mergeDraftProgress(slot, left, right);
  if (!combined) return "conflict";
  const result = comparableProgress(slot, combined);
  const sameLeft = result === comparableProgress(slot, left);
  const sameRight = result === comparableProgress(slot, right);
  return sameLeft && sameRight ? "same" : sameLeft ? "behind" : sameRight ? "ahead" : "parallel";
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
  return { ...item, needsCopy, href: slots[slot][2],
    title: slot === "round" ? draft.config?.label ?? label[draft.mode] ?? "练习" :
      slot === "review" ? draft.queue?.label ?? label.review : label[slot],
    answered: responseMap(slot, draft).size,
    hasInput: draftInputs(slot, draft).size > 0,
    amount: slot === "table" ? 13 : (draft.questions ?? draft.config.questions).length,
    deadline: draft.deadline };
}

export function isClosedDraft(draft, cloud, closed = closedLocally()) {
  return Boolean(draft?.id && (closed[draft.id] || cloud[`draft.end.${draft.id}`]));
}

export function draftGroups(cloud, sources = {}) {
  try {
    const device = sources.device ?? deviceId();
    const readLocal = sources.readLocal ?? localDraft;
    const closed = sources.closed ?? closedLocally();
    const local = Object.keys(slots).flatMap(slot => {
      const draft = readLocal(slot);
      return draft && (slot !== "table" || hasDraftWork(slot, draft)) ? [{ slot, draft, local: true }] : [];
    });
    const hasLocal = item => local.some(current => current.slot === item.slot && current.draft.id === item.draft.id);
    const candidates = [...Object.entries(cloud).flatMap(([id, item]) =>
      item.device && (item.device !== device || !hasLocal(item)) && hasDraftWork(item.slot, item.draft) ? [{ ...item, id }] : []),
    ...(sources.archives ?? archives()), ...local];
    const groups = new Map();
    const work = item => responseMap(item.slot, item.draft).size * 2 + draftInputs(item.slot, item.draft).size;
    const ordered = candidates.sort((a, b) => work(b) - work(a) || Number(Boolean(b.local)) - Number(Boolean(a.local)) ||
      (b.revision ?? 0) - (a.revision ?? 0));
    for (const item of ordered) {
      const { slot, draft } = item;
      if (isClosedDraft(draft, cloud, closed)) continue;
      const id = `${slot}.${draft.id}`;
      if (!groups.has(id)) groups.set(id, []);
      const versions = groups.get(id);
      const compatible = versions.findIndex(version => mergeDraftProgress(slot, version.draft, draft));
      if (compatible < 0) {
        versions.push(item);
        continue;
      }
      const original = versions[compatible];
      const merged = mergeDraftProgress(slot, original.draft, draft);
      const fingerprint = comparableProgress(slot, merged);
      if (fingerprint === comparableProgress(slot, original.draft)) continue;
      if (fingerprint === comparableProgress(slot, draft)) versions[compatible] = item;
      else versions[compatible] = { ...original, ...(!original.id ? { id: item.id } : {}),
        local: false, merged: true, device: item.device ?? original.device, draft: merged };
    }
    return [...groups].map(([id, versions]) => {
      const choices = versions.map(item => asCard(item, versions.length > 1 && !item.local));
      return { id, title: choices[0].title, hasLocal: choices.some(hasLocal), choices };
    });
  } catch { return []; }
}

export function managedDraftRoutes() {
  return Object.keys(slots).flatMap(slot => localDraft(slot) ? [slots[slot][2]] : []);
}

export function deferDraftSettlement(slot, draft, cloud) {
  try {
    if (isClosedDraft(draft, cloud)) return true;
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
