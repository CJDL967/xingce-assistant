import { bestTimes, readActivities, storeActivities } from "./activities.js";
import { formatFormula, formatMathText } from "./math-notation.js";
import { checkMindSettings, mindFields, modeForSettings, standardMode } from "./mind-settings.js";
import { combine, compareGuess, fraction, inkColors, memoryHit, mentalQuestion, mindGroups, mindNames, operations,
  puzzle24, rollingHit, rotationQuestion, schulteLevels, secretDigits, spotQuestion, stroopQuestion, sudoku, tiles,
  nBackGap, nBackLevels, nBackSequence, spanQuestion, validGuess, writeFraction } from "./mind-model.js";

export const mindPages = ["thinking", "mind", "mind-run", "mind-history"];
const info = {
  schulte: "在方格中依次点出数字。倒数结束后开始计时。",
  rolling: "限时依次点击数字。点对加 1 分，该格加上格子总数，继续出现新数字。",
  text: "找出每屏唯一一个不同的字。",
  sudoku: "填完 4×4 数独。每行、每列和每个 2×2 宫都使用 1–4，且各用一次。",
  guess: "猜出一组不重复的数字。位置和数字均正确记 1A，仅数字正确记 1B。",
  twentyfour: "四个整数各使用一次。点数字、运算符、另一个数字，最后使唯一剩下的结果等于 24。",
  memory: "先记住所有数字的位置。点击 1 后，依次找出隐藏的数字。",
  flash: "记下依次出现的数字并心算总和。",
  stroop: "判断显示文字的颜色与文字含义是否一致。",
  rotate: "选择将原图按指定角度旋转后的图形。",
  nback: "记住依次出现的数字，判断当前数字和往前第 N 个是否相同。",
  span: "看完依次出现的数字，再按指定顺序输入整串数字。数字可以重复，也可能以 0 开头。",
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
const quizGames = ["text", "flash", "stroop", "rotate", "span"];
const sequenceGames = ["flash", "span"];
const choiceLabels = ["A", "B", "C", "D"];
const prettyDate = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
const settingsKey = `xingce:mind-custom:${new URL("./", import.meta.url).pathname}`;

function modeLabel(game, mode, settings) {
  if (game === "schulte" || game === "memory") return `${mode}×${mode}`;
  if (game === "twentyfour") return mode === "challenge" ? "挑战模式" : "正常模式";
  if (game === "rolling") return settings ? `${settings.size}×${settings.size} · ${settings.seconds} 秒` : "4×4 · 30 秒";
  if (game === "stroop") return settings && settings.colors !== 5 ? `${settings.colors} 种颜色` : "难度 1";
  if (game === "nback") return `${mode}-back`;
  if (game === "span") return mode === "reverse" ? "倒序" : "正序";
  return "";
}

function customDetails(game, settings = {}) {
  const { amount, interval, length, digits, attempts, colors, angle, clues, countdown, size, chances, preview, columns, rows } = settings;
  const parts = {
    schulte: countdown === undefined ? [] : [`倒数 ${countdown} 秒`],
    rolling: [],
    text: columns === undefined ? [] : [`${columns}×${rows}`],
    sudoku: clues === undefined ? [] : [`${clues} 个提示`],
    guess: digits === undefined ? [] : [`${digits} 位`, attempts ? `限 ${attempts} 次` : "不限次数"],
    twentyfour: [],
    memory: size === undefined ? [] : [`${chances} 次机会`, preview ? `预览 ${preview} 秒` : "手动开始回忆"],
    flash: length === undefined ? [] : [`每题 ${length} 个数`],
    nback: [],
    span: digits === undefined ? [] : [`${digits} 位`],
    stroop: colors === 5 ? ["5 种颜色"] : [],
    rotate: angle === undefined ? [] : [angle ? `${angle}°` : "混合角度"],
  }[game] ?? [];
  if (interval) parts.push(`${interval / 1000} 秒/次`);
  if (amount) parts.push(`${amount} 题`);
  return parts.join(" · ");
}

function savedCustom() {
  try {
    const saved = JSON.parse(localStorage.getItem(settingsKey));
    if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved;
  } catch { /* Quick training and the form defaults remain available. */ }
  return {};
}

export function createMind({ view, escape, time, icon, panelSymbol, heading, emptyState, ruleNote, openModal, notify, render, savePreset }) {
  let active;
  let page;
  let tick;
  let advance;
  let modal;
  let entries = [];
  let hasLoaded = false;
  let loading;
  let filter = "";
  const custom = savedCustom();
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
    const state = active;
    if (state && !state.done) pausePlayback(state);
    modal = openModal("mind-dialog-label", name, `${text}<div class="action-row">${actions}</div>`);
    if (state && !state.done) modal.addEventListener("close", () => {
      if (active === state && !document.hidden) resumePlayback(state);
    }, { once: true });
  }

  function home() {
    const marks = ["target", "grid", "spark", "focus"];
    return `${heading("思维能力训练", "", "home")}
      <div class="mind-catalog">${mindGroups.map(([group, games], index) => `<section class="surface mind-group"><h2 class="panel-title">${panelSymbol(marks[index])}${group}</h2>
        <div class="mind-links">${Object.entries(games).map(([game, label]) =>
          `<a href="#mind/${game}"><span>${label}</span>${icon("arrow")}</a>`).join("")}</div></section>`).join("")}</div>
      <div class="action-row"><a class="secondary" href="#mind-history">${icon("book")}思维训练历史</a></div>`;
  }

  function customForm(game) {
    const fields = mindFields[game];
    const values = checkMindSettings(game, custom[game]).values ?? checkMindSettings(game).values;
    return `<details class="mind-custom practice-more"><summary>更多设置</summary>
      <form data-mind-custom novalidate>
        <div class="mind-config-fields">${Object.entries(fields).map(([name, field]) => `<label class="field"><span>${field.label}</span>
          ${field.options ? `<select name="${name}">${Object.entries(field.options).map(([key, label]) =>
            `<option value="${key}" ${String(values[name]) === key ? "selected" : ""}>${label}</option>`).join("")}</select>` :
            `<input type="number" name="${name}" min="${field.min}" max="${field.max}" step="${field.step}" inputmode="numeric" value="${values[name]}" required>`}
          </label>`).join("")}</div>
        <p class="form-error" role="alert"></p>
        <div class="action-row">${btn("custom-reset", "恢复默认")}${btn("save-preset", "保存预设")}
          <button class="primary" type="submit">开始自定义训练</button></div>
      </form></details>`;
  }

  function intro(game) {
    if (!Object.hasOwn(mindNames, game)) return home();
    const difficulty = game === "schulte" ? schulteLevels.map((label, i) => btn("launch", `${label} ${i + 3}×${i + 3}`, "secondary", `data-mode="${i + 3}"`)).join("") :
      game === "memory" ? ["入门", "进阶", "挑战"].map((label, i) => btn("launch", `${label} ${i + 3}×${i + 3}`, "secondary", `data-mode="${i + 3}"`)).join("") :
      game === "nback" ? nBackLevels.map(level => btn("launch", `${level}-back`, level === "1" ? "primary" : "secondary", `data-mode="${level}"`)).join("") :
      game === "span" ? btn("launch", "正序", "primary", 'data-mode="forward"') + btn("launch", "倒序", "secondary", 'data-mode="reverse"') :
      game === "stroop" ? btn("launch", "难度 1 · 开始", "primary", 'data-mode="standard"') :
      btn("launch", "马上开始", "primary", `data-mode="${game === "twentyfour" ? "normal" : "standard"}"`);
    return `${heading(mindNames[game], info[game], "thinking")}<section class="surface config-panel"><h2>${["schulte", "memory", "stroop", "nback"].includes(game) ? "选择难度" : "训练设置"}</h2>
      ${game === "guess" ? "<p>例如，答案 1234，猜 1234 得 4A0B；猜 4521 得 0A3B。</p>" : ""}
      ${game === "twentyfour" ? "<p>正常模式每张卡小于 10；挑战模式至少一张卡不小于 10。</p>" : ""}
      ${game === "nback" ? "<p>例如 2-back 出现 3、7、3，看到第三个数字时选「相同」。前 N 个数字只需记住。快捷模式有 18 次判断，每次 2.4 秒。</p>" : ""}
      <div class="action-row mind-launch">${difficulty}<a class="quiet" href="#mind-history">训练历史${icon("arrow")}</a></div>
      ${customForm(game)}${["nback", "span"].includes(game) ? "" : ruleNote(verification(game))}</section>`;
  }

  function nextQuiz(state) {
    state.feedback = undefined;
    const { settings } = state;
    const generators = {
      text: () => spotQuestion(undefined, settings.columns, settings.rows),
      flash: () => mentalQuestion(undefined, settings.length),
      span: () => spanQuestion(undefined, settings.digits, state.mode === "reverse"),
      stroop: () => stroopQuestion(undefined, settings.colors),
      rotate: () => rotationQuestion(undefined, settings.angle),
    };
    state.question = generators[state.game]();
    if (sequenceGames.includes(state.game)) {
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

  function start(game, mode, move = false, options) {
    const { values: settings } = checkMindSettings(game, options, mode);
    if (!settings) return;
    clearTimeout(advance);
    const now = performance.now();
    active = { game, mode: modeForSettings(game, settings), settings, customized: Boolean(options),
      at: Date.now(), start: now, progress: 0, score: 0, total: 0, mistakes: [], done: false, feedback: "" };
    const state = active;
    if (["schulte", "rolling", "memory"].includes(game)) {
      state.size = settings.size;
      state.board = tiles(state.size);
      state.next = 1;
      state.total = game === "rolling" ? 0 : state.board.length;
      state.chances = settings.chances;
      if (game === "schulte" && settings.countdown) {
        state.start = now + settings.countdown * 1000;
        state.countdown = settings.countdown;
      }
      state.initial = game === "memory";
      if (state.initial && settings.preview) state.previewUntil = now + settings.preview * 1000;
    }
    if (game === "guess") Object.assign(state, { secret: secretDigits(undefined, settings.digits), guess: "", guesses: [], total: 1 });
    if (game === "sudoku") {
      const { answer, givens } = sudoku(undefined, settings.clues);
      Object.assign(state, { solution: answer, givens, board: [...givens], total: 1 });
    }
    if (game === "twentyfour") {
      state.total = settings.amount;
      deal(state);
    }
    if (game === "nback") {
      state.total = settings.amount;
      state.back = { items: nBackSequence(settings.depth, undefined, settings.amount), index: 0, since: now, blank: false, answered: false, wrong: 0, missed: 0 };
    }
    if (quizGames.includes(game)) {
      state.total = settings.amount;
      state.streak = 0;
      nextQuiz(state);
    }
    if (move) location.hash = `mind-run/${game}`;
    else render(true);
  }

  function duration(state) {
    return state.done ? state.elapsed : Math.max(0, Math.round((state.pausedAt ?? performance.now()) - state.start));
  }

  function resultText(state) {
    if (state.game === "rolling") return `得分 ${state.score} · ${time(state.elapsed)}`;
    if (state.game === "guess") return `${state.passed ? "猜中" : "答案"} ${state.secret} · 猜了 ${state.guesses.length} 次 · ${time(state.elapsed)}`;
    return `${state.passed ? "挑战成功" : "训练结束"} · ${state.score}/${state.total} · ${time(state.elapsed)}`;
  }

  function bestLines(state) {
    if (state.game === "rolling") {
      const matches = entries.filter(item => item.game === "rolling" && (item.settings?.size ?? 4) === state.size &&
        (item.settings?.seconds ?? 30) === state.settings.seconds);
      return `<p class="mind-best muted">历史最高 ${matches.length ? Math.max(...matches.map(item => item.score)) : "—"}</p>`;
    }
    const best = bestTimes(entries, state.game, state.mode);
    return `<p class="mind-best muted">历史最佳 ${time(best.best)} · 今日最佳 ${time(best.today)}</p>`;
  }

  async function finish(passed) {
    const state = active;
    if (!state || state.done) return;
    state.elapsed = state.game === "rolling" ? state.settings.seconds * 1000 : duration(state);
    state.done = true;
    state.passed = passed;
    const entry = { id: crypto.randomUUID(), game: state.game, mode: state.mode, elapsed: state.elapsed,
      score: state.score, total: state.total, passed, at: Date.now(),
      ...(state.back ? { wrong: state.back.wrong, missed: state.back.missed } : {}),
      ...(state.customized ? { settings: state.settings } : {}) };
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
    else if (state.back) progress = state.done ? `${state.total} 次判断` :
      state.back.index < Number(state.mode) ? `记忆准备 ${state.back.index + 1}/${state.mode}` :
        `第 ${state.back.index - Number(state.mode) + 1}/${state.total} 次判断`;
    else if (state.game === "twentyfour" || quizGames.includes(state.game)) progress = `${state.progress}/${state.total}`;
    else if (state.game === "guess") progress = `已猜 ${state.guesses.length}${state.settings.attempts ? `/${state.settings.attempts}` : ""} 次`;
    else progress = "填入 1–4";
    return `<div class="question-meta mind-meta"><span>${progress}${state.game === "memory" ? ` · 剩余乱猜机会 ${state.chances}` : ""}</span>
      <span id="mind-clock">${state.game === "rolling" ? time(Math.max(0, state.settings.seconds * 1000 - duration(state))) : time(duration(state))}</span></div>`;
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
      ${numberPad({ id: "guess-number", label: `${state.settings.digits} 个不同数字`, value: state.guess,
        length: state.settings.digits, action: "guess-check", submit: "猜一次" })}
      <div class="action-row mind-guess-tools">${btn("restart", "重开一局")}${btn("guess-reveal", "任性看答案")}</div>`;
  }

  function twentyFourView(state) {
    const progress = state.total > 10 ? `<progress class="round-progress" aria-label="组内进度" value="${state.score}" max="${state.total}"></progress>` :
      `<ol class="mind-progress" aria-label="组内进度">${Array.from({ length: state.total }, (_, i) =>
        `<li class="${i < state.score ? "done" : ""}"><span class="sr-only">第 ${i + 1} 题${i < state.score ? "完成" : "未完成"}</span></li>`).join("")}</ol>`;
    return `${progress}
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
    if (sequenceGames.includes(state.game) && flashIndex(state) < q.numbers.length) {
      const index = flashIndex(state);
      return `${state.game === "span" ? `<p class="rotation-task">记住第 ${index + 1} / ${q.numbers.length} 位</p>` : ""}
        <div class="mind-countdown flash-number" aria-live="polite" data-step="${index}">${q.numbers[index]}</div>`;
    }
    if (state.game === "text") return `<div class="mind-grid spot-grid" style="--cells: ${state.settings.columns}">${q.cells.map((word, index) =>
      btn("quiz", word, `mind-cell ${state.feedback !== undefined && index === q.answer ? "mind-correct" : ""}`,
        `data-value="${index}" ${state.feedback !== undefined ? "disabled" : ""}`)).join("")}</div>`;
    if (sequenceGames.includes(state.game)) {
      const answered = state.feedback !== undefined;
      const span = state.game === "span";
      return numberPad({ id: "mental-number", label: span ? `按${state.mode === "reverse" ? "倒序" : "正序"}输入数字` : `${q.numbers.length} 个数字的总和`,
        value: state.flashAnswer, length: span ? state.settings.digits : 8,
        action: answered ? "quiz-next" : "flash-submit", submit: answered ? "继续" : "确认答案", locked: answered });
    }
    if (state.game === "stroop") return `<p class="word-problem">文字的颜色与含义是否一致？</p>
      <p class="stroop-symbol ink-${q.answer}" aria-label="文字 ${inkColors[q.word]}">${inkColors[q.word]}</p>
      <div class="answers">${btn("quiz", "一致", "answer", `data-value="yes" ${state.feedback !== undefined ? "disabled" : ""}`)}
      ${btn("quiz", "不一致", "answer", `data-value="no" ${state.feedback !== undefined ? "disabled" : ""}`)}</div>`;
    return `<p class="rotation-task">选择顺时针旋转 ${q.angle}° 后的图形</p><div class="rotation-original">${pattern(q.shape)}</div><div class="answers rotation-choices">${q.options.map((item, i) =>
      btn("quiz", `<span class="answer-key">${choiceLabels[i]}</span>${pattern(item)}`,
        `answer ${state.feedback !== undefined && item === q.answer ? "correct" : ""}`, `data-value="${i}" ${state.feedback !== undefined ? "disabled" : ""}`)).join("")}</div>`;
  }

  function backView(state) {
    const { items, index, blank, answered } = state.back;
    if (state.done) return `<dl class="nback-stats">
      <div><dt>答对</dt><dd>${state.score}</dd></div>
      <div><dt>误判</dt><dd>${state.back.wrong}</dd></div>
      <div><dt>漏答</dt><dd>${state.back.missed}</dd></div></dl>`;
    const item = items[index];
    const disabled = item.match === null || blank || answered ? "disabled" : "";
    return `<p class="nback-prompt">${item.match === null ? "先记住这个数字" : `与往前第 ${state.mode} 个数字相同吗？`}</p>
      <div class="nback-digit" data-step="${index}" aria-live="polite" aria-atomic="true">${blank ? "" : item.digit}</div>
      <div class="answers nback-buttons" role="group" aria-label="判断数字">
        ${btn("back-answer", "相同", "answer", `data-value="yes" ${disabled}`)}
        ${btn("back-answer", "不同", "answer", `data-value="no" ${disabled}`)}</div>
      <p class="nback-status muted" role="status">${answered ? "已作答" : ""}</p>`;
  }

  function run(game) {
    const s = active;
    if (!s || s.game !== game) return intro(game);
    const body = ["schulte", "rolling", "memory"].includes(game) ? numberedGrid(s) : game === "guess" ? guessView(s) :
      game === "sudoku" ? sudokuBoard(s) : game === "twentyfour" ? twentyFourView(s) : s.back ? backView(s) : quizView(s);
    const result = s.done ? `<div class="feedback ${s.passed ? "success" : ""}" role="status"><strong>${resultText(s)}</strong></div>
      <div class="action-row">${btn("again", "再练同类题", "primary")}${btn("save-preset", "保存预设")}<a class="secondary" href="#mind/${game}">返回关卡</a></div>` : "";
    const undo = s.pending ? `<div class="action-row">${btn("undo", "撤销作答", "secondary")}</div>` : "";
    const status = s.feedback && !s.done ? `<p class="mind-feedback" role="status">${escape(s.feedback)}</p>` : "";
    const tools = s.done ? "" : `<div class="action-row">${["schulte", "rolling", "memory"].includes(game) ? btn("restart", "重新训练") : ""}
      ${quizGames.includes(game) && s.feedback !== undefined && game !== "stroop" && !sequenceGames.includes(game) ? btn("quiz-next", "继续", "primary") : ""}
      ${game !== "guess" ? btn("end", "结束训练", "secondary", s.pending ? "disabled" : "") : ""}</div>`;
    return `<div class="training migrated-training mind-training${game === "guess" || sequenceGames.includes(game) ? " mind-number-training" : ""}${s.back ? " nback-training" : ""}"><header class="training-toolbar glass">
      <a class="tool-button" href="#mind/${game}">${icon("left")}返回</a>
      <div class="training-title"><h1 tabindex="-1">${mindNames[game]}</h1>${modeLabel(game, s.mode, s.settings) ? `<span>${modeLabel(game, s.mode, s.settings)}</span>` : ""}</div>
      ${btn("rules", "玩法", "tool-button focus-toggle", 'aria-haspopup="dialog"')}
      </header>
      <section class="surface drill">${scoreboard(s)}${body}${status}${undo}
      ${s.locked && !s.done && game === "twentyfour" ? `<div class="action-row compact-continue">${btn("next-24", "下一题", "primary")}</div>` : ""}
      ${result}${tools}${["schulte", "rolling"].includes(game) ? bestLines(s) : ""}</section></div>`;
  }

  function history() {
    const sorted = entries.filter(item => !filter || item.game === filter).sort((a, b) => b.at - a.at);
    return `${heading("思维训练历史", "", "thinking")}
      <div class="history-controls"><label class="field"><span>训练项目</span><select data-mind-filter><option value="">全部项目</option>
      ${Object.entries(mindNames).map(([id, name]) => `<option value="${id}" ${filter === id ? "selected" : ""}>${name}</option>`).join("")}</select></label></div>
      <section class="review-list">${sorted.length ? sorted.map(item => `<article class="surface history-row"><div><h2>${mindNames[item.game]}</h2>
        <p>${prettyDate.format(item.at)}${modeLabel(item.game, item.mode, item.settings) ? ` · ${modeLabel(item.game, item.mode, item.settings)}` : ""}</p>
        ${item.settings && customDetails(item.game, item.settings) ? `<p class="muted">${customDetails(item.game, item.settings)}</p>` : ""}
        ${item.game === "nback" ? `<p>答对 ${item.score} · 误判 ${item.wrong} · 漏答 ${item.missed}</p>` : ""}</div>
        <span class="history-score"><strong>${item.total ? `${item.score}/${item.total}` : `${item.score} 分`}</strong>${time(item.elapsed)}</span></article>`).join("") :
        hasLoaded ? emptyState("book", "暂无训练记录", filter ? "所选项目还没有训练成绩。" : "完成一次训练后，可以在这里查看成绩。",
          '<a class="secondary" href="#thinking">选择训练</a>') : '<p role="status" class="muted">正在读取训练记录…</p>'}</section>`;
  }

  function tileHit(index) {
    const s = active;
    if (s.done || s.countdown) return;
    if (s.game === "rolling" && duration(s) >= s.settings.seconds * 1000) return finish(true);
    if (s.game === "memory" && s.initial && s.previewUntil && s.pausedAt === undefined && performance.now() >= s.previewUntil) s.initial = false;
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
    if (s.done) return;
    if (!validGuess(s.guess, s.settings.digits)) {
      s.feedback = `请输入 ${s.settings.digits} 个互不重复的数字。`;
      render();
      view.querySelector("#guess-number")?.focus({ preventScroll: true });
      return;
    }
    const { a, b } = compareGuess(s.secret, s.guess);
    s.guesses.push({ guess: s.guess, a, b });
    s.guess = "";
    if (a === s.settings.digits) {
      s.score = 1;
      return finish(true);
    }
    if (s.settings.attempts && s.guesses.length >= s.settings.attempts) return finish(false);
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
    if (s.done || s.feedback !== undefined || sequenceGames.includes(s.game) && flashIndex(s) < s.question.numbers.length) return;
    const q = s.question;
    let correct;
    if (s.game === "text") correct = Number(value) === q.answer;
    else if (s.game === "flash") correct = Number(value) === q.answer;
    else if (s.game === "span") correct = value === q.answer;
    else if (s.game === "stroop") correct = (value === "yes") === (q.answer === q.word);
    else correct = q.options[Number(value)] === q.answer;
    if (s.game === "stroop") {
      s.pending = true;
      s.feedback = "作答待确认";
      render();
      view.querySelector('[data-mind="undo"]')?.focus({ preventScroll: true });
      advance = setTimeout(() => {
        if (active !== s || s.done) return;
        s.pending = false;
        commitQuiz(s, correct);
        render();
        advance = setTimeout(() => { if (active === s && !s.done) quizNext(); }, 650);
      }, 1500);
      return;
    }
    commitQuiz(s, correct);
    render();
  }

  function commitQuiz(s, correct) {
    const q = s.question;
    s.progress++;
    s.score += Number(correct);
    s.streak = correct ? s.streak + 1 : 0;
    s.feedback = correct ? "回答正确" : sequenceGames.includes(s.game) ? `回答错误，正确答案 ${q.answer}` : "回答错误";

  }

  function quizNext() {
    if (active.progress === active.total) return finish(true);
    nextQuiz(active);
    render(true);
  }

  const flashIndex = state => Math.min(state.question.numbers.length,
    Math.floor(((state.pausedAt ?? performance.now()) - state.flashAt) / state.settings.interval));

  function pausePlayback(state) {
    if (state.back || state.previewUntil && state.initial || sequenceGames.includes(state.game)) state.pausedAt ??= performance.now();
  }

  function resumePlayback(state) {
    if (state.pausedAt === undefined) return;
    const paused = performance.now() - state.pausedAt;
    if (state.back) state.back.since += paused;
    if (state.previewUntil) state.previewUntil += paused;
    if (state.flashAt !== undefined) state.flashAt += paused;
    state.start += paused;
    state.pausedAt = undefined;
  }

  function answerBack(value) {
    const state = active;
    if (!state?.back || state.done) return;
    const back = state.back;
    const match = back.items[back.index].match;
    if (match === null || back.answered || state.pausedAt !== undefined ||
        performance.now() - back.since >= state.settings.interval) return;
    back.answered = true;
    if ((value === "yes") === match) state.score++;
    else back.wrong++;
    render();
  }

  function advanceBack(state) {
    const back = state.back;
    if (state.pausedAt !== undefined) return;
    const now = performance.now();
    const elapsed = now - back.since;
    if (!back.blank && elapsed >= state.settings.interval) {
      if (back.items[back.index].match !== null && !back.answered) back.missed++;
      back.blank = true;
      if (back.index + 1 === back.items.length) return finish(state.score === state.total);
      render();
    } else if (back.blank && elapsed >= state.settings.interval + nBackGap) {
      back.index++;
      back.since = now;
      back.blank = back.answered = false;
      render();
    }
  }

  function updateTime() {
    const s = active;
    if (!s || s.done) return;
    if (s.countdown) {
      const left = Math.max(0, Math.ceil((s.start - performance.now()) / 1000));
      if (left !== s.countdown) { s.countdown = left; render(); }
    }
    if (s.game === "rolling" && duration(s) >= s.settings.seconds * 1000) return finish(true);
    if (s.back) advanceBack(s);
    if (s.initial && s.previewUntil && s.pausedAt === undefined && performance.now() >= s.previewUntil) {
      s.initial = false;
      render();
    }
    if (sequenceGames.includes(s.game) && s.feedback === undefined && s.visibleFlash !== flashIndex(s)) {
      s.visibleFlash = flashIndex(s);
      render();
    }
    const clock = view.querySelector("#mind-clock");
    if (clock) clock.textContent = time(s.game === "rolling" ? s.settings.seconds * 1000 - duration(s) : duration(s));
  }

  document.addEventListener("visibilitychange", () => {
    if (page !== "mind-run" || !active || active.done) return;
    if (document.hidden) pausePlayback(active);
    else if (!view.querySelector("dialog[open]")) resumePlayback(active);
  });

  view.addEventListener("input", event => {
    if (page !== "mind-run") return;
    if (event.target.id === "guess-number") {
      active.guess = event.target.value.replace(/\D/g, "").slice(0, active.settings.digits);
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

  view.addEventListener("submit", event => {
    const form = event.target.closest("[data-mind-custom]");
    if (!form || page !== "mind") return;
    event.preventDefault();
    const game = location.hash.split("/")[1];
    const { values, error, key } = checkMindSettings(game, Object.fromEntries(new FormData(form)));
    form.querySelector(".form-error").textContent = error ?? "";
    if (error) {
      form.elements[key]?.focus();
      return;
    }
    custom[game] = values;
    try { localStorage.setItem(settingsKey, JSON.stringify(custom)); }
    catch { /* The current practice still runs with the selected values. */ }
    start(game, modeForSettings(game, values), true, values);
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
    if (active.back && !event.repeat && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
      event.preventDefault();
      answerBack(event.key === "ArrowLeft" ? "yes" : "no");
    }
  });

  view.addEventListener("click", event => {
    const button = event.target.closest("[data-mind]");
    if (!button) return;
    const { mind: action, mode, value, index } = button.dataset;
    const game = location.hash.split("/")[1];
    const s = active;
    switch (action) {
      case "launch": start(game, mode, true); break;
      case "save-preset": {
        const form = button.closest("[data-mind-custom]");
        const { values, error, key } = checkMindSettings(game, form ? Object.fromEntries(new FormData(form)) : s?.settings);
        if (error) {
          form.querySelector(".form-error").textContent = error;
          form.elements[key]?.focus();
          break;
        }
        if (form) form.querySelector(".form-error").textContent = "";
        const label = modeLabel(game, modeForSettings(game, values), values);
        savePreset([mindNames[game], label, customDetails(game, values)].filter(Boolean).join(" · "),
          { mode: "mind", game, options: values });
        break;
      }
      case "undo":
        if (s?.pending) {
          clearTimeout(advance);
          s.pending = false;
          s.feedback = undefined;
          render();
          view.querySelector('[data-mind="quiz"]')?.focus({ preventScroll: true });
        }
        break;
      case "again": modal?.close(); start(s.game, s.mode, false, s.customized ? s.settings : undefined); break;
      case "custom-reset": {
        const form = button.closest("[data-mind-custom]");
        for (const [key, value] of Object.entries(checkMindSettings(game).values)) form.elements[key].value = value;
        form.querySelector(".form-error").textContent = "";
        break;
      }
      case "restart":
        show("重新开始？", "<p>将放弃当前进度。</p>", btn("again", "重新开始", "primary") + btn("close", "取消"));
        break;
      case "end":
        show("结束本次训练？", "<p>当前进度不会记入历史。</p>", `<a class="primary" href="#mind/${game}">结束训练</a>` + btn("close", "继续训练"));
        break;
      case "close": modal?.close(); break;
      case "rules": show("训练说明", `<p>${info[game]}</p>${game === "nback" ? `<p>前 N 个数字不计分，每个数字出现后有 ${s.settings.interval / 1000} 秒作答。键盘左箭头选相同，右箭头选不同。</p>` :
        game === "span" ? "" : ruleNote(verification(game))}`, btn("close", "我知道了")); break;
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
      case "switch-mode":
        modal?.close();
        if (mode !== s.mode) start(s.game, mode, false, s.customized ? { ...s.settings, mode } : undefined);
        break;
      case "quiz": quizAnswer(value); break;
      case "back-answer": answerBack(value); break;
      case "flash-submit": {
        const input = view.querySelector("#mental-number");
        const answer = input?.value.trim() ?? "";
        if (s.game === "span" ? !/^\d+$/.test(answer) || answer.length !== s.settings.digits : !/^-?\d+$/.test(answer)) {
          notify(s.game === "span" ? `请输入 ${s.settings.digits} 位数字。` : "请输入整数。");
          break;
        }
        quizAnswer(answer); break;
      }
      case "quiz-next": quizNext(); break;
    }
  });

  return {
    startPreset({ game, options }) {
      if (Object.hasOwn(mindNames, game) && checkMindSettings(game, options).values) start(game, undefined, true, options);
      else notify("无法打开这个练习预设。");
    },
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
