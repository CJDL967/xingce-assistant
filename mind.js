import { bestTimes, readActivities, storeActivities } from "./activities.js";
import { formatFormula, formatMathText } from "./math-notation.js";
import { combine, compareGuess, fraction, inkColors, memoryHit, mentalQuestion, mindGroups, mindNames, operations,
  puzzle24, rollingHit, rotationQuestion, schulteLevels, secretDigits, spotQuestion, stroopQuestion, sudoku, tiles,
  validGuess, writeFraction } from "./mind-model.js";

export const mindPages = ["thinking", "mind", "mind-run", "mind-history"];
const info = {
  schulte: "在方格中依次点出数字。倒数结束后开始计时。",
  rolling: "30 秒内依次点击数字。点对加 1 分，该格更新为原数加 16。",
  text: "找出每屏唯一一个不同的字，共 5 题。",
  sudoku: "填完 4×4 数独。每行、每列和每个 2×2 宫都使用 1–4，且各用一次。",
  guess: "猜四个不重复的数字。位置和数字均正确记 1A，仅数字正确记 1B。",
  twentyfour: "四个整数各使用一次。点数字、运算符、另一个数字，最后使唯一剩下的结果等于 24。",
  memory: "先记住所有数字的位置。点击 1 后，依次找出隐藏的数字。",
  flash: "记下依次出现的数字并心算总和，共 5 题。",
  stroop: "判断显示文字的颜色与文字含义是否一致。",
  rotate: "选择将原图顺时针旋转 90° 得到的图形，共 5 题。",
};
const pending = {
  schulte: "原端仅核验 3×3。其他尺寸沿用网页规则，成绩保存细节待核验。",
  rolling: "原端核验 4×4、30 秒和换数规则。错点反馈及历史保存边界待核验。",
  guess: "规则与控件已观察。提交结果、前导零、重开和看答案的边界待核验。",
  twentyfour: "题库、切换模式的出题、失败和整组结束采用网页规则，原端待核验。",
  memory: "原端仅核验入门。网页其他关卡和用尽机会后的结果待核验。",
  stroop: "原端仅核验难度 1 的二选一与连对统计。难度扩展及结算待核验。",
};
const btn = (action, label, cls = "secondary", attrs = "") =>
  `<button class="${cls}" type="button" data-mind="${action}" ${attrs}>${label}</button>`;
const quizGames = ["text", "flash", "stroop", "rotate"];
const choiceLabels = ["A", "B", "C", "D"];
const prettyDate = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });

function modeLabel(game, mode) {
  if (game === "schulte" || game === "memory") return `${mode}×${mode}`;
  if (game === "twentyfour") return mode === "challenge" ? "挑战模式" : "正常模式";
  if (game === "rolling") return "4×4 · 30 秒";
  if (game === "stroop") return "难度 1";
  return "";
}

