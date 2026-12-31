import { presetKey, readPresets, samePresetRecipe, writePreset } from "./preset-storage.js";
import { readActivities, storeActivities } from "./activities.js";
import { finishLocalWrites } from "./local-writes.js";
import { createMind, mindPages } from "./mind.js";
import { createReasoning, reasoningPages } from "./reasoning-ui.js";
import { createMigration, migrationPages } from "./migration.js";
import { createTrainingPlan, planPages } from "./training-plan-ui.js";
import { dailyRecommendation, skillDrill, splitPracticeAttempts } from "./training-plan.js";
import { displayAnswer, formatFormula, formatMathText } from "./math-notation.js";
import { generateQuestion, topics } from "./questions.js";
import { acceptedAnswerRange, dayKey, decodeBackup, readAttempts, memorySchedule, practiceRuns, reviewQueues, serializeBackup, storeAttempts, summarize, weekActivity, wrongQuestions } from "./learning.js";
import { readMistakeRemovals, removeMistakesLocally } from "./mistake-removals.js";
import { createCloudSync } from "./sync.js";
import { archiveDraft, compareDrafts, copyDraft, deferDraftSettlement, discardSyncedDraft, draftGroups, isClosedDraft, isDiscardedDraft, localDraft, managedDraftRoutes, removeDraftArchive } from "./draft-sync.js";
import { syncProject } from "./sync-config.js";

const view = document.querySelector("#view");
const content = document.querySelector("#content");
const appVersion = document.querySelector('meta[name="app-version"]').content;
let updateMessage = "打开应用或回到前台时会自动检查。";
let manualCheckRunning = false;
let offlineMessage = "正在准备离线功能";
let offlineReady = false;
let syncedDrafts = {};
document.body.insertAdjacentHTML("beforeend", `<dialog id="analysis-drawer" class="dialog analysis-drawer" aria-labelledby="analysis-drawer-title">
    <div class="drawer-handle" aria-hidden="true"></div>
    <div class="dialog-inner">
      <header class="drawer-heading">
        <h2 id="analysis-drawer-title">资料分析专项</h2>
        <button class="drawer-close" type="button" data-close-drawer aria-label="关闭资料分析选择">×</button>
      </header>
      <a class="drawer-option" href="#fill">
        <span class="topic-mark blue" aria-hidden="true">=</span>
        <span><strong>填空题</strong><small>公式填空、估算与一表通算</small></span>
        <span class="icon i-arrow" aria-hidden="true"></span>
      </a>
      <a class="drawer-option" href="#practical">
        <span class="topic-mark lime"><span class="icon i-chart" aria-hidden="true"></span></span>
        <span><strong>实战题</strong><small>读材料、选答案、逐题复盘</small></span>
        <span class="icon i-arrow" aria-hidden="true"></span>
      </a>
    </div>
  </dialog>`);
const analysisDrawer = document.querySelector("#analysis-drawer");
const layout = document.querySelector("#layout");
const navigation = layout.querySelector(".nav");
const navSelection = navigation.querySelector(".nav-selection");
const navOptics = navigation.querySelector(".nav-optics");
const navigationLinks = [...navigation.querySelectorAll("a")];
const mobileNavigation = matchMedia("(max-width: 699px)");
const sideNavigation = matchMedia("(min-width: 1200px) and (not (any-pointer: coarse))");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const reduceGlass = matchMedia("(prefers-reduced-transparency: reduce), (prefers-contrast: more)");
const mainTabs = navigationLinks.map(link => link.hash);
const tabTiming = { duration: 310, easing: "cubic-bezier(.22, .75, .25, 1)" };
const tabTapDuration = 390;
const tabTapTiming = { duration: tabTapDuration, easing: "linear" };
const tabTapPageTiming = { ...tabTiming, duration: tabTapDuration };
const dragThreshold = 6;
let navSelectionBox = "";
let selectionTransition;
let tabTransition;
let navGesture;
let navLight;
let navLightFrame;
let navLightRelease;
let suppressNavClick = false;
let tappedTabHash;
const glassMounts = new Map();
let glassRuntime;
const workspaceGlass = document.createElement("div");
workspaceGlass.className = "workspace-glisse";
workspaceGlass.setAttribute("aria-hidden", "true");

function mountGlass(host, className, variant = "clear", flattened = false) {
  if (reduceGlass.matches || glassMounts.has(host)) return;
  const mount = {};
  glassMounts.set(host, mount);
  glassRuntime ??= import("./assets/glisse-runtime.js");
  glassRuntime.then(({ Glass, createElement, createRoot }) => {
    if (!host.isConnected || glassMounts.get(host) !== mount) return;
    mount.root = createRoot(host);
    mount.root.render(createElement(Glass, {
      className, variant, "data-glisse-refraction": flattened ? "off" : undefined,
    }));
  }).catch(() => unmountGlass(host));
}

function unmountGlass(host) {
  const mount = glassMounts.get(host);
  if (!mount) return;
  glassMounts.delete(host);
  mount.root?.unmount();
  mount.cleanup?.();
}

new MutationObserver(() => {
  for (const host of glassMounts.keys()) {
    if (!host.isConnected) unmountGlass(host);
  }
}).observe(view, { childList: true, subtree: true });

function refreshWorkspaceGlass() {
  const surface = view.querySelector(".training-toolbar, .one-table-practice .one-table-toolbar, .stats-overview, .settings-update, .mistake-filters");
  if (!surface || reduceGlass.matches) {
    unmountGlass(workspaceGlass);
    workspaceGlass.remove();
    return;
  }
  // Keep the renderer attached across view updates, including each new answer.
  if (workspaceGlass.parentElement !== surface) surface.prepend(workspaceGlass);
  mountGlass(workspaceGlass, "workspace-glisse-surface", "regular", true);
}

function decorateDialog(dialog) {
  if (reduceGlass.matches || !("ResizeObserver" in window) || !dialog.open || dialog.querySelector(":scope > .dialog-glisse")) return;
  const panel = document.createElement("div");
  panel.className = "dialog-glisse";
  panel.setAttribute("aria-hidden", "true");
  const fit = () => panel.style.setProperty("--dialog-glass-height", `${dialog.clientHeight}px`);
  dialog.prepend(panel);
  fit();
  mountGlass(panel, "dialog-glisse-surface", "regular", true);
  const size = new ResizeObserver(fit);
  size.observe(dialog);
  glassMounts.get(panel).cleanup = () => size.disconnect();
  const selected = dialog.querySelector(".type-option-wrap:has([aria-pressed='true'])");
  if (!selected) return;
  const lens = document.createElement("div");
  lens.className = "type-glisse";
  lens.setAttribute("aria-hidden", "true");
  selected.prepend(lens);
  mountGlass(lens, "type-glisse-lens", "clear", true);
}

function undecorateDialog(dialog) {
  for (const host of dialog.querySelectorAll(".dialog-glisse, .type-glisse")) {
    unmountGlass(host);
    host.remove();
  }
}
const answerHandKey = `xingce:answer-hand:${new URL("./", import.meta.url).pathname}`;
const readingSizeKey = `xingce:reading-size:${new URL("./", import.meta.url).pathname}`;
const removedMistakesKey = `xingce:removed-mistakes:${new URL("./", import.meta.url).pathname}`;
const answerLayouts = { right: "右手", left: "左手", stacked: "上下" };
const readingSizes = { standard: "标准", large: "较大", extra: "特大" };
try {
  const savedLayout = localStorage.getItem(answerHandKey);
  if (Object.hasOwn(answerLayouts, savedLayout)) layout.dataset.answerHand = savedLayout;
  const savedSize = localStorage.getItem(readingSizeKey);
  if (Object.hasOwn(readingSizes, savedSize)) layout.dataset.readingSize = savedSize;
} catch { /* Use the default display settings without storage. */ }
const toast = document.querySelector("#toast");
const labels = ["A", "B", "C", "D"];
const pages = ["home", "presets", "mistakes", "memory", "stats", "settings", ...migrationPages, ...reasoningPages, ...mindPages, ...planPages];
const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" });
const shortDate = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });
const number = new Intl.NumberFormat("zh-CN");
const reviewDate = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
const memorySetSize = 20;
const icon = name => `<span class="icon i-${name}" aria-hidden="true"></span>`;
const panelSymbol = name => `<span class="panel-symbol">${icon(name)}</span>`;
const escape = value => String(value).replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

let attempts = [];
let storageAvailable = true;
let initialized = false;
let session;
let toastTimer;
let timer;
let memoryTimer;
let resumeTimer;
let refreshVersion = 0;
let mistakeFilter = "open";
let managingMistakes = false;
const selectedMistakes = new Set();

function notify(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add("visible");
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 5200);
}

function time(ms) {
  if (ms === null) return "—";
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} 秒`;
  return `${Math.floor(ms / 60000)} 分 ${Math.floor(ms % 60000 / 1000)} 秒`;
}

function route() {
  const [page, key, encodedAttempt] = location.hash.slice(1).split("/");
  let sourceAttempt;
  if (encodedAttempt && (page === "detail" || page === "plan-result")) {
    try { sourceAttempt = decodeURIComponent(encodedAttempt); } catch { /* Malformed links still open the practice. */ }
  }
  if (page === "train" && key !== "reasoning" && Object.hasOwn(topics, key)) return { page, key };
  if (page === "review" && key) return { page, key };
  return { page: pages.includes(page) ? page : "home", key, sourceAttempt };
}

const trainLink = topic => `#train/${topic}`;

function answerRangeText(question) {
  const range = acceptedAnswerRange(question, 3);
  if (!range) return "";
  const min = range.min.replace(/^-/, "−");
  const max = range.max.replace(/^-/, "−");
  return min === max ? min : `${min} 至 ${max}`;
}


function heading(title, detail, back) {
  return `<header class="page-heading">${back ? `<a class="back-link" href="#${escape(back)}" aria-label="返回上级">${icon("left")}</a>` : ""}
    <h1 tabindex="-1">${title}</h1>${detail ? `<p>${detail}</p>` : ""}</header>`;
}

function emptyState(glyph, title, detail, action = "") {
  return `<div class="surface empty"><span class="empty-mark">${icon(glyph)}</span><h2>${title}</h2>
    ${detail ? `<p>${detail}</p>` : ""}${action}</div>`;
}

function preferenceChoices(name, label, options, value, attribute) {
  const items = Object.entries(options);
  return `<fieldset class="preference-group"><legend>${escape(label)}</legend>
    <div class="preference-options" style="--option-columns:${Math.min(3, items.length)}">${items.map(([key, caption]) => {
      const [title, detail] = Array.isArray(caption) ? caption : [caption];
      return `<label class="preference-option">
        <input class="sr-only" type="radio" name="${escape(name)}" value="${escape(key)}" ${attribute} ${String(value) === key ? "checked" : ""}>
        <span class="preference-caption">${escape(title)}${detail ? `<small>${escape(detail)}</small>` : ""}</span>
      </label>`;
    }).join("")}</div></fieldset>`;
}

function preferenceSwitch(name, label, value, attribute) {
  return `<label class="preference-switch"><input class="sr-only" type="checkbox" role="switch"
    name="${escape(name)}" ${attribute} ${value ? "checked" : ""}><span>${escape(label)}</span>
    <span class="switch-track" aria-hidden="true"></span></label>`;
}

const dialogOpeners = new WeakMap();
let dialogTrigger;
let dialogPointerInput = false;
let returnedDialogFocus;
document.addEventListener("pointerdown", () => { dialogPointerInput = true; }, true);
document.addEventListener("keydown", event => {
  if (["Shift", "Alt", "Control", "Meta"].includes(event.key)) return;
  dialogPointerInput = false;
  if (returnedDialogFocus) returnedDialogFocus.dataset.dialogReturnFocus = "keyboard";
}, true);
view.addEventListener("click", event => {
  const control = event.target.closest("button, a");
  if (!control) return;
  const trigger = { control, pointer: event.detail > 0 };
  dialogTrigger = trigger;
  setTimeout(() => { if (dialogTrigger === trigger) dialogTrigger = undefined; }, 0);
}, true);

function showGlassDialog(dialog, pointer = false) {
  const autofocus = dialog.querySelector("[autofocus]");
  if (!autofocus || pointer && autofocus.closest(".action-row")) {
    autofocus?.removeAttribute("autofocus");
    const title = dialog.querySelector("h2");
    title.tabIndex = -1;
    title.setAttribute("autofocus", "");
  }
  dialog.showModal();
  decorateDialog(dialog);
}

