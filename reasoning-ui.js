import { openDraftSlot } from "./draft-storage.js";
import { closeSyncedDraft } from "./draft-sync.js";
import { reasoningSet, reasoningTypes, shuffle } from "./reasoning.js";
import { storeAttempts, summarize } from "./learning.js";
import { formatMathText } from "./math-notation.js";

export const reasoningPages = ["reasoning", "reasoning-run", "reasoning-result"];
const key = `xingce:preferences:${new URL("./", import.meta.url).pathname}`;
const draftKey = `xingce:reasoning-draft:${new URL("./", import.meta.url).pathname}`;
const layouts = { forward: "正序", reverse: "倒序", shuffle: "乱序" };
const letters = ["A", "B", "C", "D"];
const btn = (action, label, classes = "secondary", attrs = "") =>
  `<button class="${classes}" type="button" data-reason="${action}" ${attrs}>${label}</button>`;

function getPrefs() {
  try {
    const all = JSON.parse(localStorage.getItem(key))?.reasoning;
    if (all && Array.isArray(all.selected)) return {
      selected: all.selected.filter(item => Object.hasOwn(reasoningTypes, item)),
      layout: Object.hasOwn(layouts, all.layout) ? all.layout : "forward", pen: Boolean(all.pen),
      resetAt: Number.isFinite(all.resetAt) ? all.resetAt : 0,
    };
  } catch { /* Use defaults when storage is unavailable. */ }
  return { selected: Object.keys(reasoningTypes), layout: "forward", pen: false, resetAt: 0 };
}

function storePrefs(values) {
  try {
    const all = JSON.parse(localStorage.getItem(key)) ?? {};
    localStorage.setItem(key, JSON.stringify({ ...all, reasoning: values }));
    window.dispatchEvent(new Event("xingce:preferences-changed"));
  } catch { /* Training also works without saved preferences. */ }
}

