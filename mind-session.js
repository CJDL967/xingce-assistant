import { mindNames } from "./mind-model.js";

export const mindReviewLimit = 10000;

export function validMindReview(rows) {
  const text = value => typeof value === "string" && value.length <= 512;
  const figure = cells => Array.isArray(cells) && [9, 16, 25, 36].includes(cells.length) &&
    cells.every(cell => cell === 0 || cell === 1);
  const figures = value => value === undefined || Array.isArray(value) && value.length <= 2 && value.every(figure);
  const choices = value => value === undefined || Array.isArray(value) && value.length <= 16 &&
    value.every(choice => choice && text(choice.label) && (choice.figure === undefined || figure(choice.figure)));
  const coordinate = value => Number.isInteger(value) && value >= 0 && value < 6;
  const cube = value => value === undefined || Array.isArray(value) && value.length === 6 &&
    value.every(tile => tile && typeof tile.label === "string" && /^[A-F]$/.test(tile.label) &&
      coordinate(tile.row) && coordinate(tile.col));
  return Array.isArray(rows) && rows.length <= mindReviewLimit && rows.every(row => row &&
    text(row.prompt) && text(row.answer) && text(row.expected) &&
    Number.isSafeInteger(row.elapsed) && row.elapsed >= 0 &&
    ["right", "wrong", "skipped"].includes(row.outcome) &&
    figures(row.questionFigures) && figures(row.answerFigures) && figures(row.expectedFigures) &&
    choices(row.choices) && cube(row.cubeTiles));
}

export function mindCheckpoint(state, now) {
  const clock = state.pausedAt ?? now;
  return JSON.stringify({ version: 1, clock, state: { ...state, savedAt: Date.now(), pausedAt: undefined,
    pairMatched: state.pairMatched && [...state.pairMatched],
    match: state.match && { ...state.match, matched: [...state.match.matched] } } });
}

export function restoreMindCheckpoint(raw, game, now) {
  try {
    const snapshot = JSON.parse(raw);
    const state = snapshot?.state;
    if (snapshot?.version !== 1 || state?.game !== game || !Object.hasOwn(mindNames, game) ||
        !Number.isFinite(snapshot.clock) || !Number.isFinite(state.start) ||
        typeof state.id !== "string" || !state.settings || !validMindReview(state.review)) return undefined;
    const shift = now - snapshot.clock;
    for (const key of ["start", "flashAt", "previewUntil"]) {
      if (Number.isFinite(state[key])) state[key] += shift;
    }
    if (state.back) state.back.since += shift;
    if (state.match) {
      state.match.matched = new Set(state.match.matched);
      state.match.wrong = [];
    }
    if (state.pairMatched) {
      state.pairMatched = new Set(state.pairMatched);
      if (state.pairSelected.length === 2) state.pairSelected = [];
    }
    // The same result ID makes replaying an interrupted write idempotent.
    if (state.done) state.resultSave = "failed";
    return state;
  } catch {
    return undefined;
  }
}