function restoreDialogFocus(dialog) {
  const opener = dialogOpeners.get(dialog);
  if (dialog.returnValue === "focus-answer" || !opener?.isConnected ||
      opener === document.body || document.querySelector("dialog[open]")) return;
  if (returnedDialogFocus !== opener) {
    returnedDialogFocus?.removeAttribute("data-dialog-return-focus");
    returnedDialogFocus = opener;
    opener.addEventListener("blur", () => {
      opener.removeAttribute("data-dialog-return-focus");
      if (returnedDialogFocus === opener) returnedDialogFocus = undefined;
    }, { once: true });
  }
  opener.dataset.dialogReturnFocus = dialogPointerInput ? "pointer" : "keyboard";
  opener.focus({ preventScroll: true });
}

function openModal(id, title, body) {
  const previous = view.querySelector("dialog");
  const trigger = dialogTrigger?.control;
  const opener = previous?.open ? dialogOpeners.get(previous) :
    trigger?.isConnected ? trigger : document.activeElement;
  previous?.remove();
  view.insertAdjacentHTML("beforeend", `<dialog class="dialog" aria-labelledby="${id}"><div class="dialog-inner">
    <header class="dialog-heading"><h2 id="${id}">${title}</h2><button class="drawer-close" type="button" data-close-modal aria-label="关闭">×</button></header>
    ${body}</div></dialog>`);
  const modal = view.querySelector("dialog");
  dialogOpeners.set(modal, opener);
  modal.querySelector("[data-close-modal]").onclick = () => modal.close();
  modal.addEventListener("close", () => {
    undecorateDialog(modal);
    restoreDialogFocus(modal);
  });
  showGlassDialog(modal, dialogTrigger?.pointer);
  return modal;
}

function metrics(items) {
  const stats = summarize(items);
  const cards = [
    ["check", "累计答题", number.format(stats.total), " 题"],
    ["target", "正确率", stats.accuracy === null ? "—" : `${Math.round(stats.accuracy * 100)}%`, ""],
    ["clock", "平均用时", time(stats.average), ""],
  ];
  return `<dl class="metric-grid surface">${cards.map(([glyph, label, value, unit]) => `
    <div class="metric"><dt><span class="metric-icon">${icon(glyph)}</span> ${label}</dt><dd>${value}<small>${unit}</small></dd></div>`).join("")}</dl>`;
}

const homeModules = [
  ["calc", "基础计算", "四则与估算", "peach", "×"],
  ["analysis", "资料分析", "填空与实战", "blue", icon("chart")],
  ["thinking", "思维训练", "记忆与益智", "lime", icon("target")],
  ["reasoning", "数字推理", "十类数列", "violet", "123"],
];

function moduleCard([key, name, detail, tone, symbol]) {
  const children = `<span class="topic-mark ${tone}" aria-hidden="true">${symbol}</span>
    <span class="topic-copy"><strong>${name}</strong><span>${detail}</span></span>
    <span class="topic-arrow">${icon("arrow")}</span>`;
  return key === "analysis"
    ? `<button class="topic surface" type="button" data-action="analysis-drawer" aria-haspopup="dialog" aria-controls="analysis-drawer">${children}</button>`
    : `<a class="topic surface" href="#${key}">${children}</a>`;
}

const visiblePresets = () => readPresets().filter(item => !item.deleted).map(item =>
  item.recipe.mode === "mind" && item.recipe.game === "text" && item.label.startsWith("文字找差")
    ? { ...item, label: item.label.replace(/^文字找差/, "文字找茬") }
    : item);
let savedPresets = visiblePresets();

function persistPreset(item, message) {
  try {
    if (!writePreset(item)) return notify("无法保存这组预设，请检查练习设置。");
    savedPresets = visiblePresets();
    window.dispatchEvent(new Event("xingce:preferences-changed"));
    notify(message);
  } catch { notify("浏览器无法保存预设，请检查站点存储权限。"); }
}

function savePreset(label, recipe, detail = "") {
  if (savedPresets.some(item => samePresetRecipe(item.recipe, recipe))) {
    notify("这组配置已保存在「我的预设」。");
    return;
  }
  persistPreset({ id: crypto.randomUUID(), label, detail, recipe }, "已保存到「我的预设」。");
}

function presetsPage() {
  return `${heading("我的预设", "", "home")}
    ${savedPresets.length ? `<ul class="preset-library">${savedPresets.map(item => `<li class="surface">
      <div><strong>${escape(item.label)}</strong>${typeof item.detail === "string" && item.detail ? `<small>${escape(item.detail)}</small>` : ""}</div><div class="action-row">
      <button class="primary" data-preset-start="${escape(item.id)}" type="button">开始</button>
      <button class="secondary" data-preset-remove="${escape(item.id)}" type="button" aria-label="删除 ${escape(item.label)}">删除</button>
      </div></li>`).join("")}</ul>` :
      emptyState("target", "还没有预设", "在练习设置中选择「保存预设」，下次可在这里直接开始。")}`;
}

