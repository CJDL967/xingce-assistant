import { readActivities, storeActivities } from "./activities.js";
import { finishLocalWrites } from "./local-writes.js";
import { createMind, mindPages } from "./mind.js";
import { createReasoning, reasoningPages } from "./reasoning-ui.js";
import { createMigration, migrationPages } from "./migration.js";
import { generateQuestion, topics } from "./questions.js";
import { dayKey, decodeBackup, readAttempts, serializeBackup, storeAttempts, summarize, weekActivity, wrongQuestions } from "./learning.js";

const view = document.querySelector("#view");
const content = document.querySelector("#content");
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
const toast = document.querySelector("#toast");
const labels = ["A", "B", "C", "D"];
const pages = ["home", "mistakes", "stats", "settings", ...migrationPages, ...reasoningPages, ...mindPages];
const dateFormat = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" });
const shortDate = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });
const number = new Intl.NumberFormat("zh-CN");
const icon = name => `<span class="icon i-${name}" aria-hidden="true"></span>`;
const primary = (label, classes = "") => `<span class="primary ${classes}">${label}${icon("arrow")}</span>`;
const escape = value => String(value).replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

let attempts = [];
let storageAvailable = true;
let initialized = false;
let session;
let toastTimer;
let timer;
let refreshVersion = 0;
let mistakeFilter = "open";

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
  const [page, key] = location.hash.slice(1).split("/");
  if (page === "train" && key !== "reasoning" && Object.hasOwn(topics, key)) return { page, key };
  if (page === "review" && key) return { page, key };
  return { page: pages.includes(page) ? page : "home", key };
}

const trainLink = topic => `#train/${topic}`;

function heading(title, detail) {
  return `<header class="page-heading"><h1 tabindex="-1">${title}</h1><p>${detail}</p></header>`;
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
  ["calc", "基础计算练习", "加减乘除、估算与自定义", "peach", "×"],
  ["analysis", "资料分析专项", "填空题与实战题", "blue", icon("chart")],
  ["thinking", "思维能力训练", "找数、记忆与注意力", "lime", icon("target")],
  ["reasoning", "数字推理专项", "十类数列与图形规律", "violet", "123"],
];

function moduleCard([key, name, detail, tone, symbol]) {
  const children = `<span class="topic-mark ${tone}" aria-hidden="true">${symbol}</span>
    <span class="topic-copy"><strong>${name}</strong><span>${detail}</span></span>
    <span class="topic-arrow">${icon("arrow")}</span>`;
  return key === "analysis"
    ? `<button class="topic surface" type="button" data-action="analysis-drawer" aria-haspopup="dialog" aria-controls="analysis-drawer">${children}</button>`
    : `<a class="topic surface" href="#${key}">${children}</a>`;
}

function home() {
  const today = dayKey(new Date());
  const practiced = attempts.filter(item => dayKey(new Date(item.at)) === today).length;
  const latest = attempts.reduce((result, item) => !result || item.at > result.at ? item : result, null);
  const suggested = latest?.question.topic ?? "toFraction";
  const quick = ["toFraction", "toPercent"];
  return `
    <header class="dashboard-head">
      <h1 tabindex="-1">学习工作台</h1>
      <time>${icon("calendar")}${dateFormat.format(new Date())}</time>
    </header>
    <div class="home-opening">
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-art" aria-hidden="true"></div>
      <div class="hero-inner">
        <p class="hero-kicker">${icon("spark")} 今日练习</p>
        <h2 id="hero-title">${practiced ? `今天已练 ${number.format(practiced)} 题` : "从一道题开始"}</h2>
        <p class="hero-copy">${latest ? "上次练习" : "推荐练习"} · ${topics[suggested].name}</p>
        <a class="hero-action" href="${suggested === "arithmetic" ? "#calc" : suggested === "analysis" ? "#practical" : suggested === "reasoning" ? "#reasoning" : trainLink(suggested)}">
          ${primary(practiced ? "继续训练" : "开始训练")}
        </a>
      </div>
    </section>
    <section class="surface quick-panel" aria-labelledby="quick-title">
      <h2 id="quick-title">百分数速练</h2>
      <div class="quick-links">${quick.map(key => `<a href="${trainLink(key)}" class="quick-card">
        <span class="topic-mark ${topics[key].tone}" aria-hidden="true">${topics[key].mark}</span>
        <span class="quick-copy"><strong>${topics[key].name}</strong><small>${topics[key].detail}</small></span>${icon("arrow")}
      </a>`).join("")}</div>
    </section>
    </div>
    <section class="home-section" aria-labelledby="modules-title">
      <div class="section-heading"><h2 id="modules-title">专项训练</h2></div>
      <div class="topic-grid">${homeModules.map(moduleCard).join("")}</div>
    </section>
    <section class="home-section" aria-labelledby="overview-title">
      <div class="section-heading"><h2 id="overview-title">学习概览</h2><a class="text-link" href="#stats">查看统计 ${icon("arrow")}</a></div>
      ${metrics(attempts)}
    </section>`;
}

