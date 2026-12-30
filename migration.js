import { openDraftSlot } from "./draft-storage.js";
import { closeSyncedDraft, discardSyncedDraft } from "./draft-sync.js";
import { analysisTypes, defaultCustom, difficultyLabels, fillQuestionLimits, makePracticalSet, makeSet, normalizeAnswer, oneTableQuestions, practicalTypes, presets, validateCustom } from "./calculation.js";
import { deletePracticeRuns, isCorrect, practiceDeletionImpact, practiceHistory, practiceRuns, storeAttempts, summarize } from "./learning.js";

import { displayAnswer, formatFormula, formatMathText, mathElement, mathFraction as fraction, mathIdentifier as variable, mathOperator as operator } from "./math-notation.js";

export const migrationPages = ["calc", "fill", "practical", "round", "review-queue", "result", "history", "detail", "one-table"];
const titles = { calc: "基础计算练习", fill: "资料分析填空题", practical: "资料分析实战题", reasoning: "数字推理专项" };
const layouts = { forward: "正序", reverse: "倒序", shuffle: "乱序" };
const paces = { correct: ["答对自动", "答错停留"], all: "每题自动", manual: "每题手动" };
const letters = ["A", "B", "C", "D"];
const groups = [
  ["综合", ["comprehensive"]],
  ["增长相关", ["base", "growth", "points", "compareGrowth", "compareBase", "annual"]],
  ["比重相关", ["percent", "fractionLow", "fractionHigh", "baseShare", "compareFraction", "mean"]],
];
const presetLabels = {
  times21: "2 位 × 1 位", times31: "3 位 × 1 位", times22: "2 位 × 2 位",
  times11: "2 位 × 11", times15: "2 位 × 15",
  divide31: "3 位 ÷ 1 位", divide32: "3 位 ÷ 2 位", divide53: "5 位 ÷ 3 位", divide34: "3 位 ÷ 4 位",
  fractionLow: "真分数计算", fractionHigh: "假分数计算", comprehensive: "一表通算",
};
const calculationGroups = [
  ["加减与凑整", ["addSub2", "hundred", "add3", "sub3", "addSub3", "sum", "mixed"]],
  ["乘法与估算", ["times21", "times31", "times11", "times15", "times22", "estimate"]],
  ["除法", ["divide31", "divide32", "divide53", "divide34"]],
];
const preferenceKey = `xingce:preferences:${new URL("./", import.meta.url).pathname}`;
const keyboardKey = `xingce:keyboards:${new URL("./", import.meta.url).pathname}`;
const draftKey = `xingce:round-draft:${new URL("./", import.meta.url).pathname}`;
const reviewDraftKey = `xingce:review-queue:${new URL("./", import.meta.url).pathname}`;
const isRoundPage = page => page === "round" || page === "review-queue";
const tableDraftKey = `xingce:table-draft:${new URL("./", import.meta.url).pathname}`;
const defaultFillAmount = topic => ["annual", "mean"].includes(topic) ? 5 : 10;

const one = "<mn>1</mn>";
const plus = operator("+"), minus = operator("−"), times = operator("×");
const percent = `${times}<mn>100</mn>${operator("%")}`;
const aNow = variable("A", "现"), bNow = variable("B", "现");
const aBase = variable("A", "基"), bBase = variable("B", "基");
const rateA = variable("r", "A"), rateB = variable("r", "B");
const factorA = one + plus + rateA, factorB = one + plus + rateB;
const brackets = content => operator("(") + content + operator(")");
const tableSourceMath = [aNow, bNow, rateA, rateB];
const tableFormulas = {
  "A 基期量": fraction(aNow, factorA),
  "B 基期量": fraction(bNow, factorB),
  "A 增长量": aNow + minus + aBase,
  "B 增长量": bNow + minus + bBase,
  "现期比重（%）": fraction(aNow, bNow) + percent,
  "基期比重（%）": fraction(aBase, bBase) + percent,
  "两期比重差（百分点）": "<mtext>现期比重</mtext>" + minus + "<mtext>基期比重</mtext>",
  "比值增长率（%）": fraction(factorA, factorB) + minus + one,
  "基期和": aBase + plus + bBase,
  "基期差": bBase + minus + aBase,
  "隔年增长率（%）": brackets(factorA) + times + brackets(factorB) + minus + one,
  "AB 和增长率（%）": fraction(aNow + plus + bNow, aBase + plus + bBase) + minus + one,
  "AB 差增长率（%）": fraction(bNow + minus + aNow, bBase + minus + aBase) + minus + one,
};

const tableFieldCount = Object.keys(tableFormulas).length;
const math = (expression, label) => mathElement(expression, label, "one-table-math");
const tableInput = (value, percentage) => normalizeAnswer(percentage ? value.trim().replace(/[%％]$/, "") : value);

const option = (key, label, current) => `<option value="${key}" ${String(key) === String(current) ? "selected" : ""}>${label}</option>`;
const select = (items, current) => Object.entries(items).map(([key, label]) => option(key, label, current)).join("");
const btn = (action, label, kind = "secondary", extra = "") => `<button class="${kind}" type="button" data-m="${action}" ${extra}>${label}</button>`;
const link = (hash, label, kind = "secondary") => `<a class="${kind}" href="#${hash}">${label}</a>`;
const errorSlot = '<p class="form-error" role="alert"></p>';
const answerError = '<p class="form-error" id="numeric-error" role="alert"></p>';
const field = (label, html) => `<label class="field"><span>${label}</span>${html}</label>`;
const formActions = (ok, label = "确定") => `<div class="action-row">${btn(ok, label, "primary")}${btn("close", "取消")}</div>`;
function quantityField({ min, max }, value) {
  const step = (direction, symbol, label, atLimit) =>
    btn("quantity-step", symbol, "quantity-step", `data-value="${direction}" aria-label="${label}" aria-disabled="${atLimit}"`);
  return `<div class="field quantity-field">
    <label for="practice-quantity">自定义题量 <span>（${min}–${max} 题）</span></label>
    <div class="quantity-stepper">
      ${step("down", "−", "减少一题", value !== "" && Number(value) <= min)}
      <input id="practice-quantity" type="number" inputmode="numeric" name="customAmount" data-pref
        min="${min}" max="${max}" step="1" value="${escape(value)}">
      ${step("up", "+", "增加一题", value !== "" && Number(value) >= max)}
    </div>
  </div>`;
}

function updateQuantitySteps(input) {
  const stepper = input.closest(".quantity-stepper");
  const value = input.valueAsNumber;
  stepper.querySelector('[data-value="down"]').setAttribute("aria-disabled", value <= Number(input.min));
  stepper.querySelector('[data-value="up"]').setAttribute("aria-disabled", value >= Number(input.max));
}

function loadPreferences() {
  const preferences = {
    calc: { selected: "addSub2", amount: "10", customAmount: 10, layout: "forward", pace: "correct", pen: false, custom: defaultCustom },
    fill: { selected: "base", amount: "default", customAmount: 10, layout: "forward", pace: "correct", pen: false, quick: true },
    practical: { type: "random", difficulty: "normal", amount: "10", customAmount: 10, presentation: "material", pen: false },
  };
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey));
    for (const key of Object.keys(preferences)) Object.assign(preferences[key], saved?.[key]);
  } catch {
    // A private browser window may disable preferences storage.
  }
  return preferences;
}

function loadDraft(raw, review = false) {
  try {
    const saved = JSON.parse(raw);
    if (saved?.version !== 1) return;
    const { round } = saved;
    if (review && (round?.review !== true || typeof round.queue?.label !== "string" ||
        typeof round.queue?.back !== "string")) return;
    if (["calc", "fill", "practical"].includes(round?.mode) &&
        Array.isArray(round.config?.questions) && round.config.amount === round.config.questions.length &&
        Number.isInteger(round.index) && round.index >= 0 && round.config.questions[round.index] &&
        Array.isArray(round.entries) && round.entries.length === round.index + Number(round.choice !== undefined) &&
        Array.isArray(round.digits) && round.digits.length === 10 &&
        Number.isFinite(round.active) && typeof round.id === "string") return round;
  } catch { /* In-progress practice still works in memory. */ }
}

function loadTableDraft(raw) {
  try {
    const saved = JSON.parse(raw);
    if (saved?.version !== 1) return {};
    const modes = {};
    for (const mode of ["random", "custom"]) {
      const state = saved.modes?.[mode];
      if (state?.mode !== mode || typeof state.id !== "string" || !Number.isFinite(state.started) ||
          !Array.isArray(state.data) || state.data.length !== 4 || !state.data.every(Number.isFinite) ||
          !Array.isArray(state.custom) || state.custom.length !== 4 || !state.custom.every(value => typeof value === "string") ||
          !Number.isInteger(state.index) || state.index < 0 || state.index >= tableFieldCount) continue;
      const fields = (values, valid) => Object.fromEntries(Object.entries(values ?? {}).filter(([key, value]) =>
        /^(0|[1-9]\d*)$/.test(key) && Number(key) < tableFieldCount && valid(value)));
      modes[mode] = {
        ...state,
        answers: fields(state.answers, value => typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value))),
        drafts: fields(state.drafts, value => typeof value === "string" && value.length <= 20),
        elapsed: fields(state.elapsed, Number.isFinite),
        digits: Array.isArray(state.digits) && state.digits.length === 10 &&
          [...state.digits].sort().join("") === "0123456789" ? state.digits : undefined,
        opened: performance.now(), saving: false,
      };
    }
    return { modes, active: modes[saved.active] };
  } catch { return {}; }
}

