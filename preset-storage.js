import { analysisTypes, difficultyLabels, fillQuestionLimits, practicalTypes, presets, validateCustom } from "./calculation.js";
import { mindLevel } from "./mind-levels.js";
import { checkMindSettings, mindFields } from "./mind-settings.js";
import { reasoningTypes } from "./reasoning.js";
import { trainingLengths, trainingLevels } from "./training-plan.js";

export const presetKey = `xingce:presets:${new URL("./", import.meta.url).pathname}`;
const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const layoutValid = value => ["forward", "reverse", "shuffle"].includes(value);

function validRecipe(recipe) {
  if (!recipe || typeof recipe !== "object" || JSON.stringify(recipe).length > 3000) return false;
  const { mode, amount, selected, layout, pen } = recipe;
  if (mode === "mind") return Object.hasOwn(mindFields, recipe.game) && recipe.options &&
    Boolean(checkMindSettings(recipe.game, recipe.options).values) &&
    (recipe.level === undefined || Boolean(mindLevel(recipe.game, recipe.level)));
  if (mode === "reasoning") return Array.isArray(selected) && selected.length > 0 &&
    selected.length <= Object.keys(reasoningTypes).length && selected.every(item => Object.hasOwn(reasoningTypes, item)) &&
    layoutValid(layout) && typeof pen === "boolean";
  if (mode === "daily" || mode === "mixed") return Object.hasOwn(trainingLengths, recipe.minutes) && Object.hasOwn(trainingLevels, recipe.level);
  if (!Number.isInteger(amount) || typeof pen !== "boolean") return false;
  if (mode === "practical") return amount >= 1 && amount <= 50 && Object.hasOwn(practicalTypes, recipe.type) &&
    Object.hasOwn(difficultyLabels, recipe.difficulty) && ["material", "formula"].includes(recipe.presentation);
  if (!layoutValid(layout) || !["correct", "manual", "all"].includes(recipe.pace)) return false;
  if (mode === "calc") return amount >= 5 && amount <= 100 &&
    (selected === "custom" ? recipe.custom &&
      Array.isArray(recipe.custom.kind === "power" ? recipe.custom.powers : recipe.custom.operations) && !validateCustom(recipe.custom) : Object.hasOwn(presets, selected));
  return mode === "fill" && amount >= fillQuestionLimits.min && amount <= fillQuestionLimits.max &&
    selected !== "comprehensive" && Object.hasOwn(analysisTypes, selected) && typeof recipe.quick === "boolean";
}

function validPreset(item) {
  return typeof item?.id === "string" && idPattern.test(item.id) &&
    (item.deleted === true || item.deleted === undefined && typeof item.label === "string" && item.label.length <= 180 &&
      (item.detail === undefined || typeof item.detail === "string" && item.detail.length <= 400) &&
      validRecipe(item.recipe));
}

export function samePresetRecipe(left, right) {
  function sortKeys(value) {
    if (Array.isArray(value)) return value.map(sortKeys);
    if (value && typeof value === "object") return Object.fromEntries(
      Object.keys(value).sort().map(key => [key, sortKeys(value[key])]));
    return value;
  }
  return JSON.stringify(sortKeys(left)) === JSON.stringify(sortKeys(right));
}

export function readPresets() {
  try {
    const saved = JSON.parse(localStorage.getItem(presetKey));
    return Array.isArray(saved) ? saved.filter(validPreset) : [];
  } catch { return []; }
}

export function writePreset(item) {
  if (!validPreset(item)) return false;
  const items = readPresets();
  const previous = items.find(entry => entry.id === item.id);
  if (previous?.deleted && !item.deleted) return false;
  if (JSON.stringify(previous) === JSON.stringify(item)) return true;
  localStorage.setItem(presetKey, JSON.stringify([item, ...items.filter(entry => entry.id !== item.id)]));
  return true;
}

export function presetSyncRows() {
  return readPresets().map(body => ({ kind: "preference", id: `preset.${body.id}`, body, seed: false }));
}

export function acceptCloudPreset(id, body) {
  if (!validPreset(body) || id !== `preset.${body.id}`) return false;
  return writePreset(body);
}