function mistakes() {
  const records = wrongQuestions(attempts);
  const matching = records.filter(item => item.resolved === (mistakeFilter === "resolved"));
  const openCount = records.filter(item => !item.resolved).length;
  return `${heading("错题本", "重练答错的题目，巩固容易出错的知识点。")}
    <div class="segmented" role="group" aria-label="筛选错题">
      <button type="button" data-filter="open" aria-pressed="${mistakeFilter === "open"}">待复习 ${openCount}</button>
      <button type="button" data-filter="resolved" aria-pressed="${mistakeFilter === "resolved"}">已掌握 ${records.length - openCount}</button>
    </div>
    ${matching.length ? `<ul class="records">${matching.map(({ attempt, misses }) => `
      <li class="surface"><div><span class="record-label">${topics[attempt.question.topic].name} · 错 ${number.format(misses)} 次</span>
        <h2>${escape(attempt.question.prompt)}</h2>
        <p>上次错选 ${escape(attempt.selected)}<span class="inline-gap">正确答案 ${escape(attempt.question.answer)}</span></p></div>
        <a class="secondary" href="#review/${encodeURIComponent(attempt.id)}">重练 ${icon("arrow")}</a></li>`).join("")}</ul>`
      : `<div class="surface empty">${icon("book")}<h2>${mistakeFilter === "open" ? "暂无待复习错题" : "暂无已掌握错题"}</h2>
        <p>${mistakeFilter === "open" ? "答错的题目会自动出现在这里。" : "重练答对后，错题会移到这里。"}</p></div>`}`;
}

function stats() {
  const activity = weekActivity(attempts);
  const max = Math.max(1, ...activity.map(item => item.count));
  return `${heading("学习统计", "查看累计表现与最近七天的练习量。")}
    ${metrics(attempts)}
    <section class="surface stats-panel" aria-labelledby="activity-title">
      <h2 id="activity-title">近七天答题量</h2>
      <ol class="activity">${activity.map(({ date, count }, index) => `<li ${index === 6 ? 'aria-current="date"' : ""}>
        <span class="activity-count">${number.format(count)}<span class="sr-only"> 题</span></span>
        <span class="activity-track" aria-hidden="true"><span style="--bar: ${count / max * 100}%"></span></span>
        <span>${index === 6 ? "今天" : shortDate.format(date)}</span></li>`).join("")}</ol>
    </section>
    <section class="surface stats-panel" aria-labelledby="topic-stats-title">
      <h2 id="topic-stats-title">专项表现</h2>
      <div class="table-wrap"><table><thead><tr><th scope="col">专项</th><th scope="col">答题</th><th scope="col">正确率</th><th scope="col">平均用时</th></tr></thead>
      <tbody>${Object.entries(topics).map(([key, topic]) => {
        const result = summarize(attempts.filter(item => item.question.topic === key));
        return `<tr><th scope="row">${topic.name}</th><td>${number.format(result.total)}</td>
          <td>${result.accuracy === null ? "—" : `${Math.round(result.accuracy * 100)}%`}</td><td>${time(result.average)}</td></tr>`;
      }).join("")}</tbody></table></div>
    </section>`;
}

