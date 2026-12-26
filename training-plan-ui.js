import { normalizeAnswer } from "./calculation.js";
import { practiceRuns, storeAttempts } from "./learning.js";
import { formatMathText } from "./math-notation.js";
import { dailyRecommendation, entryOutcome, planQuestions, questionType, roundEntries, skillProgress,
  trainingLengths, trainingLevels, trainingModes } from "./training-plan.js";

export const planPages = ["daily", "mixed", "plan-run", "plan-result"];
const storageKey = `xingce:plan-draft:${new URL("./", import.meta.url).pathname}`;
const outcomes = { correct: "答对", wrong: "答错", skipped: "主动跳过", unanswered: "未作答" };
const button = (action, text, kind = "secondary", attributes = "") =>
  `<button type="button" class="${kind}" data-plan-action="${action}" ${attributes}>${text}</button>`;
const accuracy = value => value === null ? "—" : `${Math.round(value * 100)}%`;
const initialItem = () => ({ elapsed: 0, marked: false, skipped: false });
const totalTime = run => run.mode === "mixed" ? run.finished - run.started :
  run.entries.reduce((sum, entry) => sum + entry.elapsed, 0);

function readDraft() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey));
    if (saved?.version !== 1) return;
    const { round } = saved;
    if (Object.hasOwn(trainingModes, round?.mode) && Object.hasOwn(trainingLevels, round.level) &&
        Object.hasOwn(trainingLengths, round.minutes) && round.questions?.length === trainingLengths[round.minutes] &&
        round.items?.length === round.questions.length && round.questions[round.index] && Number.isFinite(round.started) &&
        (round.mode === "daily" ? round.deadline === undefined : Number.isFinite(round.deadline)) &&
        typeof round.id === "string") return round;
  } catch { /* Storage is optional until a practice run is submitted. */ }
}