export function createMigration({ view, escape, time, icon, heading, emptyState, openModal, preferenceChoices, preferenceSwitch, material, notify, render, savePreset, launchPreset, startSkill, reviewActions, answerRangeText, removedMistakes, attempts, changed, draftClosed }) {
  const pref = loadPreferences();
  const top = (title, detail, back = "home") => heading(title, detail, back);
  const notation = text => formatMathText(text, escape);
  const onDraftFallback = () => notify("这组草稿只保存在当前标签页，关闭前请先完成。");
  const regularSlot = openDraftSlot(draftKey, onDraftFallback);
  const reviewSlot = openDraftSlot(reviewDraftKey, onDraftFallback);
  const tableSlot = openDraftSlot(tableDraftKey, onDraftFallback);
  let draft = loadDraft(regularSlot.read());
  let reviewDraft = loadDraft(reviewSlot.read(), true);
  let round;
  let currentPage;
  let keyboards = {};
  try { keyboards = JSON.parse(localStorage.getItem(keyboardKey)) ?? {}; }
  catch { /* Use the screen keypad if local settings are unavailable. */ }
  const keyboardScope = () => currentPage === "one-table" ? "one-table" : round?.queue ? "review" : round?.mode;
  const keyboardMode = () => keyboards[keyboardScope()] === "decimal" ? "decimal" : "none";
  const tableDraft = loadTableDraft(tableSlot.read());
  const tableModes = tableDraft.modes ?? {};
  let table = tableDraft.active;
  let dialogState;
  let advance;
  const openSettings = new Set();
  let timer;
  let checkpointTimer;
  let resultFilter = { id: null, wrongOnly: false };
  const histories = Object.fromEntries(Object.keys(titles).map(mode => [mode, { page: 1, label: "" }]));
  let historyMode;
  let historyDetail;
  let managingHistory = false;
  const selectedHistory = new Set();
  const alphabetic = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });

  function savePreferences() {
    try {
      const saved = JSON.parse(localStorage.getItem(preferenceKey)) ?? {};
      localStorage.setItem(preferenceKey, JSON.stringify({ ...saved, ...pref }));
      window.dispatchEvent(new Event("xingce:preferences-changed"));
    } catch { /* Practice remains available. */ }
  }

  function redraw(focus = false) { render(focus); }

  function saveDraft(captureInput = true) {
    clearTimeout(checkpointTimer);
    if (!round || round.review && !round.queue || round.saved) return;
    const input = captureInput && view.querySelector(".configured-round .numeric-answer:not([readonly])");
    if (input && round.choice === undefined) round.display = input.value;
    const snapshot = { ...round, pending: undefined, startTick: null, answeredAt: undefined,
      active: round.choice === undefined ? elapsed() : round.active, saving: false };
    if (round.queue) saveReviewDraft(snapshot);
    else {
      draft = snapshot;
      regularSlot.write(JSON.stringify({ version: 1, round: draft }));
    }
  }

  function saveReviewDraft(snapshot) {
    reviewDraft = { ...snapshot, startTick: null, pending: undefined, saving: false };
    reviewSlot.write(JSON.stringify({ version: 1, round: reviewDraft }));
  }

  function clearDraft(id) {
    if (draft?.id !== id) return;
    clearTimeout(checkpointTimer);
    draft = undefined;
    regularSlot.write(null);
  }

  function resumeDraft(page) {
    const queue = page === "review-queue";
    const snapshot = queue ? reviewDraft : draft;
    if (draftClosed(snapshot) && !(round?.queue && round.saved && round.id === snapshot?.id)) {
      round = undefined;
      return;
    }
    if (round && Boolean(round.queue) === queue && (!round.saved || queue && round.id === snapshot?.id)) return;
    round = snapshot && { ...snapshot, answeredAt: undefined,
      startTick: document.hidden || snapshot.choice !== undefined ? null : performance.now() };
  }

  function message(text, container = view.querySelector("dialog[open]") ?? view) {
    const slot = container.querySelector(".form-error");
    if (slot) slot.textContent = text;
    else notify(text);
  }

  function show(title, body, state) {
    dialogState = state;
    const modal = openModal("migration-dialog-title", title, body);
    modal.id = "migration-dialog";
    return modal;
  }

  function close(result = "") {
    view.querySelector("dialog")?.close(result);
    dialogState = undefined;
  }

  function showPracticalTypes() {
    const modal = show("选择题型", `<div class="type-menu" role="group" aria-label="题型">
      ${Object.entries(practicalTypes).map(([key, label]) => {
        const selected = key === pref.practical.type;
        return `<div class="type-option-wrap">${btn("set-practical-type", `<span>${label}</span>${selected ? icon("check") : ""}`, "type-option",
          `data-value="${key}" aria-pressed="${selected}"${selected ? " autofocus" : ""}`)}</div>`;
      }).join("")}</div>`);
    modal.classList.add("type-dialog");
    modal.setAttribute("closedby", "any");
    const options = [...modal.querySelectorAll(".type-option")];
    modal.addEventListener("keydown", event => {
      const index = options.indexOf(event.target);
      if (index < 0) return;
      const target = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: options.length - 1 }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      options[(target + options.length) % options.length].focus();
    });
  }

  function configure(page) {
    const values = pref[page];
    const practical = page === "practical";
    const calc = page === "calc";
    const resumable = draft?.mode === page && !draftClosed(draft);
    const oneTable = page === "fill" && values.selected === "comprehensive";
    const header = top(titles[page], !calc && !practical ? "公式估算、比较与一表通。" : "");
    const cards = keys => `<div class="preset-grid">${keys.map(key => {
      const label = (calc ? presets : analysisTypes)[key];
      const caption = presetLabels[key];
      return btn("preset", caption ?? label, "preset",
        `data-value="${key}" aria-pressed="${values.selected === key}"${caption ? ` aria-label="${escape(label)}"` : ""}`);
    }).join("")}</div>`;
    const quantity = page === "fill" ? fillQuestionLimits : { min: calc ? 5 : 1, max: calc ? 100 : 50 };
    const amount = calc ? { 10: ["快速", "10 题"], 15: ["正常", "15 题"] } : practical ?
      { 5: "5 题", 10: "10 题", 15: "15 题", 20: "20 题", 25: "25 题" } :
      { default: ["默认", `${defaultFillAmount(values.selected)} 题`] };
    amount.custom = "自定义";
    const choices = (name, label, options) => preferenceChoices(name, label, options, values[name], "data-pref");
    const toggle = (name, label) => preferenceSwitch(name, label, values[name], "data-pref");
    const customDescription = values.custom?.kind === "power"
      ? `幂运算 · ${values.custom.powers.map(value => value === 2 ? "平方" : "立方").join("、")} · ${values.custom.baseMode === "range" ? `底数 ${values.custom.baseMin} 至 ${values.custom.baseMax}` : `底数 ${values.custom.baseDigits} 位`}`
      : values.custom ? `首数 ${values.custom.digits} 位 · ${values.custom.operations.join("、")} · 第二个数 ${values.custom.mode === "fixed" ? values.custom.fixed : values.custom.mode === "range" ? `${values.custom.min} 至 ${values.custom.max}` : `${values.custom.secondDigits} 位`}` : "";
    const sections = calc ? calculationGroups : groups;
    const configuredAmount = values.amount === "default" ? defaultFillAmount(values.selected) :
      values.amount === "custom" ? values.customAmount : values.amount;
    const settingsSummary = oneTable ? "" : `${configuredAmount || "自定义"} 题${practical ? ` · ${difficultyLabels[values.difficulty]}` : ""}`;
    return `${header}<div class="practice-config${practical ? "" : " practice-config-split"}">${practical ? "" : `<section class="surface config-panel practice-types">
      <div class="selection-heading"><h2>题型</h2>${calc ? btn("preset", "自定义", "secondary preset-custom", `data-value="custom" aria-pressed="${values.selected === "custom"}"`) : ""}</div>
      ${sections.map(([label, keys]) => `<h3>${label}</h3>${cards(keys)}`).join("")}
      ${calc && values.selected === "custom" ? `<p class="muted">${escape(customDescription)}</p>` : ""}
      ${calc && ["times11", "times15"].includes(values.selected) ? '<p class="muted">两位数固定乘法共有 90 道不同的算式，超过 90 题后会出现重复题。</p>' : ""}
      </section>`}
      <section class="surface config-panel"><h2>练习设置</h2>
      ${practical ? `<div class="field type-field"><span id="practical-type-label">题型</span>
        ${btn("practical-types", `<span id="practical-type-value">${practicalTypes[values.type] ?? practicalTypes.random}</span>`, "type-trigger",
          'aria-haspopup="dialog" aria-labelledby="practical-type-label practical-type-value"')}</div>` : ""}
      <details class="practice-more"${openSettings.has(page) ? " open" : ""}><summary>更多设置 <span class="practice-more-value">${escape(settingsSummary)}</span></summary><div class="practice-preferences">
      ${practical ? choices("difficulty", "难度", difficultyLabels) + choices("presentation", "题目呈现方式", { material: "生成文字图表", formula: "直接显示公式" }) :
        choices("layout", "键盘排列", layouts) + (calc || values.quick ? choices("pace", "切题节奏", paces) : "")}
      ${oneTable ? '<p class="muted">按表格字段填写</p>' : choices("amount", "题量", amount)}
      ${!oneTable && values.amount === "custom" ? quantityField(quantity, values.customAmount) : ""}
      </div><div class="practice-switches">${toggle("pen", "触控笔模式")}${page === "fill" ? toggle("quick", "快速反馈") : ""}</div>
      </details>
      </section></div><div class="config-actions glass"><div class="action-row">
      ${resumable ? link("round", `继续练习 ${draft.entries.length}/${draft.config.amount}`, "primary") : ""}
      ${btn("start", resumable ? "新开一组" : practical ? "开始答题" : "开始练习", resumable ? "secondary" : "primary")}
      ${oneTable ? "" : btn("save-preset", "保存预设")}${calc ? btn("export-set", "导出题目") : ""}${link(`history/${page}`, page === "fill" ? "记录查看" : "练习历史")}</div>${errorSlot}</div>`;
  }

  function customDialog(draft) {
    const state = { draft };
    const body = `<div class="segmented" role="group" aria-label="运算方式">
      ${btn("custom-tab", "标准运算", "", `data-value="standard" aria-pressed="${draft.kind !== "power"}"`)}
      ${btn("custom-tab", "幂运算", "", `data-value="power" aria-pressed="${draft.kind === "power"}"`)}
      </div><form id="custom-form"><div class="fields">${draft.kind === "power" ?
        field("底数设置", `<select name="baseMode">${select({ range: "按范围", digits: "按位数" }, draft.baseMode)}</select>`) +
        field("最小值", `<input name="baseMin" type="number" value="${draft.baseMin}">`) +
        field("最大值", `<input name="baseMax" type="number" value="${draft.baseMax}">`) +
        field("底数位数", `<select name="baseDigits">${select({ 1: "1 位", 2: "2 位", 3: "3 位" }, draft.baseDigits)}</select>`) :
        field("第一个数的位数", `<select name="digits">${select({ 1: "1 位", 2: "2 位", 3: "3 位", 4: "4 位" }, draft.digits)}</select>`) +
        field("第二个数", `<select name="mode">${select({ digits: "随机位数", fixed: "固定数字", range: "随机范围" }, draft.mode)}</select>`) +
        field("随机位数", `<select name="secondDigits">${select({ 1: "1 位", 2: "2 位", 3: "3 位", 4: "4 位" }, draft.secondDigits)}</select>`) +
        field("固定数字", `<input name="fixed" type="number" value="${draft.fixed}">`) +
        field("随机范围下限", `<input name="min" type="number" value="${draft.min}">`) +
        field("随机范围上限", `<input name="max" type="number" value="${draft.max}">`)}
      </div><fieldset class="op-list"><legend>运算类型</legend>${(draft.kind === "power" ? [2, 3] : ["+", "−", "×", "÷"]).map(value =>
        `<label><input type="checkbox" name="operation" value="${value}" ${(draft.kind === "power" ? draft.powers : draft.operations).includes(value) ? "checked" : ""}>
        ${value === 2 ? "平方" : value === 3 ? "立方" : value}</label>`).join("")}</fieldset></form>
      ${errorSlot}${formActions("custom-save", "保存题型")}`;
    show("自定义运算", body, state);
    updateCustomFields();
  }

  function updateCustomFields() {
    const form = view.querySelector("#custom-form");
    const names = form.elements;
    if (names.mode) {
      for (const [name, mode] of Object.entries({ secondDigits: "digits", fixed: "fixed", min: "range", max: "range" })) {
        names[name].closest("label").hidden = names.mode.value !== mode;
      }
    } else {
      for (const name of ["baseMin", "baseMax", "baseDigits"]) {
        names[name].closest("label").hidden = names.baseMode.value !== (name === "baseDigits" ? "digits" : "range");
      }
    }
  }

  function readCustom() {
    const data = new FormData(view.querySelector("#custom-form"));
    const draft = { ...dialogState.draft };
    const numeric = ["digits", "secondDigits", "fixed", "min", "max", "baseMin", "baseMax", "baseDigits"];
    for (const key of numeric) if (data.has(key)) draft[key] = data.get(key).trim() ? Number(data.get(key)) : NaN;
    if (draft.kind === "power") {
      draft.baseMode = data.get("baseMode");
      draft.powers = data.getAll("operation").map(Number);
    } else {
      draft.mode = data.get("mode");
      draft.operations = data.getAll("operation");
    }
    return draft;
  }

  function config(page, values = pref[page], generate = true) {
    if (!Object.hasOwn(pref, page)) throw new Error("无法打开这个练习预设。");
    const amount = page === "fill" && values.amount === "default" ? defaultFillAmount(values.selected) :
      Number(values.amount === "custom" ? values.customAmount : values.amount);
    if (page === "calc" && (!Number.isInteger(amount) || amount < 5 || amount > 100)) throw new Error("题量须为 5 至 100 之间的整数。");
    if (page === "fill" && (!Number.isInteger(amount) || amount < fillQuestionLimits.min || amount > fillQuestionLimits.max)) {
      throw new Error(`题量须为 ${fillQuestionLimits.min} 至 ${fillQuestionLimits.max} 之间的整数。`);
    }
    if (page === "practical" && (!Number.isInteger(amount) || amount < 1 || amount > 50)) throw new Error("题量须为 1 至 50 之间的整数。");
    if (page === "calc" && values.selected === "custom") {
      const problem = validateCustom(values.custom);
      if (problem) throw new Error(problem);
    }
    const recipe = { ...values, amount, mode: page };
    delete recipe.customAmount;
    if (values.selected !== "custom") delete recipe.custom;
    const questions = generate ? (page === "practical" ? makePracticalSet(recipe) :
      makeSet(page, [values.selected], amount, values.custom)) : undefined;
    const label = (page === "practical" ? practicalTypes[values.type] : (page === "calc" ? presets : analysisTypes)[values.selected]);
    return { ...values, amount, questions, label, recipe };
  }

  function newRound(mode, settings, review) {
    return {
      id: crypto.randomUUID(), mode, config: settings, review, index: 0, entries: [], started: Date.now(),
      active: 0, startTick: document.hidden ? null : performance.now(), focus: true, digits: digitsFor(settings.layout),
      choice: undefined, ink: settings.pen, display: undefined, saved: false,
    };
  }

  function beginRound(mode, recipe, prepared) {
    const settings = prepared ?? config(mode, recipe);
    clearTimeout(advance);
    round = newRound(mode, settings);
    saveDraft(false);
    if (location.hash === "#round") redraw(true);
    else location.hash = "round";
  }

  function startNew(mode, recipe, prepared) {
    if (draft && !draftClosed(draft)) {
      show("新开一组练习？", `<p>当前还有未完成的${titles[draft.mode]}，已答 ${draft.entries.length} / ${draft.config.amount} 题。新开一组会替换这份进度。</p>
        ${errorSlot}<div class="action-row">${btn("confirm-new", "新开一组", "primary", `data-value="${mode}"`)}${btn("close", "取消", "secondary", "autofocus")}</div>`, { recipe, prepared });
    } else {
      try { beginRound(mode, recipe, prepared); }
      catch (error) { message(error.message); }
    }
  }

  function beginReviewQueue(questions, label, back) {
    const settings = { ...pref.fill, questions, amount: questions.length, label };
    const state = newRound("fill", settings, true);
    state.queue = { label, back };
    saveReviewDraft(state);
    if (location.hash === "#review-queue") {
      clearTimeout(advance);
      round = undefined;
      redraw(true);
    } else location.hash = "review-queue";
  }

  function startReview(questions, label, back) {
    if (!questions.length) return notify("当前没有可复练的题。");
    if (reviewDraft && !reviewDraft.saved && !draftClosed(reviewDraft)) {
      show("有一组复练尚未完成", `<p>已答 ${reviewDraft.entries.length} / ${reviewDraft.config.amount} 题。</p>
        <div class="action-row">${link("review-queue", "继续原复练", "primary")}
        ${btn("replace-review", "开始新复练")}${btn("close", "取消")}</div>`, { questions, label, back });
      return;
    }
    beginReviewQueue(questions, label, back);
  }

  function reviewQueueResult() {
    const { queue, entries, config } = round;
    const stats = summarize(entries);
    const wrong = stats.total - stats.correct;
    const backLabel = queue.back === "memory" ? "返回间隔复习" : "返回来源";
    return `${top("复练结果", escape(queue.label), queue.back)}
      <section class="surface config-panel" aria-label="复练成绩"><dl class="summary-list">
        <div><dt>本次答对</dt><dd>${stats.correct} / ${stats.total}</dd></div>
        <div><dt>仍需复练</dt><dd>${wrong} 题</dd></div><div><dt>总用时</dt><dd>${time(stats.elapsed)}</dd></div>
      </dl><div class="action-row">
        ${wrong ? btn("retry-review", "再练本次错题", "primary") : link(escape(queue.back), backLabel, "primary")}
        ${wrong ? link(escape(queue.back), backLabel) : ""}
      </div></section>
      <section class="review-list" aria-label="逐题复盘">${entries.map((entry, index) =>
        reviewCard({ ...entry, run: { mode: "review", position: index + 1, label: config.label } })).join("")}</section>`;
  }

  function elapsed() {
    return Math.round(round.active + (round.startTick === null ? 0 : performance.now() - round.startTick));
  }

  function timerText() {
    const item = round.entries.at(-1);
    const current = round.pending?.elapsed ?? (round.choice === undefined ? elapsed() : item?.elapsed ?? 0);
    return round.mode === "practical" ? time(current) :
      time(round.entries.slice(0, round.choice === undefined ? undefined : -1).reduce((sum, entry) => sum + entry.elapsed, 0) + current);
  }

  function digitsFor(layout) {
    const digits = Array.from({ length: 10 }, (_, index) => (index + 1) % 10);
    if (layout === "reverse") return [...Array(10)].map((_, index) => 9 - index);
    if (layout === "shuffle") for (let i = digits.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [digits[i], digits[j]] = [digits[j], digits[i]];
    }
    return digits;
  }

  function numberKey(value, label = value, disabled = false) {
    const names = { left: "光标左移", right: "光标右移", backspace: "退格", sign: "切换正负号" };
    const named = Object.hasOwn(names, value) ? `aria-label="${names[value]}"` : "";
    return btn("key", label, `number-key${typeof value !== "number" && value !== "." ? " keypad-utility" : ""}`,
      `data-value="${value}" ${named} ${disabled ? "disabled" : ""}`);
  }

  function keypad(digits, action, label = "确定", disabled = false, submit = btn(action, label, "primary keypad-submit thumb-submit")) {
    const digit = i => numberKey(digits[i], digits[i], disabled);
    const utility = (key, text) => numberKey(key, text, disabled);
    return `<div class="keypad" role="group" aria-label="屏幕数字键盘">
      ${digit(0)}${digit(1)}${digit(2)}${utility("left", "‹")}
      ${digit(3)}${digit(4)}${digit(5)}${utility("right", "›")}
      ${digit(6)}${digit(7)}${digit(8)}${utility("clear", "清空")}
      ${utility("sign", "±")}${digit(9)}${utility(".", ".")}${utility("backspace", "⌫")}
      ${submit}</div>`;
  }

  function numericEditor(label, value, locked = false) {
    return `<div class="numeric-row"><input class="numeric-answer" type="text" inputmode="${keyboardMode()}" maxlength="20" autocomplete="off"
      enterkeyhint="done" aria-label="${label}" aria-describedby="numeric-error" value="${escape(value)}" placeholder="输入答案" ${locked ? "readonly" : ""}>
      <div class="numeric-tools">${numberKey("left", "‹", locked)}${numberKey("right", "›", locked)}</div></div>`;
  }

  function advancesAutomatically(question, choice) {
    if (round.review || round.mode === "fill" && !round.config.quick) return false;
    return round.config.pace === "all" || round.config.pace === "correct" && isCorrect(question, choice);
  }

  function inkPad() {
    return `<div class="ink-area"><canvas width="720" height="210" aria-label="演算草稿"></canvas>${btn("ink-clear", "清除笔迹")}</div>`;
  }

  function runView() {
    if (!round) return currentPage === "review-queue" ?
      top("暂无复练队列", "可从错题本或练习结果开始。", "mistakes") : top("练习已结束", "请从配置页开启新一轮练习。");
    if (round.queue && round.saved) return reviewQueueResult();
    const { config: settings, mode, index, review, pending, queue } = round;
    const choice = pending?.selected ?? round.choice;
    const question = settings.questions[index];
    const practical = mode === "practical" && !review;
    const answered = choice !== undefined;
    const numeric = question.input === "numeric";
    const equation = mode === "calc" || queue && question.topic === "arithmetic";
    const range = answered && !pending ? answerRangeText(question) : "";
    const nextLabel = review && !queue ? "返回错题本" : settings.questions.length === index + 1 ? "查看结果" : "下一题";
    return `<div class="training migrated-training configured-round fit-training thumb-training"><header class="training-toolbar glass">
      ${link(queue ? escape(queue.back) : review ? "mistakes" : mode, `${icon("left")}${review && !queue ? "返回" : "暂停"}`, "tool-button")}<div class="training-title"><strong>${escape(queue?.label ?? (review ? "错题重练" : settings.skill ? settings.label : titles[mode]))}</strong>
      <span>${index + 1} / ${settings.questions.length}</span><span class="run-timer">${timerText()}</span></div>
      <div class="workspace-controls">${btn("ink", "草稿", "tool-button workspace-pen", `aria-pressed="${round.ink}"${pending ? " disabled" : ""}`)}
      ${btn("tools", "工具", "tool-button focus-toggle", `aria-haspopup="dialog"${pending ? " disabled" : ""}`)}</div></header>
      ${review && !queue ? "" : `<progress class="round-progress" aria-label="当前题目进度" value="${index + 1}" max="${settings.questions.length}"></progress>`}
      <section class="surface drill fit-stage">
      <div class="round-reading" role="region" tabindex="0" aria-label="题目与材料">
        <p class="question-meta">${escape(question.instruction)}</p>
        <h1 tabindex="-1" class="${equation ? "equation" : "word-problem"}">${equation ? formatFormula(question.prompt, escape) : notation(question.prompt)}</h1>
        ${pending ? '<p class="pending-answer" role="status">作答待确认</p>' : answered && !practical ? `<div class="feedback ${isCorrect(question, choice) ? "success" : "failure"}">
          <div role="status"><strong>${isCorrect(question, choice) ? "答对了" : "答错了"}</strong>
            ${numeric ? `<dl class="answer-comparison"><div><dt>你的答案</dt><dd>${notation(choice)}</dd></div>
              <div><dt>标准答案</dt><dd>${notation(displayAnswer(question))}</dd></div>
              ${range ? `<div class="answer-range"><dt>可接受范围</dt><dd>${range}</dd></div>` : ""}</dl>` : ""}
            <p>${notation(question.explanation)}</p></div>
        </div>` : ""}
        ${material(question.data)}${round.ink ? inkPad() : ""}
      </div>
      <div class="answer-dock" role="group" aria-label="答题操作">
      ${numeric ? numericEditor("你的答案", choice ?? round.display ?? question.initial ?? "", answered) :
        `<div class="answers">${question.options.map((value, ix) =>
        btn("choice", `<span class="answer-key">${question.options.length === 2 ? ix + 1 : letters[ix]}</span><strong>${notation(value)}</strong>`,
        `answer ${answered && !pending && !practical && value === question.answer ? "correct" :
          answered && value === choice ? practical || pending ? "selected" : "incorrect" : ""}`,
          `data-value="${ix}" aria-pressed="${value === choice}" ${answered ? "disabled" : ""}`)).join("")}</div>`}
      ${numeric ? answerError : errorSlot}
      ${numeric ? keypad(round.digits, answered ? "next" : "numeric-submit", answered ? nextLabel : "确定", answered,
        pending ? btn("undo", "撤销作答", "secondary keypad-submit thumb-submit") :
        review && !queue && answered ? link("mistakes", nextLabel, "primary keypad-submit thumb-submit") : undefined) :
        `<div class="action-row compact-continue">${review && !queue && answered ? link("mistakes", nextLabel, "primary") :
          pending ? btn("undo", "撤销作答", "secondary") : btn("next", practical && index + 1 === settings.questions.length ? "提交答案" : nextLabel, "primary", answered ? "" : "disabled")}</div>`}
      </div></section></div>`;
  }

  function roundTools() {
    const { config, mode, review, ink, focus } = round;
    const practical = mode === "practical" && !review;
    const question = config.questions[round.index];
    show("练习工具", `<div class="practice-tools">
      ${btn("focus", "沉浸模式", "secondary", `aria-pressed="${focus}"`)}
      ${btn("ink", "触控笔", "secondary", `aria-pressed="${ink}"`)}
      ${review ? "" : btn("restart", "重新开始")}
      ${practical ? btn("show-answer", "查看答案") : ""}
      ${practical || question.formula ? btn("formula", "查看公式") : ""}
      ${question.input === "numeric" && round.choice === undefined ? nativeKeyboardTool() : ""}
      ${practical ? btn("submit-round", "提交练习", "primary") : ""}
      </div>${mode === "calc" && config.selected === "addSub2" && config.amount === 10 && !review ?
        '<p class="training-note">用时参考 · 合格 28 秒 · 良好 22 秒 · 优秀 18 秒</p>' : ""}
      <div class="action-row">${btn("close", "关闭")}</div>`);
  }

  function record(question, selected) {
    const { id, mode, config: settings, started, index } = round;
    return {
      id: `${id}:${index + 1}`, question, selected, at: Date.now(), elapsed: elapsed(),
      ...(round.review ? { reviewed: true } : { run: { id, mode, label: settings.label, amount: settings.amount,
        started, position: index + 1, ...(settings.recipe ? { recipe: settings.recipe } : {}),
        ...(settings.skill ? { skill: settings.skill } : {}), settings: mode === "practical" ?
          `${difficultyLabels[settings.difficulty]} · ${settings.presentation === "material" ? "文字图表" : "直接公式"}` :
          `${layouts[settings.layout] ?? "正序"}键盘 · ${settings.pen ? "触控笔开启" : "触控笔关闭"}` } }),
    };
  }

  function submitChoice(value) {
    if (!round || round.saved || round.pending || round.choice !== undefined) return;
    const question = round.config.questions[round.index];
    const entry = record(question, value);
    const queueAnswer = Boolean(round.queue);
    if (queueAnswer || !round.review && (round.mode === "practical" || advancesAutomatically(question, value))) {
      const state = round;
      round.pending = entry;
      round.display = question.input === "numeric" ? value : undefined;
      saveDraft(false);
      redraw();
      view.querySelector(".round-reading h1")?.focus({ preventScroll: true });
      advance = setTimeout(() => {
        if (round !== state || round.pending !== entry) return;
        round.pending = undefined;
        commitChoice(entry);
        const feedbackDelay = question.tolerance !== undefined ? 2400 : queueAnswer ? 900 : 650;
        if (queueAnswer) {
          if (state.index + 1 < state.config.amount && isCorrect(question, value)) advance = setTimeout(next, feedbackDelay);
        } else if (state.mode === "practical") next();
        else advance = setTimeout(next, feedbackDelay);
      }, 1500);
      return;
    }
    commitChoice(entry);
  }

  function undoChoice() {
    if (!round?.pending) return;
    clearTimeout(advance);
    round.pending = undefined;
    redraw();
    (elementInput() ?? view.querySelector('[data-m="choice"]'))?.focus({ preventScroll: true });
  }

  function commitChoice(entry) {
    round.entries.push(entry);
    round.choice = entry.selected;
    round.answeredAt = performance.now();
    saveDraft(false);
    redraw();
    const explanation = view.querySelector(".round-reading .feedback");
    if (explanation) {
      const region = explanation.closest(".round-reading");
      if (explanation.getBoundingClientRect().bottom > region.getBoundingClientRect().bottom) {
        region.scrollTop += explanation.getBoundingClientRect().top - region.getBoundingClientRect().top;
      }
    }
    if (round.review && !round.queue) {
      storeAttempts([entry]).then(changed).catch(() => notify("无法保存本次重练。"));
    }
  }

  function next() {
    if (!round || round.saving || round.saved || round.choice === undefined || round.review && !round.queue) return;
    clearTimeout(advance);
    if (round.index + 1 === round.config.questions.length) {
      if (round.queue) finish();
      else askFinish();
      return;
    }
    const question = round.config.questions[round.index];
    round.index++;
    const coming = round.config.questions[round.index];
    const sameNumericLayout = question.input === "numeric" && coming.input === "numeric" && !question.data && !coming.data;
    round.choice = undefined;
    round.display = undefined;
    round.active = 0;
    round.startTick = document.hidden ? null : performance.now();
    saveDraft(false);
    redraw(!sameNumericLayout);
    if (coming.input === "numeric" && matchMedia("(pointer: fine)").matches) elementInput()?.focus({ preventScroll: true });
    else if (sameNumericLayout) view.querySelector("h1")?.focus({ preventScroll: true });
  }

  function askFinish() {
    if (!round?.entries.length) {
      message("至少完成一道题后再提交练习。");
      return;
    }
    if (round.mode === "practical") {
      const modal = show("点击确定提交答案", `<p>已作答 ${round.entries.length} / ${round.config.questions.length} 题。</p>${errorSlot}${formActions("finish")}`);
      modal.addEventListener("close", () => {
        if (currentPage === "round" && !round?.saved) view.querySelector('.answer-dock [data-m="next"]')?.focus({ preventScroll: true });
      });
    } else {
      const stats = summarize(round.entries);
      show("练习结果", `<dl class="summary-list"><div><dt>正确题数</dt><dd>${stats.correct}</dd></div>
        <div><dt>错误题数</dt><dd>${stats.total - stats.correct}</dd></div><div><dt>总用时</dt><dd>${time(stats.elapsed)}</dd></div></dl>
        ${errorSlot}<div class="action-row">${btn("finish", "确定", "primary")}${btn("finish-back", "返回")}</div>`);
    }
  }

  async function finish(back = false) {
    if (!round || round.saving || round.saved) return;
    if (draftClosed(round)) return message("这组练习已在其他设备交卷。");
    round.saving = true;
    try {
      await storeAttempts(round.entries);
      await changed();
      round.saved = true;
      closeSyncedDraft(round.id);
      if (round.queue) {
        saveReviewDraft(round);
        redraw(true);
      } else {
        clearDraft(round.id);
        location.replace(back ? `#${round.mode}` : `#result/${encodeURIComponent(round.id)}`);
      }
    } catch {
      message("无法保存练习结果，请检查浏览器的存储权限。");
    } finally {
      round.saving = false;
    }
  }

  function reviewCard({ question, selected, elapsed: duration, run }, fromMistakes = false) {
    const correct = isCorrect(question, selected);
    const range = answerRangeText(question);
    return `<article class="surface review-card"${fromMistakes ? ' data-review-source tabindex="-1"' : ""}><div class="question-meta review-meta"><span>第 ${run.position} 题 · ${escape(question.variant ?? run.label)}</span>
      <span class="status-tag ${correct ? "right-text" : "wrong-text"}">${correct ? "回答正确" : "回答错误"}</span></div>
      <h2>${notation(question.prompt)}</h2>${material(question.data)}
      ${question.options ? `<ol class="review-options">${question.options.map((value, index) =>
        `<li class="${value === question.answer ? "right-text" : value === selected ? "wrong-text" : ""}">${question.options.length === 2 ? index + 1 : letters[index]}. ${notation(value)}</li>`).join("")}</ol>` : ""}
      <dl class="review-answers"><div><dt>你的${question.options ? "选择" : "答案"}</dt><dd>${question.options?.length === 4 ? `${letters[question.options.indexOf(selected)]}. ` : ""}${notation(selected)}</dd></div>
        <div><dt>${question.options ? "正确选项" : "标准答案"}</dt><dd>${question.options?.length === 4 ? `${letters[question.options.indexOf(question.answer)]}. ` : ""}${notation(displayAnswer(question))}</dd></div>
        <div><dt>单题用时</dt><dd>${time(duration)}</dd></div>
        ${range ? `<div class="answer-range"><dt>可接受范围</dt><dd>${range}</dd></div>` : ""}</dl>
      <p class="muted review-explanation">${notation(question.explanation)}</p>
      ${run.mode === "practical" ? `<details class="review-ink"><summary>✎ 演算草稿</summary>${inkPad()}<p class="training-note">笔迹仅供本次演算。</p></details>` : ""}</article>`;
  }

  function resultPage(key, immediate, sourceAttempt) {
    let id = immediate && round?.saved ? round.id : undefined;
    if (key !== undefined) {
      try { id = decodeURIComponent(key); }
      catch { id = undefined; }
    }
    const found = practiceRuns(attempts()).find(item => item.id === id);
    if (!found) return top("未找到练习记录", "记录可能已清除，或仍在读取。", sourceAttempt ? "mistakes" : "home");
    if (resultFilter.id !== found.id) resultFilter = { id: found.id, wrongOnly: false };
    const back = sourceAttempt ? "mistakes" : immediate ? found.mode : `history/${found.mode}`;
    const stats = summarize(found.entries);
    const errors = stats.total - stats.correct;
    const visible = resultFilter.wrongOnly ? found.entries.filter(entry => !isCorrect(entry.question, entry.selected)) : found.entries;
    return `${top(immediate ? "本次练习结果" : "练习详情", `${escape(found.label)} · ${escape(found.settings)}`, back)}
      <section class="surface config-panel"><dl class="summary-list"><div><dt>共</dt><dd>${found.amount} 题</dd></div>
      <div><dt>答对</dt><dd>${stats.correct} 题</dd></div><div><dt>总用时</dt><dd>${time(stats.elapsed)}</dd></div></dl>
      ${stats.total < found.amount ? `<p class="muted">已作答 ${stats.total} 题，未作答 ${found.amount - stats.total} 题。</p>` : ""}</section>
      ${reviewActions(found.entries, found.id)}
      <div class="segmented" role="group" aria-label="筛选复盘题目">${btn("filter-result", `全部 ${stats.total}`, "", `data-value="all" aria-pressed="${!resultFilter.wrongOnly}"`)}
      ${btn("filter-result", `错题 ${errors}`, "", `data-value="wrong" aria-pressed="${resultFilter.wrongOnly}"`)}</div>
      <section class="review-list" aria-label="逐题复盘">${visible.length ? visible.map(entry => reviewCard(entry, entry.id === sourceAttempt)).join("") :
        emptyState("check", "本组没有错题", "", btn("filter-result", "查看全部题目", "secondary", 'data-value="all"'))}</section>
      <div class="config-actions glass"><div class="action-row">${found.skill || found.recipe || immediate && Object.hasOwn(pref, found.mode) ? btn("repeat-result",
        found.skill ? "再测同类新题" : found.recipe ? "再练同类题" : "按当前设置再练", "primary", `data-value="${escape(found.id)}"`) : ""}
      ${link(back, sourceAttempt ? "返回错题本" : "返回")}</div>${errorSlot}</div>`;
  }

  const historyAccuracy = value => value === null ? "—" : `${Math.round(value * 100)}%`;

  function updateHistorySelection() {
    const checks = [...view.querySelectorAll("[data-history-select]")];
    const count = view.querySelector("#history-selected");
    if (!count) return;
    count.textContent = `已选 ${selectedHistory.size} 组`;
    view.querySelector('[data-m="history-select-page"]').textContent =
      checks.every(input => input.checked) ? "取消选择本页" : "全选本页";
    view.querySelector('[data-m="delete-selected-history"]').disabled = selectedHistory.size === 0;
  }

  function confirmHistoryDelete(mode, selected) {
    const impact = practiceDeletionImpact(attempts(), mode, selected, removedMistakes());
    if (!impact.groups.length) return;
    const { groups, ids, answered, before, after, mistakesBefore, mistakesAfter } = impact;
    const omitted = ids.size - answered;
    const rows = [
      ["累计答题", `${before.total} → ${after.total}`],
      ["正确率", `${historyAccuracy(before.accuracy)} → ${historyAccuracy(after.accuracy)}`],
      ["平均用时", `${time(before.average)} → ${time(after.average)}`],
      ["待复习错题", `${mistakesBefore.open} → ${mistakesAfter.open}`],
      ["已掌握错题", `${mistakesBefore.mastered} → ${mistakesAfter.mastered}`],
    ];
    const dialog = show(`删除 ${groups.length} 组练习？`, `
      <div class="history-deletion-impact">
        <p>将删除 <strong>${answered} 条作答</strong>${omitted ? `和 ${omitted} 条未作答记录` : ""}，删除后无法撤销。已绑定账号时会同步到其他设备。</p>
        <h3>本机学习统计与错题本的变化</h3>
        <dl class="history-impact-values">${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("")}</dl>
        <p>错题本会按剩余作答重新判断。删掉唯一一次错答，题目会移出；删掉之后答对的记录，题目可能回到待复习。</p>
      </div>${errorSlot}
      <div class="action-row">${btn("close", "取消", "secondary", "autofocus")}${btn("confirm-delete-history", "删除题组", "danger-button")}</div>`);
    dialog.querySelector('[data-m="confirm-delete-history"]').onclick = async event => {
      const button = event.currentTarget;
      button.disabled = true;
      const { ids: latestIds, groups: latestGroups, ...latest } = practiceDeletionImpact(attempts(), mode, selected, removedMistakes());
      const { ids: reviewedIds, groups: reviewedGroups, ...reviewed } = impact;
      const changedPreview = latestGroups.length !== reviewedGroups.length ||
        latestIds.size !== reviewedIds.size || [...latestIds].some(id => !reviewedIds.has(id)) ||
        JSON.stringify(latest) !== JSON.stringify(reviewed);
      try {
        if (changedPreview || !await deletePracticeRuns(mode, new Set(groups.map(run => run.id)), ids)) {
          dialog.close();
          await changed();
          if (currentPage === "history" && historyMode === mode) {
            redraw();
            confirmHistoryDelete(mode, selected);
          }
          notify("练习记录已更新，请重新核对。");
          return;
        }
        for (const run of groups) {
          // A reasoning group can already have saved answers while its draft is open.
          try { if (run.mode === "reasoning") discardSyncedDraft(run.id); }
          catch { /* Recorded answers have already been removed. */ }
        }
        await changed();
        dialog.close();
        if (currentPage === "history" && historyMode === mode) {
          selectedHistory.clear();
          redraw();
          view.querySelector('[data-history-filter]')?.focus({ preventScroll: true });
        }
        notify(`已删除 ${groups.length} 组练习。`);
      } catch {
        button.disabled = false;
        if (dialog.open) message("删除未完成，请重试。", dialog);
      }
    };
  }

  function history(mode) {
    if (!Object.hasOwn(titles, mode)) mode = "calc";
    if (historyMode !== mode) {
      managingHistory = false;
      selectedHistory.clear();
    }
    historyMode = mode;
    const state = histories[mode];
    const history = practiceHistory(attempts(), mode, state.label, state.page);
    const { all, matching, visible, page, pages, overallStats, filteredStats } = history;
    state.page = page;
    const available = new Set(matching.map(run => run.id));
    for (const id of selectedHistory) if (!available.has(id)) selectedHistory.delete(id);
    const knownLabels = mode === "calc" ? Object.values(presets) :
      mode === "practical" ? ["随机", "拉动增长"] : mode === "fill" ? Object.values(analysisTypes) : ["综合训练"];
    const labels = [...new Set([...knownLabels, ...all.map(run => run.label)])];
    const accuracy = filteredStats.accuracy === null ? "—" : `${Math.round(filteredStats.accuracy * 100)}%`;
    return `${top("练习历史", titles[mode], mode)}
      <div class="practice-history-tools">
      <div class="history-controls">${field("按题型筛选", `<select data-history-filter>
        ${option("", "全部题型", state.label)}${labels.map(label => option(escape(label), escape(label),
          escape(state.label))).join("")}</select>`)}</div>
        ${matching.length || managingHistory ? btn("manage-history", managingHistory ? "完成选择" : "批量管理",
          "secondary", `aria-pressed="${managingHistory}"`) : ""}
      </div>
      <section class="surface config-panel history-summary">${mode === "practical" ?
        `<dl class="summary-list"><div><dt>累计题数</dt><dd>${overallStats.total}</dd></div>
          <div><dt>答对</dt><dd>${overallStats.correct}</dd></div><div><dt>平均每题</dt><dd>${time(overallStats.average)}</dd></div></dl>
          ${state.label ? '<p class="training-note">累计数据包含全部题型。</p>' : ""}
          ${all.length ? `<div class="history-chart"><div class="pie ${filteredStats.total ? "" : "pie-empty"}" aria-hidden="true"
            style="--accuracy:${(filteredStats.accuracy ?? 0) * 100}%"></div>
            <p class="muted">筛选正确率 <strong>${accuracy}</strong><br>正确 ${filteredStats.correct} · 错误 ${filteredStats.total - filteredStats.correct}</p></div>` : ""}` :
        `<p>总正确率 <strong>${accuracy}</strong></p>`}
      </section>
      ${managingHistory && visible.length ? `<div class="history-selection action-row">
        <span id="history-selected" role="status">已选 ${selectedHistory.size} 组</span>
        ${btn("history-select-page", visible.every(run => selectedHistory.has(run.id)) ? "取消选择本页" : "全选本页")}
        ${btn("delete-selected-history", "删除所选", "danger-button", selectedHistory.size ? "" : "disabled")}
      </div>` : ""}
      <section aria-label="分组记录" class="review-list">${visible.length ? visible.map(run => {
        const summary = summarize(run.entries);
        const date = new Date(run.started);
        return `<article class="surface history-row">
          ${managingHistory ? `<label class="history-run-select">
            <input type="checkbox" data-history-select value="${escape(run.id)}" ${selectedHistory.has(run.id) ? "checked" : ""}>
            <span class="sr-only">选择 ${escape(run.label)} ${alphabetic.format(date)}</span>
          </label>` : ""}<div><h2>${escape(run.label)}</h2>
          <p><time datetime="${date.toISOString()}">${alphabetic.format(date)}</time>${mode === "practical" ? ` · ${escape(run.settings)}` : ""}</p>
          <p><strong>答对 ${summary.correct} / ${run.amount} 题</strong> · ${time(summary.elapsed)}</p></div>
          ${managingHistory ? "" : `<a class="secondary history-detail" data-history-detail href="#detail/${encodeURIComponent(run.id)}">详情${icon("arrow")}</a>`}</article>`;
      }).join("") : emptyState("book", "暂无数据", state.label ? "所选题型还没有练习记录。" : "完成一组练习后，记录会显示在这里。",
        state.label ? btn("reset-history-filter", "查看全部题型") : link(mode, "前往练习"))}</section>
      ${all.length ? `<div class="history-footer">
        ${pages > 1 ? `<nav class="history-pagination" aria-label="练习历史分页">${btn("prev-history", "上一页", "secondary", page <= 1 ? "disabled" : "")}
        <span>第 ${page} / ${pages} 页</span>${btn("next-history", "下一页", "secondary", page >= pages ? "disabled" : "")}</nav>` : ""}
        <span>共 ${matching.length} 条</span>${managingHistory ? "" : btn("clear-history", "清除全部记录", "quiet danger-action")}</div>` : ""}`;
  }

  function newTable(mode) {
    const integer = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
    const data = mode === "random" ? [integer(200, 1000), integer(200, 1000), integer(30, 500) / 10, integer(30, 500) / 10] : [0, 0, 0, 0];
    return { mode, data, id: crypto.randomUUID(),
      answers: {}, drafts: {}, elapsed: {}, index: 0, overview: false, digits: digitsFor(pref.fill.layout),
      opened: performance.now(), started: Date.now(), confirmed: false, custom: ["", "", "", ""] };
  }

  function saveTableDraft() {
    const modes = Object.fromEntries(Object.entries(tableModes).map(([mode, state]) => {
      const { opened, saving, ...draft } = state;
      return [mode, draft];
    }));
    try {
      tableSlot.write(JSON.stringify({ version: 1, active: table.mode, modes }));
    } catch { /* Practice still works in memory if browser storage is unavailable. */ }
  }

  function tableFormula(question) {
    return math(tableFormulas[question.prompt], escape(question.formula));
  }

  function redrawTable(scrollTop = 0) {
    redraw();
    const data = view.querySelector(".one-table-data");
    if (data) data.scrollTop = scrollTop;
  }

  function isGuidedTable() {
    return currentPage === "one-table" && table?.mode === "random" && !table.overview && !table.submittedAt;
  }

  function guidedTable(questions, count) {
    const { index, answers, drafts, digits } = table;
    const question = questions[index];
    const title = question.prompt.replace(/（(?:%|百分点)）$/, "");
    const unit = question.prompt.endsWith("（%）") ? "%" : question.prompt.endsWith("（百分点）") ? "百分点" : "";
    const remaining = questions.some((item, position) => position !== index && item.computable && !Object.hasOwn(answers, position));
    const saveButtons = `<div class="one-table-keypad-actions keypad-submit">
      ${btn("table-submit", "提交并看全表", "secondary thumb-submit")}
      ${btn("field-save-next", remaining ? "保存并下一项" : "保存并查看全表", "primary thumb-submit")}
      </div>`;
    return `<section class="surface one-table-guided" aria-label="逐项作答">
      <div class="one-table-reading">
        <div class="one-table-step">
          ${btn("table-step", "‹", "secondary", `data-value="-1" aria-label="上一项" ${index === 0 ? "disabled" : ""}`)}
          <div aria-live="polite"><p>第 ${index + 1} 项 / ${questions.length} · 已填 ${count}</p><h2>${escape(title)}</h2></div>
          ${btn("table-step", "›", "secondary", `data-value="1" aria-label="跳到下一项" ${index + 1 === questions.length ? "disabled" : ""}`)}
        </div>
        <details class="one-table-hint"><summary>查看公式 <span class="muted">· ±5%</span></summary>${tableFormula(question)}</details>
      </div>
      <div class="one-table-entry">
        <div class="one-table-input">${numericEditor(`填写${question.prompt}`, drafts[index] ?? answers[index] ?? "")}
          ${unit ? `<span class="one-table-unit" aria-hidden="true">${unit}</span>` : ""}</div>
        ${answerError}${keypad(digits, "field-save-next", "保存并下一项", false, saveButtons)}
      </div></section>`;
  }

  function tablePage() {
    if (!table || !table.confirmed && draftClosed(table)) {
      table = tableModes.random = newTable("random");
      saveTableDraft();
    }
    table.digits ??= digitsFor(pref.fill.layout);
    const custom = table.mode === "custom";
    const guided = isGuidedTable();
    const pending = !custom && table.submittedAt && !table.confirmed;
    const sourceLabels = ["现期 A", "现期 B", "A 增长率（%）", "B 增长率（%）"];
    const questions = oneTableQuestions(table.data);
    const answered = Object.entries(table.answers);
    const score = answered.filter(([index, answer]) => isCorrect(questions[index], answer)).length;
    const mistakes = answered.length - score;
    const firstEmpty = questions.findIndex((question, index) => question.computable && !Object.hasOwn(table.answers, index));
    return `<div class="one-table-workspace${guided ? " one-table-practice" : ""}"${table.saving ? ' inert aria-busy="true"' : ""}>${top("一表通算", undefined, "fill")}
      <section class="surface one-table-settings"><div class="one-table-toolbar"><div class="segmented" role="group" aria-label="一表通模式">
      ${btn("table-mode", "随机", "", `data-value="random" aria-pressed="${!custom}"`)}
      ${btn("table-mode", "自定义", "", `data-value="custom" aria-pressed="${custom}"`)}</div>
      ${guided ? `<div class="one-table-toolbar-actions">${btn("table-overview", "查看全表")}${btn("table-tools", "工具", "secondary", 'aria-haspopup="dialog"')}</div>` :
        `<span class="muted">${custom ? "增长率按百分数填" : "允许误差 ±5%"}</span>`}</div>
      <div class="fields table-sources">${sourceLabels.map((label, index) => {
        const title = `${math(tableSourceMath[index], label)} <span aria-hidden="true">${label}</span>`;
        return custom ? field(title, `<input type="text" inputmode="decimal" enterkeyhint="${index < 3 ? "next" : "done"}" maxlength="21" data-table-source="${index}"
          placeholder="${index >= 2 ? "例如 14.7%" : "输入现期量"}" value="${escape(table.custom[index])}">`)
          : `<div class="field"><span>${title}</span><strong>${table.data[index]}${index >= 2 ? "%" : ""}</strong></div>`;
      }).join("")}</div>
      </section>
      ${guided ? guidedTable(questions, answered.length) :
      `<section class="surface one-table-data" tabindex="0" aria-label="一表通算字段"><table class="one-table"><thead><tr><th scope="col">${custom ? "字段与公式" : "字段与公式入口"}</th><th scope="col">${custom ? "结果" : table.confirmed ? "标准答案" : "你的答案"}</th>
      ${!custom && table.confirmed ? '<th scope="col">作答</th>' : ""}</tr></thead><tbody>
      ${questions.map((question, index) => {
        const selected = table.answers[index];
        const display = table.drafts[index];
        let output = "—";
        if (pending) output = selected === undefined ? "—" : escape(selected);
        else if (!custom && !table.confirmed) output = question.computable ? btn("table-field",
          display && display !== selected ? "继续填写" : selected === undefined ? "填写" : escape(selected),
          "secondary", `data-value="${index}" aria-label="${escape(question.prompt)}：${selected === undefined ? "填写答案" : escape(selected)}"`) : "无法计算";
        const range = !custom && table.confirmed ? answerRangeText(question) : "";
        if (table.confirmed) output = question.computable ? notation(displayAnswer(question)) : "无法计算";
        return `<tr><th scope="row">${custom ? `${escape(question.prompt)}<div class="one-table-formula">${tableFormula(question)}</div>`
          : btn("table-formula", escape(question.prompt), "formula-link", `data-value="${index}"`)}</th><td${custom ? " data-table-result" : table.confirmed ? ' class="one-table-standard"' : ""}>${output}
          ${range ? `<small class="one-table-range">可接受 ${range}</small>` : ""}</td>
          ${!custom && table.confirmed ? `<td>${selected === undefined ? "未作答" :
            `<span class="${isCorrect(question, selected) ? "right-text" : "wrong-text"}"><span aria-hidden="true">${isCorrect(question, selected) ? "✓" : "×"}</span>
            你：${escape(selected)} <span class="sr-only">${isCorrect(question, selected) ? "正确" : "错误"}</span></span>`}</td>` : ""}</tr>`;
      }).join("")}</tbody></table></section>
      <div class="config-actions glass one-table-actions"><div class="action-row">
        ${!custom && table.confirmed ? `<p class="table-score" role="status">得分 ${score}/${answered.length}</p>` :
          btn("table-submit", custom ? "计算结果" : pending ? "重试保存" : "提交并看全表", "primary")}
        ${!custom && !table.confirmed && !pending ? `<span class="table-progress">已填 ${answered.length}/${questions.length}</span>
          ${btn("table-field", "继续作答", "secondary", `data-value="${firstEmpty < 0 ? table.index : firstEmpty}"`)}` : ""}
        ${!custom && table.confirmed && mistakes ? `<button class="primary" type="button" data-review-kind="wrong"
          data-run-id="${escape(table.id)}">练本表错题 · ${mistakes} 题</button>` : ""}
        ${pending ? '<span class="table-progress">等待保存本次结果</span>' : btn("table-reset", custom ? "清空数据" : "刷新数据")}</div>${errorSlot}</div>`}</div>`;
  }

  async function submitTable() {
    if (table.mode === "custom") {
      const raw = [...view.querySelectorAll("[data-table-source]")].map(input => input.value);
      table.custom = raw;
      const values = raw.map((value, index) => tableInput(value, index >= 2));
      if (values.some(value => value === null)) return message("请填写全部四项有效数字。");
      const data = values.map(Number);
      if (data.some(value => !Number.isFinite(value) || Math.abs(value) > 1e9) ||
          data.slice(0, 2).some(value => value < 0) || data.slice(2).some(value => value <= -100)) {
        return message("现期量须为非负数，增长率须大于 −100%，各项绝对值不可超过十亿。");
      }
      table.data = data;
      table.confirmed = true;
      saveTableDraft();
      redrawTable();
      view.querySelector(".one-table-data")?.focus({ preventScroll: true });
      return;
    }
    const state = table;
    if (state.confirmed || state.saving) return;
    if (draftClosed(state)) return message("这组练习已在其他设备交卷。");
    if (!state.submittedAt) {
      if (isGuidedTable() && !saveTableInput(true) && elementInput().value.trim()) {
        return reportInvalidAnswer(elementInput());
      }
      const invalid = Object.keys(state.drafts).find(index => state.drafts[index].trim());
      if (invalid !== undefined) {
        openTableField(Number(invalid));
        return reportInvalidAnswer(elementInput());
      }
      state.submittedAt = Date.now();
      saveTableDraft();
    }
    const selected = oneTableQuestions(state.data).flatMap((question, index) => {
      if (!Object.hasOwn(state.answers, index)) return [];
      return [{ id: `${state.id}:${index}`, at: state.submittedAt, elapsed: state.elapsed[index] ?? 0,
        question, selected: state.answers[index], run: { id: state.id, started: state.started,
          mode: "fill", settings: "随机 · 一表通", label: "综合（一表通算）", amount: tableFieldCount, position: index + 1 } }];
    });
    state.saving = true;
    redrawTable();
    try {
      if (selected.length) await storeAttempts(selected);
      if (selected.length) await changed();
      state.confirmed = true;
      closeSyncedDraft(state.id);
    } catch {
      notify("学习记录暂未保存，请重试。");
    } finally {
      state.saving = false;
      saveTableDraft();
      if (table === state && view.querySelector(".one-table-workspace")) {
        redrawTable();
        if (state.confirmed) view.querySelector(".one-table-data")?.focus({ preventScroll: true });
      }
    }
  }

  function openTableField(index) {
    if (table.submittedAt || !oneTableQuestions(table.data)[index]?.computable) return;
    table.index = index;
    table.overview = false;
    table.opened = performance.now();
    saveTableDraft();
    redrawTable();
    elementInput()?.focus({ preventScroll: true });
  }

  function showTableOverview(focus = true) {
    table.overview = true;
    saveTableDraft();
    redrawTable(table.scrollTop);
    if (focus) view.querySelector(".one-table-data")?.focus({ preventScroll: true });
  }

  function saveTableInput(quiet = false) {
    const input = elementInput();
    const { index } = table;
    const question = oneTableQuestions(table.data)[index];
    const value = tableInput(input.value, question.prompt.endsWith("（%）"));
    if (value === null) {
      if (input.value.trim()) table.drafts[index] = input.value;
      else {
        delete table.answers[index];
        delete table.drafts[index];
        delete table.elapsed[index];
      }
      saveTableDraft();
      if (!quiet) reportInvalidAnswer(input);
      return false;
    }
    if (table.answers[index] !== value) {
      table.answers[index] = value;
      table.elapsed[index] = (table.elapsed[index] ?? 0) + Math.round(performance.now() - table.opened);
    }
    delete table.drafts[index];
    saveTableDraft();
    return true;
  }

  function nextTableField() {
    if (!saveTableInput()) return;
    const choices = oneTableQuestions(table.data);
    const blank = (item, index) => item.computable && !Object.hasOwn(table.answers, index);
    const after = choices.findIndex((item, index) => index > table.index && blank(item, index));
    const target = after >= 0 ? after : choices.findIndex(blank);
    if (target >= 0) openTableField(target);
    else {
      showTableOverview(false);
      view.querySelector('[data-m="table-submit"]')?.focus({ preventScroll: true });
    }
  }

  function elementInput() {
    return (view.querySelector("dialog[open]") ?? view).querySelector(".numeric-answer");
  }

  function nativeKeyboardTool() {
    return btn("native", elementInput()?.inputMode === "decimal" ? "收起系统键盘" : "使用系统键盘");
  }

  function captureTableInput(input) {
    if (!isGuidedTable() || !input?.closest(".one-table-guided")) return;
    table.drafts[table.index] = input.value;
    saveTableDraft();
  }

  function pushKey(value) {
    const input = elementInput();
    if (!input || input.readOnly) return;
    const editing = document.activeElement === input;
    const from = editing ? input.selectionStart ?? input.value.length : input.value.length;
    const to = editing ? input.selectionEnd ?? from : from;
    if (value === "clear") input.value = "";
    else if (value === "sign") {
      if (input.value.startsWith("-")) {
        input.value = input.value.slice(1);
        input.setSelectionRange(Math.max(0, from - 1), Math.max(0, to - 1));
      } else if (input.value.length < 20) {
        input.value = "-" + input.value;
        input.setSelectionRange(from + 1, to + 1);
      }
    } else if (value === "left" || value === "right") {
      const cursor = from !== to ? value === "left" ? from : to :
        value === "left" ? Math.max(0, from - 1) : Math.min(input.value.length, to + 1);
      input.setSelectionRange(cursor, cursor);
    } else if (value === "backspace") input.setRangeText("", from === to ? Math.max(0, from - 1) : from, to, "end");
    else if (input.value.length - (to - from) < 20) input.setRangeText(value, from, to, "end");
    resetInputError(input);
    captureTableInput(input);
    if (!view.querySelector("dialog[open]")) queueCheckpoint();
    input.focus({ preventScroll: true });
  }

  function queueCheckpoint() {
    if (!isRoundPage(currentPage) || !round || round.review && !round.queue) return;
    clearTimeout(checkpointTimer);
    checkpointTimer = setTimeout(saveDraft, 180);
  }

  function resetInputError(input) {
    if (!input.hasAttribute("aria-invalid")) return;
    input.removeAttribute("aria-invalid");
    message("");
  }

  function reportInvalidAnswer(input) {
    input.setAttribute("aria-invalid", "true");
    input.focus({ preventScroll: true });
    message(input.value.trim() ? "请输入有效数值（最多 20 个字符）。" : "请先输入答案。");
  }

  function submitInput() {
    const input = elementInput();
    if (!input || round?.choice !== undefined) return;
    const value = normalizeAnswer(input.value);
    if (value === null) reportInvalidAnswer(input);
    else submitChoice(value);
  }

  function exportSet() {
    try {
      const { questions, label } = config("calc");
      show("导出题目", `<p>${escape(label)} · ${questions.length} 题。网页会下载可打印的纯文本题单。</p>${formActions("download-set", "下载题单")}`, { questions, label });
    } catch (error) { message(error.message); }
  }

  function downloadSet() {
    const { questions, label } = dialogState;
    const body = `行测助手 · ${label}\n\n${questions.map((item, index) => `${index + 1}. ${item.prompt.replaceAll("□", "___")}　_____\n`).join("\n")}`;
    const url = URL.createObjectURL(new Blob([body], { type: "text/plain;charset=utf-8" }));
    const download = document.createElement("a");
    download.href = url;
    download.download = `行测题单-${questions.length}题.txt`;
    document.body.append(download);
    download.click();
    download.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    close();
  }

  function drawing(event) {
    const canvas = event.target.closest("canvas");
    if (!canvas) return;
    const context = canvas.getContext("2d");
    const bounds = canvas.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * canvas.width / bounds.width;
    const y = (event.clientY - bounds.top) * canvas.height / bounds.height;
    if (event.type === "pointerdown") {
      canvas.setPointerCapture(event.pointerId);
      context.lineWidth = 3;
      context.lineCap = "round";
      context.strokeStyle = getComputedStyle(canvas).color;
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x + .1, y);
      context.stroke();
    } else if (canvas.hasPointerCapture(event.pointerId)) {
      context.lineTo(x, y);
      context.stroke();
      context.beginPath();
      context.moveTo(x, y);
    }
  }

  view.addEventListener("pointerdown", drawing);
  view.addEventListener("pointermove", drawing);
  view.addEventListener("pointerdown", event => {
    if (event.target.closest('[data-m="key"]')) event.preventDefault();
  });

  view.addEventListener("change", event => {
    const input = event.target;
    if (view.querySelector("#custom-form")?.contains(input)) {
      updateCustomFields();
      return;
    }
    if (input.matches("[data-history-select]")) {
      if (input.checked) selectedHistory.add(input.value);
      else selectedHistory.delete(input.value);
      updateHistorySelection();
      return;
    }
    if (input.matches("[data-history-filter]")) {
      selectedHistory.clear();
      histories[historyMode] = { page: 1, label: input.value };
      redraw();
      view.querySelector("[data-history-filter]")?.focus();
      return;
    }
    if (!input.matches("[data-pref]") || input.type === "radio" && !input.checked) return;
    pref[currentPage][input.name] = input.type === "checkbox" ? input.checked : input.value;
    savePreferences();
    const detailsValue = view.querySelector(".practice-more-value");
    if (input.name === "customAmount") {
      updateQuantitySteps(input);
      if (detailsValue) detailsValue.textContent = `${input.value || "自定义"} 题${currentPage === "practical" ? ` · ${difficultyLabels[pref.practical.difficulty]}` : ""}`;
    }
    if (["amount", "quick", "difficulty"].includes(input.name)) {
      const focus = `[name="${input.name}"]${input.type === "radio" ? ":checked" : ""}`;
      redraw();
      view.querySelector(focus)?.focus({ preventScroll: true });
    }
  });

  view.addEventListener("input", event => {
    const input = event.target;
    if (input.matches("#practice-quantity")) updateQuantitySteps(input);
    if (input.matches(".numeric-answer")) {
      resetInputError(input);
      captureTableInput(input);
      if (!input.closest("dialog")) queueCheckpoint();
    }
    if (currentPage === "one-table" && input.matches("[data-table-source]")) {
      table.custom[input.dataset.tableSource] = input.value;
      if (table.confirmed) {
        table.confirmed = false;
        for (const result of view.querySelectorAll("[data-table-result]")) result.textContent = "—";
      }
      saveTableDraft();
    }
  });

  view.addEventListener("toggle", event => {
    const hint = event.target;
    if (hint.isConnected && hint.matches(".practice-config .practice-more")) {
      if (hint.open) openSettings.add(currentPage);
      else openSettings.delete(currentPage);
    }
    if (!hint.matches(".one-table-reading .one-table-hint[open]")) return;
    const reading = hint.closest(".one-table-reading");
    const bottom = hint.getBoundingClientRect().bottom;
    reading.scrollTop += Math.max(0, bottom - reading.getBoundingClientRect().bottom);
  }, true);

  document.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (event.key === "Enter" && currentPage === "one-table" && target.matches("[data-table-source]")) {
      event.preventDefault();
      const next = view.querySelector(`[data-table-source="${Number(target.dataset.tableSource) + 1}"]`);
      if (next) next.focus();
      else submitTable();
      return;
    }
    if (target.closest("dialog[open]")) return;
    if (isGuidedTable()) {
      if (event.key === "Enter" && target.matches(".numeric-answer")) {
        event.preventDefault();
        nextTableField();
      } else if (!target.matches("input, textarea") && /^[0-9.+-]$/.test(event.key)) {
        event.preventDefault();
        pushKey(event.key);
      }
      return;
    }
    const practice = view.querySelector(".configured-round");
    if (!round || !practice || document.querySelector("dialog[open]")) return;
    if (target !== document.body && !practice.contains(target)) return;
    if (target.closest("textarea, select, [contenteditable]") || target.matches("input:not(.numeric-answer)")) return;
    const question = round.config.questions[round.index];
    if (event.key === "Enter" && !target.closest("button, a")) {
      if (round.pending) return;
      if (round.choice !== undefined) {
        event.preventDefault();
        if (round.review && !round.queue) location.hash = "mistakes";
        else next();
      } else if (question.input === "numeric") {
        event.preventDefault();
        submitInput();
      }
    } else if (round.choice === undefined && question.input === "numeric" &&
        !target.matches(".numeric-answer") && /^[0-9.+-]$/.test(event.key)) {
      event.preventDefault();
      pushKey(event.key);
    } else if (round.choice === undefined && question.options) {
      const index = /^[1-4]$/.test(event.key) ? Number(event.key) - 1 : letters.indexOf(event.key.toUpperCase());
      if (index >= 0 && index < question.options.length) {
        event.preventDefault();
        submitChoice(question.options[index]);
      }
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (!round || round.saved || !isRoundPage(currentPage)) return;
    if (document.hidden) {
      clearTimeout(advance);
      if (round.pending) {
        round.pending = undefined;
        redraw();
      }
      saveDraft();
    }
    if (round.choice !== undefined) return;
    round.active = elapsed();
    round.startTick = document.hidden ? null : performance.now();
  });
  window.addEventListener("pagehide", () => {
    if (isRoundPage(currentPage)) saveDraft();
    if (isGuidedTable()) captureTableInput(elementInput());
  });

  view.addEventListener("click", async event => {
    const detail = event.target.closest("[data-history-detail]");
    if (detail) historyDetail = detail.hash;
    const button = event.target.closest("button[data-m]");
    if (!button) return;
    const { m: action, value } = button.dataset;
    const more = view.querySelector(".practice-more");
    if (more) {
      if (more.open) openSettings.add(currentPage);
      else openSettings.delete(currentPage);
    }
    switch (action) {
      case "practical-types":
        showPracticalTypes();
        break;
      case "set-practical-type":
        if (!Object.hasOwn(practicalTypes, value)) break;
        pref.practical.type = value;
        savePreferences();
        view.querySelector("#practical-type-value").textContent = practicalTypes[value];
        close();
        break;
      case "quantity-step": {
        if (button.getAttribute("aria-disabled") === "true") break;
        const input = button.closest(".quantity-stepper").querySelector("input");
        if (value === "up") input.stepUp();
        else input.stepDown();
        input.dispatchEvent(new Event("change", { bubbles: true }));
        break;
      }
      case "replace-review": {
        const { questions, label, back } = dialogState;
        close();
        beginReviewQueue(questions, label, back);
        break;
      }
      case "retry-review":
        if (round?.queue && round.saved) {
          beginReviewQueue(round.entries.filter(entry => !isCorrect(entry.question, entry.selected)).map(entry => entry.question),
            "本次复练错题", round.queue.back);
        }
        break;
      case "undo": undoChoice(); break;
      case "save-preset":
        try {
          const { recipe, label, amount } = config(currentPage, undefined, false);
          const pace = paces[recipe.pace];
          const detail = currentPage === "practical" ?
            [difficultyLabels[recipe.difficulty], recipe.presentation === "material" ? "文字图表" : "直接公式"] :
            [`${layouts[recipe.layout]}键盘`, currentPage === "fill" && !recipe.quick ? "每题手动" :
              Array.isArray(pace) ? pace.join("，") : pace];
          if (recipe.pen) detail.push("触控笔");
          savePreset(`${titles[currentPage]} · ${label} · ${amount} 题`, recipe, detail.join(" · "));
        } catch (error) { message(error.message); }
        break;
      case "preset":
        if (value === "custom") customDialog({ ...defaultCustom, ...pref.calc.custom, baseMode: "range", baseMin: 2,
          baseMax: 20, baseDigits: 2, powers: [2], ...(pref.calc.custom.kind === "power" ? pref.calc.custom : {}) });
        else {
          pref[currentPage].selected = value;
          savePreferences();
          redraw();
          view.querySelector(`[data-m="preset"][data-value="${value}"]`)?.focus();
        }
        break;
      case "custom-tab":
        customDialog({ ...readCustom(), kind: value });
        view.querySelector(`[data-m="custom-tab"][data-value="${value}"]`)?.focus();
        break;
      case "custom-save": {
        const custom = readCustom();
        const problem = validateCustom(custom);
        if (problem) return message(problem);
        pref.calc.custom = custom;
        pref.calc.selected = "custom";
        savePreferences();
        close();
        redraw();
        view.querySelector('[data-value="custom"]')?.focus();
        break;
      }
      case "start":
        if (currentPage === "fill" && pref.fill.selected === "comprehensive") {
          location.hash = "one-table";
        } else startNew(currentPage);
        break;
      case "confirm-new":
        try {
          beginRound(value, dialogState?.recipe, dialogState?.prepared);
          close();
        } catch (error) { message(error.message); }
        break;
      case "tools": roundTools(); break;
      case "restart":
        show("重新开始练习？", `<p>当前未提交的答案会清空。</p>${errorSlot}${formActions("confirm-restart")}`);
        break;
      case "confirm-restart":
        try {
          if (round.config.skill) {
            const skill = round.config.skill;
            close();
            startSkill(skill, true);
            break;
          }
          beginRound(round.mode, round.config.recipe);
          close();
        } catch (error) { message(error.message); }
        break;
      case "export-set": exportSet(); break;
      case "download-set": downloadSet(); break;
      case "key": pushKey(value); break;
      case "native": {
        close("focus-answer");
        const input = elementInput();
        if (!input || input.readOnly) break;
        input.inputMode = input.inputMode === "decimal" ? "none" : "decimal";
        keyboards = { ...keyboards, [keyboardScope()]: input.inputMode };
        try { localStorage.setItem(keyboardKey, JSON.stringify(keyboards)); } catch { /* Keep this selection in memory. */ }
        input.focus({ preventScroll: true });
        break;
      }
      case "numeric-submit": submitInput(); break;
      case "choice": submitChoice(round.config.questions[round.index].options[Number(value)]); break;
      case "next":
        if ((event.pointerType === "touch" || event.sourceCapabilities?.firesTouchEvents) &&
            performance.now() - round.answeredAt < 300) break;
        next();
        break;
      case "submit-round": askFinish(); break;
      case "finish": await finish(); break;
      case "finish-back": await finish(true); break;
      case "close": close(); break;
      case "focus":
      case "ink": {
        const editor = view.querySelector(".configured-round .numeric-answer");
        if (editor) round.display = editor.value;
        if (action === "focus") round.focus = !round.focus;
        else round.ink = !round.ink;
        saveDraft(false);
        redraw();
        const focusTarget = button.classList.contains("workspace-pen") ? ".workspace-pen" : '[data-m="tools"]';
        view.querySelector(focusTarget)?.focus({ preventScroll: true });
        break;
      }
      case "ink-clear": {
        const canvas = button.closest(".ink-area").querySelector("canvas");
        canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
        break;
      }
      case "show-answer":
      case "formula": {
        const question = round.config.questions[round.index];
        const formula = action === "formula" && question.formula;
        const text = formula ? formatFormula(formula, escape) : notation(question.explanation);
        show(action === "formula" ? "查看公式" : `正确答案：${escape(displayAnswer(question))}`, `<p class="formula-content">${text}</p>${btn("close", "关闭")}`);
        break;
      }
      case "repeat-result": {
        const run = practiceRuns(attempts()).find(item => item.id === value);
        if (run?.skill) startSkill(run.skill);
        else if (run?.recipe && run.recipe.mode === run.mode) launchPreset(run.recipe);
        else if (run && Object.hasOwn(pref, run.mode)) startNew(run.mode);
        break;
      }
      case "filter-result":
        resultFilter.wrongOnly = value === "wrong";
        redraw();
        view.querySelector(`[data-m="filter-result"][data-value="${value}"]`)?.focus({ preventScroll: true });
        break;
      case "prev-history":
      case "next-history":
        histories[historyMode].page += action === "prev-history" ? -1 : 1;
        redraw(true);
        break;
      case "reset-history-filter":
        histories[historyMode] = { page: 1, label: "" };
        selectedHistory.clear();
        redraw();
        view.querySelector("[data-history-filter]")?.focus();
        break;
      case "manage-history":
        managingHistory = !managingHistory;
        selectedHistory.clear();
        redraw();
        view.querySelector('[data-m="manage-history"]')?.focus({ preventScroll: true });
        break;
      case "history-select-page": {
        const checks = [...view.querySelectorAll("[data-history-select]")];
        const select = !checks.every(input => input.checked);
        for (const input of checks) {
          input.checked = select;
          if (select) selectedHistory.add(input.value);
          else selectedHistory.delete(input.value);
        }
        updateHistorySelection();
        break;
      }
      case "delete-selected-history": confirmHistoryDelete(historyMode, new Set(selectedHistory)); break;
      case "clear-history":
        confirmHistoryDelete(historyMode, new Set(practiceRuns(attempts(), historyMode).map(run => run.id)));
        break;
      case "table-mode":
        if (value === table.mode) break;
        if (button.closest("dialog[open]")) close();
        if (isGuidedTable()) saveTableInput(true);
        table.scrollTop = view.querySelector(".one-table-data")?.scrollTop ?? table.scrollTop ?? 0;
        table = tableModes[value] ??= newTable(value);
        saveTableDraft();
        redrawTable(table.scrollTop);
        view.querySelector('[data-m="table-mode"][aria-pressed="true"]')?.focus({ preventScroll: true });
        break;
      case "table-reset": {
        const mode = table.mode;
        table = tableModes[mode] = newTable(mode);
        saveTableDraft();
        redrawTable();
        break;
      }
      case "table-submit": await submitTable(); break;
      case "table-field":
        table.scrollTop = view.querySelector(".one-table-data").scrollTop;
        openTableField(Number(value));
        break;
      case "table-step":
        saveTableInput(true);
        openTableField(table.index + Number(value));
        break;
      case "table-overview":
        saveTableInput(true);
        showTableOverview();
        break;
      case "table-tools":
        show("练习工具", `<div class="practice-tools">${nativeKeyboardTool()}
          ${btn("table-mode", "切换到自定义", "secondary", 'data-value="custom"')}</div>`);
        break;
      case "field-save-next": nextTableField(); break;
      case "table-formula": {
        const question = oneTableQuestions(table.data)[Number(value)];
        show(escape(question.prompt), `<div class="one-table-formula formula-dialog">${tableFormula(question)}</div>${btn("close", "关闭")}`);
        break;
      }
    }
  });

  return {
    startPreset: recipe => startNew(recipe.mode, recipe),
    adoptDraft(slot, state) {
      if (slot === "table") {
        const restored = loadTableDraft(JSON.stringify({ version: 1, active: "random", modes: { random: state } })).active;
        if (!restored) return false;
        table = tableModes.random = restored;
        saveTableDraft();
        return true;
      }
      const queue = slot === "review";
      const snapshot = loadDraft(JSON.stringify({ version: 1, round: state }), queue);
      if (!snapshot) return false;
      if (snapshot.choice !== undefined && snapshot.index + 1 < snapshot.config.amount) {
        snapshot.index++;
        snapshot.choice = undefined;
        snapshot.display = undefined;
        snapshot.active = 0;
      }
      round = undefined;
      if (queue) saveReviewDraft(snapshot);
      else {
        draft = snapshot;
        regularSlot.write(JSON.stringify({ version: 1, round: draft }));
      }
      return true;
    },
    reloadPreferences: () => Object.assign(pref, loadPreferences()),
    startReview,
    startSkill({ mode, skill, label, questions }, replace = false) {
      const settings = { ...pref[mode], questions, skill, label: `${label} · 新题`, amount: questions.length };
      if (replace) beginRound(mode, undefined, settings);
      else startNew(mode, undefined, settings);
    },
    activeFocus: () => isRoundPage(currentPage) && Boolean(round?.focus && !round.saved),
    pendingTable: () => {
      const state = tableModes.random;
      if (!state || state.confirmed || !Object.keys(state.answers).length && !Object.keys(state.drafts).length) return null;
      return { href: "#one-table/random", title: "一表通算", answered: Object.keys(state.answers).length, amount: tableFieldCount };
    },
    pendingReview: () => reviewDraft && !reviewDraft.saved ? {
      href: "#review-queue", title: reviewDraft.queue.label, source: reviewDraft.queue.back, answered: reviewDraft.entries.length, amount: reviewDraft.config.amount,
    } : null,
    pendingRound: () => draft ? { href: "#round", title: draft.config.label || titles[draft.mode],
      answered: draft.entries.length, amount: draft.config.amount } : null,
    leave(nextPage) {
      if (!isRoundPage(currentPage) || nextPage === currentPage || !round) return true;
      if (round.saving) return false;
      clearTimeout(advance);
      clearInterval(timer);
      saveDraft();
      if (!round.saved || round.queue) round = undefined;
      return true;
    },
    beginReview(question) {
      clearTimeout(advance);
      round = newRound(question.topic === "arithmetic" ? "calc" : "fill",
        { ...pref.fill, questions: [question], amount: 1, label: "错题重练" }, true);
      location.hash = "round";
    },
    render(page, key, sourceAttempt) {
      clearInterval(timer);
      if (currentPage === "history" && page !== "history") {
        managingHistory = false;
        selectedHistory.clear();
      }
      if (currentPage === "detail" && page === "history" && historyDetail) {
        const previousDetail = historyDetail;
        historyDetail = undefined;
        requestAnimationFrame(() => {
          if (currentPage === "history") {
            [...view.querySelectorAll("[data-history-detail]")].find(row => row.hash === previousDetail)?.focus();
          }
        });
      }
      currentPage = page;
      if (isRoundPage(page)) resumeDraft(page);
      if (isRoundPage(page) && round && !round.saved) timer = setInterval(() => {
        const element = view.querySelector(".configured-round .run-timer");
        if (round && element) element.textContent = timerText();
      }, 125);
      if (Object.hasOwn(pref, page)) return configure(page);
      if (isRoundPage(page)) return runView();
      if (page === "one-table") {
        if (key === "random" && tableModes.random && table !== tableModes.random) {
          table = tableModes.random;
          saveTableDraft();
        }
        return tablePage();
      }
      if (page === "result" || page === "detail") return resultPage(key, page === "result", sourceAttempt);
      if (page === "history") return history(key);
      return "";
    },
  };
}