function settings() {
  return `${heading("设置", "备份学习记录，或将应用安装到常用设备。")}
    <section class="surface settings-panel" aria-labelledby="backup-title">
      <h2 id="backup-title">学习数据</h2>
      <p>答题记录保存在当前浏览器。导出 JSON 可备份或迁移到其他设备，导入时会合并记录并跳过重复项。</p>
      <div class="action-row">
        <button class="secondary" type="button" data-action="export">导出备份</button>
        <button class="secondary" type="button" data-action="import">导入备份</button>
        <input id="import-file" type="file" accept=".json,application/json" hidden>
      </div>
      <p id="backup-result" role="status" class="backup-result"></p>
    </section>
    <section class="surface settings-panel" aria-labelledby="install-title">
      <h2 id="install-title">安装与离线使用</h2>
      <p><strong>iPhone / iPad</strong>　在 Safari 的共享菜单中选择「添加到主屏幕」。如显示「作为网页 App 打开」，请开启。</p>
      <p><strong>Mac</strong>　在 Safari 的「文件」菜单中选择「添加到程序坞」。</p>
      <p>显示「离线可用」后，可断网继续训练。外观随系统深色或浅色设置切换。</p>
    </section>`;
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

function training() {
  const { question, choice, elapsed, missed, index, focus } = session;
  const answered = choice !== undefined;
  const hit = answered && choice === question.answer;
  const wordProblem = question.topic === "analysis";
  return `<div class="training fit-training"><header class="training-toolbar glass">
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
      <h1 id="question-title" class="${wordProblem ? "word-problem" : "equation"}" tabindex="-1">${escape(question.prompt)}</h1>
      ${answered ? `<div class="feedback ${hit ? "success" : "failure"}">
        <div role="status"><strong>${hit ? "回答正确" : "回答错误"} · ${time(elapsed)}</strong>
        <p>${escape(question.explanation)}</p></div>
      </div>` : ""}
      ${material(question.data)}
      </div>
      <div class="answer-dock" role="group" aria-label="答题操作">
      <div class="answers" role="group" aria-label="答案选项">
        ${question.options.map((value, index) => {
          const state = answered && value === question.answer ? "correct" : answered && value === choice ? "incorrect" : "";
          const annotation = state === "correct" ? "正确答案" : state === "incorrect" ? "你的选择，回答错误" : "";
          return `<button class="answer ${state}" type="button" data-choice="${index}" ${answered ? "disabled" : ""}>
            <span class="answer-key">${labels[index]}</span><strong>${escape(value)}</strong>
            ${annotation ? `<span class="answer-indicator">${state === "correct" ? "✓" : "×"}<span class="sr-only">${annotation}</span></span>` : ""}
          </button>`;
        }).join("")}</div>
      ${answered ? `<div class="action-row">
        ${missed ? '<a class="secondary" href="#mistakes" id="next">返回错题本</a>'
          : `<button class="primary" type="button" data-action="next" id="next">下一题 ${icon("arrow")}</button>`}
      </div>` : ""}
      <p class="keyboard-tip">按 <kbd>1</kbd>–<kbd>4</kbd> 选择答案，按 <kbd>Enter</kbd> 进入下一题。</p>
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

function render(moveFocus = false) {
  const current = route();
  const migrationPage = migrationPages.includes(current.page);
  const cognitivePage = [...mindPages, ...reasoningPages].includes(current.page);
  const trainingPage = current.page === "train" || current.page === "review";
  clearInterval(timer);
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
  const activePage = current.page === "review" ? "mistakes" : migrationPage || trainingPage || cognitivePage ? "home" : current.page;
  for (const link of document.querySelectorAll(".nav a")) {
    if (link.hash === `#${activePage}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const views = { home, mistakes, stats, settings };
  const mindHtml = mind.render(current.page, current.key);
  const reasoningHtml = reasoning.render(current.page);
  const html = mindHtml || reasoningHtml || (migrationPage ? migration.render(current.page, current.key) :
    trainingPage ? session ? training() : heading("正在读取题目", "请稍候。") : views[current.page]());
  layout.classList.toggle("focus-mode", Boolean(trainingPage && session?.focus || current.page === "round" && migration.activeFocus() ||
    current.page === "reasoning-run"));
  view.innerHTML = `${storageAvailable ? "" : '<p role="status" class="storage-warning">浏览器当前无法读取或保存学习记录。</p>'}${html}`;
  if (moveFocus) {
    window.scrollTo(0, 0);
    (view.querySelector("h1") ?? content).focus({ preventScroll: true });
  }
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
  if (update && !session && ["home", "mistakes", "stats", "history", "detail", "review", "train"].includes(page) &&
      (first || previousCount !== attempts.length || previousStorage !== storageAvailable)) render();
}

const channel = "BroadcastChannel" in window ? new BroadcastChannel(`xingce:${new URL("./", location.href).pathname}`) : null;
channel?.addEventListener("message", () => refreshAttempts());
const trainingContext = {
  view, escape, time, material, notify, render,
  attempts: () => attempts,
  async changed() {
    await refreshAttempts(false);
    channel?.postMessage("changed");
  },
};
const migration = createMigration(trainingContext);
const reasoning = createReasoning(trainingContext);
const mind = createMind(trainingContext);


async function answer(index) {
  if (!session || session.choice !== undefined) return;
  const { question } = session;
  const selected = question.options[index];
  if (selected === undefined) return;
  session.elapsed = activeElapsed();
  session.choice = selected;
  const entry = { id: crypto.randomUUID(), at: Date.now(), elapsed: session.elapsed, selected, question };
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

view.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.choice !== undefined) answer(Number(button.dataset.choice));
  if (button.dataset.filter) {
    mistakeFilter = button.dataset.filter;
    render();
    view.querySelector(`[data-filter="${mistakeFilter}"]`)?.focus();
  }
  switch (button.dataset.action) {
    case "focus":
      session.focus = !session.focus;
      render();
      view.querySelector(".focus-toggle")?.focus();
      break;
    case "next": next(); break;
    case "export": exportBackup(); break;
    case "import": view.querySelector("#import-file").click(); break;
    case "analysis-drawer": analysisDrawer.showModal(); break;
  }
});