export function createTrainingPlan({ view, escape, time, icon, heading, openModal, material, notify, render, attempts, changed }) {
  let round = readDraft();
  let active = false;
  let opened = 0;
  let saving = false;
  let ticker;
  let pendingResult;
  const settings = { daily: { minutes: 10, level: "normal" }, mixed: { minutes: 5, level: "normal" } };
  const format = text => formatMathText(text, escape);
  const summaryTime = milliseconds => {
    const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  };

  function checkpoint() {
    try { sessionStorage.setItem(storageKey, JSON.stringify({ version: 1, round })); }
    catch { /* Keep the active run in memory when session storage is unavailable. */ }
  }

  function capture(at = Date.now()) {
    if (!opened || !round) return;
    const item = round.items[round.index];
    const end = Math.min(at, round.deadline ?? at);
    item.elapsed += Math.max(0, end - opened);
    opened = 0;
    checkpoint();
  }

  function draftResult() {
    const entries = roundEntries(round);
    return { ...entries[0].run, entries };
  }

  function configure(mode) {
    const daily = mode === "daily";
    const mine = practiceRuns(attempts(), mode);
    const current = settings[mode];
    const { finished, focus } = daily ? dailyRecommendation(attempts()) : {};
    const underway = round?.mode === mode;
    return `${heading(trainingModes[mode], daily ? "按近期正确率和用时安排练习，可随时暂停。" :
      "百化分、分化百、四则速算与资料计算混合出题。计时开始后，到时自动交卷。", "home")}
      <section class="surface plan-panel">
        ${daily ? `<div class="plan-focus">
          <h2>${finished ? `今天已完成 ${finished} 组` : "今天优先练"}</h2>
          <ul>${focus.map(item => `<li><strong>${escape(item.name)}</strong><span>${escape(item.reason)}</span></li>`).join("")}</ul>
        </div>` : ""}
        <form class="plan-config" data-plan-form data-mode="${mode}">
          <label class="field"><span>${daily ? "可用时间" : "限时"}</span>
            <select name="minutes">${Object.entries(trainingLengths).map(([value, amount]) =>
              `<option value="${value}" ${Number(value) === current.minutes ? "selected" : ""}>${value} 分钟 · ${amount} 题</option>`).join("")}</select></label>
          ${daily ? "" : `<label class="field"><span>难度</span><select name="level">
            ${Object.entries(trainingLevels).map(([value, label]) =>
              `<option value="${value}" ${value === current.level ? "selected" : ""}>${label}</option>`).join("")}</select></label>`}
          <div class="action-row">
            ${underway ? '<a class="primary" href="#plan-run">继续本组</a>' : ""}
            <button class="${underway ? "secondary" : "primary"}" type="submit">${underway ? "开始新一组" : "开始训练"} ${icon("arrow")}</button>
          </div>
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
      round = { id: crypto.randomUUID(), mode, minutes, level, started,
        ...(mode === "mixed" ? { deadline: started + minutes * 60_000 } : {}),
        questions, items: questions.map(initialItem), index: 0 };
      checkpoint();
      location.hash = "plan-run";
    } catch (error) { notify(error.message); }
  }

  function questionScreen() {
    if (!round) return `${heading("继续练习", undefined, "home")}<p>暂无未提交的练习。</p>`;
    if (round.finished !== undefined) {
      return `${heading(trainingModes[round.mode], undefined, round.mode)}
        <div class="surface plan-panel"><p role="status">${saving ? "正在保存结果…" : "本组已交卷，等待保存。"}</p>
          ${saving ? "" : button("retry", "重试保存", "primary")}</div>`;
    }
    const { index, questions, items, mode, deadline } = round;
    const question = questions[index];
    const item = items[index];
    const filled = items.filter(state => state.answer !== undefined).length;
    const numeric = question.input === "numeric";
    const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9, "±", 0, ".", "清空", "⌫"];
    const controls = numeric ? `<input id="plan-answer" class="numeric-answer" type="text" inputmode="none" autocomplete="off"
      aria-label="输入答案" enterkeyhint="done" maxlength="20" value="${escape(item.draft ?? item.answer ?? "")}" placeholder="输入答案">
      <div class="plan-keypad" aria-label="数字键盘" role="group">${digits.map(key =>
        button("digit", String(key), "number-key", `data-value="${key}"${key === "⌫" ? ' aria-label="退格"' : ""}`)).join("")}
        ${button("save", "确定", "primary")}</div>` :
      `<div class="answers" aria-label="答案选项" role="group">${question.options.map((choice, position) =>
        button("select", `<span class="answer-key">${"ABCD"[position]}</span><strong>${format(choice)}</strong>`,
          `answer${choice === item.answer ? " selected" : ""}`, `data-value="${position}" aria-pressed="${choice === item.answer}"`)).join("")}</div>`;
    return `<div class="training fit-training thumb-training plan-training">
      <header class="glass training-toolbar">
        <a class="tool-button" href="#${mode}">${icon("left")} ${mode === "mixed" ? "返回" : "暂停"}</a>
        <div class="training-title"><strong>${trainingModes[mode]}</strong><span>第 ${index + 1}/${questions.length} 题 · 已答 ${filled}</span></div>
        ${deadline === undefined ? "<span></span>" :
          `<span class="run-timer" id="plan-clock" aria-label="剩余时间">${summaryTime(deadline - Date.now())}</span>`}
      </header>
      <section class="surface fit-stage drill">
        <div class="round-reading" role="region" aria-label="题目" tabindex="0">
          <p class="question-meta">${escape(questionType(question))} · ${escape(question.instruction)}</p>
          ${material(question.data)}
          <h1 class="word-problem" tabindex="-1">${format(question.prompt)}</h1>
          ${question.initial ? `<p class="muted">答案示例 ${escape(question.initial)}…</p>` : ""}
        </div>
        <div class="answer-dock plan-dock">
          ${controls}<p role="alert" class="form-error" id="plan-error"></p>
          <div class="plan-actions">
            ${button("previous", "上一题", "secondary", index === 0 ? "disabled" : "")}
            ${button("skip", item.answer === undefined ? "跳过" : "下一题", "secondary", index === questions.length - 1 && item.answer !== undefined ? "disabled" : "")}
            ${button("mark", "标记", "secondary", `aria-pressed="${item.marked}"`)}
            ${button("sheet", "答题卡")}
            ${button("finish", "交卷", "primary")}
          </div>
        </div>
      </section></div>`;
  }

  function result(id) {
    let decoded;
    try { decoded = decodeURIComponent(id); } catch { return heading("找不到练习结果", undefined, "home"); }
    const run = practiceRuns(attempts()).find(run => run.id === decoded && Object.hasOwn(trainingModes, run.mode)) ??
      (pendingResult?.id === decoded ? pendingResult : undefined);
    if (!run) return heading("练习结果", "正在读取记录，或该组记录已不存在。", "home");
    const counts = { correct: 0, wrong: 0, skipped: 0, unanswered: 0 };
    for (const entry of run.entries) counts[entryOutcome(entry)]++;
    const labels = { ...outcomes, unanswered: run.expired ? "没来得及做" : "未作答" };
    return `${heading(`${trainingModes[run.mode]}结果`, `${escape(run.settings)} · ${run.expired ? "到时自动交卷" : "已交卷"} · ${time(totalTime(run))}`, run.mode)}
      <dl class="surface plan-results">${Object.entries(labels).map(([key, label]) =>
        `<div><dt>${label}</dt><dd>${counts[key]}</dd></div>`).join("")}</dl>
      <section class="surface plan-panel"><h2>逐题用时</h2><ol class="plan-review">
        ${run.entries.map(entry => {
          const state = entryOutcome(entry);
          const question = entry.question;
          return `<li><details><summary><span>${entry.run.position}. ${escape(questionType(question))}${entry.run.marked ? " · 已标记" : ""}</span>
            <span class="plan-outcome ${state}">${labels[state]}</span><span>${time(entry.elapsed)}</span></summary>
            ${material(question.data)}<p>${format(question.prompt)}</p>
            ${question.options ? `<p>选项 ${question.options.map(format).join("、")}</p>` : ""}
            <p>你的答案 ${entry.selected === null ? "—" : format(entry.selected)}　正确答案 ${format(question.answer)}</p>
            <p>${format(question.explanation)}</p></details></li>`;
        }).join("")}
      </ol></section>`;
  }

  function monitor() {
    if (!round || round.finished !== undefined) return;
    const clock = view.querySelector("#plan-clock");
    if (clock) clock.textContent = summaryTime(round.deadline - Date.now());
    if (round.deadline !== undefined && Date.now() >= round.deadline) settle(true);
  }

  function resumeTiming() {
    if (active && round && round.finished === undefined && !document.hidden && !view.querySelector("dialog[open]")) opened = Date.now();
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
    const item = round.items[round.index];
    item.answer = value;
    item.draft = value;
    item.skipped = false;
    finishQuestion();
  }

  async function settle(expired = false) {
    if (!round || saving) return;
    if (round.finished === undefined) {
      const now = Date.now();
      capture(now);
      round.finished = Math.min(now, round.deadline ?? now);
      round.expired = expired || round.deadline !== undefined && now >= round.deadline;
      checkpoint();
    }
    saving = true;
    clearInterval(ticker);
    if (active) render();
    const completed = draftResult();
    try {
      await storeAttempts(completed.entries);
    } catch {
      saving = false;
      if (active) render();
      notify("暂时无法保存练习。可以重试，当前答案还在。");
      return;
    }
    pendingResult = completed;
    round = undefined;
    checkpoint();
    saving = false;
    await changed();
    if (active) location.hash = `plan-result/${encodeURIComponent(completed.id)}`;
    else if (location.hash === `#${completed.mode}` || location.hash === "#home") render();
  }

  function sheet() {
    capture();
    const modal = openModal("plan-sheet", "答题卡",
      `<div class="plan-sheet">${round.items.map((item, index) => {
        const state = item.answer !== undefined ? "已答" : item.skipped ? "已跳过" : "未答";
        return button("jump", `<strong>${index + 1}</strong><small>${state}${item.marked ? " · 标记" : ""}</small>`,
          item.answer !== undefined ? "primary" : "secondary", `data-value="${index}"${index === round.index ? ' aria-current="step"' : ""}`);
      }).join("")}</div>`);
    modal.addEventListener("close", resumeTiming, { once: true });
  }

  function confirmFinish() {
    capture();
    const count = round.items.filter(item => item.answer !== undefined).length;
    const modal = openModal("plan-confirm", "交卷并查看结果？", `<p>已答 ${count}/${round.questions.length} 题。</p><div class="action-row">
      ${button("close", "继续答题")}${button("submit", "确认交卷", "primary")}</div>`);
    modal.addEventListener("close", resumeTiming, { once: true });
  }

  view.addEventListener("change", event => {
    const form = event.target.closest("[data-plan-form]");
    if (!form) return;
    settings[form.dataset.mode] = { minutes: Number(form.elements.minutes.value), level: form.elements.level?.value ?? "normal" };
  });

  view.addEventListener("submit", event => {
    const form = event.target.closest("[data-plan-form]");
    if (!form) return;
    event.preventDefault();
    const mode = form.dataset.mode;
    const { minutes, level } = settings[mode];
    if (!round) return start(mode, minutes, level);
    const modal = openModal("plan-replace", "开始新的一组？", `<p>当前未完成的练习会被替换。</p><div class="action-row">
      ${button("close", "取消")}${button("new", "开始训练", "primary", `data-value="${mode}"`)}</div>`);
    if (saving) modal.querySelector('[data-plan-action="new"]').disabled = true;
  });

  view.addEventListener("input", event => {
    if (event.target.id !== "plan-answer" || !round) return;
    round.items[round.index].draft = event.target.value;
    view.querySelector("#plan-error").textContent = "";
    checkpoint();
  });

  view.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing || event.target.id !== "plan-answer") return;
    event.preventDefault();
    view.querySelector('[data-plan-action="save"]')?.click();
  });

  view.addEventListener("click", event => {
    const control = event.target.closest("[data-plan-action]");
    if (!control || !round) return;
    const { planAction, value } = control.dataset;
    if (planAction === "close") return control.closest("dialog").close();
    if (planAction === "new") {
      if (saving) return;
      control.closest("dialog").close();
      return start(value, settings[value].minutes, settings[value].level);
    }
    if (!active || saving) return;
    if (round.finished !== undefined && planAction !== "retry") return;
    if (round.finished === undefined && round.deadline !== undefined && Date.now() >= round.deadline) return settle(true);
    const item = round.items[round.index];
    const question = round.questions[round.index];
    if (planAction === "retry" || planAction === "submit") return settle();
    if (planAction === "finish") return confirmFinish();
    if (planAction === "sheet") return sheet();
    if (planAction === "jump") {
      control.closest("dialog").close();
      return jump(Number(value));
    }
    if (planAction === "previous") return jump(round.index - 1);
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
    if (active) monitor();
  });
  window.addEventListener("pagehide", () => capture());

  return {
    hasDraft: () => Boolean(round),
    leave(next) {
      if (!active || next === "plan-run") return;
      capture();
      active = false;
      if (!round?.deadline) clearInterval(ticker);
    },
    render(page, key) {
      if (page === "plan-run") {
        clearInterval(ticker);
        active = true;
        ticker = setInterval(monitor, 200);
        if (round?.finished === undefined && !opened) resumeTiming();
        if (round && round.finished === undefined && round.deadline !== undefined && Date.now() >= round.deadline) queueMicrotask(monitor);
        return questionScreen();
      }
      if (page === "plan-result") return result(key);
      return configure(page);
    },
    progress() {
      return `<section class="surface stats-panel plan-stats"><h2 class="panel-title">${icon("target")}计算题型进步</h2>
        <p class="muted">各题型最近 10 道与此前 10 道比较。少于 3 题时先积累样本。</p>
        <div class="table-wrap"><table class="topic-stats"><thead><tr>
          <th scope="col">题型</th><th scope="col">样本</th><th scope="col">正确率</th><th scope="col">平均用时</th><th scope="col">建议</th>
        </tr></thead><tbody>${skillProgress(attempts()).map(({ name, target, recent, previous, reason }) => {
          const compare = recent.total >= 3 && previous.total >= 3;
          return `<tr><th scope="row">${escape(name)}</th><td>${recent.total}</td>
            <td>${accuracy(recent.accuracy)}${compare ? `<small>前组 ${accuracy(previous.accuracy)}</small>` : ""}</td>
            <td>${time(recent.average)}<small>${compare ? `前组 ${time(previous.average)} · ` : ""}练习参考 ${target} 秒</small></td>
            <td>${escape(reason)}</td></tr>`;
        }).join("")}</tbody></table></div>
      </section>`;
    },
  };
}
