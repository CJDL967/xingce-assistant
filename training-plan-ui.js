import { openDraftSlot } from "./draft-storage.js";
import { closeSyncedDraft } from "./draft-sync.js";
import { normalizeAnswer } from "./calculation.js";
import { practiceRuns, storeAttempts } from "./learning.js";
import { displayAnswer, formatMathText } from "./math-notation.js";
import { dailyRecommendation, entryOutcome, planQuestions, questionType, roundEntries, skillProgress,
  trainingLengths, trainingLevels, trainingModes } from "./training-plan.js";

export const planPages = ["daily", "mixed", "plan-run", "plan-result"];
const storageKey = `xingce:plan-draft:${new URL("./", import.meta.url).pathname}`;
const dailyMinutesKey = `xingce:daily-minutes:${new URL("./", import.meta.url).pathname}`;
const outcomes = { correct: "答对", wrong: "答错", skipped: "主动跳过", unanswered: "未作答" };
const button = (action, text, kind = "secondary", attributes = "") =>
  `<button type="button" class="${kind}" data-plan-action="${action}" ${attributes}>${text}</button>`;
const accuracy = value => value === null ? "—" : `${Math.round(value * 100)}%`;
const initialItem = () => ({ elapsed: 0, marked: false, skipped: false });
const totalTime = run => run.mode === "mixed" ? run.finished - run.started :
  run.entries.reduce((sum, entry) => sum + entry.elapsed, 0);

function validDraft(round) {
  return Object.hasOwn(trainingModes, round?.mode) && Object.hasOwn(trainingLevels, round.level) &&
    Object.hasOwn(trainingLengths, round.minutes) && round.questions?.length === trainingLengths[round.minutes] &&
    round.items?.length === round.questions.length && round.questions[round.index] && Number.isFinite(round.started) &&
    (round.mode === "daily" ? round.deadline === undefined : Number.isFinite(round.deadline)) &&
    typeof round.id === "string";
}

function readDrafts(raw) {
  try {
    const saved = JSON.parse(raw);
    if (saved?.version === 1 && validDraft(saved.round)) return { [saved.round.mode]: saved.round };
    if (saved?.version === 2) {
      return Object.fromEntries(Object.keys(trainingModes)
        .filter(mode => validDraft(saved.drafts?.[mode]) && saved.drafts[mode].mode === mode)
        .map(mode => [mode, saved.drafts[mode]]));
    }
  } catch { /* Storage is optional until a practice run is submitted. */ }
  return {};
}