export function createReasoning({ view, attempts, escape, time, icon, heading, emptyState, ruleNote, openModal, preferenceChoices, preferenceSwitch, notify, render, savePreset, reviewActions, changed, draftClosed }) {
  const notation = text => formatMathText(text, escape);
  const pref = getPrefs();
  const slot = openDraftSlot(draftKey, () => notify("这组草稿只保存在当前标签页，关闭前请先完成。"));
  let session;
  try {
    const saved = JSON.parse(slot.read());
    if (saved?.version === 1 && typeof saved.session?.id === "string" && saved.session.questions?.length === 10 &&
        saved.session.questions[saved.session.index] && Array.isArray(saved.session.entries)) session = saved.session;
  } catch { /* A missing draft leaves reasoning ready for a new group. */ }
  let replacement;
  let current;
  let dialog;
  let points = [];
  let moreOpen = false;
  const stats = () => summarize(attempts().filter(entry => entry.run?.mode === "reasoning" && entry.at > pref.resetAt));
  const controls = () => `<div class="action-row">${btn("select-all", "全选", "quiet")}${btn("select-none", "取消全选", "quiet")}</div>`;
  const inkPad = () => '<div class="ink-area reason-ink"><canvas width="720" height="210" aria-label="演算草稿"></canvas>' +
    btn("ink-clear", "清除笔迹") + "</div>";

  function elapsed() {
    return (session.active ?? 0) + (session.tick == null ? 0 : performance.now() - session.tick);
  }

  function checkpoint() {
    if (!session) return;
    slot.write(JSON.stringify({ version: 1, session: { ...session, active: elapsed(), tick: null, saving: false } }));
  }

  function pause() {
    if (current !== "reasoning-run" || !session) return;
    session.active = elapsed();
    session.tick = null;
    checkpoint();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
    else if (current === "reasoning-run" && session && session.tick == null && !session.entries[session.index]) session.tick = performance.now();
  });
  window.addEventListener("pagehide", pause);

  function config() {
    const resumable = session && !draftClosed(session);
    return `${heading("数字推理专项", "", "home")}
      <section class="surface config-panel"><div class="selection-heading"><h2>题型 · 10 题</h2>${controls()}</div>
      <div class="preset-grid">${Object.entries(reasoningTypes).map(([id, label]) => `<label class="reason-type">
        <input type="checkbox" data-reason-type="${id}" ${pref.selected.includes(id) ? "checked" : ""}> ${label}</label>`).join("")}</div>
      <details class="practice-more"${moreOpen ? " open" : ""}><summary>更多设置</summary><div class="practice-preferences reason-preferences">${preferenceChoices("reason-layout", "键盘排列", layouts, pref.layout, "data-reason-layout")}</div>
      <div class="practice-switches">${preferenceSwitch("reason-pen", "触控笔模式", pref.pen, "data-reason-pen")}</div></details>
      ${ruleNote("题目生成和十题结算为网页规则。原端完整题库、排序与结算待核验。")}</section>
      <div class="config-actions glass"><div class="action-row">
      ${resumable ? `<a class="primary" href="#reasoning-run">继续练习 ${session.entries.length}/10</a>` : ""}
      ${pref.selected.length ? btn("start", resumable ? "新开一组" : "开始练习", resumable ? "secondary" : "primary") + btn("save-preset", "保存预设") : ""}
      <a class="secondary" href="#history/reasoning">练习历史</a></div></div>`;
  }

  function userStats() {
    const { total, correct, accuracy } = stats();
    return `答对/作答 ${correct}/${total} · 正确率 ${accuracy === null ? "—" : `${Math.round(accuracy * 100)}%`}`;
  }

  function showDialog(titleText, text, actions = btn("dismiss", "关闭")) {
    dialog = openModal("reason-modal-title", titleText, `<p>${escape(text)}</p><div class="action-row">${actions}</div>`);
  }

  function hotkeys(layout) {
    if (layout === "reverse") return [4, 3, 2, 1];
    return layout === "shuffle" ? shuffle([1, 2, 3, 4]) : [1, 2, 3, 4];
  }

  function currentRecipe() {
    return { mode: "reasoning", selected: [...pref.selected], layout: pref.layout, pen: pref.pen };
  }

  function launch(recipe) {
    if (session && !draftClosed(session)) {
      replacement = recipe;
      showDialog("新开一组数字推理？", `当前已答 ${session.entries.length} / 10 题，开启新题组将替换未完成的进度。`,
        btn("start-replacement", "新开一组", "primary") + btn("dismiss", "取消"));
      return;
    }
    begin(recipe);
  }

  function begin(recipe) {
    const selected = Array.isArray(recipe?.selected) ? recipe.selected.filter(key => Object.hasOwn(reasoningTypes, key)) : [];
    if (!selected.length || !Object.hasOwn(layouts, recipe.layout)) return notify("无法打开这个练习预设。");
    try {
      session = { questions: reasoningSet(selected), index: 0, id: crypto.randomUUID(), started: Date.now(), tick: null,
        active: 0, entries: [], selection: undefined, hotkeys: hotkeys(recipe.layout), ink: Boolean(recipe.pen), reveal: false, saving: false, recipe };
      points = [];
      checkpoint();
      if (location.hash === "#reasoning-run") render(true);
      else location.hash = "reasoning-run";
    } catch (error) { notify(error.message); }
  }

  function run() {
    if (!session || draftClosed(session)) return heading("综合训练", "请先选择题型。", "reasoning");
    const { index, questions, selection, hotkeys: keys, ink, reveal, saving } = session;
    const question = questions[index];
    const entry = session.entries[index];
    const correct = entry && entry.selected === question.answer;
    return `<div class="training migrated-training fit-training thumb-training reasoning-training"><header class="training-toolbar glass">
      <a class="tool-button" href="#reasoning">${icon("left")}返回</a><div class="training-title"><strong>${question.variant}</strong>
      <span>${index + 1} / 10 · 综合训练</span></div>${btn("pen", "触控笔", "tool-button focus-toggle", `aria-pressed="${ink}"`)}
      </header><progress class="round-progress" aria-label="当前题目进度" value="${index + 1}" max="${questions.length}"></progress>
      <section class="drill surface fit-stage">
      <div class="round-reading" role="region" tabindex="0" aria-label="数列与解析">
      <p class="question-meta reason-stats" aria-live="polite">${userStats()}</p>
      <h1 class="word-problem" tabindex="-1">${notation(question.prompt)}</h1>
      ${entry ? `<div class="feedback ${correct ? "success" : "failure"}" role="status"><div><strong>${correct ? "回答正确" : "回答错误"}</strong>
        <p>正确答案：${notation(question.answer)}</p><p id="reason-explanation" class="${reveal ? "reason-explanation" : ""}">${notation(question.explanation)}</p></div></div>` : ""}
      ${ink ? inkPad() : ""}
      </div><div class="answer-dock" role="group" aria-label="答题操作">
      <div class="answers reason-answers">${question.options.map((value, index) => {
        const state = entry ? value === question.answer ? "correct" : value === entry.selected ? "incorrect" : "" : index === selection ? "selected" : "";
        const badge = state === "correct" ? '✓<span class="sr-only">正确答案</span>' :
          state === "incorrect" ? '×<span class="sr-only">你的选择，回答错误</span>' : "";
        return btn("choice", `<span class="answer-key">${letters[index]}</span><strong>${notation(value)}</strong>
          <span class="choice-hotkey">${badge || `<kbd>${keys[index]}</kbd>`}</span>`,
          `answer ${state}`, `data-value="${index}" aria-pressed="${index === selection}" ${entry || saving ? "disabled" : ""}`);
      }).join("")}</div>
      <div class="action-row reason-actions">${entry ? btn("next", index === 9 ? "查看结果" : "下一题", "primary") :
        btn("confirm", "确认答案", "primary", selection === undefined || saving ? "disabled" : "")}
      ${entry ? btn("explain", reveal ? "恢复题目位置" : "定位解析", "secondary", `aria-controls="reason-explanation" aria-pressed="${reveal}"`) : ""}
      ${btn("reset", "重置统计")}</div></div></section></div>`;
  }

  function result(key) {
    const items = key ? attempts().filter(item => item.run?.id === key && item.run.mode === "reasoning")
      .sort((a, b) => a.run.position - b.run.position) : session?.entries;
    if (items?.length !== 10) return `${heading("练习结果", "", "reasoning")}
      ${emptyState("book", "暂无完整结果", "完成一组数字推理后，可以在这里逐题复盘。", '<a href="#history/reasoning" class="secondary">查看练习历史</a>')}`;
    const summary = summarize(items);
    return `${heading("练习结果", "本次数字推理 · 10 题", "reasoning")}
      <section class="surface config-panel"><dl class="summary-list"><div><dt>答对</dt><dd>${summary.correct} / 10</dd></div>
      <div><dt>总用时</dt><dd>${time(summary.elapsed)}</dd></div></dl></section>
      ${reviewActions(items, items[0].run.id)}
      <section class="review-list">${items.map(({ question, selected, elapsed }, index) =>
        `<article class="surface review-card"><div class="question-meta review-meta"><span>第 ${index + 1} 题 · ${escape(question.variant)}</span>
        <span class="status-tag ${selected === question.answer ? "right-text" : "wrong-text"}">${selected === question.answer ? "回答正确" : "回答错误"}</span></div>
        <h2>${notation(question.prompt)}</h2><dl class="review-answers"><div><dt>你的选择</dt><dd>${notation(selected)}</dd></div>
        <div><dt>正确答案</dt><dd>${notation(question.answer)}</dd></div><div><dt>单题用时</dt><dd>${time(elapsed)}</dd></div></dl>
        <p class="muted review-explanation">${notation(question.explanation)}</p></article>`).join("")}</section>
      <div class="config-actions glass"><div class="action-row">${items[0].run.recipe || pref.selected.length ? btn("repeat",
        items[0].run.recipe ? "再练同类题" : "按当前设置再练", "primary", `data-value="${escape(items[0].run.id)}"`) : ""}
        <a class="secondary" href="#history/reasoning">练习历史</a></div></div>`;
  }

  async function confirm() {
    const active = session;
    if (!active || active.saving || active.selection === undefined || active.entries[active.index]) return;
    if (draftClosed(active)) return notify("这组练习已在其他设备交卷。");
    active.saving = true;
    const question = active.questions[active.index];
    const entry = { id: `${active.id}:${active.index + 1}`, at: Date.now(), elapsed: Math.round(elapsed()),
      question, selected: question.options[active.selection], run: { id: active.id, mode: "reasoning",
        label: active.recipe.selected.length === 1 ? reasoningTypes[active.recipe.selected[0]] : "综合训练", amount: 10, position: active.index + 1,
        started: active.started, recipe: active.recipe, settings: `${layouts[active.recipe.layout]}键盘 · ${active.ink ? "触控笔开启" : "触控笔关闭"}` } };
    try {
      await storeAttempts([entry]);
      active.entries.push(entry);
      active.answeredAt = performance.now();
      active.active = entry.elapsed;
      active.tick = null;
      checkpoint();
      await changed();
    } catch {
      notify("本次作答保存失败，请重试。");
    } finally {
      active.saving = false;
      if (active === session && current === "reasoning-run") {
        render();
        view.querySelector(active.entries[active.index] ? '[data-reason="next"]' : '[data-reason="confirm"]')?.focus({ preventScroll: true });
      }
    }
  }

  function select(index) {
    if (!session || session.saving || session.entries[session.index]) return;
    session.selection = index;
    checkpoint();
    render();
    view.querySelector(`[data-reason="choice"][data-value="${index}"]`)?.focus();
  }

  function draw() {
    const canvas = view.querySelector(".reason-ink canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = getComputedStyle(canvas).color;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    for (const stroke of points) {
      if (!stroke.length) continue;
      ctx.beginPath();
      ctx.moveTo(...stroke[0]);
      for (const point of stroke) ctx.lineTo(...point);
      ctx.stroke();
    }
  }

  for (const type of ["pointerdown", "pointermove"]) view.addEventListener(type, event => {
    const canvas = event.target.closest(".reason-ink canvas");
    if (!canvas || !session) return;
    const bounds = canvas.getBoundingClientRect();
    const point = [(event.clientX - bounds.left) * canvas.width / bounds.width, (event.clientY - bounds.top) * canvas.height / bounds.height];
    if (event.type === "pointerdown") {
      canvas.setPointerCapture(event.pointerId);
      points.push([point, [point[0] + .1, point[1]]]);
    } else if (canvas.hasPointerCapture(event.pointerId)) points.at(-1)?.push(point);
    draw();
  });

  view.addEventListener("toggle", event => {
    if (current === "reasoning" && event.target.isConnected && event.target.matches(".practice-more")) moreOpen = event.target.open;
  }, true);

  view.addEventListener("change", event => {
    if (current !== "reasoning") return;
    const input = event.target;
    if (input.dataset.reasonType) {
      pref.selected = Object.keys(reasoningTypes).filter(id => input.dataset.reasonType === id ? input.checked : pref.selected.includes(id));
      storePrefs(pref);
      render();
      view.querySelector(`[data-reason-type="${input.dataset.reasonType}"]`).focus();
    } else if (input.matches("[data-reason-layout], [data-reason-pen]")) {
      if (input.matches("[data-reason-layout]")) pref.layout = input.value;
      else pref.pen = input.checked;
      storePrefs(pref);
    }
  });

  document.addEventListener("keydown", event => {
    if (current !== "reasoning-run" || !session || event.altKey || event.ctrlKey || event.metaKey || event.isComposing ||
        event.repeat || document.querySelector("dialog[open]") || event.defaultPrevented) return;
    const target = event.target;
    if (target.closest("input, textarea, select, [contenteditable]")) return;
    if (event.key === "Enter" && (!target.closest("a, button") || target.closest('[data-reason="choice"]'))) {
      const action = session.entries[session.index] ? "next" : "confirm";
      event.preventDefault();
      view.querySelector(`[data-reason="${action}"]`)?.click();
      return;
    }
    const index = /^\d$/.test(event.key) ? session.hotkeys.indexOf(Number(event.key)) : letters.indexOf(event.key.toUpperCase());
    if (index >= 0) {
      event.preventDefault();
      select(index);
    }
  });

  view.addEventListener("click", async event => {
    const button = event.target.closest("[data-reason]");
    if (!button) return;
    const { reason: action, value } = button.dataset;
    switch (action) {
      case "select-all":
      case "select-none":
        pref.selected = action === "select-all" ? Object.keys(reasoningTypes) : [];
        storePrefs(pref);
        render();
        view.querySelector(`[data-reason="${action}"]`)?.focus();
        break;
      case "start": launch(currentRecipe()); break;
      case "start-replacement":
        dialog.close();
        begin(replacement);
        break;
      case "save-preset": {
        const label = pref.selected.length === 1 ? reasoningTypes[pref.selected[0]] : `${pref.selected.length} 类题型`;
        const detail = pref.selected.length > 1 && pref.selected.length < Object.keys(reasoningTypes).length ?
          pref.selected.map(key => reasoningTypes[key]).join("、") : "";
        savePreset(`数字推理 · ${label} · 10 题`, currentRecipe(), detail);
        break;
      }
      case "choice": select(Number(value)); draw(); break;
      case "confirm": await confirm(); draw(); break;
      case "repeat": {
        const record = attempts().find(item => item.run?.id === value && item.run.mode === "reasoning");
        launch(record?.run.recipe ?? currentRecipe());
        break;
      }
      case "next":
        if ((event.pointerType === "touch" || event.sourceCapabilities?.firesTouchEvents) &&
            performance.now() - session.answeredAt < 300) break;
        if (session.index === 9) {
          const id = session.id;
          session = undefined;
          closeSyncedDraft(id);
          slot.write(null);
          location.replace(`#reasoning-result/${encodeURIComponent(id)}`);
        } else {
          session.index++;
          session.selection = undefined;
          session.reveal = false;
          session.hotkeys = hotkeys(session.recipe.layout);
          session.tick = performance.now();
          session.active = 0;
          checkpoint();
          points = [];
          render(true);
        }
        break;
      case "explain": {
        session.reveal = !session.reveal;
        render();
        draw();
        const reading = view.querySelector(".round-reading");
        const explanation = reading.querySelector(".reason-explanation");
        if (explanation) reading.scrollTop = explanation.getBoundingClientRect().top - reading.getBoundingClientRect().top;
        view.querySelector('[data-reason="explain"]')?.focus({ preventScroll: true });
        break;
      }
      case "pen":
        session.ink = !session.ink;
        checkpoint();
        render();
        draw();
        view.querySelector('[data-reason="pen"]')?.focus();
        break;
      case "ink-clear": points = []; draw(); break;
      case "reset":
        showDialog("重置累计统计？", "统计从现在重新计数。历史、错题和备份记录继续保留。",
          btn("dismiss", "取消", "secondary", "autofocus") + btn("reset-yes", "重置显示统计", "danger-button"));
        break;
      case "reset-yes":
        pref.resetAt = Date.now();
        storePrefs(pref);
        dialog.close();
        render();
        draw();
        break;
      case "dismiss": dialog?.close(); break;
    }
  });

  return {
    startPreset: launch,
    async adoptDraft(state, forked = false) {
      if (state.questions?.length !== 10 || !state.questions[state.index] || !Object.hasOwn(layouts, state.recipe?.layout) ||
          !Array.isArray(state.entries)) return false;
      if (forked && state.entries.length) {
        await storeAttempts(state.entries);
        await changed();
      }
      session = { ...state, tick: null, saving: false };
      points = [];
      if (session.entries[session.index] && session.index < 9) {
        session.index++;
        session.selection = undefined;
        session.reveal = false;
        session.hotkeys = hotkeys(session.recipe.layout);
        session.active = 0;
      }
      checkpoint();
      return true;
    },
    pendingRound: () => session ? { href: "#reasoning-run", title: "数字推理专项", answered: session.entries.length, amount: 10 } : null,
    reloadPreferences: () => Object.assign(pref, getPrefs()),
    render(page, key) {
      if (current !== page && page !== "reasoning-run") pause();
      current = page;
      if (page === "reasoning-run" && session && !session.entries[session.index] && session.tick == null && !document.hidden) {
        session.tick = performance.now();
      }
      if (page === "reasoning") return config();
      if (page === "reasoning-run") return run();
      if (page === "reasoning-result") return result(key);
      return "";
    },
  };
}