analysisDrawer.addEventListener("click", event => {
  if (event.target === analysisDrawer || event.target.closest("[data-close-drawer]")) analysisDrawer.close();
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

let renderedHash = location.hash;
window.addEventListener("hashchange", () => {
  if (analysisDrawer.open) analysisDrawer.close();
  if (!migration.leave(route().page)) {
    history.replaceState(history.state, "", renderedHash || "#home");
    return;
  }
  renderedHash = location.hash;
  session = undefined;
  render(true);
});
window.addEventListener("focus", () => refreshAttempts());
document.addEventListener("visibilitychange", () => {
  if (session && session.choice === undefined) {
    session.active = activeElapsed();
    session.started = document.hidden ? null : performance.now();
  }
  if (!document.hidden) refreshAttempts();
});
document.addEventListener("keydown", event => {
  if (!session || event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (/^[1-4]$/.test(event.key) && session.choice === undefined) {
    event.preventDefault();
    answer(Number(event.key) - 1);
  } else if (event.key === "Enter" && session.choice !== undefined &&
      !event.target.closest("button, a, input, select, textarea")) {
    event.preventDefault();
    document.querySelector("#next")?.click();
  }
});

async function enableOffline() {
  const status = document.querySelector("#offline-status");
  if (!("serviceWorker" in navigator)) {
    status.textContent = "离线使用需要 HTTPS";
    return;
  }
  try {
    const workers = navigator.serviceWorker;
    const notice = document.querySelector("#update-notice");
    const pageVersion = document.querySelector('meta[name="app-version"]').content;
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
        const attempt = `${pageVersion}:${availableVersion}`;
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

    const compareVersion = () => {
      const controller = workers.controller;
      if (!controller) return;
      const { port1, port2 } = new MessageChannel();
      const timeout = setTimeout(() => port1.close(), 1500);
      port1.onmessage = ({ data }) => {
        clearTimeout(timeout);
        port1.close();
        if (controller !== workers.controller || typeof data !== "string") return;
        if (data === pageVersion) {
          availableVersion = undefined;
          notice.hidden = true;
          return;
        }
        availableVersion = data;
        notice.querySelector("p").textContent = "新版已准备好，返回首页时会自动更新。";
        notice.hidden = false;
        applyUpdate(true);
      };
      controller.postMessage("APP_VERSION", [port2]);
    };
    workers.addEventListener("controllerchange", compareVersion);
    notice.querySelector("button").addEventListener("click", () => {
      const practice = ["round", "train", "review", "one-table", "reasoning-run", "mind-run"].includes(route().page);
      if (!practice || window.confirm("刷新会结束当前练习。现在刷新？")) applyUpdate(false);
    });
    const registration = await workers.register("./sw.js", { updateViaCache: "none" });
    let lastCheck = 0;
    let checking = false;
    async function checkForUpdate(force = false) {
      const now = Date.now();
      if (!navigator.onLine || checking || !force && now - lastCheck < 30000) return;
      lastCheck = now;
      checking = true;
      try {
        await registration.update();
      } catch {
        // A temporary network failure leaves the current cached app usable.
      } finally {
        checking = false;
      }
    }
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
    status.textContent = "离线可用";
    status.parentElement.classList.add("ready");
    foreground();
  } catch {
    status.textContent = "离线功能暂不可用";
  }
}

render();
refreshAttempts();
enableOffline();