export function createTrainingPlan({ view, escape, time, icon, panelSymbol, heading, openModal, preferenceChoices, material, notify, render, savePreset, reviewActions, answerRangeText, attempts, changed, deferTimedSettlement, draftClosed }) {
  const slot = openDraftSlot(storageKey, () => notify("这组草稿只保存在当前标签页，关闭前请先完成。"));
  const drafts = readDrafts(slot.read());
  let round;
  let active = false;
  let opened = 0;
  const saving = new Set();
  let ticker;
  let pending;
  let answerTimer;
  const moreSettings = new Set();
  let replacement;
  const pendingResults = {};
  const settings = { daily: { minutes: 10, level: "normal" }, mixed: { minutes: 5, level: "normal" } };
  try {
    const minutes = Number(localStorage.getItem(dailyMinutesKey));
    if (Object.hasOwn(trainingLengths, minutes)) settings.daily.minutes = minutes;
  } catch { /* Use the default practice length if storage is unavailable. */ }
  const dailyLengths = Object.fromEntries(Object.entries(trainingLengths).map(([minutes, amount]) =>
    [minutes, [`${amount} 题`, `约 ${minutes} 分钟`]]));
  const format = text => formatMathText(text, escape);
  const summaryTime = milliseconds => {
    const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  };

  function checkpoint() {
    slot.write(JSON.stringify({ version: 2, drafts }));
  }

  function capture(at = Date.now()) {
    if (!opened || !round) return;
    const item = round.items[round.index];
    const end = Math.min(at, round.deadline ?? at);
    item.elapsed += Math.max(0, end - opened);
    opened = 0;
    checkpoint();
  }

  function configure(mode) {
    const daily = mode === "daily";
    const mine = practiceRuns(attempts(), mode);
    const current = settings[mode];
    const { finished, focus } = daily ? dailyRecommendation(attempts()) : {};
    const underway = draftClosed(drafts[mode]) ? undefined : drafts[mode];
    return `${heading(trainingModes[mode], daily ? "优先练薄弱题型，可随时暂停。" :
      "百化分、分化百、四则速算与资料计算混合出题。计时开始后，到时自动交卷。", "home")}
      <section class="surface plan-panel${daily ? " daily-plan-panel" : ""}">
        <form class="plan-config" data-plan-form data-mode="${mode}">
          ${daily ? preferenceChoices("minutes", "本组练习量", dailyLengths, current.minutes, "") : `
          <details class="practice-more"${moreSettings.has(mode) ? " open" : ""}><summary>更多设置 <span class="practice-more-value">${current.minutes} 分钟 · ${trainingLengths[current.minutes]} 题</span></summary><div class="plan-settings-fields">
          <label class="field"><span>限时</span>
            <select name="minutes">${Object.entries(trainingLengths).map(([value, amount]) =>
              `<option value="${value}" ${Number(value) === current.minutes ? "selected" : ""}>${value} 分钟 · ${amount} 题</option>`).join("")}</select></label>
          <label class="field"><span>难度</span><select name="level">
            ${Object.entries(trainingLevels).map(([value, label]) =>
              `<option value="${value}" ${value === current.level ? "selected" : ""}>${label}</option>`).join("")}</select></label>
          </div></details>`}
        ${daily ? `<div class="plan-focus">
          <h2>${finished ? `今天已完成 ${finished} 组` : "今天优先练"}</h2>
          <ul>${focus.map(item => `<li><strong>${escape(item.name)}</strong><span>${escape(item.reason)}</span></li>`).join("")}</ul>
        </div>` : ""}
          <div class="config-actions glass"><div class="action-row">
            ${underway ? `<a class="primary" href="#plan-run/${mode}">${underway.finished === undefined ? "继续本组" : "查看交卷状态"}</a>` : ""}
            <button class="${underway ? "secondary" : "primary"}" type="submit">${underway ? "开始新一组" : "开始训练"} ${icon("arrow")}</button>
            ${button("preset-save", "保存预设")}
          </div></div>
        </form>
      </section>
      <section class="surface plan-panel" aria-labelledby="plan-history">
        <h2 id="plan-history">练习历史</h2>
        ${mine.length ? `<ul class="plan-history">${mine.map(run => {
          const correct = run.entries.filter(entry => entryOutcome(entry) === "correct").length;
          return `<li><a href="#plan-result/${encodeURIComponent(run.id)}"><span>${escape(new Date(run.finished).toLocaleString("zh-CN"))}</span>
            <span>${correct}/${run.amount} 答对 · ${time(totalTime(run))}</span>${icon("arrow")}</a></li>`;
        }).join("")}</ul>` : "<p class=\"muted\">完成一组后，这里会显示结果。</p>"}
      </section>`;
  }

  function start(mode, minutes, level) {
    try {
      const questions = planQuestions(mode, minutes, level, attempts());
      const started = Date.now();
      drafts[mode] = { id: crypto.randomUUID(), mode, minutes, level, started,
        ...(mode === "mixed" ? { deadline: started + minutes * 60_000 } : {}),
        questions, items: questions.map(initialItem), index: 0 };
      checkpoint();
      watchDeadline();
      location.hash = `plan-run/${mode}`;
    } catch (error) { notify(error.message); }
  }

  function questionScreen() {
    if (!round || draftClosed(round)) return `${heading("继续练习", undefined, "home")}<p>暂无未提交的练习。</p>`;
    if (round.mode === "mixed" && Date.now() >= round.deadline && deferTimedSettlement(round)) {
      return `${heading("限时计算", undefined, "home")}<p>这组练习已在其他设备继续。可返回首页查看同步进度。</p>`;
    }
    if (round.finished !== undefined) {
      return `${heading(trainingModes[round.mode], undefined, round.mode)}
        <div class="surface plan-panel"><p role="status">${saving.has(round.id) ? "正在保存结果…" : "本组已交卷，等待保存。"}</p>
          ${saving.has(round.id) ? "" : button("retry", "重试保存", "primary")}</div>`;
    }
    const { index, questions, items, mode, deadline } = round;
    const question = questions[index];
    const item = items[index];
    const filled = items.filter(state => state.answer !== undefined).length;
    const numeric = question.input === "numeric";
    const draftAnswer = pending?.value ?? item.draft ?? item.answer;
    const locked = pending ? " disabled" : "";
    const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9, "±", 0, ".", "清空", "⌫"];
    const controls = numeric ? `<input id="plan-answer" class="numeric-answer" type="text" inputmode="none" autocomplete="off"
      aria-label="输入答案" enterkeyhint="done" maxlength="20" value="${escape(draftAnswer ?? "")}" placeholder="输入答案"${pending ? " readonly" : ""}>
      <div class="plan-keypad" aria-label="数字键盘" role="group">${digits.map(key =>
        button("digit", String(key), "number-key", `data-value="${key}"${key === "⌫" ? ' aria-label="退格"' : ""}${locked}`)).join("")}</div>` :
      `<div class="answers" aria-label="答案选项" role="group">${question.options.map((choice, position) =>
        button("select", `<span class="answer-key">${"ABCD"[position]}</span><strong>${format(choice)}</strong>`,
          `answer${choice === draftAnswer ? " selected" : ""}`, `data-value="${position}" aria-pressed="${choice === draftAnswer}"${locked}`)).join("")}</div>`;
    const last = index === questions.length - 1;
    const confirmed = item.answer !== undefined && (item.draft ?? item.answer) === item.answer;
    const advance = pending ? button("undo", "撤销作答", "secondary plan-primary") : numeric && !confirmed ? button("save", "确定", "primary plan-primary") :
      button("next", last && confirmed ? "已作答" : "下一题", "primary plan-primary", !confirmed || last ? "disabled" : "");
    return `<div class="training fit-training thumb-training plan-training">
      <header class="glass training-toolbar">
        <a class="tool-button" href="#${mode}">${icon("left")} ${mode === "mixed" ? "返回" : "暂停"}</a>
        <div class="training-title"><strong class="sr-only">${trainingModes[mode]}</strong><span>第 ${index + 1}/${questions.length} 题 · 已答 ${filled}</span>
          ${deadline === undefined ? "" : `<span class="run-timer" id="plan-clock" aria-label="剩余时间">${summaryTime(deadline - Date.now())}</span>`}</div>
        ${button("finish", "交卷", "tool-button plan-turn-in", `aria-haspopup="dialog"${locked}`)}
      </header>
      <section class="surface fit-stage drill">
        <div class="round-reading" role="region" aria-label="题目" tabindex="0">
          <p class="question-meta">${escape(questionType(question))} · ${escape(question.instruction)}</p>
          <h1 class="word-problem" tabindex="-1">${format(question.prompt)}</h1>
          ${material(question.data)}
          ${question.initial ? `<p class="muted">答案示例 ${escape(question.initial)}…</p>` : ""}
        </div>
        <div class="answer-dock plan-dock">
          ${controls}<p role="alert" class="form-error" id="plan-error"></p>
          <div class="plan-actions">
            ${button("previous", "上一题", "secondary", index === 0 || pending ? "disabled" : "")}
            ${button("skip", "跳过", "secondary", item.answer !== undefined || pending ? "disabled" : "")}
            ${button("mark", "标记", "secondary", `aria-pressed="${item.marked}"${locked}`)}
            ${button("sheet", "答题卡", "secondary", locked)}
          </div>
          ${pending ? '<span class="sr-only" role="status">作答待确认</span>' : ""}${advance}
        </div>
      </section></div>`;
  }

  function result(id, sourceAttempt) {
    let decoded;
    try { decoded = decodeURIComponent(id); } catch { return heading("找不到练习结果", undefined, "home"); }
    const run = practiceRuns(attempts()).find(run => run.id === decoded && Object.hasOwn(trainingModes, run.mode)) ??
      Object.values(pendingResults).find(item => item.id === decoded);
    if (!run) return heading("练习结果", "正在读取记录，或该组记录已不存在。", sourceAttempt ? "mistakes" : "home");
    const minutes = Number(run.settings.split(" ")[0]);
    const level = run.mode === "daily" ? "normal" : Object.keys(trainingLevels)
      .find(key => run.settings.endsWith(` · ${trainingLevels[key]}`));
    const canRepeat = Object.hasOwn(trainingLengths, minutes) && Object.hasOwn(trainingLevels, level);
    const counts = { correct: 0, wrong: 0, skipped: 0, unanswered: 0 };
    for (const entry of run.entries) counts[entryOutcome(entry)]++;
    const labels = { ...outcomes, unanswered: run.expired ? "没来得及做" : "未作答" };
    const summaryLabels = { ...labels, skipped: "跳过", unanswered: run.expired ? "来不及" : "未作答" };
    const answered = counts.correct + counts.wrong;
    const maxElapsed = Math.max(1, ...run.entries.map(entry => entry.elapsed));
    return `${heading(run.mode === "mixed" ? "限时计算结果" : "今日训练结果",
      `${escape(run.settings)} · ${run.expired ? "到时自动交卷" : "已交卷"} · ${time(totalTime(run))}`, sourceAttempt ? "mistakes" : run.mode)}
      <section class="surface plan-summary" aria-label="本组成绩">
        <div class="plan-summary-heading"><p>已答 <strong>${answered}</strong><span> / ${run.amount} 题</span></p>
          <p class="plan-summary-accuracy"><span>已答正确率</span> <strong>${accuracy(answered ? counts.correct / answered : null)}</strong></p></div>
        <div class="plan-distribution" aria-hidden="true">${Object.keys(labels).filter(key => counts[key]).map(key =>
          `<span class="outcome-${key}" style="--share:${counts[key]}"></span>`).join("")}</div>
        <dl class="plan-results">${Object.entries(summaryLabels).map(([key, label]) =>
          `<div class="outcome-${key}"><dt>${label}</dt><dd>${counts[key]}</dd></div>`).join("")}</dl>
      </section>
      ${reviewActions(run.entries, run.id)}
      <section class="surface plan-panel"><h2>逐题复盘</h2>
        <div class="plan-review-toolbar">
          <label class="field"><span>筛选结果</span><select data-plan-review="filter">
            <option value="">全部题目</option><option value="wrong">只看错题</option>
            <option value="skipped">只看跳过</option><option value="unanswered">只看未作答</option>
            <option value="marked">只看标记</option>
          </select></label>
          <label class="field"><span>排序</span><select data-plan-review="order">
            <option value="position">按题号</option><option value="elapsed">耗时从长到短</option>
          </select></label>
        </div><p class="plan-review-empty muted" role="status" hidden>没有符合筛选条件的题目。</p><ol class="plan-review">
        ${run.entries.map(entry => {
          const state = entryOutcome(entry);
          const question = entry.question;
          const range = answerRangeText(question);
          const fromMistakes = entry.id === sourceAttempt;
          return `<li${fromMistakes ? " data-review-source" : ""} data-outcome="${state}" data-marked="${entry.run.marked === true}" data-elapsed="${entry.elapsed}" data-position="${entry.run.position}"><details${fromMistakes ? " open" : ""}>
            <summary><span class="plan-review-topic"><span class="plan-review-number">${entry.run.position}</span>
              <span>${escape(questionType(question))}${entry.run.marked ? ' <small class="plan-review-mark">已标记</small>' : ""}</span></span>
            <span class="plan-outcome ${state}">${labels[state]}</span>
            <span class="plan-review-time">${time(entry.elapsed)}<span aria-hidden="true" style="--relative-time:${entry.elapsed / maxElapsed * 100}%"></span></span>
            <span class="plan-review-chevron" aria-hidden="true"></span></summary>
            <div class="plan-review-body">${material(question.data)}<p>${format(question.prompt)}</p>
              ${question.options ? `<p class="muted">选项 ${question.options.map(format).join("、")}</p>` : ""}
              <dl class="plan-answer-pair"><div><dt>你的答案</dt><dd>${entry.selected === null ? "—" : format(entry.selected)}</dd></div>
                <div><dt>${range ? "标准答案" : "正确答案"}</dt><dd>${format(displayAnswer(question))}</dd></div>
                ${range ? `<div class="answer-range"><dt>可接受范围</dt><dd>${range}</dd></div>` : ""}</dl>
              <p>${format(question.explanation)}</p></div></details></li>`;
        }).join("")}
      </ol></section>
      ${canRepeat || sourceAttempt ? `<div class="config-actions glass"><div class="action-row">
        ${canRepeat ? button("repeat", "再练同类题", "primary", `data-mode="${run.mode}" data-minutes="${minutes}" data-level="${level}"`) : ""}
        ${sourceAttempt ? '<a class="secondary" href="#mistakes">返回错题本</a>' : ""}
      </div></div>` : ""}`;
  }

  function monitor() {
    const timed = drafts.mixed;
    if (!timed || timed.finished !== undefined) return;
    const now = Date.now();
    const clock = active && round === timed && view.querySelector("#plan-clock");
    if (clock) clock.textContent = summaryTime(timed.deadline - now);
    if (now >= timed.deadline && !deferTimedSettlement(timed)) settle(true, timed);
  }

  function watchDeadline() {
    clearInterval(ticker);
    if (drafts.mixed?.deadline && drafts.mixed.finished === undefined) {
      ticker = setInterval(monitor, 200);
      queueMicrotask(monitor);
    }
  }

  function resumeTiming() {
    if (active && round && !pending && round.finished === undefined && !document.hidden && !view.querySelector("dialog[open]")) opened = Date.now();
  }

  function finishQuestion(move = true) {
    capture();
    if (move && round.index < round.questions.length - 1) round.index++;
    checkpoint();
    render(true);
    resumeTiming();
  }

  function jump(index) {
    if (!round.questions[index]) return;
    capture();
    round.index = index;
    finishQuestion(false);
  }

  function saveAnswer(value) {
    if (pending) return;
    capture();
    const state = round;
    pending = { state, value };
    render();
    view.querySelector(".round-reading h1")?.focus({ preventScroll: true });
    answerTimer = setTimeout(() => {
      if (!pending || pending.state !== state || round !== state) return;
      if (state.deadline !== undefined && Date.now() >= state.deadline) return settle(true, state);
      commitPending();
      finishQuestion();
    }, 1500);
  }

  function commitPending() {
    const { state, value } = pending;
    const item = state.items[state.index];
    item.answer = value;
    item.draft = value;
    item.skipped = false;
    clearPending();
  }

  function clearPending() {
    clearTimeout(answerTimer);
    pending = undefined;
  }

  async function settle(expired = false, state = round) {
    if (!state || saving.has(state.id) || draftClosed(state)) return;
    if (state.mode === "mixed" && deferTimedSettlement(state)) {
      if (round === state && active) notify("这组练习已在其他设备继续，请从首页选择要保存的进度。");
      return;
    }
    if (pending?.state === state) commitPending();
    if (state.finished === undefined) {
      const now = Date.now();
      if (round === state) capture(now);
      state.finished = Math.min(now, state.deadline ?? now);
      state.expired = expired || state.deadline !== undefined && now >= state.deadline;
      checkpoint();
    }
    saving.add(state.id);
    watchDeadline();
    if (active && round === state) render();
    const entries = roundEntries(state);
    const completed = { ...entries[0].run, entries };
    try {
      await storeAttempts(completed.entries);
    } catch {
      saving.delete(state.id);
      if (active && round === state) render();
      notify("暂时无法保存练习。可以重试，当前答案还在。");
      return;
    }
    pendingResults[completed.mode] = completed;
    closeSyncedDraft(state.id);
    if (drafts[state.mode] === state) delete drafts[state.mode];
    checkpoint();
    await changed();
    saving.delete(state.id);
    if (active && round === state) location.hash = `plan-result/${encodeURIComponent(completed.id)}`;
    else if (location.hash === `#${completed.mode}` || location.hash === "#home") render();
  }

  function sheet() {
    capture();
    const answered = round.items.filter(item => item.answer !== undefined).length;
    const skipped = round.items.filter(item => item.answer === undefined && item.skipped).length;
    const remaining = round.items.length - answered;
    const marked = round.items.filter(item => item.marked).length;
    const modal = openModal("plan-sheet", "答题卡",
      `<dl class="plan-sheet-counts">
        <div data-state="answered"><dt>已答</dt><dd>${answered}</dd></div>
        <div data-state="unanswered"><dt>未答</dt><dd>${remaining - skipped}</dd></div>
        <div data-state="skipped"><dt>已跳过</dt><dd>${skipped}</dd></div>
      </dl><div class="plan-sheet-toolbar">
        <span>当前第 ${round.index + 1} 题</span>
        ${button("marked-only", `只看标记 · ${marked}`, "secondary", `aria-pressed="false"${marked ? "" : " disabled"}`)}
      </div><div class="plan-sheet" role="group" aria-label="题号">
        ${round.items.map((item, index) => {
          const state = item.answer !== undefined ? "answered" : item.skipped ? "skipped" : "unanswered";
          const text = state === "answered" ? "已答" : state === "skipped" ? "已跳过" : "未答";
          return button("jump", `<strong>${index + 1}</strong><small>${text}${item.marked ? '<span class="sr-only"> · 标记</span>' : ""}</small>`,
            "plan-sheet-tile", `data-state="${state}" data-value="${index}" data-marked="${item.marked}" aria-label="第 ${index + 1} 题，${text}${item.marked ? "，已标记" : ""}"${index === round.index ? ' aria-current="step"' : ""}`);
        }).join("")}
      </div><div class="plan-sheet-footer">
        ${button("close", "返回答题")}
        ${button("next-unanswered", "下一道未答", "primary", remaining ? "" : "disabled")}
      </div>`);
    const grid = modal.querySelector(".plan-sheet");
    const current = grid.querySelector('[aria-current="step"]');
    const overflow = current.getBoundingClientRect().bottom - grid.getBoundingClientRect().bottom;
    if (overflow > 0) grid.scrollTop = overflow + 4;
    modal.addEventListener("close", resumeTiming, { once: true });
  }

  function confirmFinish() {
    capture();
    const count = round.items.filter(item => item.answer !== undefined).length;
    const modal = openModal("plan-confirm", "交卷并查看结果？", `<p>已答 ${count} 题，剩余 ${round.questions.length - count} 题未答（含跳过）。</p><div class="action-row">
      ${button("close", "继续答题")}${button("submit", "确认交卷", "primary")}</div>`);
    modal.addEventListener("close", resumeTiming, { once: true });
  }

  view.addEventListener("change", event => {
    if (event.target.matches("[data-plan-review]")) {
      const filter = view.querySelector('[data-plan-review="filter"]').value;
      const byTime = view.querySelector('[data-plan-review="order"]').value === "elapsed";
      const list = view.querySelector(".plan-review");
      const items = [...list.children].sort((a, b) =>
        (byTime ? Number(b.dataset.elapsed) - Number(a.dataset.elapsed) : 0) ||
        Number(a.dataset.position) - Number(b.dataset.position));
      for (const item of items) item.hidden = filter === "marked" ? item.dataset.marked !== "true" : Boolean(filter && item.dataset.outcome !== filter);
      list.append(...items);
      view.querySelector(".plan-review-empty").hidden = items.some(item => !item.hidden);
      return;
    }
    const form = event.target.closest("[data-plan-form]");
    if (!form) return;
    if (form.querySelector(".practice-more")?.open) moreSettings.add(form.dataset.mode);
    const minutes = Number(form.elements.minutes.value);
    if (!Object.hasOwn(trainingLengths, minutes)) return;
    settings[form.dataset.mode] = { minutes, level: form.elements.level?.value ?? "normal" };
    if (form.dataset.mode === "daily") {
      try { localStorage.setItem(dailyMinutesKey, String(minutes)); }
      catch { /* Continue with the selected length for this visit. */ }
    } else {
      form.querySelector(".practice-more-value").textContent = `${minutes} 分钟 · ${trainingLengths[minutes]} 题`;
    }
  });

  view.addEventListener("toggle", event => {
    const form = event.target.closest("[data-plan-form]");
    if (!form || !event.target.isConnected || !event.target.matches(".practice-more")) return;
    if (event.target.open) moreSettings.add(form.dataset.mode);
    else moreSettings.delete(form.dataset.mode);
  }, true);

  function requestStart(mode, options = settings[mode]) {
    if (!Object.hasOwn(trainingModes, mode) || !Object.hasOwn(trainingLengths, options?.minutes) ||
        !Object.hasOwn(trainingLevels, options?.level)) return notify("无法打开这个练习预设。");
    const { minutes, level } = options;
    const underway = draftClosed(drafts[mode]) ? undefined : drafts[mode];
    if (!underway) return start(mode, minutes, level);
    replacement = { minutes, level };
    const modal = openModal("plan-replace", "开始新的一组？", `<p>当前未完成的练习会被替换。</p><div class="action-row">
      ${button("close", "取消")}${button("new", "开始训练", "primary", `data-value="${mode}"`)}</div>`);
    if (saving.has(underway.id)) modal.querySelector('[data-plan-action="new"]').disabled = true;
  }

  view.addEventListener("submit", event => {
    const form = event.target.closest("[data-plan-form]");
    if (!form) return;
    event.preventDefault();
    requestStart(form.dataset.mode);
  });

  view.addEventListener("input", event => {
    if (event.target.id !== "plan-answer" || !round) return;
    const item = round.items[round.index];
    item.draft = event.target.value;
    const confirmed = item.answer !== undefined && item.draft === item.answer;
    const last = round.index === round.questions.length - 1;
    const primary = view.querySelector(".plan-primary");
    primary.dataset.planAction = confirmed ? "next" : "save";
    primary.textContent = confirmed ? last ? "已作答" : "下一题" : "确定";
    primary.disabled = confirmed && last;
    view.querySelector("#plan-error").textContent = "";
    checkpoint();
  });

  view.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing || event.target.id !== "plan-answer") return;
    event.preventDefault();
    view.querySelector(".plan-primary")?.click();
  });

  view.addEventListener("click", event => {
    const control = event.target.closest("[data-plan-action]");
    if (!control) return;
    const { planAction, value } = control.dataset;
    if (planAction === "repeat") return requestStart(control.dataset.mode,
      { minutes: Number(control.dataset.minutes), level: control.dataset.level });
    if (planAction === "preset-save") {
      const mode = control.closest("[data-plan-form]").dataset.mode;
      const { minutes, level } = settings[mode];
      return savePreset(`${trainingModes[mode]} · ${minutes} 分钟${mode === "mixed" ? ` · ${trainingLevels[level]}` : ""}`,
        { mode, minutes, level });
    }
    if (planAction === "daily-start") return requestStart("daily");
    if (planAction === "close") return control.closest("dialog").close();
    if (planAction === "new") {
      if (saving.has(drafts[value]?.id)) return;
      control.closest("dialog").close();
      return start(value, replacement.minutes, replacement.level);
    }
    if (!active || !round || saving.has(round.id)) return;
    if (round.finished !== undefined && planAction !== "retry") return;
    if (round.finished === undefined && round.deadline !== undefined && Date.now() >= round.deadline) return settle(true);
    if (pending) {
      if (planAction !== "undo") return;
      clearPending();
      render();
      resumeTiming();
      (view.querySelector("#plan-answer") ?? view.querySelector('[data-plan-action="select"]'))?.focus({ preventScroll: true });
      return;
    }
    const item = round.items[round.index];
    const question = round.questions[round.index];
    if (planAction === "retry" || planAction === "submit") return settle();
    if (planAction === "finish") return confirmFinish();
    if (planAction === "sheet") return sheet();
    if (planAction === "marked-only") {
      const enabled = control.getAttribute("aria-pressed") !== "true";
      control.setAttribute("aria-pressed", String(enabled));
      for (const tile of control.closest("dialog").querySelectorAll("[data-marked]")) {
        tile.hidden = enabled && tile.dataset.marked !== "true";
      }
      control.closest("dialog").querySelector(".plan-sheet").scrollTop = 0;
      return;
    }
    if (planAction === "next-unanswered") {
      const length = round.items.length;
      for (let offset = 1; offset <= length; offset++) {
        const index = (round.index + offset) % length;
        if (round.items[index].answer !== undefined) continue;
        control.closest("dialog").close();
        return jump(index);
      }
      return;
    }
    if (planAction === "jump") {
      control.closest("dialog").close();
      return jump(Number(value));
    }
    if (planAction === "previous") return jump(round.index - 1);
    if (planAction === "next") return jump(round.index + 1);
    if (planAction === "skip") {
      if (item.answer === undefined) item.skipped = true;
      if (round.index === round.questions.length - 1) {
        checkpoint();
        return sheet();
      }
      return finishQuestion();
    }
    if (planAction === "mark") {
      item.marked = !item.marked;
      control.setAttribute("aria-pressed", String(item.marked));
      return checkpoint();
    }
    if (planAction === "select") return saveAnswer(question.options[Number(value)]);
    const input = view.querySelector("#plan-answer");
    if (planAction === "save") {
      const normalized = normalizeAnswer(input.value);
      if (normalized !== null && normalized.length <= 20) return saveAnswer(normalized);
      view.querySelector("#plan-error").textContent = "请输入有效数字。";
      input.focus({ preventScroll: true });
    }
    if (planAction === "digit") {
      const from = input.selectionStart ?? input.value.length;
      const to = input.selectionEnd ?? from;
      if (value === "清空") input.value = "";
      else if (value === "⌫") input.setRangeText("", from === to ? Math.max(0, from - 1) : from, to, "end");
      else if (value === "±") input.value = input.value.startsWith("-") ? input.value.slice(1) : `-${input.value}`.slice(0, 20);
      else if (input.value.length - (to - from) < 20) input.setRangeText(value, from, to, "end");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus({ preventScroll: true });
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) capture();
    else resumeTiming();
    monitor();
  });
  window.addEventListener("pagehide", () => capture());

  watchDeadline();

  return {
    startPreset: recipe => requestStart(recipe.mode, recipe),
    adoptDraft(state) {
      if (!validDraft(state)) return false;
      drafts[state.mode] = state;
      checkpoint();
      watchDeadline();
      return true;
    },
    pendingRounds: () => Object.values(drafts).map(state => ({
      href: `#plan-run/${state.mode}`, title: trainingModes[state.mode],
      amount: state.questions.length, answered: state.items.filter(item => item.answer !== undefined).length,
      submitted: state.finished !== undefined, deadline: state.finished === undefined ? state.deadline : undefined,
    })),
    leave(next, key) {
      if (!active || next === "plan-run" && (!key || key === round?.mode)) return;
      clearPending();
      capture();
      active = false;
      round = undefined;
    },
    render(page, key, sourceAttempt) {
      if (page === "plan-run") {
        const selected = key ? Object.hasOwn(drafts, key) && drafts[key] : round ?? Object.values(drafts)[0];
        round = selected;
        active = true;
        if (round?.finished === undefined && !opened) resumeTiming();
        return questionScreen();
      }
      if (page === "plan-result") return result(key, sourceAttempt);
      return configure(page);
    },
    progress() {
      const skills = skillProgress(attempts());
      return `<section class="surface stats-panel plan-stats" aria-labelledby="plan-stats-title">
        <h2 id="plan-stats-title" class="panel-title">${panelSymbol("target")}计算题型进步</h2>
        ${skills.some(skill => skill.recent.total) ? '<p class="muted plan-stats-intro">最近 10 道新题与此前 10 道对照。</p>' : ""}
        <ul class="skill-grid">${skills.map(({ key, name, target, recent, previous, review, reason }) => {
          const compare = recent.total >= 3 && previous.total >= 3;
          return `<li class="skill-card" data-skill="${key}">
            <div class="skill-card-heading">
              <div class="skill-card-title">
                <h3>${escape(name)}</h3>
                <p class="skill-card-note">${recent.total ? escape(reason) : `暂无${review.total ? "新题" : "作答"} · 参考 ${target} 秒`}</p>
              </div>
              <button class="secondary" type="button" data-action="start-skill" data-value="${key}" aria-label="测新题 · ${escape(name)}">测新题</button>
            </div>
            ${recent.total || review.total ? `<dl class="skill-metrics">
              ${recent.total ? `<div><dt>新题正确率</dt><dd>${accuracy(recent.accuracy)}
                <small>${recent.total} 题${compare ? ` · 前组 ${accuracy(previous.accuracy)}` : ""}</small></dd></div>
              <div><dt>新题平均用时</dt><dd>${time(recent.average)}
                <small>${compare ? `前组 ${time(previous.average)}<br>` : ""}参考 ${target} 秒</small></dd></div>` : ""}
              ${review.total ? `<div><dt>复练正确率</dt><dd>${accuracy(review.accuracy)}<small>${review.total} 题</small></dd></div>` : ""}
            </dl>` : ""}
          </li>`;
        }).join("")}</ul>
      </section>`;
    },
  };
}