function resumeCountdown(deadline) {
  const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  return `剩 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function resumeCard(item) {
  const details = [item.versionLabel ?? (item.archive ? "本机保留的草稿" : ""), item.needsCopy ? "独立进度" : "",
    item.hasInput ? "有未提交输入" : ""].filter(Boolean).join(" · ");
  return `<a class="surface resume-card" href="${item.href}"${item.id ? ` data-resume-draft="${escape(item.id)}"` : ""}>
      <span class="resume-symbol">${icon("clock")}</span><span class="resume-title">${escape(item.title)}
        ${details ? `<small>${details}</small>` : ""}</span>
      <span class="resume-progress"><span>${item.answered}/${item.amount} 题</span>
        ${item.deadline ? `<time data-resume-deadline="${item.deadline}">${resumeCountdown(item.deadline)}</time>` : ""}<progress
        aria-label="本组已作答题数" value="${item.answered}" max="${item.amount}"></progress></span>
      <span class="resume-label">${item.submitted ? "查看" : item.needsCopy ? "另存继续" : "继续"} ${icon("arrow")}</span>
    </a>`;
}

function resumeGroups(groups, openConflicts) {
  if (!groups.length) return "";
  return `<ul class="home-resume" aria-label="可继续的练习">${groups.map(group => {
    if (!group.id) return `<li>${resumeCard(group.choices[0])}</li>`;
    const remove = `<button class="draft-remove" type="button" data-remove-draft="${escape(group.id)}"
      aria-label="删除${escape(group.title)}草稿">删除</button>`;
    if (group.choices.length === 1) return `<li class="resume-manage" data-draft-group="${escape(group.id)}">
      ${resumeCard(group.choices[0])}${remove}</li>`;
    return `<li data-draft-group="${escape(group.id)}"><details class="draft-conflict surface" data-draft-conflict="${escape(group.id)}"
      ${openConflicts.has(group.id) ? "open" : ""}><summary><span class="resume-symbol">${icon("clock")}</span>
      <strong>${escape(group.title)}</strong><span class="cloud-draft-count">${group.choices.length} 份不同进度</span>${icon("arrow")}</summary>
      <ul class="home-resume">${group.choices.map((item, index) => `<li>${resumeCard({ ...item,
        versionLabel: item.local ? "本机进度" : item.archive ? "本机保留的进度" : `同步进度 ${index + 1}` })}</li>`).join("")}</ul>
      <div class="draft-conflict-actions">${remove}</div>
    </details></li>`;
  }).join("")}</ul>`;
}

function home() {
  const today = dayKey(new Date());
  const practiced = attempts.filter(item => item.selected !== null && dayKey(new Date(item.at)) === today).length;
  const { focus, finished } = dailyRecommendation(attempts);
  const quick = ["toFraction", "toPercent"];
  const groups = draftGroups(syncedDrafts);
  const cloudDrafts = groups.filter(group => !group.hasLocal && group.choices.every(item => !item.archive));
  const local = groups.filter(group => !cloudDrafts.includes(group));
  const cloudDraftsOpen = view.querySelector(".cloud-draft-group")?.open;
  const openConflicts = new Set([...view.querySelectorAll("[data-draft-conflict][open]")].map(item => item.dataset.draftConflict));
  const managedRoutes = managedDraftRoutes();
  const pending = [
    ...trainingPlan.pendingRounds(),
    migration.pendingRound(),
    migration.pendingReview(),
    migration.pendingTable(),
    reasoning.pendingRound(),
  ].filter(item => item && (item.submitted || !managedRoutes.includes(item.href)))
    .map(item => ({ choices: [item] }));
  return `
    <header class="dashboard-head">
      <h1 tabindex="-1">学习工作台</h1>
      <time>${icon("calendar")}${dateFormat.format(new Date())}</time>
    </header>
    <div class="home-grid">
    <div class="home-daily">
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-art" aria-hidden="true"></div>
      <div class="hero-inner">
        <div>
          <h2 id="hero-title">${practiced ? `今天已练 <span class="hero-tally">${number.format(practiced)}</span>&nbsp;题` : "今日练习"}</h2>
          <p class="hero-copy">${finished ? `今日完成 ${finished} 组 · ` : ""}优先练 ${escape(focus[0].name)}</p>
        </div>
        <button class="hero-action primary" type="button" data-plan-action="daily-start" aria-label="开始今日训练">开始训练${icon("arrow")}</button>
      </div>
    </section>
    ${memoryShortcut()}
    ${resumeGroups([...local, ...pending], openConflicts)}
    ${mind.resumeShortcut()}
    ${cloudDrafts.length ? `<details class="cloud-draft-group surface" ${cloudDraftsOpen ? "open" : ""}>
      <summary><span class="resume-symbol">${icon("clock")}</span><strong>跨设备草稿</strong>
        <span class="cloud-draft-count">${cloudDrafts.length} 份</span>${icon("arrow")}</summary>
      ${resumeGroups(cloudDrafts, openConflicts)}
    </details>` : ""}
    </div>
    <section class="quick-panel" aria-labelledby="quick-title">
      <h2 id="quick-title">换算速练</h2>
      <div class="quick-links surface home-entries">${quick.map(key => `<a href="${trainLink(key)}" class="quick-card">
        <span class="topic-mark ${topics[key].tone}" aria-hidden="true">${topics[key].mark}</span>
        <span class="quick-copy"><strong>${topics[key].name}</strong><small>${key === "toFraction" ? "百分数 → 分数" : "分数 → 百分数"}</small></span>${icon("arrow")}
      </a>`).join("")}</div>
    </section>
    <section class="home-section home-modules" aria-labelledby="modules-title">
      <div class="section-heading"><h2 id="modules-title">专项训练</h2><div class="home-training-links">
        <a class="text-link" href="#presets">我的预设${savedPresets.length ? ` · ${savedPresets.length}` : ""}</a>
        <a class="text-link" href="#daily">今日设置</a>
        <a class="text-link" href="#mixed">限时计算 ${icon("arrow")}</a>
      </div></div>
      <div class="topic-grid surface home-entries">${homeModules.map(moduleCard).join("")}</div>
      ${savedPresets.length ? `<div class="home-presets action-row" role="group" aria-label="最近保存的预设">
        ${savedPresets.slice(0, 3).map(item => `<button class="secondary" type="button" data-preset-start="${escape(item.id)}"
          ${typeof item.detail === "string" && item.detail ? `aria-label="${escape(item.label)} · ${escape(item.detail)}"` : ""}>${escape(item.label)} ${icon("arrow")}</button>`).join("")}</div>` : ""}
    </section>
    <section class="surface home-section home-overview" aria-labelledby="overview-title">
      <div class="section-heading"><h2 id="overview-title">学习概览</h2><div class="home-training-links"><a class="text-link" href="#memory">间隔复习</a>
      <a class="text-link" href="#stats">查看统计 ${icon("arrow")}</a></div></div>
      ${metrics(attempts)}
      <div class="overview-recent">
        <h3>近七天答题量</h3>
        ${activityChart(attempts, true)}
      </div>
    </section>
    </div>`;
}

let syncedMistakeRemovals = new Map();

function removedMistakes() {
  let legacy = {};
  try {
    const saved = JSON.parse(localStorage.getItem(removedMistakesKey));
    if (saved && typeof saved === "object" && !Array.isArray(saved)) legacy = saved;
  } catch { /* The mistake list still works without browser storage. */ }
  const cutoffs = new Map(Object.entries(legacy).filter(([, at]) => Number.isFinite(at)));
  for (const [id, at] of syncedMistakeRemovals) cutoffs.set(id, Math.max(cutoffs.get(id) ?? 0, at));
  return Object.fromEntries(cutoffs);
}

async function refreshMistakeRemovals(update = true) {
  let changed = false;
  try {
    for (const [id, at] of Object.entries(await readMistakeRemovals())) {
      if ((syncedMistakeRemovals.get(id) ?? 0) >= at) continue;
      syncedMistakeRemovals.set(id, at);
      changed = true;
    }
  } catch { /* Locally available mistake filters remain in effect. */ }
  if (changed && update && ["home", "mistakes", "memory"].includes(route().page) &&
      !document.querySelector("dialog[open]")) render();
}

function currentMemorySchedule() {
  return memorySchedule(attempts, removedMistakes());
}

function displayMemorySchedule() {
  const schedule = currentMemorySchedule();
  const next = schedule.upcoming[0];
  if (next) {
    const delay = Math.max(50, Math.min(next.dueAt - Date.now(), 86_400_000));
    memoryTimer = setTimeout(() => {
      const dialog = document.querySelector("dialog[open]");
      if (!dialog) render();
      else dialog.addEventListener("close", () => {
        if (["home", "memory"].includes(route().page)) render();
      }, { once: true });
    }, delay);
  }
  return schedule;
}

function memoryShortcut() {
  const { due } = displayMemorySchedule();
  return due.length ? `<a class="surface memory-shortcut" href="#memory">${icon("clock")}
    <span>间隔复习</span><strong>${number.format(due.length)} 题到期</strong>${icon("arrow")}</a>` : "";
}

function memoryPage() {
  const { due, upcoming } = displayMemorySchedule();
  const showing = due.slice(0, memorySetSize);
  const pending = migration.pendingReview()?.source === "memory";
  const list = (cards, label, scheduled) => `<ul class="records memory-questions" aria-label="${label}">${cards.map(({ question, dueAt }) =>
    `<li class="surface"><div><span class="record-label">${escape(question.variant ?? topics[question.topic].name)}</span>
      <h2>${formatMathText(question.prompt, escape)}</h2></div>
      ${scheduled ? `<time class="record-label" datetime="${new Date(dueAt).toISOString()}">${reviewDate.format(dueAt)}</time>` : ""}</li>`).join("")}</ul>`;
  const headingText = due.length ? `${number.format(due.length)} 题到期` : "暂无到期题目";
  return `${heading("间隔复习", "", "mistakes")}
    <section class="surface config-panel memory-summary">
      <h2>${headingText}</h2>
      <p class="muted">${due.length ? "按到期时间排列，先复习最早到期的题。" :
        upcoming.length ? `下次复习 ${reviewDate.format(upcoming[0].dueAt)}` : "做错的题会自动进入复习计划。"}</p>
      <details class="rule-note"><summary>复习时间怎么安排</summary>
        <p>首次答错后可立即复习。到期答对后，复习间隔延长为 1、3、7、14、30、60、90 天。再次答错后，20 分钟后可重练。提前答对不会把下一次推迟。</p></details>
    </section>
    ${due.length ? list(showing, "本组到期题目", false) : ""}
    ${!due.length && upcoming.length ? `<h2 class="memory-upcoming-title">接下来的复习</h2>${list(upcoming.slice(0, 5), "接下来的复习", true)}` : ""}
    ${due.length || pending ? `<div class="config-actions glass"><div class="action-row">
      ${pending ? '<a class="primary" href="#review-queue">继续本组复习</a>' : ""}
      ${due.length ? `<button class="${pending ? "secondary" : "primary"}" data-action="start-memory" type="button">
        ${pending ? "新开一组" : "开始复习"} · ${showing.length} 题</button>` : ""}
    </div></div>` : ""}`;
}

function removeMistakes(ids, batch = false) {
  const records = wrongQuestions(attempts, removedMistakes()).filter(({ attempt, resolved }) =>
    ids.has(attempt.id) && (!batch || resolved === (mistakeFilter === "resolved")));
  if (!records.length) return;
  const count = records.length;
  const modal = openModal("remove-mistake-title", batch ? `将所选 ${number.format(count)} 道题移出错题本？` : "将这道题移出错题本？",
    `<p>原作答和学习统计会保留。联网后，其他同账号设备也会更新错题本。以后再答错会重新收录。</p>
    <div class="action-row">
      <button class="secondary" type="button" data-close-mistake autofocus>取消</button>
      <button class="danger-button" type="button" data-confirm-mistake>移出错题本</button>
    </div>`);
  modal.querySelector("[data-close-mistake]").onclick = () => modal.close();
  modal.querySelector("[data-confirm-mistake]").onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await removeMistakesLocally(records.map(({ attempt: { question, at } }) => ({ id: question.key, at })));
      await refreshMistakeRemovals(false);
      channel?.postMessage("changed");
    } catch {
      notify("移除未保存，请检查站点存储权限。");
      button.disabled = false;
      return;
    }
    modal.close();
    managingMistakes = false;
    selectedMistakes.clear();
    render();
    view.querySelector('.segmented [aria-pressed="true"]')?.focus({ preventScroll: true });
    notify(`已从错题本移除 ${number.format(count)} 道题。`);
  };
}

const reviewTitles = { all: "练本组待复盘题", wrong: "练本组错题", skipped: "补练跳过题", marked: "练本组标记题" };

function reviewActions(entries, id) {
  const queues = reviewQueues(entries);
  const kinds = ["wrong", "skipped", "marked"].filter(kind => queues[kind].length > 0);
  if (!kinds.length) return "";
  if (kinds.length > 1) kinds.unshift("all");
  return `<section class="surface review-queue-actions" aria-label="开始复盘">
    <div class="action-row">${kinds.map((kind, index) =>
      `<button type="button" class="${index ? "secondary" : "primary"}" data-review-kind="${kind}"
        data-run-id="${escape(id)}">${reviewTitles[kind]} · ${number.format(queues[kind].length)} 题</button>`).join("")}</div></section>`;
}

function startMistakeQueue(selectedOnly) {
  const records = wrongQuestions(attempts, removedMistakes());
  const matching = records.filter(({ attempt, resolved }) =>
    resolved === (mistakeFilter === "resolved") && (!selectedOnly || selectedMistakes.has(attempt.id)));
  migration.startReview(matching.map(item => item.attempt.question),
    selectedOnly ? "所选错题连练" : mistakeFilter === "resolved" ? "已掌握题连练" : "待复习错题连练", "mistakes");
}

function updateMistakeSelection() {
  const fields = [...view.querySelectorAll("[data-mistake-select]")];
  if (!fields.length) return;
  const checked = fields.filter(field => field.checked).length;
  view.querySelector(".mistake-selected").textContent = `已选 ${number.format(checked)} 道`;
  view.querySelector('[data-action="mistake-select-all"]').textContent = checked === fields.length ? "取消全选" : "全选当前列表";
  view.querySelector('[data-action="remove-selected-mistakes"]').disabled = checked === 0;
  view.querySelector('[data-action="review-selected-mistakes"]').disabled = checked === 0;
}

function mistakes() {
  const records = wrongQuestions(attempts, removedMistakes());
  const matching = records.filter(item => item.resolved === (mistakeFilter === "resolved"));
  const openCount = records.filter(item => !item.resolved).length;
  const checked = matching.filter(({ attempt }) => selectedMistakes.has(attempt.id)).length;
  return `${heading("错题本")}
    <section class="surface mistake-filters" aria-label="错题筛选和操作">
      <div class="segmented" role="group" aria-label="筛选错题">
        <button type="button" data-filter="open" aria-pressed="${mistakeFilter === "open"}">待复习 ${openCount}</button>
        <button type="button" data-filter="resolved" aria-pressed="${mistakeFilter === "resolved"}">已掌握 ${records.length - openCount}</button>
      </div>
      <div class="mistake-tools">
      ${managingMistakes ? "" : '<a class="secondary" href="#memory">间隔复习</a>'}
      ${matching.length && !managingMistakes ? '<button class="primary" type="button" data-action="review-mistakes">开始连练</button>' : ""}
      ${matching.length || managingMistakes ? `<button class="secondary" type="button" data-action="manage-mistakes"
        aria-pressed="${managingMistakes}">${managingMistakes ? "完成选择" : "批量管理"}</button>` : ""}
    </div></section>
    ${matching.length ? `<ul class="records">${matching.map(({ attempt, misses }) => {
      const source = attempt.run;
      const sourceRoute = source?.mode === "daily" || source?.mode === "mixed" ? "plan-result" : "detail";
      const label = `<span class="mistake-label">${topics[attempt.question.topic].name}</span>
        <span class="record-label">错 ${number.format(misses)} 次</span>`;
      const prompt = formatMathText(attempt.question.prompt, escape);
      const range = answerRangeText(attempt.question);
      const answers = `${attempt.question.input === "numeric" ? "上次作答" : "上次错选"} ${formatMathText(attempt.selected, escape)}
        <span class="inline-gap">${range ? "标准答案" : "正确答案"} ${formatMathText(displayAnswer(attempt.question), escape)}</span>
        ${range ? `<span class="mistake-answer-range">可接受范围 ${range}</span>` : ""}`;
      return managingMistakes ? `<li class="surface mistake-selectable"><label>
        <input type="checkbox" data-mistake-select value="${escape(attempt.id)}"
          aria-label="选择错题 ${escape(attempt.question.prompt.replaceAll("□", "待填"))}" ${selectedMistakes.has(attempt.id) ? "checked" : ""}>
        <span class="mistake-pick-detail"><span class="mistake-meta">${label}</span>
          <strong class="mistake-pick-prompt">${prompt}</strong><span class="record-label">${answers}</span>
        </span></label></li>` : `
      <li class="surface"><div><div class="mistake-meta">${label}</div><h2>${prompt}</h2><p>${answers}</p></div>
        <div class="record-actions">
          <button class="quiet danger-action" type="button" data-action="remove-mistake" data-id="${escape(attempt.id)}">移出错题本</button>
          ${source ? `<a class="quiet" data-mistake-origin="${escape(attempt.id)}"
            href="#${sourceRoute}/${encodeURIComponent(source.id)}/${encodeURIComponent(attempt.id)}">查看原练习</a>` : ""}
          <a class="secondary" href="#review/${encodeURIComponent(attempt.id)}">重练 ${icon("arrow")}</a>
        </div></li>`;
    }).join("")}</ul>`
      : mistakeFilter === "open"
        ? emptyState("book", "暂无待复习错题", "答错的题目会自动收录。", '<a class="secondary" href="#home">前往训练</a>')
        : emptyState("check", "暂无已掌握错题", "重练答对后，题目会移到这里。",
          openCount ? '<button class="secondary" type="button" data-filter="open">查看待复习</button>' : "")}
    ${managingMistakes && matching.length ? `<div class="mistake-batch glass" role="group" aria-label="批量操作">
      <button class="secondary" type="button" data-action="mistake-select-all">${checked === matching.length ? "取消全选" : "全选当前列表"}</button>
      <span class="mistake-selected" role="status">已选 ${number.format(checked)} 道</span>
      <button class="primary" type="button" data-action="review-selected-mistakes" ${checked ? "" : "disabled"}>练所选</button>
      <button class="danger-button" type="button" data-action="remove-selected-mistakes" ${checked ? "" : "disabled"}>移出错题本</button>
    </div>` : ""}`;
}

function activityChart(items, compact = false) {
  const activity = weekActivity(items);
  const max = Math.max(...activity.map(item => item.count));
  if (max === 0) return '<p class="activity-empty">这七天暂无答题记录</p>';
  return `<ol class="activity">${activity.map(({ date, count }, index) => `<li ${index === 6 ? 'aria-current="date"' : ""}>
    <span class="activity-count">${number.format(count)}<span class="sr-only"> 题</span></span>
    <span class="activity-track" aria-hidden="true"><span style="--bar: ${count / max * 100}%"></span></span>
    <span class="activity-date"><span${compact && ![0, 3, 6].includes(index) ? ' class="sr-only"' : ""}>${index === 6 ? "今天" : shortDate.format(date)}</span></span></li>`).join("")}</ol>`;
}

function stats() {
  const { first, repeat } = splitPracticeAttempts(attempts);
  const progress = [[first, "新题 · 首次作答"], [repeat, "原题复练"]].map(([entries, label]) => {
    const { total, accuracy, average } = summarize(entries);
    return `<div><dt>${label}</dt><dd>${total ? `${number.format(total)} 题 · ${Math.round(accuracy * 100)}%` : "暂无样本"}</dd>
      ${total ? `<small>单题平均 ${time(average)}</small>` : ""}</div>`;
  }).join("");
  return `${heading("学习统计")}
    <section class="surface stats-overview" aria-label="学习统计概览">
      <p id="stats-sync-status" class="stats-sync muted" role="status">${escape(statsSyncCopy(cloudSync.status()))}</p>
      ${metrics(attempts)}
    </section>
    <dl class="surface config-panel summary-list practice-comparison" aria-label="新题和原题复练对比">${progress}</dl>
    <div class="stats-grid">
    <section class="surface stats-panel" aria-labelledby="activity-title">
      <h2 id="activity-title" class="panel-title">${panelSymbol("calendar")}近七天答题量</h2>
      ${activityChart(attempts)}
    </section>
    <section class="surface stats-panel" aria-labelledby="topic-stats-title">
      <h2 id="topic-stats-title" class="panel-title">${panelSymbol("chart")}专项表现</h2>
      <div class="table-wrap"><table class="topic-stats"><thead><tr><th scope="col">专项</th><th scope="col">答题数</th><th scope="col">正确率</th><th scope="col">平均用时</th></tr></thead>
      <tbody>${Object.entries(topics).map(([key, topic]) => {
        const result = summarize(attempts.filter(item => item.question.topic === key));
        return `<tr><th scope="row">${topic.name}</th><td>${number.format(result.total)}</td>
          <td>${result.accuracy === null ? "—" : `${Math.round(result.accuracy * 100)}%`}</td><td>${time(result.average)}</td></tr>`;
      }).join("")}</tbody></table></div>
    </section>
    ${trainingPlan.progress()}
    </div>`;
}

const megabytes = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });

function cloudSpaceDetails(usage) {
  if (usage === undefined) return "<p>联网同步后显示数据库用量。</p>";
  if (usage === null) return "<p>暂时无法读取数据库用量，可点「立即同步」重试。</p>";
  const mb = bytes => `${megabytes.format(bytes / 1_000_000)} MB`;
  const remaining = Math.max(0, usage.limit - usage.used);
  const time = new Date(usage.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  const capacity = usage.used >= usage.limit ? "已达到数据库额度" :
    usage.used >= usage.limit * 0.9 ? "数据库用量已达 90%" : "";
  return `<p><strong>约剩 ${mb(remaining)}</strong></p>
    <progress aria-label="云端数据库已用空间" value="${Math.min(usage.used, usage.limit)}" max="${usage.limit}"></progress>
    <p>已用 ${mb(usage.used)} / 免费额度 ${mb(usage.limit)} · ${escape(time)} 更新</p>
    ${usage.syncTable !== undefined ? `<dl class="cloud-space-breakdown">
      <div><dt>行测助手同步表（含索引）</dt><dd>${mb(usage.syncTable)}</dd></div>
      <div><dt>数据库其他占用</dt><dd>${mb(usage.used - usage.syncTable)}</dd></div>
    </dl>` : ""}
    ${capacity ? `<div class="cloud-space-notice"><strong>${capacity}</strong>
      <p>练习可继续保存在本机。建议先导出学习数据备份。</p>
      <button class="secondary" type="button" data-action="export">导出备份</button>
    </div>` : ""}`;
}

function formattedSyncTime(at) {
  return new Date(at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function statsSyncCopy({ email, lastSync, pendingHistoryCount }) {
  if (!email) return "多端同步未登录";
  return [lastSync ? `上次同步 ${formattedSyncTime(lastSync)}` : "尚未同步",
    pendingHistoryCount > 0 ? `待上传 ${number.format(pendingHistoryCount)} 条学习记录` : "",
    !navigator.onLine ? "当前离线" : ""].filter(Boolean).join(" · ");
}

function syncStatusCopy({ email, message, lastSync, pendingCount }) {
  const timestamp = lastSync && formattedSyncTime(lastSync);
  return [message, email && timestamp && `上次同步 ${timestamp}`,
    email && pendingCount !== undefined && `待同步 ${number.format(pendingCount)} 项`].filter(Boolean).join(" · ");
}

function cloudSettings() {
  const state = cloudSync.status();
  const { email, busy, passwordMessage, databaseUsage } = state;
  const disabled = busy ? " disabled" : "";
  return `<section class="surface settings-panel cloud-panel" aria-labelledby="cloud-title">
    <h2 id="cloud-title" class="panel-title">${panelSymbol("check")}多端同步</h2>
    ${email ? `<p>已登录 ${escape(email)}</p><div class="settings-actions">
      <button class="secondary" type="button" data-action="sync-now"${disabled}>立即同步</button>
      <button class="quiet" type="button" data-action="sync-logout">退出登录</button>
    </div>
    <section class="cloud-space" aria-labelledby="cloud-space-title">
      <h3 id="cloud-space-title">云端数据库空间</h3>
      <div id="cloud-space-details">${cloudSpaceDetails(databaseUsage)}</div>
    </section>
    <details class="sync-details">
      <summary>设置或更改密码</summary>
      <form class="sync-login sync-password" data-sync-form="set-password">
        <label class="field"><span>当前密码（首次设置可留空）</span><input name="currentPassword" type="password" autocomplete="current-password"></label>
        <label class="field"><span>新密码（至少 8 位）</span><input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
        <label class="field"><span>确认新密码</span><input name="confirmation" type="password" autocomplete="new-password" minlength="8" required></label>
        <button class="secondary" type="submit"${disabled}>保存密码</button>
      </form>
      <p id="password-status" role="status">${escape(passwordMessage)}</p>
    </details>` : `<p>用同一账号登录各台设备，同步练习记录和未完成的进度。</p>
    <form class="sync-login sync-password" data-sync-form="password">
      <label class="field"><span>账号</span><input name="email" type="email" autocomplete="username" autocapitalize="none" required></label>
      <label class="field"><span>密码</span><input name="password" type="password" autocomplete="current-password" required></label>
      <button class="primary" type="submit"${disabled}>登录</button>
    </form>`}
    <p id="sync-status" role="status">${escape(syncStatusCopy(state))}</p>
  </section>`;
}

function settings() {
  const hand = layout.dataset.answerHand ?? "right";
  const size = layout.dataset.readingSize ?? "standard";
  return `${heading("设置")}
    <div class="settings-grid">
    <section class="surface settings-panel hand-settings" aria-labelledby="hand-title">
      <h2 id="hand-title" class="panel-title">${panelSymbol("focus")}显示与答题</h2>
      <div class="display-settings">
        <fieldset class="preference-group"><legend>答题布局</legend>
          <div class="segmented" role="group" aria-label="答题布局">
          ${Object.entries(answerLayouts).map(([value, label]) => `<button type="button" data-action="answer-hand"
            data-value="${value}" aria-pressed="${hand === value}">${label}</button>`).join("")}</div>
        </fieldset>
        <fieldset class="preference-group"><legend>阅读字号</legend>
          <div class="segmented reading-size" role="group" aria-label="阅读字号">
          ${Object.entries(readingSizes).map(([value, label]) => `<button type="button" data-action="reading-size"
            data-value="${value}" aria-pressed="${size === value}">${label}</button>`).join("")}</div>
        </fieldset>
      </div>
      <p class="display-note">调整本机题目、材料和解析的大小。</p>
    </section>
    <section class="surface settings-panel settings-update" aria-labelledby="version-title">
      <div class="version-heading">
        <h2 id="version-title" class="panel-title">${panelSymbol("settings")}版本与更新</h2>
        <span class="version-chip"><span class="sr-only">当前版本 </span><strong id="app-version">${escape(appVersion)}</strong></span>
      </div>
      <p id="update-status" role="status">${escape(updateMessage)}</p>
      <div class="settings-actions">
        <button class="secondary" type="button" data-action="check-update"${manualCheckRunning ? " disabled" : ""}>检查更新</button>
      </div>
    </section>
    ${cloudSettings()}
    <section class="surface settings-panel" aria-labelledby="backup-title">
      <h2 id="backup-title" class="panel-title">${panelSymbol("book")}学习数据</h2>
      <p>导入时会合并记录，跳过重复项。</p>
      <p id="backup-result" role="status" class="backup-result"></p>
      <div class="settings-actions">
        <button class="secondary" type="button" data-action="export">导出备份</button>
        <button class="secondary" type="button" data-action="import">导入备份</button>
        <input id="import-file" type="file" accept=".json,application/json" hidden>
      </div>
    </section>
    <section class="surface settings-panel" aria-labelledby="install-title">
      <h2 id="install-title" class="panel-title">${panelSymbol("grid")}安装与离线使用</h2>
      <p class="offline-note${offlineReady ? " ready" : ""}"><span class="offline-dot" aria-hidden="true"></span>
        <span id="settings-offline-status" role="status">${escape(offlineMessage)}</span></p>
      <details class="install-help">
        <summary>如何安装</summary>
        <dl class="install-steps"><div><dt>iPhone / iPad</dt><dd>Safari 的共享菜单 → 添加到主屏幕。如显示「作为网页 App 打开」，请开启。</dd></div>
          <div><dt>Mac</dt><dd>Safari 的「文件」菜单 → 添加到程序坞。</dd></div></dl>
      </details>
    </section>
    </div>`;
}

function material(data) {
  if (!data) return "";
  const chart = data.chart ? `<div class="question-chart" aria-hidden="true">${data.rows.map(([year, value]) =>
    `<div><span>${number.format(value)}</span><i style="--bar:${value / Math.max(1, ...data.rows.map(row => row[1])) * 100}%"></i><span>${escape(year)}</span></div>`).join("")}</div>` : "";
  return `<div class="material table-wrap">${chart}<table>
    <caption>${escape(data.title)}</caption>
    <thead><tr>${data.columns.map(label => `<th scope="col">${escape(label)}</th>`).join("")}</tr></thead>
    <tbody>${data.rows.map(([label, ...values]) => `<tr><th scope="row">${escape(label)}</th>
      ${values.map(value => `<td>${number.format(value)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function conversionNotation(value) {
  const fraction = /^(\d+)\/(\d+)$/.exec(value);
  if (fraction) {
    const [, numerator, denominator] = fraction;
    return `<span class="math-fraction">
      <span class="sr-only">${denominator} 分之 ${numerator}</span>
      <span class="fraction-top" aria-hidden="true">${numerator}</span>
      <span class="fraction-bottom" aria-hidden="true">${denominator}</span>
    </span>`;
  }
  const percent = /^(\d+(?:\.\d+)?)%$/.exec(value);
  return percent ? `<span class="math-percent">${percent[1]}<span>%</span></span>` : escape(value);
}

function training() {
  const { question, choice, elapsed, missed, index, focus } = session;
  const answered = choice !== undefined;
  const hit = answered && choice === question.answer;
  const wordProblem = question.topic === "analysis";
  const conversion = question.topic === "toFraction" || question.topic === "toPercent";
  const nextLabel = missed ? "返回错题本" : "下一题";
  return `<div class="training fit-training${conversion ? " thumb-training conversion-training" : ""}"><header class="training-toolbar glass">
      <a class="tool-button" href="#${missed ? "mistakes" : "home"}">${icon("left")}<span>退出训练</span></a>
      <div class="training-title"><strong>${topics[question.topic].name}</strong><span>${missed ? "错题重练" : `第 ${index} 题`}</span></div>
      <button class="tool-button focus-toggle" type="button" data-action="focus" aria-pressed="${focus}">
        ${icon("focus")}<span>沉浸模式</span></button>
    </header>
    <section class="drill surface fit-stage" aria-labelledby="question-title">
      <div class="round-reading" role="region" tabindex="0" aria-label="题目与解析">
      <div class="question-meta">
        <p>${escape(question.instruction)}</p><span class="question-timer">${icon("clock")}<span id="timer" aria-label="答题计时">${time(answered ? elapsed : activeElapsed())}</span></span>
      </div>
      <h1 id="question-title" class="${wordProblem ? "word-problem" : "equation"}" tabindex="-1">
        ${conversion ? conversionNotation(question.prompt) : wordProblem ? formatMathText(question.prompt, escape) : formatFormula(question.prompt, escape)}</h1>
      ${answered ? `<div class="feedback ${hit ? "success" : "failure"}">
        <div role="status"><strong>${hit ? "回答正确" : "回答错误"} · ${time(elapsed)}</strong>
        <p>${formatMathText(question.explanation, escape)}</p></div>
      </div>` : ""}
      ${material(question.data)}
      </div>
      <div class="answer-dock" role="group" aria-label="答题操作">
      <div class="answers" role="group" aria-label="答案选项">
        ${question.options.map((value, index) => {
          const state = answered && value === question.answer ? "correct" : answered && value === choice ? "incorrect" : "";
          const annotation = state === "correct" ? "正确答案" : state === "incorrect" ? "你的选择，回答错误" : "";
          return `<button class="answer ${state}" type="button" data-choice="${index}" ${answered ? "disabled" : ""}>
            <span class="answer-key">${labels[index]}</span><strong>${conversion ? conversionNotation(value) : escape(value)}</strong>
            ${annotation ? `<span class="answer-indicator">${state === "correct" ? "✓" : "×"}<span class="sr-only">${annotation}</span></span>` : ""}
          </button>`;
        }).join("")}</div>
      ${answered || conversion ? `<div class="action-row${conversion ? " conversion-continue" : ""}">
        ${missed && answered ? `<a class="${conversion ? "primary" : "secondary"}" href="#mistakes" id="next">${nextLabel}</a>`
          : `<button class="primary" type="button" data-action="next" id="next" ${answered ? "" : "disabled"}>${nextLabel} ${icon("arrow")}</button>`}
      </div>` : ""}
      </div>
    </section>
  </div>`;
}

function newQuestion(topic, previousKey) {
  let question = generateQuestion(topic);
  for (let retry = 0; retry < 4 && question.key === previousKey; retry++) question = generateQuestion(topic);
  return question;
}

function start({ page, key }) {
  const missed = page === "review";
  const question = missed ? attempts.find(item => item.id === key)?.question : newQuestion(key);
  if (!question) return;
  if (missed && (question.input === "numeric" || question.options.length === 2)) {
    migration.beginReview(question);
    return;
  }
  session = { key, question, missed, index: 1, focus: true, active: 0, started: document.hidden ? null : performance.now() };
}

function animateTabElement(element, keyframes, startTime, timing = tabTiming) {
  const animation = element.animate(keyframes, timing);
  if (startTime !== null) animation.startTime = startTime;
  return animation;
}

function selectionFrames(previous, x, y, width, height, originX, originY, spring = false) {
  const fromX = previous.left - originX;
  const fromY = previous.top - originY;
  const at = (left, top, scaleX, scaleY) => ({
    transform: `translate3d(${left}px, ${top}px, 0) scale(${scaleX}, ${scaleY})`,
  });
  const from = at(fromX, fromY, previous.width / width, previous.height / height);
  const to = at(x, y, 1, 1);
  const startCenterX = fromX + previous.width / 2;
  const startCenterY = fromY + previous.height / 2;
  const travelX = x + width / 2 - startCenterX;
  const travelY = y + height / 2 - startCenterY;
  if (!mobileNavigation.matches || Math.abs(travelX) < 6) return [from, to];

  const distance = Math.abs(travelX);
  const stretch = Math.min(spring ? 0.2 : 0.14, distance / (width * 10));
  const between = (progress, scaleX, scaleY, offset = progress) => {
    const left = startCenterX + travelX * progress - width * scaleX / 2;
    const top = startCenterY + travelY * progress - height * scaleY / 2;
    return { ...at(left, top, scaleX, scaleY), offset };
  };
  if (spring) {
    const overshoot = Math.min(0.06, 6 / distance);
    return [
      { ...from, easing: "ease-out" },
      { ...between(0.36, 1 + stretch, 1 - stretch * 0.34, 0.24), easing: "cubic-bezier(.25, .45, .4, 1)" },
      { ...between(1 + overshoot, 1 - stretch * 0.22, 1 + stretch * 0.36, 0.65), easing: "ease-in-out" },
      { ...between(1 - overshoot * 0.3, 1 + stretch * 0.12, 1 - stretch * 0.12, 0.84), easing: "ease-out" },
      to,
    ];
  }
  return [from, between(0.5, 1 + stretch, 0.98), between(0.88, 1 - stretch * 0.22, 1), to];
}

function useNavGlass() {
  return mobileNavigation.matches && !reduceGlass.matches && navigation.hasAttribute("data-selection");
}

function refreshNavGlass() {
  if (!useNavGlass()) {
    unmountGlass(navSelection);
    content.removeAttribute("data-glisse-backdrop");
    return;
  }
  mountGlass(navSelection, "nav-glisse-lens");
}

function positionNavSelection(slide = false, startTime = document.timeline.currentTime, spring = false) {
  const selected = navigation.querySelector('[aria-current="page"]');
  const navBounds = navigation.getBoundingClientRect();
  if (!selected || !navBounds.width || !navBounds.height) {
    selectionTransition?.cancel();
    navigation.removeAttribute("data-selection");
    delete navigation.dataset.dragging;
    navigation.querySelector("[data-drag-target]")?.removeAttribute("data-drag-target");
    navigation.style.removeProperty("--nav-drag-x");
    navigation.style.removeProperty("--nav-drag-y");
    navSelectionBox = "";
    refreshNavGlass();
    return;
  }
  if (!slide && navigation.hasAttribute("data-dragging")) return;
  const tab = selected.getBoundingClientRect();
  const originX = navBounds.left + navigation.clientLeft;
  const originY = navBounds.top + navigation.clientTop;
  const x = tab.left - originX;
  const y = tab.top - originY;
  const box = [x, y, tab.width, tab.height].map(value => `${value}px`);
  const nextBox = box.join(" ");
  if (nextBox === navSelectionBox && !slide) return;
  const previous = slide && navSelectionBox && !reduceMotion.matches ? navSelection.getBoundingClientRect() : null;
  selectionTransition?.cancel();
  delete navigation.dataset.dragging;
  content.removeAttribute("data-glisse-backdrop");
  navigation.querySelector("[data-drag-target]")?.removeAttribute("data-drag-target");
  navigation.style.removeProperty("--nav-drag-x");
  navigation.style.removeProperty("--nav-drag-y");
  navigation.dataset.selection = "";
  for (const [index, property] of ["x", "y", "width", "height"].entries()) {
    navigation.style.setProperty(`--nav-selection-${property}`, box[index]);
  }
  navSelectionBox = nextBox;
  refreshNavGlass();
  if (previous && previous.width && previous.height && tab.width && tab.height) {
    selectionTransition = animateTabElement(navSelection,
      selectionFrames(previous, x, y, tab.width, tab.height, originX, originY, spring),
      startTime, spring ? tabTapTiming : tabTiming);
  }
}

function clearNavLight() {
  clearTimeout(navLightRelease);
  cancelAnimationFrame(navLightFrame);
  navLightFrame = undefined;
  navLight = undefined;
  navOptics.removeAttribute("data-lit");
}

function moveNavLight(event) {
  navLight.x = event.clientX;
  navLight.y = event.clientY;
  if (navLightFrame !== undefined) return;
  navLightFrame = requestAnimationFrame(() => {
    navLightFrame = undefined;
    const { left, top, width, height } = navOptics.getBoundingClientRect();
    const x = Math.max(0, Math.min(width, navLight.x - left));
    const y = Math.max(0, Math.min(height, navLight.y - top));
    navOptics.style.setProperty("--light-x", `${x}px`);
    navOptics.style.setProperty("--light-y", `${y}px`);
    navOptics.dataset.lit = "";
  });
}

function endNavLight(event, settle = false) {
  if (event.pointerId !== navLight?.pointer) return;
  if (!settle) {
    clearNavLight();
    return;
  }
  navLight.pointer = null;
  navLightRelease = setTimeout(clearNavLight, 90);
}

reduceGlass.addEventListener("change", () => {
  clearNavLight();
  refreshNavGlass();
  refreshWorkspaceGlass();
  for (const dialog of document.querySelectorAll("dialog[open]")) {
    if (reduceGlass.matches) undecorateDialog(dialog);
    else decorateDialog(dialog);
  }
  if (reduceGlass.matches) view.querySelectorAll(".segment-glass-selection").forEach(unmountGlass);
});
mobileNavigation.addEventListener("change", refreshNavGlass);
mobileNavigation.addEventListener("change", clearNavLight);

navigation.addEventListener("pointerdown", event => {
  if (!event.isPrimary) return;
  suppressNavClick = false;
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
      !navigation.hasAttribute("data-selection")) return;
  const pill = navSelection.getBoundingClientRect();
  navGesture = { pointer: event.pointerId, x: event.clientX, y: event.clientY,
    grabX: dragGrip(event.clientX, pill.left, pill.width), grabY: dragGrip(event.clientY, pill.top, pill.height),
    vertical: sideNavigation.matches, dragging: false };
  if (mobileNavigation.matches && !reduceMotion.matches && !reduceGlass.matches) {
    clearTimeout(navLightRelease);
    navLight = { pointer: event.pointerId };
    moveNavLight(event);
  }
});

function dragGrip(pointer, start, size) {
  const fraction = (pointer - start) / size;
  return fraction >= 0 && fraction <= 1 ? fraction : 0.5;
}

function dragPosition(position, min, max) {
  if (max <= min) return min;
  const edge = Math.max(min, Math.min(max, position));
  if (reduceMotion.matches) return edge;
  const overflow = position - edge;
  return edge + 8 * overflow / (8 + Math.abs(overflow));
}

function nearestDragTarget(event, tabs) {
  let closest;
  let closestDistance = Infinity;
  for (const tab of tabs) {
    const { left, right, top, bottom } = tab.bounds;
    const dx = Math.max(left - event.clientX, 0, event.clientX - right);
    const dy = Math.max(top - event.clientY, 0, event.clientY - bottom);
    const distance = dx * dx + dy * dy;
    if (distance < closestDistance) {
      closest = tab;
      closestDistance = distance;
    }
  }
  return closest;
}

navigation.addEventListener("dragstart", event => event.preventDefault());
navigation.addEventListener("pointermove", event => {
  if (event.pointerId === navLight?.pointer) moveNavLight(event);
  if (event.pointerId !== navGesture?.pointer) return;
  const { vertical, grabX, grabY } = navGesture;
  if (!navGesture.dragging) {
    const dx = Math.abs(event.clientX - navGesture.x);
    const dy = Math.abs(event.clientY - navGesture.y);
    const [along, across] = vertical ? [dy, dx] : [dx, dy];
    if (across >= 10 && across >= along) {
      suppressNavClick = true;
      navGesture = undefined;
      endNavLight(event);
      return;
    }
    if (along < dragThreshold || along <= across) return;
    navGesture.dragging = true;
    suppressNavClick = true;
    selectionTransition?.cancel();
    navigation.setPointerCapture(event.pointerId);
    navigation.dataset.dragging = "";
    if (glassMounts.has(navSelection)) content.setAttribute("data-glisse-backdrop", "");
  }
  const tabs = navigationLinks.map(link => ({ link, bounds: link.getBoundingClientRect() }));
  const { link: target } = nearestDragTarget(event, tabs);
  const navBounds = navigation.getBoundingClientRect();
  const originX = navBounds.left + navigation.clientLeft;
  const originY = navBounds.top + navigation.clientTop;
  const width = navSelection.offsetWidth;
  const height = navSelection.offsetHeight;
  if (vertical) {
    const top = dragPosition(event.clientY - height * grabY, tabs[0].bounds.top, tabs.at(-1).bounds.bottom - height);
    navigation.style.setProperty("--nav-drag-y", `${top - originY}px`);
  } else {
    const left = dragPosition(event.clientX - width * grabX,
      Math.min(...tabs.map(tab => tab.bounds.left)), Math.max(...tabs.map(tab => tab.bounds.right)) - width);
    const top = dragPosition(event.clientY - height * grabY, tabs[0].bounds.top, tabs.at(-1).bounds.top);
    navigation.style.setProperty("--nav-drag-x", `${left - originX}px`);
    navigation.style.setProperty("--nav-drag-y", `${top - originY}px`);
  }
  if (navGesture.target !== target) {
    navGesture.target?.removeAttribute("data-drag-target");
    target.setAttribute("data-drag-target", "");
    navGesture.target = target;
  }
});

function endNavGesture(event, commit = false) {
  if (event.pointerId !== navGesture?.pointer) return;
  const { dragging } = navGesture;
  navGesture = undefined;
  if (!dragging) return;
  const target = commit ? nearestDragTarget(event,
    navigationLinks.map(link => ({ link, bounds: link.getBoundingClientRect() }))).link : undefined;
  if (target && target.hash !== (location.hash || "#home")) {
    location.hash = target.hash;
    return;
  }
  positionNavSelection(true);
}

navigation.addEventListener("pointerup", event => {
  endNavLight(event, true);
  endNavGesture(event, true);
});
navigation.addEventListener("pointercancel", event => {
  endNavLight(event);
  endNavGesture(event);
});
navigation.addEventListener("pointerleave", event => {
  if (navGesture?.dragging) return;
  endNavLight(event);
  endNavGesture(event);
});
navigation.addEventListener("lostpointercapture", event => {
  if (event.target !== navigation) return;
  endNavLight(event);
  endNavGesture(event);
});
navigation.addEventListener("click", event => {
  if (suppressNavClick && event.detail !== 0) {
    suppressNavClick = false;
    event.preventDefault();
    return;
  }
  if (!mobileNavigation.matches || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest("a[href]");
  if (link && link.hash !== location.hash) tappedTabHash = link.hash;
}, true);

let segmentFrame;
let segmentGesture;
let suppressSegmentClick = false;
const segmentOptions = ".segmented, .preference-options";
const segmentItems = "button[aria-pressed], .preference-option";
const selectedSegment = 'button[aria-pressed="true"], .preference-option:has(:checked)';
const disabledSegment = ":disabled, :has(:disabled)";
const segmentKey = group => group.getAttribute("aria-label") ?? group.querySelector("input[type=radio]")?.name;

function segmentBounds(group, element) {
  const origin = group.getBoundingClientRect();
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left: left - origin.left - group.clientLeft, top: top - origin.top - group.clientTop, width, height };
}

function segmentPill(group, { left, top, width, height }) {
  group.querySelector(".segment-glass-selection")?.remove();
  const pill = document.createElement("div");
  pill.className = "segment-glass-selection";
  pill.setAttribute("aria-hidden", "true");
  pill.style.width = `${width}px`;
  pill.style.height = `${height}px`;
  pill.style.transform = `translate3d(${left}px, ${top}px, 0)`;
  group.append(pill);
  mountGlass(pill, "segment-glisse-lens", "clear", true);
  return pill;
}

function slideSegment(group, itemIndex, from, fromFill) {
  if (reduceMotion.matches) return;
  const key = segmentKey(group);
  const hash = location.hash;
  cancelAnimationFrame(segmentFrame);
  segmentFrame = requestAnimationFrame(() => {
    if (hash !== location.hash || reduceMotion.matches) return;
    const current = group.isConnected ? group : [...view.querySelectorAll(segmentOptions)].find(element => segmentKey(element) === key);
    const target = current?.querySelectorAll(segmentItems)[itemIndex];
    if (!target?.matches(selectedSegment)) return;
    const bounds = segmentBounds(current, target);
    const { left, top, width, height } = bounds;
    if (!width || !height || !from.width || !from.height) return;
    const pill = segmentPill(current, bounds);
    const frames = selectionFrames(from, left, top, width, height, 0, 0);
    if (fromFill && !reduceGlass.matches) {
      frames[0].backgroundColor = fromFill;
      frames.at(-1).backgroundColor = getComputedStyle(pill).backgroundColor;
    }
    const animation = animateTabElement(pill, frames, document.timeline.currentTime);
    animation.onfinish = () => pill.remove();
  });
}

view.addEventListener("pointerdown", event => {
  if (!event.isPrimary) return;
  suppressSegmentClick = false;
  segmentGesture = undefined;
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const option = event.target.closest(segmentItems);
  const group = option?.parentElement;
  const selected = group?.matches(segmentOptions) && group.querySelector(selectedSegment);
  if (selected && !option.matches(disabledSegment)) {
    const pill = (group.querySelector(".segment-glass-selection") ?? selected).getBoundingClientRect();
    segmentGesture = { group, selected, pointer: event.pointerId, x: event.clientX, y: event.clientY,
      grabX: dragGrip(event.clientX, pill.left, pill.width), grabY: dragGrip(event.clientY, pill.top, pill.height) };
  }
});

function segmentDragOptions(group) {
  return [...group.querySelectorAll(segmentItems)].filter(option => !option.matches(disabledSegment))
    .map(option => ({ option, bounds: option.getBoundingClientRect() }));
}

view.addEventListener("dragstart", event => {
  if (event.target.closest(segmentOptions)) event.preventDefault();
});
view.addEventListener("pointermove", event => {
  const gesture = segmentGesture;
  if (event.pointerId !== gesture?.pointer) return;
  const { group, selected } = gesture;
  if (!group.isConnected) {
    segmentGesture = undefined;
    return;
  }
  const options = segmentDragOptions(group);
  if (options.length < 2) return;
  if (!gesture.pill) {
    const dx = Math.abs(event.clientX - gesture.x);
    const dy = Math.abs(event.clientY - gesture.y);
    const multiRow = Math.abs(options[0].bounds.top - options.at(-1).bounds.top) >= 1;
    const horizontal = event.pointerType === "touch" || !multiRow;
    if (horizontal && dy >= 10 && dy >= dx) { segmentGesture = undefined; return; }
    if ((horizontal ? dx : Math.max(dx, dy)) < dragThreshold || (horizontal && dx <= dy)) return;
    cancelAnimationFrame(segmentFrame);
    gesture.bounds = segmentBounds(group, group.querySelector(".segment-glass-selection") ?? selected);
    gesture.pill = segmentPill(group, gesture.bounds);
    group.setPointerCapture(event.pointerId);
    group.dataset.segmentDragging = "";
    suppressSegmentClick = true;
  }
  const { bounds, pill, grabX, grabY } = gesture;
  const { option: target } = nearestDragTarget(event, options);
  const left = dragPosition(event.clientX - bounds.width * grabX,
    Math.min(...options.map(item => item.bounds.left)), Math.max(...options.map(item => item.bounds.right)) - bounds.width);
  const top = dragPosition(event.clientY - bounds.height * grabY, options[0].bounds.top, options.at(-1).bounds.top);
  const origin = group.getBoundingClientRect();
  pill.style.transform = `translate3d(${left - origin.left - group.clientLeft}px, ${top - origin.top - group.clientTop}px, 0)`;
  pill.style.setProperty("--segment-light-x", `${event.clientX - left}px`);
  if (target !== gesture.target) {
    gesture.target?.removeAttribute("data-segment-drag-target");
    target.setAttribute("data-segment-drag-target", "");
    gesture.target = target;
  }
});

function endSegmentGesture(event, commit = false) {
  const gesture = segmentGesture;
  if (event.pointerId !== gesture?.pointer) return;
  segmentGesture = undefined;
  const { group, pill, selected, target } = gesture;
  if (!pill || !group.isConnected) return;
  const from = segmentBounds(group, pill);
  const fromFill = getComputedStyle(pill).backgroundColor;
  const choice = (commit && nearestDragTarget(event, segmentDragOptions(group))?.option) || selected;
  const index = [...group.querySelectorAll(segmentItems)].indexOf(choice);
  target?.removeAttribute("data-segment-drag-target");
  delete group.dataset.segmentDragging;
  pill.remove();
  if (commit && choice !== selected) (choice.querySelector("input[type=radio]") ?? choice).click();
  slideSegment(group, index, from, fromFill);
}

view.addEventListener("pointerup", event => endSegmentGesture(event, true));
view.addEventListener("pointercancel", endSegmentGesture);
view.addEventListener("pointerleave", event => {
  if (!segmentGesture?.pill) endSegmentGesture(event);
});
view.addEventListener("lostpointercapture", event => {
  if (event.target === segmentGesture?.group) endSegmentGesture(event);
});
view.addEventListener("click", event => {
  if (suppressSegmentClick && event.detail !== 0 && event.target.closest(segmentOptions)) {
    suppressSegmentClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  if (reduceMotion.matches) return;
  const option = event.target.closest(segmentItems);
  const group = option?.parentElement;
  const selected = group?.matches(segmentOptions) && group.querySelector(selectedSegment);
  if (!selected || selected === option || option.matches(disabledSegment)) return;
  const itemIndex = [...group.querySelectorAll(segmentItems)].indexOf(option);
  slideSegment(group, itemIndex, segmentBounds(group, group.querySelector(".segment-glass-selection") ?? selected));
}, true);

let mistakeReturn;
let restoreMistakeView;
let locatedSourceHash;

view.addEventListener("click", event => {
  const origin = event.target.closest("[data-mistake-origin]");
  if (origin && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    mistakeReturn = { href: origin.hash, id: origin.dataset.mistakeOrigin, filter: mistakeFilter, top: window.scrollY,
      cardTop: origin.closest("li").getBoundingClientRect().top };
  }
});

function focusReviewSource() {
  if (locatedSourceHash === location.hash) return;
  const source = view.querySelector("[data-review-source]");
  if (!source) return;
  locatedSourceHash = location.hash;
  (source.querySelector("summary") ?? source).focus({ preventScroll: true });
  source.scrollIntoView({ block: "start", behavior: "instant" });
}

function render(moveFocus = false, tabDirection = 0, tappedTab = false) {
  const current = route();
  const migrationPage = migrationPages.includes(current.page);
  const cognitivePage = [...mindPages, ...reasoningPages].includes(current.page);
  const planPage = planPages.includes(current.page);
  const trainingPage = current.page === "train" || current.page === "review";
  clearInterval(timer);
  clearTimeout(memoryTimer);
  clearInterval(resumeTimer);
  if (trainingPage && initialized && (session?.key !== current.key || session?.missed !== (current.page === "review"))) {
    let key = current.key;
    if (current.page === "review") {
      try { key = decodeURIComponent(key); }
      catch { key = ""; }
    }
    start({ ...current, key });
    if (route().page === "round") return;
    if (session) session.key = current.key;
    else {
      location.replace("#mistakes");
      return;
    }
  } else if (!trainingPage) session = undefined;
  const animatePage = tabDirection !== 0 && !reduceMotion.matches;
  let pageFrom;
  if (animatePage) {
    pageFrom = { opacity: 0.82, transform: `translateX(${tabDirection * 6}px)` };
    if (tabTransition?.playState === "running") {
      const { opacity, transform } = getComputedStyle(view);
      pageFrom = { opacity, transform };
    }
  }
  if (moveFocus) tabTransition?.cancel();
  const activePage = ["review", "memory"].includes(current.page) ? "mistakes" : migrationPage || trainingPage || cognitivePage || planPage || current.page === "presets" ? "home" : current.page;
  const previousTab = navigation.querySelector('[aria-current="page"]');
  for (const link of navigationLinks) {
    if (link.hash === `#${activePage}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const views = { home, presets: presetsPage, mistakes, memory: memoryPage, stats, settings };
  const mindHtml = mind.render(current.page, current.key);
  const reasoningHtml = reasoning.render(current.page, current.key);
  const html = mindHtml || reasoningHtml || (planPage ? trainingPlan.render(current.page, current.key, current.sourceAttempt) : migrationPage ? migration.render(current.page, current.key, current.sourceAttempt) :
    trainingPage ? session ? training() : heading("正在读取题目", "请稍候。") : views[current.page]());
  layout.classList.toggle("focus-mode", Boolean(trainingPage && session?.focus || migrationPage && migration.activeFocus() ||
    current.page === "reasoning-run" || current.page === "mind-run" || current.page === "plan-run"));
  view.dataset.page = current.page;
  view.innerHTML = `${storageAvailable ? "" : '<p role="status" class="storage-warning">浏览器当前无法读取或保存学习记录。</p>'}${html}`;
  refreshWorkspaceGlass();
  const tabStart = document.timeline.currentTime;
  const droppedTab = moveFocus && !navGesture && navigation.hasAttribute("data-dragging");
  const spring = animatePage && tappedTab && !droppedTab;
  positionNavSelection(droppedTab || previousTab !== navigation.querySelector('[aria-current="page"]'), tabStart, spring);
  if (current.page === "home" && view.querySelector("[data-resume-deadline]")) {
    resumeTimer = setInterval(() => {
      for (const element of view.querySelectorAll("[data-resume-deadline]")) {
        element.textContent = resumeCountdown(Number(element.dataset.resumeDeadline));
      }
    }, 1000);
  }
  if (moveFocus) {
    const restore = current.page === "mistakes" ? restoreMistakeView : undefined;
    restoreMistakeView = undefined;
    if (restore) {
      const origin = [...view.querySelectorAll("[data-mistake-origin]")].find(item => item.dataset.mistakeOrigin === restore.id);
      const top = origin ? window.scrollY + origin.closest("li").getBoundingClientRect().top - restore.cardTop : restore.top;
      (origin ?? view.querySelector("h1") ?? content).focus({ preventScroll: true });
      window.scrollTo(0, top);
    } else {
      window.scrollTo(0, 0);
      (view.querySelector("h1") ?? content).focus({ preventScroll: true });
    }
  }
  if (pageFrom) {
    tabTransition = animateTabElement(view, [pageFrom, { opacity: 1, transform: "translateX(0)" }],
      tabStart, spring ? tabTapPageTiming : tabTiming);
  }
  if (current.sourceAttempt) focusReviewSource();
  if (trainingPage && session && session.choice === undefined) {
    timer = setInterval(() => {
      const display = document.querySelector("#timer");
      if (display) display.textContent = time(activeElapsed());
    }, 100);
  }
}

function activeElapsed() {
  return Math.round(session.active + (session.started === null ? 0 : performance.now() - session.started));
}

async function refreshAttempts(update = true) {
  const id = ++refreshVersion;
  const first = !initialized;
  const previousCount = attempts.length;
  const previousStorage = storageAvailable;
  try {
    const saved = await readAttempts();
    if (id !== refreshVersion) return;
    attempts = saved;
    storageAvailable = true;
  } catch {
    if (id !== refreshVersion) return;
    storageAvailable = false;
  }
  initialized = true;
  const { page } = route();
  if (update && !session && !view.querySelector("dialog[open] .history-deletion-impact") && ["home", "mistakes", "memory", "stats", "history", "detail", "result", "reasoning-result", "review", "train", "daily", "mixed", "plan-result"].includes(page) &&
      (first || previousCount !== attempts.length || previousStorage !== storageAvailable)) render();
}

const channel = "BroadcastChannel" in window ? new BroadcastChannel(`xingce:${new URL("./", location.href).pathname}`) : null;
channel?.addEventListener("message", event => {
  if (event.data === "activity-history") {
    mind.refresh();
    return;
  }
  refreshAttempts();
  refreshMistakeRemovals();
});
const trainingContext = {
  view, escape, time, icon, panelSymbol, heading, emptyState, openModal, preferenceChoices, preferenceSwitch, material, notify, render,
  savePreset, launchPreset, startSkill, reviewActions, answerRangeText, removedMistakes, attempts: () => attempts,
  // Remote completion blocks stale editing. Local completion can still
  // replay an idempotent save after interruption.
  draftClosed: draft => isDiscardedDraft(draft, syncedDrafts) ||
    isClosedDraft(draft, syncedDrafts, {}) && !isClosedDraft(draft, {}),
  deferTimedSettlement: draft => deferDraftSettlement("mixed", draft, syncedDrafts),
  activityHistoryChanged: () => channel?.postMessage("activity-history"),
  async changed() {
    await refreshAttempts(false);
    channel?.postMessage("changed");
  },
};
const migration = createMigration(trainingContext);
const reasoning = createReasoning(trainingContext);
const mind = createMind(trainingContext);
const trainingPlan = createTrainingPlan(trainingContext);
view.addEventListener("click", async event => {
  const remove = event.target.closest("[data-remove-draft]");
  if (remove) {
    const group = draftGroups(syncedDrafts).find(item => item.id === remove.dataset.removeDraft);
    if (!group) return notify("这份草稿已更新，请在首页重新选择。");
    const modal = openModal("discard-draft-label", "删除这组草稿？",
      `<p>「${escape(group.title)}」的所有未提交进度会在各端移除。已交卷的历史会保留。</p>
      <div class="action-row"><button class="secondary" type="button" autofocus data-cancel-draft>取消</button>
      <button class="danger-button" type="button" data-confirm-draft>删除草稿</button></div>`);
    modal.querySelector("[data-cancel-draft]").onclick = () => modal.close();
    modal.querySelector("[data-confirm-draft]").onclick = () => {
      try {
        if (!discardSyncedDraft(group.choices[0].draft.id)) {
          modal.close();
          return notify("这组练习已经处理。");
        }
      } catch { return notify("暂时无法删除草稿，请重试。"); }
      modal.close();
      render();
      notify("已删除草稿");
    };
    return;
  }
  const link = event.target.closest("[data-resume-draft]");
  if (!link) return;
  event.preventDefault();
  const candidates = draftGroups(syncedDrafts).flatMap(group => group.choices);
  const item = candidates.find(entry => entry.id === link.dataset.resumeDraft);
  if (!item) return notify("这份草稿已更新，请在首页重新选择。");
  const { slot, draft } = item;
  const previous = localDraft(slot);
  try {
    if (previous &&
        (previous.id !== draft.id || !["same", "ahead", "parallel"].includes(compareDrafts(slot, previous, draft)))) {
      archiveDraft(slot, previous);
    }
    const state = item.needsCopy ? copyDraft(draft) : { ...draft, handoffFrom: item.device ?? draft.handoffFrom };
    const restored = slot === "reasoning" ? await reasoning.adoptDraft(state, item.needsCopy) :
      slot === "daily" || slot === "mixed" ? trainingPlan.adoptDraft(state) : migration.adoptDraft(slot, state);
    if (!restored) return notify("无法读取这份练习草稿。");
    if (item.archive && localDraft(slot)?.id === state.id) removeDraftArchive(item.id);
    location.hash = item.href;
  } catch { notify("草稿暂时无法保存，请重试。原有进度已保留。"); }
});
view.addEventListener("click", event => {
  const control = event.target.closest("[data-preset-start], [data-preset-remove]");
  if (!control) return;
  const item = savedPresets.find(entry => entry.id === (control.dataset.presetStart ?? control.dataset.presetRemove));
  if (!item) return;
  if (control.hasAttribute("data-preset-remove")) {
    persistPreset({ id: item.id, deleted: true }, "已删除预设。");
    render(true);
    return;
  }
  launchPreset(item.recipe);
});

function startSkill(key, replace = false) {
  const drill = skillDrill(key, attempts);
  if (!drill?.questions.length) return notify("这个题型的可出新题暂时已做完。");
  migration.startSkill(drill, replace);
}

function launchPreset(recipe) {
  const { mode } = recipe;
  if (mode === "mind") mind.startPreset(recipe);
  else if (mode === "reasoning") reasoning.startPreset(recipe);
  else if (["daily", "mixed"].includes(mode)) trainingPlan.startPreset(recipe);
  else migration.startPreset(recipe);
}
let syncEmail;
const cloudSync = createCloudSync(syncProject, state => {
  const emailChanged = syncEmail !== state.email;
  syncEmail = state.email;
  if (emailChanged && !state.email) {
    syncedDrafts = {};
    if (route().page === "home" && !document.querySelector("dialog[open]")) render();
  }
  const statsStatus = view.querySelector("#stats-sync-status");
  if (statsStatus) statsStatus.textContent = statsSyncCopy(state);
  const status = view.querySelector("#sync-status");
  if (!status) return;
  if (emailChanged) { render(); return; }
  status.textContent = syncStatusCopy(state);
  const passwordStatus = view.querySelector("#password-status");
  if (passwordStatus && passwordStatus.textContent !== state.passwordMessage) passwordStatus.textContent = state.passwordMessage;
  const space = view.querySelector("#cloud-space-details");
  if (space) {
    const details = cloudSpaceDetails(state.databaseUsage);
    if (space.innerHTML !== details) space.innerHTML = details;
  }
  for (const button of view.querySelectorAll('.sync-login button, [data-action="sync-now"]')) button.disabled = state.busy;
}, async () => {
  const previousPresets = JSON.stringify(savedPresets);
  savedPresets = visiblePresets();
  if (previousPresets !== JSON.stringify(savedPresets) && ["home", "presets"].includes(route().page) &&
      !document.querySelector("dialog[open]")) render();
  migration.reloadPreferences();
  reasoning.reloadPreferences();
  await Promise.all([refreshAttempts(), mind.refresh(), refreshMistakeRemovals()]);
  channel?.postMessage("changed");
}, cloud => {
  const revisions = value => Object.entries(value).map(([id, entry]) => `${id}:${entry.revision ?? "ended"}`).sort().join(" ");
  const changed = revisions(cloud) !== revisions(syncedDrafts);
  syncedDrafts = { ...cloud };
  if (changed && route().page === "home" && !document.querySelector("dialog[open]")) render();
});


async function answer(index) {
  if (!session || session.choice !== undefined) return;
  const { question } = session;
  const selected = question.options[index];
  if (selected === undefined) return;
  session.elapsed = activeElapsed();
  session.choice = selected;
  const entry = { id: crypto.randomUUID(), at: Date.now(), elapsed: session.elapsed, selected, question, ...(session.missed ? { reviewed: true } : {}) };
  render();
  document.querySelector("#next")?.focus({ preventScroll: true });
  try {
    await storeAttempts([entry]);
    await refreshAttempts();
    channel?.postMessage("changed");
  } catch {
    notify("本次答题未保存，请检查浏览器的站点存储权限。");
  }
}

function next() {
  if (!session || session.missed || session.choice === undefined) return;
  session.question = newQuestion(session.question.topic, session.question.key);
  session.index++;
  session.active = 0;
  session.started = document.hidden ? null : performance.now();
  session.choice = undefined;
  render(true);
}

async function exportBackup() {
  try {
    const [saved, activities] = await Promise.all([readAttempts(), readActivities()]);
    const url = URL.createObjectURL(new Blob([serializeBackup(saved, activities)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `xingce-assistant-${dayKey(new Date())}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch {
    notify("无法导出，请检查浏览器的站点存储权限。");
  }
}

view.addEventListener("change", event => {
  const field = event.target;
  if (!field.matches("[data-mistake-select]")) return;
  if (field.checked) selectedMistakes.add(field.value);
  else selectedMistakes.delete(field.value);
  updateMistakeSelection();
});

view.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  const { reviewKind, runId } = button.dataset;
  if (Object.hasOwn(reviewTitles, reviewKind)) {
    const run = practiceRuns(attempts).find(item => item.id === runId);
    if (run) migration.startReview(reviewQueues(run.entries)[reviewKind].map(entry => entry.question),
      reviewTitles[reviewKind], location.hash.slice(1));
    else notify("这组练习记录已不可用。");
    return;
  }
  if (button.dataset.choice !== undefined) answer(Number(button.dataset.choice));
  if (button.dataset.filter) {
    if (mistakeFilter !== button.dataset.filter) selectedMistakes.clear();
    mistakeFilter = button.dataset.filter;
    render();
    view.querySelector(`.segmented [data-filter="${mistakeFilter}"]`)?.focus({ preventScroll: true });
  }
  switch (button.dataset.action) {
    case "focus":
      session.focus = !session.focus;
      render();
      view.querySelector(".focus-toggle")?.focus();
      break;
    case "next": next(); break;
    case "remove-mistake": removeMistakes(new Set([button.dataset.id])); break;
    case "manage-mistakes":
      managingMistakes = !managingMistakes;
      selectedMistakes.clear();
      render();
      view.querySelector('[data-action="manage-mistakes"]')?.focus({ preventScroll: true });
      break;
    case "mistake-select-all": {
      const fields = [...view.querySelectorAll("[data-mistake-select]")];
      const select = fields.some(field => !field.checked);
      selectedMistakes.clear();
      for (const field of fields) {
        field.checked = select;
        if (select) selectedMistakes.add(field.value);
      }
      updateMistakeSelection();
      break;
    }
    case "remove-selected-mistakes": removeMistakes(selectedMistakes, true); break;
    case "start-memory": {
      const { due } = currentMemorySchedule();
      if (due.length) migration.startReview(due.slice(0, memorySetSize).map(card => card.question), "到期间隔复习", "memory");
      else render();
      break;
    }
    case "start-skill": startSkill(button.dataset.value); break;
    case "review-mistakes": startMistakeQueue(false); break;
    case "review-selected-mistakes": startMistakeQueue(true); break;
    case "answer-hand":
    case "reading-size": {
      const hand = button.dataset.action === "answer-hand";
      const value = button.dataset.value;
      if (!Object.hasOwn(hand ? answerLayouts : readingSizes, value)) break;
      layout.dataset[hand ? "answerHand" : "readingSize"] = value;
      try { localStorage.setItem(hand ? answerHandKey : readingSizeKey, value); }
      catch { /* The display preference remains active in this tab. */ }
      for (const option of view.querySelectorAll(`[data-action="${button.dataset.action}"]`)) {
        option.setAttribute("aria-pressed", option === button ? "true" : "false");
      }
      break;
    }
    case "export": exportBackup(); break;
    case "import": view.querySelector("#import-file").click(); break;
    case "sync-now": cloudSync.syncNow(); break;
    case "sync-logout": cloudSync.signOut(); break;
    case "analysis-drawer":
      dialogOpeners.set(analysisDrawer, button);
      showGlassDialog(analysisDrawer);
      break;
  }
});

view.addEventListener("submit", async event => {
  const form = event.target.closest("[data-sync-form]");
  if (!form) return;
  event.preventDefault();
  if (form.dataset.syncForm === "set-password") {
    const { password, currentPassword, confirmation } = form.elements;
    if (password.value !== confirmation.value) {
      confirmation.setCustomValidity("两次输入的密码不一致。");
      confirmation.reportValidity();
      confirmation.setCustomValidity("");
      return;
    }
    if (await cloudSync.setPassword(password.value, currentPassword.value)) form.reset();
    return;
  }
  if (form.dataset.syncForm === "password") {
    const { email, password } = form.elements;
    await cloudSync.signInWithPassword(email.value.trim(), password.value);
  }
});

document.querySelector(".skip").addEventListener("click", event => {
  event.preventDefault();
  content.focus();
});

analysisDrawer.addEventListener("click", event => {
  if (event.target === analysisDrawer || event.target.closest("[data-close-drawer]")) analysisDrawer.close();
});
analysisDrawer.addEventListener("close", () => {
  if (analysisDrawer.open) return;
  undecorateDialog(analysisDrawer);
  restoreDialogFocus(analysisDrawer);
});
const drawerHandle = analysisDrawer.querySelector(".drawer-handle");
let drawerStart;
drawerHandle.addEventListener("pointerdown", event => {
  drawerStart = event.clientY;
  drawerHandle.setPointerCapture(event.pointerId);
});
drawerHandle.addEventListener("pointermove", event => {
  if (drawerStart === undefined) return;
  analysisDrawer.style.setProperty("--drawer-drag", `${Math.max(0, event.clientY - drawerStart)}px`);
});
drawerHandle.addEventListener("pointerup", event => {
  if (drawerStart !== undefined && event.clientY - drawerStart > 70) analysisDrawer.close();
});
drawerHandle.addEventListener("lostpointercapture", () => {
  drawerStart = undefined;
  analysisDrawer.style.removeProperty("--drawer-drag");
});

view.addEventListener("change", async event => {
  if (event.target.id !== "import-file") return;
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  let result;
  try {
    const imported = decodeBackup(await file.text());
    const outcomes = await Promise.allSettled([storeAttempts(imported.attempts), storeActivities(imported.activities)]);
    await refreshAttempts();
    channel?.postMessage("changed");
    if (imported.activities.length) await mind.refresh(false);
    if (outcomes.some(item => item.status === "rejected")) {
      result = "部分学习数据无法保存。已保存的项目会保留，可重新导入时跳过重复项。";
    } else {
      const added = outcomes.reduce((sum, item) => sum + item.value, 0);
      result = `导入完成，新增 ${added} 条，跳过 ${imported.attempts.length + imported.activities.length - added} 条重复记录。`;
    }
  } catch (error) {
    result = error instanceof DOMException ? "无法保存备份，请检查浏览器的站点存储权限。" : error.message;
  }
  const output = view.querySelector("#backup-result");
  if (output) output.textContent = result;
  else notify(result);
});

if (new URLSearchParams(location.search).has("code") && location.hash !== "#settings") {
  history.replaceState(history.state, "", `${location.pathname}${location.search}#settings`);
}
let renderedHash = location.hash;
reduceMotion.addEventListener("change", () => {
  if (reduceMotion.matches) {
    selectionTransition?.cancel();
    tabTransition?.cancel();
    clearNavLight();
    cancelAnimationFrame(segmentFrame);
    view.querySelectorAll(".segment-glass-selection").forEach(pill => {
      if (!pill.parentElement.hasAttribute("data-segment-dragging")) pill.remove();
    });
  }
});
window.addEventListener("hashchange", event => {
  if (new URL(event.newURL).hash !== location.hash) return;
  const tappedTab = tappedTabHash === location.hash;
  tappedTabHash = undefined;
  if (analysisDrawer.open) analysisDrawer.close();
  if (!migration.leave(route().page)) {
    history.replaceState(history.state, "", renderedHash || "#home");
    positionNavSelection(true);
    return;
  }
  const next = route();
  const previousTab = mainTabs.indexOf(renderedHash || "#home");
  const nextTab = mainTabs.indexOf(location.hash || "#home");
  locatedSourceHash = undefined;
  if (next.page === "mistakes" && mistakeReturn?.href === renderedHash) {
    restoreMistakeView = mistakeReturn;
    mistakeFilter = mistakeReturn.filter;
    mistakeReturn = undefined;
  }
  if (next.page !== "mistakes") {
    managingMistakes = false;
    selectedMistakes.clear();
  }
  trainingPlan.leave(next.page, next.key);
  renderedHash = location.hash;
  session = undefined;
  render(true, previousTab >= 0 && nextTab >= 0 ? Math.sign(nextTab - previousTab) : 0, tappedTab);
});
window.addEventListener("focus", () => {
  if (route().page === "mind-history") mind.refresh();
  refreshAttempts();
  refreshMistakeRemovals();
});
window.addEventListener("storage", event => {
  if (event.key === presetKey) {
    savedPresets = visiblePresets();
    if (["home", "presets"].includes(route().page) && !document.querySelector("dialog[open]")) render();
  }
  if (event.key === removedMistakesKey && ["home", "mistakes", "memory"].includes(route().page) &&
      !view.querySelector("dialog[open]")) render();
});
document.addEventListener("visibilitychange", () => {
  if (session && session.choice === undefined) {
    session.active = activeElapsed();
    session.started = document.hidden ? null : performance.now();
  }
  if (!document.hidden) {
    if (["home", "memory"].includes(route().page) && !document.querySelector("dialog[open]")) render();
    refreshAttempts();
  }
});
document.addEventListener("keydown", event => {
  if (!session || event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.closest("dialog, input, textarea, select, [contenteditable]")) return;
  const index = /^[1-4]$/.test(event.key) ? Number(event.key) - 1 : labels.indexOf(event.key.toUpperCase());
  if (index >= 0 && session.choice === undefined) {
    event.preventDefault();
    answer(index);
  } else if (event.key === "Enter" && session.choice !== undefined &&
      !event.target.closest("button, a, input, select, textarea")) {
    event.preventDefault();
    document.querySelector("#next")?.click();
  }
});

function showUpdateStatus(message = updateMessage) {
  updateMessage = message;
  const status = document.querySelector("#update-status");
  if (status && status.textContent !== message) status.textContent = message;
  const button = view.querySelector('[data-action="check-update"]');
  if (button) button.disabled = manualCheckRunning;
}

function showOfflineStatus(message, ready = false) {
  offlineMessage = message;
  offlineReady = ready;
  for (const status of document.querySelectorAll("#offline-status, #settings-offline-status")) {
    status.textContent = message;
    status.parentElement.classList.toggle("ready", ready);
  }
}

async function enableOffline() {
  let checkManually = () => showUpdateStatus("更新服务正在启动，请稍后再试。");
  view.addEventListener("click", event => {
    if (event.target.closest('[data-action="check-update"]')) checkManually();
  });
  if (!("serviceWorker" in navigator)) {
    showOfflineStatus("离线使用需要 HTTPS");
    checkManually = () => showUpdateStatus("当前环境无法检查更新，请通过 HTTPS 打开应用。");
    return;
  }
  try {
    const workers = navigator.serviceWorker;
    const notice = document.querySelector("#update-notice");
    const attemptedUpdateKey = `xingce:auto-update:${new URL("./", location.href).pathname}`;
    const idleHome = () => !document.hidden && route().page === "home" && !document.querySelector("dialog[open]");
    let availableVersion;
    let applying = false;

    async function applyUpdate(automatic) {
      if (!availableVersion || applying || automatic && !idleHome()) return;
      applying = true;
      const saved = await finishLocalWrites();
      if (automatic && (!saved || !idleHome())) {
        applying = false;
        return;
      }
      if (automatic) {
        const attempt = `${appVersion}:${availableVersion}`;
        try {
          if (sessionStorage.getItem(attemptedUpdateKey) === attempt) {
            applying = false;
            notice.querySelector("p").textContent = "新版已准备好，可在这里刷新。";
            return;
          }
          sessionStorage.setItem(attemptedUpdateKey, attempt);
        } catch {
          applying = false;
          notice.querySelector("p").textContent = "新版已准备好，可在这里刷新。";
          return;
        }
      }
      location.reload();
    }

    const readVersion = worker => new Promise(resolve => {
      if (!worker) {
        resolve(null);
        return;
      }
      const { port1, port2 } = new MessageChannel();
      function finish(version) {
        clearTimeout(timeout);
        port1.close();
        resolve(version);
      }
      const timeout = setTimeout(() => finish(null), 1500);
      port1.onmessage = ({ data }) => finish(typeof data === "string" ? data : null);
      try {
        worker.postMessage("APP_VERSION", [port2]);
      } catch {
        port2.close();
        finish(null);
      }
    });
    const compareVersion = async () => {
      const controller = workers.controller;
      const version = await readVersion(controller);
      if (!version || controller !== workers.controller) return null;
      if (version === appVersion) {
        availableVersion = undefined;
        notice.hidden = true;
      } else {
        availableVersion = version;
        notice.querySelector("p").textContent = `新版 ${version} 已准备好，返回首页时会自动更新。`;
        notice.hidden = false;
        showUpdateStatus(`新版 ${version} 已准备好，可点「刷新到新版」。`);
        applyUpdate(true);
      }
      return version;
    };
    workers.addEventListener("controllerchange", compareVersion);
    notice.querySelector("button").addEventListener("click", () => {
      const page = route().page;
      const practice = ["round", "review-queue", "train", "review", "one-table", "reasoning-run", "mind-run", "plan-run"].includes(page);
      const prompt = ["one-table", "round", "reasoning-run", "plan-run", "review-queue"].includes(page) ? "已保存的练习草稿可在刷新后继续。现在刷新？" : "刷新会结束当前练习。现在刷新？";
      if (!practice || window.confirm(prompt)) applyUpdate(false);
    });
    const registration = await workers.register("./sw.js", { updateViaCache: "none" });
    let lastCheck = 0;
    let checking;
    function checkForUpdate(force = false) {
      const now = Date.now();
      if (!navigator.onLine) return;
      if (checking) return checking;
      if (!force && now - lastCheck < 30000) return;
      lastCheck = now;
      checking = registration.update().then(() => true, () => false).finally(() => {
        checking = undefined;
      });
      return checking;
    }
    checkManually = async () => {
      if (manualCheckRunning) return;
      if (availableVersion) {
        showUpdateStatus(`新版 ${availableVersion} 已准备好，可点「刷新到新版」。`);
        return;
      }
      if (!navigator.onLine) {
        showUpdateStatus("当前离线，联网后可检查更新。");
        return;
      }
      manualCheckRunning = true;
      showUpdateStatus("正在检查更新…");
      const failed = "暂时无法检查更新，请稍后重试。";
      try {
        let candidate;
        const captureCandidate = () => { candidate = registration.installing; };
        registration.addEventListener("updatefound", captureCandidate);
        let checked;
        try {
          checked = await checkForUpdate(true);
        } finally {
          registration.removeEventListener("updatefound", captureCandidate);
        }
        const version = await compareVersion();
        if (availableVersion) return;
        candidate = registration.installing ?? registration.waiting ?? candidate;
        if (!checked || candidate?.state === "redundant") {
          showUpdateStatus(failed);
        } else if (candidate && candidate.state !== "activated") {
          showUpdateStatus("正在准备新版，完成后会提示刷新。");
          const reportFailure = () => {
            if (candidate.state === "redundant" && !availableVersion) showUpdateStatus(failed);
            if (["redundant", "activated"].includes(candidate.state)) {
              candidate.removeEventListener("statechange", reportFailure);
            }
          };
          candidate.addEventListener("statechange", reportFailure);
        } else {
          showUpdateStatus(version === appVersion ? `已是最新版本（${appVersion}）。` : failed);
        }
      } catch {
        showUpdateStatus(failed);
      } finally {
        manualCheckRunning = false;
        showUpdateStatus();
      }
    };
    const foreground = () => {
      if (document.hidden) return;
      compareVersion();
      checkForUpdate();
    };
    window.addEventListener("online", () => checkForUpdate(true));
    window.addEventListener("pageshow", foreground);
    document.addEventListener("visibilitychange", foreground);
    window.addEventListener("hashchange", () => {
      if (route().page !== "home") return;
      applyUpdate(true);
      checkForUpdate();
    });
    document.addEventListener("close", () => applyUpdate(true), true);
    await workers.ready;
    showOfflineStatus("离线可用", true);
    foreground();
  } catch {
    showOfflineStatus("离线功能暂不可用");
    checkManually = () => showUpdateStatus("更新服务暂不可用，请重新打开应用后再试。");
  }
}

if ("ResizeObserver" in window) {
  const navResize = new ResizeObserver(() => positionNavSelection());
  for (const element of [navigation, ...navigationLinks]) navResize.observe(element);
}
window.addEventListener("resize", () => positionNavSelection());
window.addEventListener("xingce:history-upgrade-blocked", () => notify("请关闭这台设备上仍打开的旧版行测助手，以完成本机记录升级。"));
render();
refreshMistakeRemovals().then(() => refreshAttempts());
enableOffline();
cloudSync.syncNow();
