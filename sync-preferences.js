import { analysisTypes, defaultCustom, difficultyLabels, fillQuestionLimits, practicalTypes, presets, validateCustom } from "./calculation.js";
import { reasoningTypes } from "./reasoning.js";

const key = `xingce:preferences:${new URL("./", import.meta.url).pathname}`;
const oneOf = (...values) => value => values.includes(value);
const member = choices => value => typeof value === "string" && Object.hasOwn(choices, value);
const integer = (min, max) => value => (typeof value === "number" || typeof value === "string" && /^\d+$/.test(value)) &&
  Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max;
const flag = value => typeof value === "boolean";
const pace = oneOf("correct", "all", "manual");
const amount = presets => value => typeof value === "string" && [...presets, "custom"].includes(value);
const powerDefaults = { baseMode: "range", baseMin: 2, baseMax: 20, baseDigits: 2, powers: [2] };

function validCustom(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (value.kind !== undefined && !["power", "standard"].includes(value.kind)) return false;
  const defaults = { ...defaultCustom, ...powerDefaults };
  for (const [name, fallback] of Object.entries(defaults)) {
    const part = value[name];
    if (part === undefined) continue;
    if (Array.isArray(fallback)) {
      const choices = name === "powers" ? [2, 3] : ["+", "−", "×", "÷"];
      if (!Array.isArray(part) || !part.length || !part.every(choice => choices.includes(choice))) return false;
    } else if (typeof fallback === "number") {
      if (!Number.isSafeInteger(part) || Math.abs(part) > 9999) return false;
    } else if (!["digits", "fixed", "range"].includes(part)) return false;
  }
  return !validateCustom({ ...defaults, ...value });
}

const fields = {
  calc: { selected: member(presets), amount: amount(["10", "15"]), customAmount: integer(5, 100), pace, custom: validCustom },
  fill: { selected: member(analysisTypes), amount: amount(["default"]), customAmount: integer(fillQuestionLimits.min, fillQuestionLimits.max), pace, quick: flag },
  practical: { type: member(practicalTypes), difficulty: member(difficultyLabels), amount: amount(["5", "10", "15", "20", "25"]),
    customAmount: integer(1, 50), presentation: oneOf("material", "formula") },
  reasoning: { selected: value => Array.isArray(value) && value.every(member(reasoningTypes)) },
};

export function readPreferences() {
  try { return JSON.parse(localStorage.getItem(key)) ?? {}; }
  catch { return {}; }
}

function fieldFor(id) {
  const [mode, name, extra] = id.split(".");
  if (extra !== undefined || !Object.hasOwn(fields, mode) || !Object.hasOwn(fields[mode], name)) return;
  return { mode, name, valid: fields[mode][name] };
}

export function localSyncPreferences() {
  const preferences = readPreferences();
  return Object.entries(fields).flatMap(([mode, options]) => Object.entries(options)
    .filter(([name, valid]) => valid(preferences[mode]?.[name]))
    .map(([name]) => ({ kind: "preference", id: `${mode}.${name}`, body: preferences[mode][name] })));
}

export function acceptCloudPreference(id, body, lastKnown, pending) {
  const field = fieldFor(id);
  if (!field || !field.valid(body)) return false;
  const { mode, name } = field;
  const preferences = readPreferences();
  const localValue = preferences[mode]?.[name];
  if (pending || lastKnown !== undefined && JSON.stringify(localValue) !== lastKnown) return false;
  preferences[mode] = { ...preferences[mode], [name]: body };
  localStorage.setItem(key, JSON.stringify(preferences));
  return true;
}