export function createMind({ view, escape, time, icon, heading, emptyState, ruleNote, openModal, notify, render }) {
  let active;
  let page;
  let tick;
  let advance;
  let modal;
  let entries = [];
  let hasLoaded = false;
  let loading;
  let filter = "";
  const verification = game => pending[game] ?? "玩法、难度和计分采用网页方案，原端待核验。";

  async function refresh(update = true) {
    if (loading) await loading;
    loading = readActivities();
    try {
      entries = await loading;
      hasLoaded = true;
      if (update && page === "mind-history") render();
    } catch {
      if (page === "mind-history") notify("无法读取思维训练历史。");
    } finally { loading = undefined; }
  }

  function show(name, text, actions) {
    modal = openModal("mind-dialog-label", name, `${text}<div class="action-row">${actions}</div>`);
  }

  function home() {
    const marks = ["target", "grid", "spark", "focus"];
    return `${heading("思维能力训练", "", "home")}
      <div class="mind-catalog">${mindGroups.map(([group, games], index) => `<section class="surface mind-group"><h2 class="panel-title">${icon(marks[index])}${group}</h2>
        <div class="mind-links">${Object.entries(games).map(([game, label]) =>
          `<a href="#mind/${game}"><span>${label}</span>${icon("arrow")}</a>`).join("")}</div></section>`).join("")}</div>
      <div class="action-row"><a class="secondary" href="#mind-history">${icon("book")}思维训练历史</a></div>`;
  }

  function intro(game) {
    if (!Object.hasOwn(mindNames, game)) return home();
    const difficulty = game === "schulte" ? schulteLevels.map((label, i) => btn("launch", `${label} ${i + 3}×${i + 3}`, "secondary", `data-mode="${i + 3}"`)).join("") :
      game === "memory" ? ["入门", "进阶", "挑战"].map((label, i) => btn("launch", `${label} ${i + 3}×${i + 3}`, "secondary", `data-mode="${i + 3}"`)).join("") :
      game === "stroop" ? btn("launch", "难度 1 · 开始", "primary", 'data-mode="standard"') :
      btn("launch", "马上开始", "primary", `data-mode="${game === "twentyfour" ? "normal" : "standard"}"`);
    return `${heading(mindNames[game], info[game], "thinking")}<section class="surface config-panel"><h2>${["schulte", "memory", "stroop"].includes(game) ? "选择难度" : "训练设置"}</h2>
      ${game === "guess" ? "<p>例如，答案 1234，猜 1234 得 4A0B；猜 4521 得 0A3B。</p>" : ""}
      ${game === "twentyfour" ? "<p>正常模式每张卡小于 10；挑战模式至少一张卡不小于 10。</p>" : ""}
      <div class="action-row mind-launch">${difficulty}<a class="quiet" href="#mind-history">训练历史${icon("arrow")}</a></div>
      ${ruleNote(verification(game))}</section>`;
  }

  function nextQuiz(state) {
    state.feedback = undefined;
    state.question = ({ text: spotQuestion, flash: mentalQuestion, stroop: stroopQuestion, rotate: rotationQuestion })[state.game]();
    if (state.game === "flash") {
      state.flashAt = performance.now();
      state.flashAnswer = "";
    }
  }

  function deal(state) {
    state.puzzle = puzzle24(state.mode, { previous: state.puzzle?.key });
    resetCards(state);
  }

  function resetCards(state) {
    state.cards = state.puzzle.values.map(value => fraction(value));
    state.selected = undefined;
    state.op = undefined;
    state.feedback = "";
    state.locked = false;
  }

  function start(game, mode, move = false) {
    clearTimeout(advance);
    const now = performance.now();
    active = { game, mode, at: Date.now(), start: now, progress: 0, score: 0, total: 0, mistakes: [], done: false, feedback: "" };
    const state = active;
    if (["schulte", "rolling", "memory"].includes(game)) {
      state.size = game === "rolling" ? 4 : Number(mode);
      state.board = tiles(state.size);
      state.next = 1;
      state.total = game === "rolling" ? 0 : state.board.length;
      state.chances = 3;
      if (game === "schulte") {
        state.start = now + 3000;
        state.countdown = 3;
      }
      state.initial = game === "memory";
    }
    if (game === "guess") Object.assign(state, { secret: secretDigits(), guess: "", guesses: [], total: 1 });
    if (game === "sudoku") {
      const { answer, givens } = sudoku();
      Object.assign(state, { solution: answer, givens, board: [...givens], total: 1 });
    }
    if (game === "twentyfour") {
      state.total = 5;
      deal(state);
    }
    if (quizGames.includes(game)) {
      state.total = game === "stroop" ? 10 : 5;
      state.streak = 0;
      nextQuiz(state);
    }
    if (move) location.hash = `mind-run/${game}`;
    else render(true);
  }

  function duration(state) { return state.done ? state.elapsed : Math.max(0, Math.round(performance.now() - state.start)); }

  function resultText(state) {
    if (state.game === "rolling") return `得分 ${state.score} · ${time(state.elapsed)}`;
    if (state.game === "guess") return `${state.passed ? "猜中" : "答案"} ${state.secret} · 猜了 ${state.guesses.length} 次 · ${time(state.elapsed)}`;
    return `${state.passed ? "挑战成功" : "训练结束"} · ${state.score}/${state.total} · ${time(state.elapsed)}`;
  }

  function bestLines(state) {
    if (state.game === "rolling") {
      const matches = entries.filter(item => item.game === "rolling");
      return `<p class="mind-best muted">历史最高 ${matches.length ? Math.max(...matches.map(item => item.score)) : "—"}</p>`;
    }
    const best = bestTimes(entries, state.game, state.mode);
    return `<p class="mind-best muted">历史最佳 ${time(best.best)} · 今日最佳 ${time(best.today)}</p>`;
  }

  async function finish(passed) {
    const state = active;
    if (!state || state.done) return;
    state.elapsed = state.game === "rolling" ? 30000 : duration(state);
    state.done = true;
    state.passed = passed;
    const entry = { id: crypto.randomUUID(), game: state.game, mode: state.mode, elapsed: state.elapsed,
      score: state.score, total: state.total, passed, at: Date.now() };
    entries = [...entries, entry];
    const persist = storeActivities([entry]);
    render();
    if (["schulte", "rolling"].includes(state.game)) {
      show("训练完成", `<p>${state.game === "schulte" ? `本次用时 ${time(state.elapsed)}` : resultText(state)}</p>${bestLines(state)}`,
        btn("again", state.game === "rolling" ? "重新开始" : "再次训练", "primary") +
        `<a class="secondary" href="#mind/${state.game}">完成训练</a>`);
    }
    try { await persist; }
    catch { notify("本次成绩保存失败。"); }
  }

  function scoreboard(state) {
    let progress;
    if (state.game === "rolling") progress = `得分 ${state.score} · 下一个 ${state.next}`;
    else if (["schulte", "memory"].includes(state.game)) progress = `${state.score}/${state.total} · 下一个 ${state.done ? "—" : state.next}`;
    else if (state.game === "stroop") progress = `正确 ${state.score}/${state.progress} · 连续正确 ${state.streak}`;
    else if (state.game === "twentyfour" || quizGames.includes(state.game)) progress = `${state.progress}/${state.total}`;
    else if (state.game === "guess") progress = `已猜 ${state.guesses.length} 次`;
    else progress = "填入 1–4";
    return `<div class="question-meta mind-meta"><span>${progress}${state.game === "memory" ? ` · 剩余乱猜机会 ${state.chances}` : ""}</span>
      <span id="mind-clock">${state.game === "rolling" ? time(Math.max(0, 30000 - duration(state))) : time(duration(state))}</span></div>`;
  }

  function numberedGrid(state) {
    if (state.countdown) return `<div class="mind-countdown" role="status">${state.countdown}</div>`;
    const square = state.size;
    return `<div class="mind-grid" style="--cells: ${square}">${state.board.map((number, i) => {
      const marked = number < state.next && state.game !== "rolling";
      const hidden = state.game === "memory" && !state.initial && !marked && !state.done;
      const failed = state.mistakes.includes(i);
      const color = `${marked ? "mind-correct" : failed ? "mind-incorrect" : ""}${failed ? " mind-missed" : ""}`;
      const label = hidden ? `第 ${Math.floor(i / square) + 1} 行第 ${i % square + 1} 列` : String(number);
      return btn("tile", hidden ? "·" : String(number), `mind-cell ${color}`, `data-index="${i}" aria-label="${label}" ${state.done || marked ? "disabled" : ""}`);
    }).join("")}</div>`;
  }

  function sudokuBoard(state) {
    return `<div class="mind-grid sudoku-grid" style="--cells: 4">${state.board.map((value, i) =>
      btn("sudoku-cell", value || "·", `mind-cell ${state.givens[i] ? "given" : ""} ${i === state.selected ? "selected" : ""} ${state.mistakes.includes(i) ? "mind-incorrect" : ""}`,
        `data-index="${i}" aria-label="第 ${Math.floor(i / 4) + 1} 行第 ${i % 4 + 1} 列：${value || "空"}" ${state.givens[i] || state.done ? "disabled" : ""}`)).join("")}</div>
      ${!state.done ? `<div class="mind-keys">${[1, 2, 3, 4, 0].map(value => btn("sudoku-value", value || "擦除", "secondary",
        `data-value="${value}" ${state.selected === undefined ? "disabled" : ""}`)).join("")}</div>
        <div class="action-row">${btn("sudoku-check", "检查答案", "primary")}</div>` : ""}`;
  }

  function numberPad({ id, label, value, length, action, submit, locked = false }) {
    const key = (value, label = value, name) => btn("number-key", label, "number-key",
      `data-value="${value}" ${name ? `aria-label="${name}"` : ""} ${locked ? "disabled" : ""}`);
    return `<div class="mind-number-pad"><label class="field"><span>${label}</span><input id="${id}" type="text"
      inputmode="none" maxlength="${length}" autocomplete="off" value="${escape(value)}" ${locked ? "readonly" : ""}></label>
      <div class="mind-number-keys" role="group" aria-label="数字键盘">
        ${Array.from({ length: 9 }, (_, index) => key(index + 1)).join("")}
        ${key("clear", "清空")}${key(0)}${key("backspace", "⌫", "退格")}
        ${btn(action, submit, "primary mind-number-submit")}
      </div></div>`;
  }

  function guessView(state) {
    const history = state.guesses.length ? `<ol class="guess-list" aria-label="已猜记录">${[...state.guesses].reverse().map(({ guess, a, b }) =>
      `<li><strong>${guess}</strong><span>${a}A${b}B</span></li>`).join("")}</ol>` : "";
    if (state.done) return history;
    return `<div class="guess-history-space">${history}</div>
      ${numberPad({ id: "guess-number", label: "四个不同数字", value: state.guess, length: 4, action: "guess-check", submit: "猜一次" })}
      <div class="action-row mind-guess-tools">${btn("restart", "重开一局")}${btn("guess-reveal", "任性看答案")}</div>`;
  }

  function twentyFourView(state) {
    return `<ol class="mind-progress" aria-label="组内进度">${Array.from({ length: state.total }, (_, i) =>
      `<li class="${i < state.score ? "done" : ""}"><span class="sr-only">第 ${i + 1} 题${i < state.score ? "完成" : "未完成"}</span></li>`).join("")}</ol>
      <div class="mind-cards">${state.cards.map((card, index) => card ? btn("card", formatMathText(writeFraction(card), escape), `mind-cell ${state.selected === index ? "selected" : ""}`,
        `data-index="${index}" aria-pressed="${state.selected === index}" ${state.locked || state.done ? "disabled" : ""}`) : '<span class="mind-card-empty" aria-hidden="true">—</span>').join("")}</div>
      ${!state.done ? `<div class="mind-keys">${operations.map(op => btn("operator", op, `secondary ${state.op === op ? "selected" : ""}`,
        `data-value="${op}" aria-pressed="${state.op === op}" ${state.locked || state.selected === undefined ? "disabled" : ""}`)).join("")}</div>
        <div class="action-row mind-game-tools">${btn("mode", "模式")}${btn("reset-cards", "重置", "secondary", state.locked ? "disabled" : "")}${btn("hint", "提示")}</div>` : ""}`;
  }

  function pattern(cells) {
    const description = [0, 3, 6].map(start => cells.slice(start, start + 3).map(value => value ? "实" : "空").join("")).join("，");
    return `<span class="rotation-pattern" role="img" aria-label="${description}">${cells.map(value => `<i class="${value ? "filled" : ""}" aria-hidden="true"></i>`).join("")}</span>`;
  }

  function quizView(state) {
    const q = state.question;
    if (state.done) return "";
    if (state.game === "flash" && flashIndex(state) < q.numbers.length) return `<div class="mind-countdown flash-number" data-step="${flashIndex(state)}">${q.numbers[flashIndex(state)]}</div>`;
    if (state.game === "text") return `<div class="mind-grid spot-grid" style="--cells: 5">${q.cells.map((word, index) =>
      btn("quiz", word, `mind-cell ${state.feedback !== undefined && index === q.answer ? "mind-correct" : ""}`,
        `data-value="${index}" ${state.feedback !== undefined ? "disabled" : ""}`)).join("")}</div>`;
    if (state.game === "flash") {
      const answered = state.feedback !== undefined;
      return numberPad({ id: "mental-number", label: "四个数字的总和", value: state.flashAnswer, length: 8,
        action: answered ? "quiz-next" : "flash-submit", submit: answered ? "继续" : "确认答案", locked: answered });
    }
    if (state.game === "stroop") return `<p class="word-problem">文字的颜色与含义是否一致？</p>
      <p class="stroop-symbol ink-${q.answer}" aria-label="文字 ${inkColors[q.word]}">${inkColors[q.word]}</p>
      <div class="answers">${btn("quiz", "一致", "answer", `data-value="yes" ${state.feedback !== undefined ? "disabled" : ""}`)}
      ${btn("quiz", "不一致", "answer", `data-value="no" ${state.feedback !== undefined ? "disabled" : ""}`)}</div>`;
    return `<div class="rotation-original">${pattern(q.shape)}</div><div class="answers rotation-choices">${q.options.map((item, i) =>
      btn("quiz", `<span class="answer-key">${choiceLabels[i]}</span>${pattern(item)}`,
        `answer ${state.feedback !== undefined && item === q.answer ? "correct" : ""}`, `data-value="${i}" ${state.feedback !== undefined ? "disabled" : ""}`)).join("")}</div>`;
  }

  function run(game) {
    const s = active;
    if (!s || s.game !== game) return intro(game);
    const body = ["schulte", "rolling", "memory"].includes(game) ? numberedGrid(s) : game === "guess" ? guessView(s) :
      game === "sudoku" ? sudokuBoard(s) : game === "twentyfour" ? twentyFourView(s) : quizView(s);
    const result = s.done ? `<div class="feedback ${s.passed ? "success" : ""}" role="status"><strong>${resultText(s)}</strong></div>
      <div class="action-row">${btn("again", "再来一次", "primary")}<a class="secondary" href="#mind/${game}">返回关卡</a></div>` : "";
    const status = s.feedback && !s.done ? `<p class="mind-feedback" role="status">${escape(s.feedback)}</p>` : "";
    const tools = s.done ? "" : `<div class="action-row">${["schulte", "rolling", "memory"].includes(game) ? btn("restart", "重新训练") : ""}
      ${quizGames.includes(game) && s.feedback !== undefined && game !== "stroop" && game !== "flash" ? btn("quiz-next", "继续", "primary") : ""}
      ${game !== "guess" ? btn("end", "结束训练") : ""}</div>`;
    return `<div class="training migrated-training mind-training${game === "guess" || game === "flash" ? " mind-number-training" : ""}"><header class="training-toolbar glass">
      <a class="tool-button" href="#mind/${game}">${icon("left")}返回</a>
      <div class="training-title"><h1 tabindex="-1">${mindNames[game]}</h1>${modeLabel(game, s.mode) ? `<span>${modeLabel(game, s.mode)}</span>` : ""}</div>
      ${btn("rules", "玩法", "tool-button focus-toggle", 'aria-haspopup="dialog"')}
      </header>
      <section class="surface drill">${scoreboard(s)}${body}${status}
      ${s.locked && !s.done && game === "twentyfour" ? `<div class="action-row compact-continue">${btn("next-24", "下一题", "primary")}</div>` : ""}
      ${result}${tools}${["schulte", "rolling"].includes(game) ? bestLines(s) : ""}</section></div>`;
  }

  function history() {
    const sorted = entries.filter(item => !filter || item.game === filter).sort((a, b) => b.at - a.at);
    return `${heading("思维训练历史", "", "thinking")}
      <div class="history-controls"><label class="field"><span>训练项目</span><select data-mind-filter><option value="">全部项目</option>
      ${Object.entries(mindNames).map(([id, name]) => `<option value="${id}" ${filter === id ? "selected" : ""}>${name}</option>`).join("")}</select></label></div>
      <section class="review-list">${sorted.length ? sorted.map(item => `<article class="surface history-row"><div><h2>${mindNames[item.game]}</h2>
        <p>${prettyDate.format(item.at)}${modeLabel(item.game, item.mode) ? ` · ${modeLabel(item.game, item.mode)}` : ""}</p></div>
        <span class="history-score"><strong>${item.total ? `${item.score}/${item.total}` : `${item.score} 分`}</strong>${time(item.elapsed)}</span></article>`).join("") :
        hasLoaded ? emptyState("book", "暂无训练记录", filter ? "所选项目还没有训练成绩。" : "完成一次训练后，可以在这里查看成绩。",
          '<a class="secondary" href="#thinking">选择训练</a>') : '<p role="status" class="muted">正在读取训练记录…</p>'}</section>`;
  }

  function tileHit(index) {
    const s = active;
    if (s.done || s.countdown) return;
    if (s.game === "rolling" && duration(s) >= 30000) return finish(true);
    const correct = s.game === "rolling" ? rollingHit(s.board, index, s.next) : memoryHit(s.board, index, s.next);
    if (!correct) {
      s.feedback = "请按顺序点击。";
      if (s.game === "memory") {
        s.mistakes.push(index);
        s.chances--;
        if (s.chances === 0) return finish(false);
      }
    } else {
      s.score++;
      s.next++;
      s.initial = false;
      s.feedback = "";
      if (s.score === s.total && s.game !== "rolling") return finish(true);
    }
    render();
  }

  function guessCheck() {
    const s = active;
    if (!validGuess(s.guess)) {
      s.feedback = "请输入四个互不重复的数字。";
      render();
      view.querySelector("#guess-number")?.focus({ preventScroll: true });
      return;
    }
    const { a, b } = compareGuess(s.secret, s.guess);
    s.guesses.push({ guess: s.guess, a, b });
    s.guess = "";
    if (a === 4) {
      s.score = 1;
      return finish(true);
    }
    s.feedback = `${a}A${b}B`;
    render();
    view.querySelector("#guess-number")?.focus({ preventScroll: true });
  }

  function useCard(index) {
    const s = active;
    if (!s.cards[index] || s.locked || s.done) return;
    if (s.selected === index || !s.op || s.selected === undefined) {
      s.selected = s.selected === index ? undefined : index;
      s.op = undefined;
      s.feedback = "";
      render();
      return;
    }
    const result = combine(s.cards[s.selected], s.cards[index], s.op);
    if (!result) {
      s.feedback = "除数不能为零。";
      s.op = undefined;
      render();
      return;
    }
    s.cards[index] = result;
    s.cards[s.selected] = null;
    s.selected = undefined;
    s.op = undefined;
    const live = s.cards.filter(Boolean);
    if (live.length === 1 && result.n === 24 * result.d) {
      s.score++;
      s.progress++;
      s.feedback = "回答正确";
      s.locked = true;
      if (s.score === s.total) return finish(true);
      advance = setTimeout(() => next24(s), 650);
    } else s.feedback = live.length === 1 ? "结果不是 24。可重置此题再试。" : "";
    render();
  }

  function next24(state) {
    if (state !== active || state.done || !state.locked) return;
    clearTimeout(advance);
    deal(state);
    render();
  }

  function quizAnswer(value) {
    const s = active;
    if (s.done || s.feedback !== undefined) return;
    const q = s.question;
    let correct;
    if (s.game === "text") correct = Number(value) === q.answer;
    else if (s.game === "flash") correct = Number(value) === q.answer;
    else if (s.game === "stroop") correct = (value === "yes") === (q.answer === q.word);
    else correct = q.options[Number(value)] === q.answer;
    s.progress++;
    s.score += Number(correct);
    s.streak = correct ? s.streak + 1 : 0;
    s.feedback = correct ? "回答正确" : s.game === "flash" ? `回答错误，正确答案 ${q.answer}` : "回答错误";
    render();
    if (s.game === "stroop") advance = setTimeout(() => {
      if (active === s && !s.done) quizNext();
    }, 650);
  }

  function quizNext() {
    if (active.progress === active.total) return finish(true);
    nextQuiz(active);
    render(true);
  }

  const flashIndex = state => Math.min(state.question.numbers.length, Math.floor((performance.now() - state.flashAt) / 800));

  function updateTime() {
    const s = active;
    if (!s || s.done) return;
    if (s.countdown) {
      const left = Math.max(0, Math.ceil((s.start - performance.now()) / 1000));
      if (left !== s.countdown) { s.countdown = left; render(); }
    }
    if (s.game === "rolling" && duration(s) >= 30000) return finish(true);
    if (s.game === "flash" && s.feedback === undefined && s.visibleFlash !== flashIndex(s)) {
      s.visibleFlash = flashIndex(s);
      render();
    }
    const clock = view.querySelector("#mind-clock");
    if (clock) clock.textContent = time(s.game === "rolling" ? 30000 - duration(s) : duration(s));
  }

  view.addEventListener("input", event => {
    if (page !== "mind-run") return;
    if (event.target.id === "guess-number") {
      active.guess = event.target.value.replace(/\D/g, "").slice(0, 4);
      if (event.target.value !== active.guess) event.target.value = active.guess;
    }
    if (event.target.id === "mental-number") active.flashAnswer = event.target.value;
  });

  view.addEventListener("change", event => {
    if (event.target.matches("[data-mind-filter]")) {
      filter = event.target.value;
      render();
      view.querySelector("[data-mind-filter]")?.focus();
    }
  });

  function numberKey(key) {
    const input = view.querySelector(".mind-number-pad input:not([readonly])");
    if (!input) return;
    const editing = document.activeElement === input;
    const from = editing ? input.selectionStart ?? input.value.length : input.value.length;
    const to = editing ? input.selectionEnd ?? from : from;
    if (key === "clear") input.value = "";
    else if (key === "backspace") input.setRangeText("", from === to ? Math.max(0, from - 1) : from, to, "end");
    else if (input.value.length - (to - from) < input.maxLength) input.setRangeText(key, from, to, "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus({ preventScroll: true });
  }

  document.addEventListener("keydown", event => {
    if (page !== "mind-run" || !active || active.done || view.querySelector("dialog[open]") || event.defaultPrevented ||
        event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Enter" && event.target.id === "guess-number") { event.preventDefault(); guessCheck(); }
    if (event.key === "Enter" && event.target.id === "mental-number") { event.preventDefault(); view.querySelector('[data-mind="flash-submit"]')?.click(); }
    if (view.querySelector(".mind-number-pad input:not([readonly])") &&
        !event.target.closest("input, textarea, [contenteditable]") && /^\d$/.test(event.key)) {
      event.preventDefault();
      numberKey(event.key);
    }
    if (active.game === "sudoku" && /^[1-4]$/.test(event.key)) view.querySelector(`[data-mind="sudoku-value"][data-value="${event.key}"]`)?.click();
  });

  view.addEventListener("click", event => {
    const button = event.target.closest("[data-mind]");
    if (!button) return;
    const { mind: action, mode, value, index } = button.dataset;
    const game = location.hash.split("/")[1];
    const s = active;
    switch (action) {
      case "launch": start(game, mode, true); break;
      case "again": modal?.close(); start(s.game, s.mode); break;
      case "restart":
        show("重新开始？", "<p>将放弃当前进度。</p>", btn("again", "重新开始", "primary") + btn("close", "取消"));
        break;
      case "end":
        show("结束本次训练？", "<p>当前进度不会记入历史。</p>", `<a class="primary" href="#mind/${game}">结束训练</a>` + btn("close", "继续训练"));
        break;
      case "close": modal?.close(); break;
      case "rules": show("训练说明", `<p>${info[game]}</p>${ruleNote(verification(game))}`, btn("close", "我知道了")); break;
      case "tile": tileHit(Number(index)); break;
      case "sudoku-cell": s.selected = Number(index); render(); break;
      case "sudoku-value":
        if (s.selected === undefined || s.givens[s.selected]) break;
        s.board[s.selected] = Number(value);
        s.mistakes = s.mistakes.filter(item => item !== s.selected);
        s.feedback = "";
        render();
        break;
      case "sudoku-check":
        s.mistakes = s.board.flatMap((cell, i) => cell !== 0 && cell !== s.solution[i] ? [i] : []);
        if (s.mistakes.length === 0 && s.board.every(Boolean)) { s.score = 1; finish(true); }
        else { s.feedback = s.mistakes.length ? "有格子需要修改。" : "还有空格。"; render(); }
        break;
      case "number-key": numberKey(value); break;
      case "guess-check": guessCheck(); break;
      case "guess-reveal":
        show("显示答案并结束？", "<p>本局将按未猜中保存。</p>", btn("guess-give-up", "看答案", "primary") + btn("close", "取消"));
        break;
      case "guess-give-up": modal?.close(); finish(false); break;
      case "card": useCard(Number(index)); break;
      case "operator": s.op = s.op === value ? undefined : value; render(); break;
      case "next-24": next24(s); break;
      case "reset-cards":
        if (!s.locked) { resetCards(s); render(); }
        break;
      case "hint": show("提示", `<p class="formula-content">${formatFormula(`${s.puzzle.hint} = 24`, escape)}</p>`, btn("close", "我知道了")); break;
      case "mode":
        show("选择模式", "<p>切换模式将开始新一组。</p>",
          btn("switch-mode", "正常模式", "secondary", 'data-mode="normal"') +
          btn("switch-mode", "挑战模式", "secondary", 'data-mode="challenge"') + btn("close", "取消"));
        break;
      case "switch-mode": modal?.close(); if (mode !== s.mode) start(s.game, mode); break;
      case "quiz": quizAnswer(value); break;
      case "flash-submit": {
        const input = view.querySelector("#mental-number");
        if (!/^-?\d+$/.test(input?.value.trim() ?? "")) { notify("请输入整数。"); break; }
        quizAnswer(input.value.trim()); break;
      }
      case "quiz-next": quizNext(); break;
    }
  });

  return {
    refresh,
    render(nextPage, game) {
      if (nextPage !== "mind-run") {
        clearInterval(tick);
        tick = undefined;
        if (page === "mind-run") { clearTimeout(advance); active = undefined; }
      } else if (active && !tick) tick = setInterval(updateTime, 90);
      const entering = page !== nextPage;
      page = nextPage;
      if (entering && ["mind", "mind-history", "mind-run"].includes(page)) refresh(page === "mind-history");
      if (page === "thinking") return home();
      if (page === "mind") return intro(game);
      if (page === "mind-history") return history();
      if (page === "mind-run") return run(game);
      return "";
    },
  };
}
