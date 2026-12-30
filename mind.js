import { compareRotation, decompositionReplay, mixRotationModes, piecePlacement, rotationMixedSeconds, turnPiece } from "./rotation-levels.js";
import { flashLevelQuestion, mindLevel, mindLevels, rotationLevelQuestion, stroopLevelQuestion } from "./mind-levels.js";
import { bestTimes, deleteActivities, readActivities, storeActivities } from "./activities.js";
import { formatFormula, formatMathText } from "./math-notation.js";
import { checkMindSettings, mindFields, modeForSettings, standardMode } from "./mind-settings.js";
import { openDraftSlot } from "./draft-storage.js";
import { mindCheckpoint, mindReviewLimit, restoreMindCheckpoint } from "./mind-session.js";
import { combine, compareGuess, fraction, inkColors, memoryHit, mentalQuestion, mindGroups, mindNames, operations,
  puzzle24, rollingHit, rotationQuestion, schulteLevels, secretDigits, spotQuestion, stroopQuestion, sudoku, tiles,
  nBackGap, nBackLevels, nBackSequence, spanQuestion, validGuess, writeFraction } from "./mind-model.js";

export const mindPages = ["thinking", "mind", "mind-run", "mind-history"];
const info = {
  schulte: "在方格中依次点出数字。倒数结束后开始计时。",
  rolling: "限时依次点击数字。点对加 1 分，该格加上格子总数，继续出现新数字。",
  text: "找出每屏唯一一个不同的字。",
  sudoku: "填完棋盘，让每行、每列和每个宫内的数字各出现一次。",
  guess: "猜出一组不重复的数字。位置和数字均正确记 1A，仅数字正确记 1B。",
  twentyfour: "四个整数各使用一次。点数字、运算符、另一个数字，最后使唯一剩下的结果等于 24。",
  memory: "先记住所有数字的位置。点击 1 后，依次找出隐藏的数字。",
  flash: "依次看完 10 屏数字，选出所有数字的总和。",
  stroop: "按题目要求判断文字的墨色、含义或它们之间的关系。",
  rotate: "观察图形，判断旋转后能否重合，或找出匹配的图形。",
  nback: "记住依次出现的数字，判断当前数字和往前第 N 个是否相同。",
  span: "看完依次出现的数字，再按指定顺序输入整串数字。数字可以重复，也可能以 0 开头。",
};
const btn = (action, label, cls = "secondary", attrs = "") =>
  `<button class="${cls}" type="button" data-mind="${action}" ${attrs}>${label}</button>`;
const quizGames = ["text", "flash", "stroop", "rotate", "span"];
const sequenceGames = ["flash", "span"];
const choiceLabels = ["A", "B", "C", "D"];
const rotationAnswerIndex = question => Array.isArray(question.answer) ?
  question.options.findIndex(option => option.join("") === question.answer.join("")) : question.answer;
const prettyDate = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
const settingsKey = `xingce:mind-custom:${new URL("./", import.meta.url).pathname}`;

function modeLabel(game, mode, settings) {
  const level = !settings || game !== "stroop" || settings.colors === 5 ? mindLevel(game, mode) : undefined;
  if (level) return game === "memory" ? `${level.label} · ${level.size}×${level.size}` : level.label;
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

export function createMind({ view, escape, time, icon, panelSymbol, heading, emptyState, openModal, notify, render: renderView, savePreset, activityHistoryChanged }) {
  let active;
  let page;
  let tick;
  let advance;
  let lastCheckpoint = 0;
  let modal;
  let entries = [];
  let hasLoaded = false;
  let loading;
  let filter = "";
  let managingHistory = false;
  const selectedHistory = new Set();
  const custom = savedCustom();
  const slots = new Map();
  const checkpointIds = new Map();

  function slot(game) {
    if (!slots.has(game)) {
      const storage = openDraftSlot(`${settingsKey}:draft:${game}`, () => notify("本次思维训练暂只能在当前窗口续练。"));
      storage.read();
      slots.set(game, storage);
    }
    return slots.get(game);
  }

  function savedRun(game) {
    const storage = slot(game);
    const state = restoreMindCheckpoint(storage.read(), game, performance.now());
    if (state?.done && entries.some(entry => entry.id === state.resultEntry?.id)) {
      storage.write(null);
      checkpointIds.delete(game);
      return undefined;
    }
    return state;
  }

  function checkpoint() {
    if (active && active.resultSave !== "saved") {
      lastCheckpoint = performance.now();
      slot(active.game).write(mindCheckpoint(active, lastCheckpoint));
      checkpointIds.set(active.game, active.id);
    }
  }

  function render(moveFocus = false) {
    checkpoint();
    renderView(moveFocus);
  }

  function resumeLink(state) {
    if (!state) return "";
    const detail = modeLabel(state.game, state.mode, state.settings);
    return `<a class="secondary" href="#mind-run/${state.game}">${state.done ? "查看待保存成绩" : "继续"} ${mindNames[state.game]}${detail ? ` · ${detail}` : ""}${icon("arrow")}</a>`;
  }

  function newestSavedRun() {
    return Object.keys(mindNames).map(savedRun).filter(Boolean).sort((a, b) => b.savedAt - a.savedAt)[0];
  }

  async function refresh(update = true) {
    if (loading) await loading;
    loading = readActivities();
    try {
      entries = await loading;
      hasLoaded = true;
      const available = new Set(entries.map(item => item.id));
      for (const id of selectedHistory) if (!available.has(id)) selectedHistory.delete(id);
      if (update && page === "mind-history" && !view.querySelector("dialog[open]")) render();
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
    const resume = newestSavedRun();
    return `${heading("思维能力训练", "", "home")}${resume ? `<div class="action-row mind-resume">${resumeLink(resume)}</div>` : ""}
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
    const resume = resumeLink(savedRun(game));
    const levels = mindLevels[game];
    const levelCards = (items) => `<div class="mind-levels">${items.map(([mode, level]) =>
      btn("launch", `<strong>${level.label}</strong>${level.detail ? `<small>${level.detail}</small>` : ""}`,
        "secondary mind-level", `data-mode="${mode}"`)).join("")}</div>`;
    const choices = levels ? Object.entries(levels) : [];
    const levelMenu = game === "sudoku" ? `<form data-sudoku-start>
      <fieldset class="mind-levels"><legend class="sr-only">数独难度</legend>${choices.map(([mode, { label }]) =>
        `<label class="secondary mind-level"><input type="radio" name="level" value="${mode}" ${mode === "level2" ? "checked" : ""}> ${label}</label>`).join("")}</fieldset>
      <div class="action-row"><button class="primary" type="submit">马上开始</button></div></form>` :
      game === "flash" ? ["基础难度", "进阶难度", "挑战难度"].map((group, index) =>
        `<h3 class="mind-level-heading">${group}</h3>${levelCards(choices.slice(index * 3, index * 3 + 3))}`).join("") :
      levels ? levelCards(choices) : "";
    const difficulty = levelMenu ? "" : game === "schulte" ? schulteLevels.map((label, i) => btn("launch", `${label} ${i + 3}×${i + 3}`, "secondary", `data-mode="${i + 3}"`)).join("") :
      game === "nback" ? nBackLevels.map(level => btn("launch", `${level}-back`, level === "1" ? "primary" : "secondary", `data-mode="${level}"`)).join("") :
      game === "span" ? btn("launch", "正序", "primary", 'data-mode="forward"') + btn("launch", "倒序", "secondary", 'data-mode="reverse"') :
      btn("launch", "马上开始", "primary", `data-mode="${game === "twentyfour" ? "normal" : "standard"}"`);
    return `${heading(mindNames[game], info[game], "thinking")}${resume ? `<div class="action-row mind-resume">${resume}</div>` : ""}<section class="surface config-panel"><h2>${(levels || ["schulte", "nback"].includes(game)) ? "选择难度" : "训练设置"}</h2>
      ${game === "guess" ? "<p>例如，答案 1234，猜 1234 得 4A0B；猜 4521 得 0A3B。</p>" : ""}
      ${game === "twentyfour" ? "<p>正常模式每张卡小于 10；挑战模式至少一张卡不小于 10。</p>" : ""}
      ${game === "nback" ? "<p>例如 2-back 出现 3、7、3，看到第三个数字时选「相同」。前 N 个数字只需记住。快捷模式有 18 次判断，每次 2.4 秒。</p>" : ""}
      ${levelMenu}${game === "rotate" ? '<p class="muted">限时混合 · 120 秒 / 8 题</p>' : ""}<div class="action-row mind-launch">${difficulty}<a class="quiet" href="#mind-history">训练历史${icon("arrow")}</a></div>
      ${customForm(game)}</section>`;
  }

  function nextQuiz(state) {
    state.feedback = undefined;
    state.reviewAt = duration(state);
    const { settings } = state;
    const generators = {
      text: () => spotQuestion(undefined, settings.columns, settings.rows),
      flash: () => state.level ? flashLevelQuestion(state.mode) : mentalQuestion(undefined, settings.length),
      span: () => spanQuestion(undefined, settings.digits, state.mode === "reverse"),
      stroop: () => state.level && state.mode !== "standard" ? stroopLevelQuestion(state.mode) : stroopQuestion(undefined, settings.colors),
      rotate: () => state.mixed ? mixedQuestion(state, state.progress) : state.level ?
        rotationLevelQuestion(state.mode) : rotationQuestion(undefined, settings.angle),
    };
    state.question = generators[state.game]();
    if (state.game === "rotate") {
      state.match = state.question.matching ? { selected: undefined, matched: new Set(), wrong: [], message: "", tries: 0 } : undefined;
      state.puzzlePlacement = state.question.puzzle ? { selected: undefined, shapes: state.question.pieces.map(piece => piece.shape), placed: [] } : undefined;
      state.replay = undefined;
      state.rotationNotice = "";
      if (state.mixed) state.mixed.questionStart = Date.now();
    }
    if (state.question.pairs) {
      state.pairSelected = [];
      state.pairMatched = new Set();
      state.pairMisses = 0;
      state.pairPreview = state.question.memory;
    }
    if (sequenceGames.includes(state.game)) {
      state.flashStep = 0;
      state.flashAt = performance.now();
      state.flashAnswer = "";
    }
  }

  function mixedQuestion(state, index) {
    const { mixed } = state;
    mixed.questions ??= [];
    return mixed.questions[index] ??= rotationLevelQuestion(mixed.modes[index], undefined, true);
  }

  function deal(state) {
    state.puzzle = puzzle24(state.mode, { previous: state.puzzle?.key });
    state.reviewAt = duration(state);
    resetCards(state);
  }

  function resetCards(state) {
    state.cards = state.puzzle.values.map(value => fraction(value));
    state.cardWork = state.puzzle.values.map(String);
    state.selected = undefined;
    state.op = undefined;
    state.feedback = "";
    state.locked = false;
  }

  function start(game, mode, move = false, options) {
    const level = options ? undefined : mindLevel(game, mode);
    const { values: settings } = checkMindSettings(game, options, level ? standardMode(game) : mode);
    if (!settings) return;
    clearTimeout(advance);
    const now = performance.now();
    active = { id: crypto.randomUUID(), game, mode: level ? mode : modeForSettings(game, settings), level, settings, customized: Boolean(options),
      review: [], reviewAt: 0,
      at: Date.now(), start: now, progress: 0, score: 0, total: 0, mistakes: [], done: false, feedback: "" };
    const state = active;
    if (["schulte", "rolling", "memory"].includes(game)) {
      state.size = level?.size ?? settings.size;
      state.board = tiles(state.size);
      state.next = 1;
      state.total = game === "rolling" ? 0 : state.board.length;
      state.chances = settings.chances;
      if (game === "schulte" && settings.countdown) {
        state.start = now + settings.countdown * 1000;
        state.countdown = settings.countdown;
      }
      state.initial = game === "memory";
      const preview = level?.preview ?? settings.preview;
      if (state.initial && preview) state.previewUntil = now + preview * 1000;
    }
    if (game === "guess") Object.assign(state, { secret: secretDigits(undefined, settings.digits), guess: "", guesses: [], total: 1 });
    if (game === "sudoku") {
      const size = level ? 9 : 4;
      const { answer, givens } = sudoku(undefined, level?.clues ?? settings.clues, size);
      Object.assign(state, { size, solution: answer, givens, board: [...givens], total: 1,
        selected: level ? givens.indexOf(0) : undefined });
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
      if (game === "rotate" && mode === "level9" && level) {
        const modes = mixRotationModes();
        state.total = modes.length;
        const questions = modes.map(mode => rotationLevelQuestion(mode, undefined, true));
        state.mixed = { modes, questions, deadline: Date.now() + rotationMixedSeconds * 1000, review: [], filter: "all", sort: "order" };
      }
      if (game === "rotate" && mode === "level7" && level) state.total = 3;
      state.streak = 0;
      nextQuiz(state);
      if (game === "flash" && level) state.total = 1;
      if (state.question.pairs) state.total = 3;
      if (state.match && !state.mixed) state.total = state.question.cards.length / 2;
    }
    if (move) { checkpoint(); location.hash = `mind-run/${game}`; }
    else render(true);
  }

  function duration(state) {
    return state.done ? state.elapsed : Math.max(0, Math.round((state.pausedAt ?? performance.now()) - state.start));
  }

  function recordReview(state, prompt, answer, expected, outcome, figures = {}, elapsed) {
    const now = duration(state);
    if (state.review.length < mindReviewLimit) state.review.push({
      prompt: String(prompt).slice(0, 512), answer: String(answer).slice(0, 512), expected: String(expected).slice(0, 512),
      elapsed: Math.max(0, Math.round(elapsed ?? now - state.reviewAt)), outcome, ...figures,
    });
    state.reviewAt = now;
  }

  function reviewAnswer(s, value, correct, elapsed, q = s.question) {
    const outcome = value === undefined ? "skipped" : correct ? "right" : "wrong";
    const binary = (value, yes, no) => value === "yes" || value === true ? yes : no;
    const cell = (cells, index) => `第 ${Number(index) + 1} 格${cells[index] ? `（${typeof cells[index] === "string" ? cells[index] : inkColors[cells[index].ink]}）` : ""}`;
    let prompt, answer, expected, figures;
    if (s.game === "text") {
      prompt = "找出不同的字"; answer = cell(q.cells, value); expected = cell(q.cells, q.answer);
    } else if (sequenceGames.includes(s.game)) {
      const digits = q.numbers.map(frame => Array.isArray(frame) ? frame.join("、") : frame).join(" / ");
      prompt = `${s.game === "flash" ? "求总和" : s.mode === "reverse" ? "倒序复述" : "正序复述"} · ${digits}`;
      answer = value; expected = q.answer;
    } else if (s.game === "stroop") {
      const words = q.cells?.map(item => `${item.framed ? "带框" : ""}${inkColors[item.ink]}色「${inkColors[item.word]}」`).join("、");
      prompt = q.prompt ? `${q.prompt} ${words}` :
        `颜色与含义是否一致？${inkColors[q.answer]}色「${inkColors[q.word]}」`;
      if (s.mode === "standard") {
        answer = binary(value, "一致", "不一致"); expected = binary(q.answer === q.word, "一致", "不一致");
      } else if (q.grid) {
        answer = cell(q.cells, value); expected = cell(q.cells, q.answer);
      } else if (q.options) {
        answer = inkColors[value]; expected = inkColors[q.answer];
      } else {
        answer = binary(value, "相同", "不同"); expected = binary(q.answer, "相同", "不同");
      }
    } else if (q.other) {
      prompt = "两个图形能否通过旋转重合？";
      answer = binary(value, "可以", "不可以"); expected = binary(q.answer, "可以", "不可以");
      figures = { questionFigures: [q.shape, q.other] };
    } else if (q.matching) {
      prompt = "找出所有可以旋转重合的图形对";
      const selections = q === s.question ? s.match?.selections : undefined;
      answer = selections?.length ? selections.join("、") : undefined;
      figures = { choices: q.cards.map(({ shape }, index) => ({ label: `第 ${index + 1} 张`, figure: shape })) };
      expected = q.cards.flatMap((card, index, cards) =>
        cards.findIndex(item => item.pair === card.pair) === index ?
          [`${index + 1} ↔ ${cards.findIndex((item, i) => i !== index && item.pair === card.pair) + 1}`] : []).join("、");
    } else {
      const selected = q.options?.[Number(value)];
      const correctIndex = rotationAnswerIndex(q);
      const describe = (index, option) => typeof option === "string" ? `${choiceLabels[index]} · ${option}` : choiceLabels[index];
      prompt = q.prompt ?? (q.mirror ? "如何使图形重合？" : q.decomposition ? "找出不属于大图的区块" :
        q.turns ? `依次旋转 ${q.turns.join("° → ")}°` : `顺时针旋转 ${q.angle}°`);
      answer = describe(Number(value), selected); expected = describe(correctIndex, q.options?.[correctIndex]);
      figures = {
        ...(q.shape ? { questionFigures: q.target ? [q.shape, q.target] : [q.shape] } : {}),
        ...(q.cube ? { cubeTiles: q.tiles } : {}),
        ...(q.options ? { choices: q.options.map((option, index) => ({
          label: describe(index, option), ...(Array.isArray(option) ? { figure: option } : {}),
        })) } : {}),
        ...(Array.isArray(selected) ? { answerFigures: [selected] } : {}),
        ...(Array.isArray(q.answer) ? { expectedFigures: [q.answer] } : {}),
      };
    }
    recordReview(s, prompt, value === undefined && !q.matching ? "未作答" : answer ?? "未作答", expected, outcome, figures, elapsed);
  }

  function recordSudoku(state, outcome) {
    const grid = cells => Array.from({ length: state.size }, (_, row) =>
      cells.slice(row * state.size, (row + 1) * state.size).map(cell => cell || "·").join(" ")).join("\n");
    recordReview(state, `${state.size}×${state.size} 数独`, grid(state.board), grid(state.solution), outcome);
  }

  function resultText(state) {
    if (state.mixed) return `${state.mixed.expired ? "时间到" : "练习完成"} · 答对 ${state.score}/${state.total} · ${time(state.elapsed)}`;
    if (state.match) return `配齐 ${state.score} 组 · 尝试 ${state.progress} 次 · ${time(state.elapsed)}`;
    if (state.revealed) return `已查看答案 · ${time(state.elapsed)}`;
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

  function finish(passed) {
    const state = active;
    if (!state || state.done) return;
    state.elapsed = state.game === "rolling" ? state.settings.seconds * 1000 : state.mixed?.expired ? rotationMixedSeconds * 1000 : duration(state);
    state.done = true;
    state.passed = passed;
    state.resultEntry = { id: state.id, game: state.game, mode: state.mode, elapsed: state.elapsed,
      score: state.score, total: state.total, passed, at: Date.now(),
      review: state.review,
      ...(state.mixed ? { rotationReview: state.mixed.review } : {}),
      ...(state.back ? { wrong: state.back.wrong, missed: state.back.missed } : {}),
      ...(state.customized ? { settings: state.settings } : {}) };
    return saveResult(state);
  }

  async function saveResult(state) {
    if (state.resultSave === "saving" || state.resultSave === "saved") return;
    state.resultSave = "saving";
    render();
    const entry = state.resultEntry;
    try {
      await storeActivities([entry]);
      state.resultSave = "saved";
      if (checkpointIds.get(state.game) === state.id) {
        slot(state.game).write(null);
        checkpointIds.delete(state.game);
      }
      if (!entries.some(item => item.id === entry.id)) entries = [...entries, entry];
      activityHistoryChanged();
    } catch {
      state.resultSave = "failed";
    }
    if (active !== state || page !== "mind-run") return;
    render();
    if (state.resultSave === "saved" && ["schulte", "rolling"].includes(state.game)) {
      show("训练完成", `<p>${state.game === "schulte" ? `本次用时 ${time(state.elapsed)}` : resultText(state)}</p>${bestLines(state)}`,
        btn("again", state.game === "rolling" ? "重新开始" : "再次训练", "primary") +
        `<a class="secondary" href="#mind/${state.game}">完成训练</a>`);
    }
  }

  function scoreboard(state) {
    let progress;
    if (state.game === "rolling") progress = `得分 ${state.score} · 下一个 ${state.next}`;
    else if (["schulte", "memory"].includes(state.game)) progress = `${state.score}/${state.total} · 下一个 ${state.done ? "—" : state.next}`;
    else if (state.mixed) progress = `${Math.min(state.progress + Number(state.feedback === undefined && !state.done), state.total)}/${state.total} · 答对 ${state.score}`;
    else if (state.match) progress = `得分 ${state.score}/${state.progress}`;
    else if (state.game === "stroop") progress = `正确 ${state.score}/${state.progress} · 连续正确 ${state.streak}`;
    else if (state.back) progress = state.done ? `${state.total} 次判断` :
      state.back.index < Number(state.mode) ? `记忆准备 ${state.back.index + 1}/${state.mode}` :
        `第 ${state.back.index - Number(state.mode) + 1}/${state.total} 次判断`;
    else if (state.game === "twentyfour" || quizGames.includes(state.game)) progress = `${state.progress}/${state.total}`;
    else if (state.game === "guess") progress = `已猜 ${state.guesses.length}${state.settings.attempts ? `/${state.settings.attempts}` : ""} 次`;
    else progress = `填入 1–${state.size}`;
    return `<div class="question-meta mind-meta"><span>${progress}${state.game === "memory" ? ` · 剩余乱猜机会 ${state.chances}` : ""}</span>
      <span id="mind-clock">${state.game === "rolling" ? time(Math.max(0, state.settings.seconds * 1000 - duration(state))) : state.mixed ? time(Math.max(0, state.done ? rotationMixedSeconds * 1000 - state.elapsed : state.mixed.deadline - Date.now())) : time(duration(state))}</span></div>`;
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
    const size = state.size;
    const box = Math.sqrt(size);
    return `<div class="mind-grid sudoku-grid ${size === 9 ? "sudoku-nine" : ""}" style="--cells: ${size}">${state.board.map((value, i) => {
      const row = Math.floor(i / size);
      const column = i % size;
      return btn("sudoku-cell", value || "·", `mind-cell ${state.givens[i] ? "given" : ""} ${i === state.selected ? "selected" : ""}
        ${state.mistakes.includes(i) ? "mind-incorrect" : ""} ${(column + 1) % box === 0 && column < size - 1 ? "box-end-col" : ""}
        ${(row + 1) % box === 0 && row < size - 1 ? "box-end-row" : ""}`,
        `data-index="${i}" aria-label="第 ${row + 1} 行第 ${column + 1} 列：${value || "空"}" aria-pressed="${i === state.selected}" ${state.givens[i] || state.done ? "disabled" : ""}`);
    }).join("")}</div>
      ${!state.done ? `<div class="mind-keys sudoku-keys">${[...Array.from({ length: size }, (_, i) => i + 1), 0].map(value =>
        btn("sudoku-value", value || "清空", "secondary", `data-value="${value}" ${state.selected === undefined ? "disabled" : ""}`)).join("")}</div>
        <div class="action-row sudoku-tools">${btn("sudoku-reveal", "查看答案")}${btn("sudoku-reset", "重置本局")}
        ${btn("restart", "换一组")}${btn("sudoku-check", "完成", "primary")}</div>` : ""}`;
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

  function pattern(cells, divided = false, overlay) {
    const size = Math.sqrt(cells.length);
    const marks = ["空", "实"];
    const description = Array.from({ length: size }, (_, row) =>
      cells.slice(row * size, (row + 1) * size).map(value => marks[value]).join("")).join("，");
    return `<span class="rotation-pattern${divided ? " divided-pattern" : ""}" style="--pattern-size:${size}" role="img" aria-label="${description}">${cells.map((value, index) =>
      `<i class="${value ? "filled" : ""}${overlay && overlay[index] !== value ? ` replay-difference${value ? " target-only" : " source-only"}` : ""}" aria-hidden="true"></i>`).join("")}</span>`;
  }

  function quizChoices(state, options) {
    return `<div class="answers">${options.map(([value, label]) =>
      btn("quiz", label, "answer", `data-value="${value}" ${state.feedback !== undefined ? "disabled" : ""}`)).join("")}</div>`;
  }

  function inkCell({ ink, word, framed }) {
    return `<span class="ink-${ink}${framed ? " ink-framed" : ""}">${inkColors[word]}</span>`;
  }

  function stroopLevelView(s) {
    const q = s.question;
    const title = `<p class="word-problem">${q.prompt}</p>`;
    if (q.pairs) return title + `<div class="mind-pair-grid">${q.cells.map((cell, index) => {
      const matched = s.pairMatched.has(index);
      const selected = s.pairSelected.includes(index);
      const visible = !q.memory || s.pairPreview || selected || matched;
      return btn("stroop-pair", visible ? inkCell(cell) : "?", `secondary mind-pair${matched ? " paired" : ""}${selected ? " selected" : ""}`,
        `data-index="${index}" aria-label="第 ${index + 1} 格${visible && !matched ? `，文字 ${inkColors[cell.word]}` : ""}${matched ? "，已配对" : ""}"
        ${matched || s.pairPreview || s.pairSelected.length === 2 || s.feedback !== undefined ? "disabled" : ""}`);
    }).join("")}</div>${s.pairPreview ? `<div class="action-row">${btn("hide-pairs", "开始匹配", "primary")}</div>` :
      s.feedback !== undefined ? `<div class="action-row">${btn("quiz-next", "继续", "primary")}</div>` : ""}`;
    if (q.grid) return title + `<div class="mind-pair-grid">${q.cells.map((cell, index) =>
      btn("quiz", inkCell(cell), "secondary mind-pair", `data-value="${index}" ${s.feedback !== undefined ? "disabled" : ""}`)).join("")}</div>`;
    return title + `<div class="stroop-cells">${q.cells.map(inkCell).join("")}</div>` +
      quizChoices(s, q.options?.map(color => [color, inkColors[color]]) ?? [["yes", "相同"], ["no", "不同"]]);
  }

  function pairHit(s, index) {
    const q = s.question;
    if (!q.pairs || s.done || s.pairPreview || s.pairMatched.has(index) || s.pairSelected.length === 2) return;
    if (s.pairSelected[0] === index) {
      s.pairSelected = [];
      render();
      return;
    }
    s.pairSelected.push(index);
    if (s.pairSelected.length === 1) {
      render();
      return;
    }
    const [first, second] = s.pairSelected;
    const correct = q.cells[first].ink === q.cells[second].ink;
    const partner = q.cells.findIndex((cell, i) => i !== first && cell.ink === q.cells[first].ink);
    recordReview(s, `找出与第 ${first + 1} 格墨色相同的格子`, `第 ${second + 1} 格（${inkColors[q.cells[second].ink]}）`,
      `第 ${partner + 1} 格（${inkColors[q.cells[first].ink]}）`, correct ? "right" : "wrong");
    if (correct) {
      s.pairMatched.add(first);
      s.pairMatched.add(second);
      s.pairSelected = [];
      if (s.pairMatched.size === q.cells.length) {
        commitQuiz(s, s.pairMisses === 0);
        s.feedback = s.pairMisses ? `已完成配对，误配 ${s.pairMisses} 次` : "全部配对正确";
      }
    } else {
      s.pairMisses++;
      advance = setTimeout(() => {
        if (active !== s || s.done) return;
        s.pairSelected = [];
        render();
      }, 600);
    }
    render();
  }

  function rotationMatchView(s) {
    const { selected, matched, wrong, message } = s.match;
    const { cards } = s.question;
    return `<p class="rotation-task">找出所有可以通过旋转重合的图形对</p>
      <div class="rotation-match-grid" role="group" aria-label="图形卡片">${cards.map(({ shape }, index) => {
        const paired = matched.has(index);
        const status = paired ? " matched" : wrong.includes(index) ? " miss" : index === selected ? " selected" : "";
        return btn("rotation-pair", pattern(shape) + (paired ? '<span class="rotation-pair-mark" aria-hidden="true">✓</span>' : ""),
          `secondary rotation-tile${status}`, `data-index="${index}" aria-pressed="${selected === index}"
          ${paired ? 'disabled aria-label="已匹配"' : wrong.length ? 'aria-disabled="true"' : ""}`);
      }).join("")}</div>
      <div class="rotation-match-status" role="status">
        <strong>已匹配 ${matched.size / 2}/${cards.length / 2} 组</strong>
        <span class="${wrong.length ? "rotation-miss-text" : ""}">${message}</span>
      </div>`;
  }

  function selectRotationCard(s, index) {
    const match = s.match;
    if (!match || s.done || expireRotation(s) || match.wrong.length || match.matched.has(index)) return;
    const previous = match.selected;
    if (previous === undefined || previous === index) {
      match.selected = previous === index ? undefined : index;
      match.message = "";
      render();
      return;
    }

    const { cards } = s.question;
    match.selected = undefined;
    match.tries++;
    if (!s.mixed) s.progress++;
    const source = cards[previous].shape;
    const target = cards[index].shape;
    const correctIndex = cards.findIndex((card, i) => i !== previous && card.pair === cards[previous].pair);
    if (s.mixed) {
      (match.selections ??= []).push(`${previous + 1} ↔ ${index + 1}`);
      if (match.selections.length > 24) match.selections.shift();
    } else recordReview(s, `匹配第 ${previous + 1} 张图形卡`, `第 ${index + 1} 张`, `第 ${correctIndex + 1} 张`,
      index === correctIndex ? "right" : "wrong",
      { questionFigures: [source], answerFigures: [target], expectedFigures: [cards[correctIndex].shape] });
    const replay = compareRotation(source, target);
    s.replay = { comparisons: [replay] };
    if (replay.differences.length) {
      const correct = cards.find((card, i) => i !== previous && card.pair === cards[previous].pair);
      s.replay.comparisons.push(compareRotation(source, correct.shape));
    }
    if (cards[previous].pair === cards[index].pair) {
      match.matched.add(previous);
      match.matched.add(index);
      match.message = "匹配成功";
      if (!s.mixed) s.score++;
      if (match.matched.size === cards.length) {
        if (s.mixed) {
          const correct = match.tries === cards.length / 2;
          reviewAnswer(s, true, correct);
          commitQuiz(s, correct);
          render();
          return;
        }
        s.total = s.progress;
        finish(true);
        return;
      }
    } else {
      match.wrong = [previous, index];
      match.message = "这两张无法通过旋转重合";
      advance = setTimeout(() => {
        if (active !== s || s.done) return;
        match.wrong = [];
        for (const card of view.querySelectorAll(".rotation-tile.miss, .rotation-tile[aria-disabled]")) {
          card.classList.remove("miss");
          card.removeAttribute("aria-disabled");
        }
      }, 550);
    }
    render();
  }

  function rotationChoices(s) {
    const q = s.question;
    return `<div class="answers rotation-choices${q.mirror ? " rotation-classify" : ""}">${q.options.map((item, index) => {
      const correct = index === rotationAnswerIndex(q);
      return btn("quiz", `<span class="answer-key">${choiceLabels[index]}</span>${Array.isArray(item) ? pattern(item) : item}`,
        `answer ${s.feedback !== undefined && correct ? "correct" : ""}`, `data-value="${index}" ${s.feedback !== undefined ? "disabled" : ""}`);
    }).join("")}</div>`;
  }

  function cubeView(q) {
    const rows = Math.max(...q.tiles.map(tile => tile.row)) + 1;
    const columns = Math.max(...q.tiles.map(tile => tile.col)) + 1;
    return `<div class="rotation-cube" style="--net-rows:${rows};--net-columns:${columns}" role="img" aria-label="${q.tiles.map(({ label, row, col }) =>
      `${label} 面在第 ${row + 1} 行第 ${col + 1} 列`).join("，")}">${q.tiles.map(({ label, row, col }) =>
      `<span style="grid-area:${row + 1}/${col + 1}" class="${q.face === label ? "reference-face" : ""}">${label}</span>`).join("")}</div>`;
  }

  function rotationPuzzleView(s) {
    const { shapes, placed, selected } = s.puzzlePlacement;
    const { area, pieces } = s.question;
    const locked = s.feedback !== undefined;
    const used = new Map(placed.flatMap(({ piece, cells }) => cells.map(cell => [cell, pieces[piece].id])));
    return `<p class="rotation-task">旋转拼块，在目标格放下</p>
      <div class="rotation-puzzle-grid" role="group" aria-label="拼图目标">${area.map((cell, index) =>
        btn("rotation-place", used.get(index) ?? "", `puzzle-cell${cell ? " target-cell" : ""}${used.has(index) ? ` piece-${used.get(index)}` : ""}`,
          `data-index="${index}" aria-label="第 ${Math.floor(index / 4) + 1} 行第 ${index % 4 + 1} 列，${used.get(index) ?? (cell ? "目标格" : "空白格")}"
          ${locked || selected === undefined ? "disabled" : ""}`)).join("")}</div>
      <div class="rotation-puzzle-pieces" role="group" aria-label="拼块">${pieces.map(({ id }, index) => {
        const cells = Array.from({ length: 9 }, (_, cell) =>
          Number(shapes[index].some(([row, col]) => cell === row * 3 + col)));
        const placedAlready = placed.some(item => item.piece === index);
        return btn("rotation-piece", `<span>${id}</span>${pattern(cells)}`, `secondary piece-${id}`,
          `data-index="${index}" aria-pressed="${selected === index}" ${locked || placedAlready ? "disabled" : ""}`);
      }).join("")}</div>
      <div class="rotation-puzzle-controls">
        ${btn("rotation-turn", "旋转 90°", "secondary", selected === undefined || locked ? "disabled" : "")}
        ${btn("rotation-undo", "撤回拼块", "secondary", !placed.length || locked ? "disabled" : "")}
      </div>
      <p class="rotation-puzzle-status" role="status">${s.rotationNotice || (selected === undefined ? "先选一个拼块" : "点拼块外接方框左上角对应的位置")}</p>`;
  }

  function placeRotationPiece(s, index) {
    const puzzle = s.puzzlePlacement;
    const { selected, placed, shapes } = puzzle;
    if (selected === undefined || s.feedback !== undefined) return;
    const occupied = new Set(placed.flatMap(item => item.cells));
    const cells = piecePlacement(shapes[selected], index, s.question.area, occupied);
    if (!cells) {
      s.rotationNotice = "这里放不下，可以旋转或换个位置。";
    } else {
      placed.push({ piece: selected, cells });
      puzzle.selected = undefined;
      s.rotationNotice = "";
      if (placed.length === s.question.pieces.length) {
        s.replay = { note: "三块拼图已完整覆盖目标图形。" };
        const label = placed.map(item => `拼块 ${s.question.pieces[item.piece].id} · 第 ${item.cells.map(cell => cell + 1).join("、")} 格`).join("；");
        recordReview(s, "用拼块覆盖目标图形", label, "完整覆盖且没有重叠", "right",
          { questionFigures: [s.question.area.map(Number)] });
        commitQuiz(s, true);
      }
    }
    render();
  }

  function prepareRotationReplay(s, picked) {
    const q = s.question;
    if (q.decomposition) {
      s.replay = { comparisons: decompositionReplay(q, q.options[picked]), board: q.shape,
        note: "对照大图的四个区块。越过边线的部分不属于同一个区块。" };
    } else if (q.mirror) {
      const normal = compareRotation(q.shape, q.target);
      const mirror = compareRotation(q.shape, q.target, true);
      const solution = q.answer === 1 ? mirror : normal;
      s.replay = { comparisons: q.answer === 0 ? [normal] : [normal, mirror],
        note: solution.differences.length ? "四个旋转角度及镜像后的四个角度均无法重合。" :
          q.answer === 0 ? "旋转后可以重合。" : "旋转无法重合。左右翻转后再旋转，就能完全重合。" };
    } else if (q.turns) {
      s.replay = { comparisons: [{ ...compareRotation(q.shape, q.answer), turns: q.turns, angle: q.angle }],
        note: `按题目顺序转动。累计净转角为 ${((q.angle % 360) + 360) % 360}°（顺时针）。` };
    } else if (q.cube) {
      s.replay = { note: q.note, cube: q };
    } else if (Array.isArray(q.answer)) {
      s.replay = { comparisons: [compareRotation(q.shape, q.answer)] };
    }
  }

  function showRotationReplay(s) {
    const { comparisons, board, note, cube } = s.replay;
    const captions = ["左上", "右上", "左下", "右下"];
    const stages = comparisons?.map(({ source, target, result, angle, mirror, differences, quadrant, turns }) => {
      const label = turns ? "按题目顺序旋转" : `${mirror ? "镜像翻转后，" : ""}${angle ? `顺时针旋转 ${angle}°` : "保持原角度"}`;
      return `<figure class="replay-stage">
        <div class="replay-comparison">
          <div class="replay-motion${mirror ? " mirror-motion" : ""}" style="--replay-angle:${angle}deg" data-replay-turns="${(turns ?? [angle]).join(",")}">${pattern(source)}</div>
          <span class="replay-arrow" aria-hidden="true">→</span>
          <div>${pattern(target, false, result)}</div>
        </div>
        <figcaption>${label}${quadrant === undefined ? "" : ` · 对照${captions[quadrant]}区块`} · ${differences.length ? `${differences.length} 格不同` : "完全重合"}</figcaption>
      </figure>`;
    }).join("") ?? "";
    show("解析", `<div class="rotation-replay">${board ? `<div class="rotation-original">${pattern(board, true)}</div>` : ""}
      ${stages}${comparisons?.some(item => item.differences.length) ? '<p class="replay-legend">实线框表示目标独有，虚线框表示旋转后的图形独有。</p>' : ""}${cube ? cubeView(cube) : ""}${note ? `<p>${note}</p>` : ""}</div>`,
      (comparisons ? btn("rotation-replay", "重播") : "") + btn("close", "关闭", "primary"));
    modal.classList.add("rotation-sheet");
    const title = modal.querySelector(".dialog-heading h2");
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
    playRotationSteps();
  }

  function playRotationSteps() {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const node of modal.querySelectorAll("[data-replay-turns]")) {
      node.getAnimations().forEach(animation => animation.cancel());
      if (reduced) continue;
      const turns = node.dataset.replayTurns.split(",").map(Number).filter(Boolean);
      const mirrored = node.classList.contains("mirror-motion");
      if (!mirrored && !turns.length) continue;
      let angle = 0;
      let flip = 1;
      let elapsed = 0;
      const frames = [];
      function addFrame(after) {
        elapsed += after;
        frames.push({ at: elapsed, transform: `rotate(${angle}deg) scaleX(${flip})` });
      }
      addFrame(0);
      addFrame(350);
      if (mirrored) {
        flip = -1;
        addFrame(750);
        addFrame(250);
      }
      for (const turn of turns) {
        angle += turn;
        addFrame(Math.max(700, Math.abs(turn) * 5));
        addFrame(300);
      }
      node.animate(frames.map(({ at, transform }) => ({ offset: at / elapsed, transform, easing: "ease-in-out" })),
        { duration: elapsed, fill: "both" });
    }
  }

  function recordRotationAnswer(s, outcome) {
    const mixed = s.mixed;
    mixed.review.push({ mode: mixed.modes[s.progress], outcome,
      elapsed: Math.max(0, Math.min(s.mixed.deadline, Date.now()) - mixed.questionStart) });
  }

  function finishRotationMixed(s, expired) {
    if (s.done) return;
    if (modal?.open) modal.close();
    const { mixed } = s;
    if (s.feedback === undefined && s.progress < s.total) {
      reviewAnswer(s, undefined, false);
      recordRotationAnswer(s, "skipped");
      s.progress++;
    }
    for (let index = s.progress; index < s.total; index++) {
      mixed.review.push({ mode: mixed.modes[index], outcome: "skipped", elapsed: 0 });
      reviewAnswer(s, undefined, false, 0, mixedQuestion(s, index));
    }
    s.progress = s.total;
    mixed.expired = expired;
    finish(s.score === s.total);
  }

  function expireRotation(s) {
    if (!s.mixed || s.done || Date.now() < s.mixed.deadline) return false;
    finishRotationMixed(s, true);
    return true;
  }

  function rotationReviewView({ review, filter, sort }) {
    const statuses = { right: "答对", wrong: "答错", skipped: "未完成" };
    const rows = review.map((item, index) => ({ ...item, index }))
      .filter(item => filter === "all" || item.outcome === filter);
    if (sort === "time") rows.sort((a, b) => b.elapsed - a.elapsed);
    return `<div class="rotation-result-review"><div class="rotation-review-tools">
      <label class="field"><span>查看</span><select data-rotation-filter>
      ${Object.entries({ all: "全部", wrong: "错题", skipped: "未完成" }).map(([key, name]) =>
        `<option value="${key}" ${key === filter ? "selected" : ""}>${name}</option>`).join("")}</select></label>
      <label class="field"><span>排序</span><select data-rotation-sort>
      <option value="order">按题号</option><option value="time" ${sort === "time" ? "selected" : ""}>耗时从长到短</option>
      </select></label></div>
      ${rows.length ? `<ul class="rotation-review-list">${rows.map(item =>
        `<li><span>第 ${item.index + 1} 题 · ${mindLevel("rotate", item.mode)?.detail ?? "图形旋转"}</span>
        <strong>${statuses[item.outcome] ?? "—"}</strong><span>${time(item.elapsed)}</span></li>`).join("")}</ul>` :
        '<p class="muted">没有符合条件的题目。</p>'}</div>`;
  }

  function reviewDetails(entry) {
    return entry?.review?.length || entry?.rotationReview?.length ? `<details class="mind-review" data-mind-review="${escape(entry.id)}">
      <summary>逐题复盘</summary><div class="mind-review-body"></div></details>` : "";
  }

  function reviewRow(row) {
    const figures = values => values?.map(cells => pattern(cells, cells.length === 36)).join("") ?? "";
    const status = { right: "答对", wrong: "答错", skipped: "未完成" };
    return `<ol class="mind-review-list"><li value="${row.number}">
      <div class="mind-review-heading"><strong>${escape(row.prompt)}</strong>${row.elapsed || row.outcome !== "skipped" ? `<time>${time(row.elapsed)}</time>` : ""}</div>
      ${row.questionFigures ? `<div class="mind-review-figures">${figures(row.questionFigures)}</div>` : ""}
      ${row.cubeTiles ? cubeView({ tiles: row.cubeTiles }) : ""}
      ${row.choices ? `<ul class="mind-review-choices" aria-label="题目选项">${row.choices.map(({ label, figure }) =>
        `<li>${escape(label)}${figure ? pattern(figure) : ""}</li>`).join("")}</ul>` : ""}
      <dl><div><dt>你的作答</dt><dd>${escape(row.answer)}${figures(row.answerFigures)}</dd></div>
      <div><dt>正确答案</dt><dd>${escape(row.expected)}${figures(row.expectedFigures)}</dd></div></dl>
      <p class="mind-review-outcome" data-outcome="${row.outcome}">${status[row.outcome]}</p></li></ol>`;
  }

  view.addEventListener("toggle", event => {
    const details = event.target;
    if (!details.matches("[data-mind-review]") || !details.open) return;
    const body = details.querySelector(".mind-review-body");
    if (body.hasChildNodes()) return;
    const id = details.dataset.mindReview;
    const entry = active?.resultEntry?.id === id ? active.resultEntry : entries.find(item => item.id === id);
    if (!entry) return;
    const rows = (entry.review ?? []).map((row, index) => ({ ...row, number: index + 1 }))
      .filter(row => entry.game !== "rotate" || row.expected !== "未出题");
    const missing = (entry.review?.length || entry.rotationReview?.length || 0) - rows.length;
    if (missing) body.insertAdjacentHTML("beforeend", `<p class="mind-review-note muted">这组旧记录中有 ${missing} 题未保存题面。</p>`);
    if (!rows.length) return;
    body.insertAdjacentHTML("beforeend", `${rows.length > 1 ? `<div class="mind-review-controls">
      <button class="secondary" type="button" data-review-step="-1">上一题</button>
      <label class="field"><select aria-label="选择复盘题目">${rows.map((row, index) =>
        `<option value="${index}">第 ${row.number} 题</option>`).join("")}</select></label>
      <button class="secondary" type="button" data-review-step="1">下一题</button>
    </div>` : ""}<div class="mind-review-question" aria-live="polite"></div>`);
    const picker = body.querySelector("select");
    const previous = body.querySelector('[data-review-step="-1"]');
    const next = body.querySelector('[data-review-step="1"]');
    const question = body.querySelector(".mind-review-question");
    const showQuestion = () => {
      const index = Number(picker?.value ?? 0);
      question.innerHTML = reviewRow(rows[index]);
      if (picker) {
        previous.setAttribute("aria-disabled", String(index === 0));
        next.setAttribute("aria-disabled", String(index === rows.length - 1));
      }
    };
    picker?.addEventListener("change", showQuestion);
    body.addEventListener("click", event => {
      const button = event.target.closest("[data-review-step]");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      picker.selectedIndex += Number(button.dataset.reviewStep);
      showQuestion();
    });
    showQuestion();
  }, true);

  function quizView(state) {
    const q = state.question;
    if (state.done) return state.game === "flash" && state.level ? `<p class="rotation-task">总和 ${q.answer}</p>` : "";
    if (state.game === "flash" && state.level) {
      const digits = q.numbers[state.flashStep];
      if (digits) return `<p class="rotation-task">第 ${state.flashStep + 1} / ${q.numbers.length} 屏</p>
        ${btn("flash-pass", digits.map(value => `<span>${String(value).replace("-", "−")}</span>`).join(""),
          "mind-countdown flash-number flash-frame", `data-step="${state.flashStep}" aria-label="${digits.join("、")}，点按继续"`)}
        <div class="action-row">${btn("flash-pass", state.flashStep === 9 ? "开始作答" : "下一个", "primary")}</div>`;
      return '<p class="word-problem">刚才出现的数字总和是多少？</p>' +
        quizChoices(state, q.options.map(value => [value, String(value).replace("-", "−")]));
    }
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
    if (state.game === "stroop" && state.level && state.mode !== "standard") return stroopLevelView(state);
    if (state.game === "stroop") return `<p class="word-problem">文字的颜色与含义是否一致？</p>
      <p class="stroop-symbol ink-${q.answer}" aria-label="文字 ${inkColors[q.word]}">${inkColors[q.word]}</p>
      <div class="answers">${btn("quiz", "一致", "answer", `data-value="yes" ${state.feedback !== undefined ? "disabled" : ""}`)}
      ${btn("quiz", "不一致", "answer", `data-value="no" ${state.feedback !== undefined ? "disabled" : ""}`)}</div>`;
    if (q.puzzle) return rotationPuzzleView(state);
    if (q.cube) return `<p class="rotation-task">${q.prompt}</p>${cubeView(q)}` + rotationChoices(state);
    if (q.mirror) return `<p class="rotation-task">如何使这两个图形重合？</p>
      <div class="rotation-original">${pattern(q.shape)}${pattern(q.target)}</div>` + rotationChoices(state);
    if (q.other) return `<p class="rotation-task">这两个图形能通过旋转重合吗？</p>
      <div class="rotation-original">${pattern(q.shape)}${pattern(q.other)}</div>` +
      quizChoices(state, [["yes", "可以"], ["no", "不可以"]]);
    if (q.matching) return rotationMatchView(state);
    const prompt = q.decomposition ? "哪一块旋转后也无法与大图中的区块重合？" : q.turns ?
      `依次旋转：${q.turns.map(angle => angle > 0 ? `顺时针 ${angle}°` : `逆时针 ${-angle}°`).join(" → ")}` :
      `选择顺时针旋转 ${q.angle}° 后的图形`;
    const options = rotationChoices(state);
    if (q.decomposition) return `<div class="rotation-decomposition">
      <div class="rotation-original">${pattern(q.shape, true)}</div>
      <p class="rotation-task">${prompt}</p>${options}</div>`;
    return `<p class="rotation-task">${prompt}</p><div class="rotation-original">${pattern(q.shape)}</div>
      ${options}`;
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
      ${s.mixed ? rotationReviewView(s.mixed) : ""}
      ${s.resultSave === "saving" ? "" : reviewDetails(s.resultEntry)}
      ${s.resultSave === "saving" ? '<p class="training-note" role="status">正在保存成绩…</p>' :
        s.resultSave === "failed" ? `<p class="training-note" role="alert">本次成绩暂未保存。</p>
          <div class="action-row">${btn("retry-result", "重试保存", "primary")}${btn("end", "返回关卡")}</div>` :
        `<div class="action-row">${s.match && s.replay ? btn("rotation-review", "配对解析") : ""}${btn("again", "再练同类题", "primary")}${btn("save-preset", "保存预设")}<a class="secondary" href="#mind/${game}">返回关卡</a></div>`}` : "";
    const undo = s.pending ? `<div class="action-row">${btn("undo", "撤销作答", "secondary")}</div>` : "";
    const status = s.feedback && !s.done ? `<p class="mind-feedback" role="status">${escape(s.feedback)}</p>` : "";
    const tools = s.done ? "" : `<div class="action-row${game === "rotate" ? " rotation-actions" : ""}">
      ${game === "rotate" && s.replay ? btn("rotation-review", "查看解析") : ""}
      ${s.mixed && s.feedback === undefined ? btn("rotation-skip", "跳过") : ""}
      ${s.mixed ? btn("rotation-submit", "交卷") : ""}${["schulte", "rolling", "memory"].includes(game) ? btn("restart", "重新训练") : ""}
      ${quizGames.includes(game) && s.feedback !== undefined && game !== "stroop" && (!sequenceGames.includes(game) || s.level) ? btn("quiz-next", "继续", "primary") : ""}
      ${!["guess", "sudoku", "rotate"].includes(game) ? btn("end", "结束训练", "secondary", s.pending ? "disabled" : "") : ""}</div>`;
    const next24 = s.locked && !s.done && game === "twentyfour" ?
      `<div class="action-row compact-continue">${btn("next-24", "下一题", "primary")}</div>` : "";
    const question = s.done ? body : `<div class="mind-stage">${body}</div>
      <div class="mind-dock">${status}${undo}${next24}${tools}</div>`;
    return `<div class="training migrated-training mind-training${game === "guess" || sequenceGames.includes(game) ? " mind-number-training" : ""}${s.back ? " nback-training" : ""}${game === "rotate" ? " rotation-training" : ""}${s.done ? "" : " mind-active"}" data-mind-game="${game}"><header class="training-toolbar glass">
      ${s.resultSave === "saved" ? `<a class="tool-button" href="#mind/${game}">${icon("left")}返回</a>` :
        btn("end", `${icon("left")}返回`, "tool-button", s.resultSave === "saving" ? "disabled" : "")}
      <div class="training-title"><h1 tabindex="-1">${mindNames[game]}</h1>${modeLabel(game, s.mode, s.settings) ? `<span>${modeLabel(game, s.mode, s.settings)}</span>` : ""}</div>
      ${btn("rules", "玩法", "tool-button focus-toggle", 'aria-haspopup="dialog"')}
      </header>
      <section class="surface drill">${scoreboard(s)}${question}
      ${result}${["schulte", "rolling"].includes(game) ? bestLines(s) : ""}</section></div>`;
  }

  const visibleHistory = () => entries.filter(item => !filter || item.game === filter).sort((a, b) => b.at - a.at);

  function updateHistorySelection() {
    const checks = [...view.querySelectorAll("[data-mind-history-check]")];
    const count = checks.filter(input => input.checked).length;
    view.querySelector("#mind-history-selected").textContent = `已选 ${count} 条`;
    view.querySelector('[data-mind="history-select-all"]').textContent = count === checks.length ? "取消全选" : "全选当前列表";
    view.querySelector('[data-mind="history-delete-selected"]').disabled = count === 0;
  }

  function confirmHistoryDeletion(ids) {
    const chosen = visibleHistory().filter(item => ids.has(item.id));
    if (!chosen.length) return;
    const count = chosen.length;
    const dialog = openModal("mind-history-delete-label", count === 1 ? "删除这条训练记录？" : `删除所选 ${count} 条训练记录？`,
      `<p>删除会同步到同账号的设备，并重新计算相关训练的历史最佳。</p>
      <div class="action-row"><button class="secondary" type="button" data-mind-history-cancel autofocus>取消</button>
      <button class="danger-button" type="button" data-mind-history-confirm>删除记录</button></div>`);
    dialog.querySelector("[data-mind-history-cancel]").onclick = () => dialog.close();
    dialog.querySelector("[data-mind-history-confirm]").onclick = async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const removed = new Set(chosen.map(item => item.id));
        await deleteActivities([...removed]);
        entries = entries.filter(item => !removed.has(item.id));
        selectedHistory.clear();
        if (!visibleHistory().length) managingHistory = false;
        activityHistoryChanged();
        dialog.close();
        if (page === "mind-history") {
          render();
          view.querySelector('[data-mind="history-manage"], [data-mind-filter]')?.focus({ preventScroll: true });
        }
        notify(`已删除 ${count} 条训练记录。`);
      } catch {
        button.disabled = false;
        notify("训练记录暂未删除，请重试。");
      }
    };
  }

  function history() {
    const sorted = visibleHistory();
    return `${heading("思维训练历史", "", "thinking")}
      <div class="mind-history-tools">
        <div class="history-controls"><label class="field"><span>训练项目</span><select data-mind-filter><option value="">全部项目</option>
        ${Object.entries(mindNames).map(([id, name]) => `<option value="${id}" ${filter === id ? "selected" : ""}>${name}</option>`).join("")}</select></label></div>
        ${sorted.length || managingHistory ? btn("history-manage", managingHistory ? "完成选择" : "批量管理", "secondary", `aria-pressed="${managingHistory}"`) : ""}
      </div>
      ${managingHistory && sorted.length ? `<div class="mind-history-selection action-row">
        <span id="mind-history-selected" role="status">已选 ${selectedHistory.size} 条</span>
        ${btn("history-select-all", selectedHistory.size === sorted.length ? "取消全选" : "全选当前列表")}
        ${btn("history-delete-selected", "删除所选", "danger-button", selectedHistory.size ? "" : "disabled")}
      </div>` : ""}
      <section class="review-list">${sorted.length ? sorted.map(item => `<article class="surface history-row mind-history-row">
        ${managingHistory ? `<label class="mind-history-check">
          <input type="checkbox" data-mind-history-check value="${escape(item.id)}" ${selectedHistory.has(item.id) ? "checked" : ""}>
          <span class="sr-only">选择 ${mindNames[item.game]} ${prettyDate.format(item.at)}</span></label>` : ""}
        <div><h2>${mindNames[item.game]}</h2>
        <p>${prettyDate.format(item.at)}${modeLabel(item.game, item.mode, item.settings) ? ` · ${modeLabel(item.game, item.mode, item.settings)}` : ""}</p>
        ${item.settings && customDetails(item.game, item.settings) ? `<p class="muted">${customDetails(item.game, item.settings)}</p>` : ""}
        ${item.game === "nback" ? `<p>答对 ${item.score} · 误判 ${item.wrong} · 漏答 ${item.missed}</p>` : ""}</div>
        <span class="history-score"><strong>${item.total ? `${item.score}/${item.total}` : `${item.score} 分`}</strong>${time(item.elapsed)}</span>
        ${managingHistory ? "" : btn("history-delete", "删除", "quiet mind-history-remove",
          `data-value="${escape(item.id)}" aria-label="删除 ${mindNames[item.game]} ${prettyDate.format(item.at)} 的记录"`)}
        ${managingHistory ? "" : reviewDetails(item)}</article>`).join("") :
        hasLoaded ? emptyState("book", "暂无训练记录", filter ? "所选项目还没有训练成绩。" : "完成一次训练后，可以在这里查看成绩。",
          '<a class="secondary" href="#thinking">选择训练</a>') : '<p role="status" class="muted">正在读取训练记录…</p>'}</section>`;
  }

  function tileHit(index) {
    const s = active;
    if (s.done || s.countdown) return;
    if (s.game === "rolling" && duration(s) >= s.settings.seconds * 1000) return finish(true);
    if (s.game === "memory" && s.initial && s.previewUntil && s.pausedAt === undefined && performance.now() >= s.previewUntil) s.initial = false;
    const answer = s.board[index];
    const correct = s.game === "rolling" ? rollingHit(s.board, index, s.next) : memoryHit(s.board, index, s.next);
    recordReview(s, `按顺序找数字 ${s.next}`, `${answer}（第 ${index + 1} 格）`, s.next, correct ? "right" : "wrong");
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
    recordReview(s, `第 ${s.guesses.length + 1} 次猜数字 · ${a}A${b}B`, s.guess, s.secret,
      a === s.settings.digits ? "right" : "wrong");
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
    s.cardWork[index] = `(${s.cardWork[s.selected]} ${s.op} ${s.cardWork[index]})`;
    s.selected = undefined;
    s.op = undefined;
    const live = s.cards.filter(Boolean);
    if (live.length === 1) recordReview(s, s.puzzle.values.join("、"), `${s.cardWork[index]} = ${writeFraction(result)}`,
      `${s.puzzle.hint} = 24`, result.n === 24 * result.d ? "right" : "wrong");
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
    if (s.done || expireRotation(s) || s.feedback !== undefined || sequenceGames.includes(s.game) && flashIndex(s) < s.question.numbers.length) return;
    const q = s.question;
    let correct;
    if (s.game === "text") correct = Number(value) === q.answer;
    else if (s.game === "flash") correct = Number(value) === q.answer;
    else if (s.game === "span") correct = value === q.answer;
    else if (s.game === "stroop") {
      if (s.mode === "standard") correct = (value === "yes") === (q.answer === q.word);
      else if (q.grid) correct = Number(value) === q.answer;
      else if (q.options) correct = value === q.answer;
      else correct = (value === "yes") === q.answer;
    } else if (q.mirror || q.cube) correct = Number(value) === q.answer;
    else if (q.other) correct = (value === "yes") === q.answer;
    else correct = Number(value) === rotationAnswerIndex(q);
    if (s.game === "stroop") {
      s.pending = { value, correct, elapsed: Math.max(0, duration(s) - s.reviewAt) };
      s.feedback = "作答待确认";
      render();
      view.querySelector('[data-mind="undo"]')?.focus({ preventScroll: true });
      resumeAdvance(s);
      return;
    }
    if (s.game === "rotate") prepareRotationReplay(s, Number(value));
    reviewAnswer(s, value, correct);
    commitQuiz(s, correct);
    render();
  }

  function resumeAdvance(s) {
    if (s.game === "twentyfour" && s.locked) {
      advance = setTimeout(() => next24(s), 650);
    } else if (s.pending) {
      advance = setTimeout(() => {
        if (active !== s || s.done || !s.pending) return;
        const { value, correct, elapsed } = s.pending;
        s.pending = undefined;
        reviewAnswer(s, value, correct, elapsed);
        commitQuiz(s, correct);
        render();
        resumeAdvance(s);
      }, 1500);
    } else if (s.game === "stroop" && !s.question.pairs && s.feedback !== undefined) {
      advance = setTimeout(() => { if (active === s && !s.done) quizNext(); }, 650);
    }
  }

  function commitQuiz(s, correct) {
    if (s.mixed) recordRotationAnswer(s, correct ? "right" : "wrong");
    const q = s.question;
    s.progress++;
    s.score += Number(correct);
    s.streak = correct ? s.streak + 1 : 0;
    s.feedback = correct ? "回答正确" : sequenceGames.includes(s.game) ? `回答错误，正确答案 ${q.answer}` : "回答错误";

  }

  function quizNext() {
    if (expireRotation(active)) return;
    if (active.mixed && active.progress === active.total) return finishRotationMixed(active, false);
    if (active.progress === active.total) return finish(active.game !== "flash" || !active.level || active.score > 0);
    nextQuiz(active);
    render(true);
  }

  const flashIndex = state => state.game === "flash" && state.level ? state.flashStep : Math.min(state.question.numbers.length,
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
    const correct = (value === "yes") === match;
    reviewBack(state, value === "yes" ? "相同" : "不同", correct ? "right" : "wrong");
    if (correct) state.score++;
    else back.wrong++;
    render();
  }

  function reviewBack(state, answer, outcome) {
    const { items, index, since } = state.back;
    recordReview(state, `当前 ${items[index].digit} · 往前第 ${state.mode} 个 ${items[index - Number(state.mode)].digit}`,
      answer, items[index].match ? "相同" : "不同", outcome, {},
      Math.min(state.settings.interval, performance.now() - since));
  }

  function advanceBack(state) {
    const back = state.back;
    if (state.pausedAt !== undefined) return;
    const now = performance.now();
    const elapsed = now - back.since;
    if (!back.blank && elapsed >= state.settings.interval) {
      if (back.items[back.index].match !== null && !back.answered) {
        back.missed++;
        reviewBack(state, "未作答", "skipped");
      }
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
    if (!s || s.done || expireRotation(s)) return;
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
    if (sequenceGames.includes(s.game) && !s.level && s.feedback === undefined && s.visibleFlash !== flashIndex(s)) {
      s.visibleFlash = flashIndex(s);
      render();
    }
    const clock = view.querySelector("#mind-clock");
    if (clock) clock.textContent = time(s.mixed ? Math.max(0, s.mixed.deadline - Date.now()) : s.game === "rolling" ? s.settings.seconds * 1000 - duration(s) : duration(s));
    if (!document.hidden && !s.pausedAt && performance.now() - lastCheckpoint >= 2000) checkpoint();
  }

  document.addEventListener("visibilitychange", () => {
    if (page !== "mind-run" || !active || active.done) return;
    if (document.hidden) { pausePlayback(active); checkpoint(); }
    else if (!view.querySelector("dialog[open]")) resumePlayback(active);
  });
  window.addEventListener("pagehide", checkpoint);

  view.addEventListener("input", event => {
    if (page !== "mind-run") return;
    if (event.target.id === "guess-number") {
      active.guess = event.target.value.replace(/\D/g, "").slice(0, active.settings.digits);
      if (event.target.value !== active.guess) event.target.value = active.guess;
    }
    if (event.target.id === "mental-number") active.flashAnswer = event.target.value;
    if (["guess-number", "mental-number"].includes(event.target.id)) checkpoint();
  });

  view.addEventListener("change", event => {
    if (active?.mixed && event.target.matches("[data-rotation-filter], [data-rotation-sort]")) {
      const field = event.target.hasAttribute("data-rotation-filter") ? "filter" : "sort";
      active.mixed[field] = event.target.value;
      render();
      view.querySelector(`[data-rotation-${field}]`)?.focus({ preventScroll: true });
    }
    if (event.target.matches("[data-mind-history-check]")) {
      if (event.target.checked) selectedHistory.add(event.target.value);
      else selectedHistory.delete(event.target.value);
      updateHistorySelection();
    }
    if (event.target.matches("[data-mind-filter]")) {
      filter = event.target.value;
      selectedHistory.clear();
      render();
      view.querySelector("[data-mind-filter]")?.focus();
    }
  });

  view.addEventListener("submit", event => {
    if (page === "mind" && event.target.matches("[data-sudoku-start]")) {
      event.preventDefault();
      start("sudoku", new FormData(event.target).get("level"), true);
      return;
    }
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
    if (active.game === "sudoku" && (/^[1-9]$/.test(event.key) || ["Backspace", "Delete"].includes(event.key))) {
      const value = /^[1-9]$/.test(event.key) ? event.key : 0;
      event.preventDefault();
      view.querySelector(`[data-mind="sudoku-value"][data-value="${value}"]`)?.click();
    }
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
      case "history-manage":
        managingHistory = !managingHistory;
        selectedHistory.clear();
        render();
        view.querySelector('[data-mind="history-manage"]')?.focus({ preventScroll: true });
        break;
      case "history-select-all": {
        const checks = [...view.querySelectorAll("[data-mind-history-check]")];
        const select = selectedHistory.size !== checks.length;
        for (const check of checks) {
          check.checked = select;
          if (select) selectedHistory.add(check.value);
          else selectedHistory.delete(check.value);
        }
        updateHistorySelection();
        break;
      }
      case "history-delete": confirmHistoryDeletion(new Set([value])); break;
      case "history-delete-selected": confirmHistoryDeletion(selectedHistory); break;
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
        const level = !form && s?.level ? s.mode : undefined;
        const label = modeLabel(game, level ?? modeForSettings(game, values), values);
        savePreset([mindNames[game], label, level ? "" : customDetails(game, values)].filter(Boolean).join(" · "),
          { mode: "mind", game, options: values, ...(level ? { level } : {}) });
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
      case "retry-result":
        if (s?.resultSave === "failed") saveResult(s);
        break;
      case "end":
        if (s?.resultSave === "failed") {
          show("离开结果页？", "<p>可以稍后从训练入口重试保存。</p>", `<a class="secondary" href="#mind/${game}">离开</a>` + btn("close", "留在此页", "primary"));
        } else {
          show("离开本次训练？", "<p>返回会保留当前进度。结束训练则放弃这一局。</p>",
            `<a class="secondary" href="#mind/${game}">保留进度并返回</a>` + btn("discard-run", "结束训练", "danger-button") + btn("close", "继续训练", "primary"));
        }
        break;
      case "discard-run":
        slot(s.game).write(null);
        checkpointIds.delete(s.game);
        active = undefined;
        location.hash = `mind/${game}`;
        break;
      case "close": modal?.close(); break;
      case "rules": show("训练说明", `<p>${info[game]}</p>${s.mixed ? "<p>120 秒内完成 8 题，时间到自动交卷。匹配小题一次配错即计为错题，仍可继续配完。</p>" : ""}${game === "nback" ? `<p>前 N 个数字不计分，每个数字出现后有 ${s.settings.interval / 1000} 秒作答。键盘左箭头选相同，右箭头选不同。</p>` : ""}`, btn("close", "我知道了")); break;
      case "tile": tileHit(Number(index)); break;
      case "sudoku-cell": s.selected = Number(index); render(); break;
      case "sudoku-value":
        if (s.selected === undefined || s.givens[s.selected]) break;
        s.board[s.selected] = Number(value);
        s.mistakes = s.mistakes.filter(item => item !== s.selected);
        s.feedback = "";
        render();
        break;
      case "sudoku-reveal":
        show("查看答案？", "<p>查看后将结束本局。</p>", btn("sudoku-show", "查看答案", "primary") + btn("close", "取消"));
        break;
      case "sudoku-show":
        modal?.close();
        recordSudoku(s, s.board.some(cell => cell === 0) ? "skipped" : "wrong");
        s.board = [...s.solution];
        s.mistakes = [];
        s.selected = undefined;
        s.revealed = true;
        finish(false);
        break;
      case "sudoku-reset":
        s.board = [...s.givens];
        s.mistakes = [];
        s.feedback = "";
        s.selected = s.givens.indexOf(0);
        s.start = performance.now();
        s.reviewAt = 0;
        render();
        break;
      case "sudoku-check":
        s.mistakes = s.board.flatMap((cell, i) => cell !== 0 && cell !== s.solution[i] ? [i] : []);
        recordSudoku(s, s.mistakes.length ? "wrong" : s.board.every(Boolean) ? "right" : "skipped");
        if (s.mistakes.length === 0 && s.board.every(Boolean)) { s.score = 1; finish(true); }
        else {
          render();
          show("还未完成", `<p>${s.mistakes.length ? "有格子需要修改。" : "还有空格。"}<\/p>`,
            btn("close", "继续挑战", "primary") + `<a class="secondary" href="#mind/${game}">返回</a>`);
        }
        break;
      case "number-key": numberKey(value); break;
      case "guess-check": guessCheck(); break;
      case "guess-reveal":
        show("显示答案并结束？", "<p>本局将按未猜中保存。</p>", btn("guess-give-up", "看答案", "primary") + btn("close", "取消"));
        break;
      case "guess-give-up":
        modal?.close();
        recordReview(s, "查看谜底", s.guess || "未作答", s.secret, "skipped");
        finish(false);
        break;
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
      case "flash-pass":
        if (s.flashStep < s.question.numbers.length) { s.flashStep++; render(); }
        break;
      case "rotation-review": showRotationReplay(s); break;
      case "rotation-replay":
        playRotationSteps();
        break;
      case "rotation-piece":
        s.puzzlePlacement.selected = Number(index);
        s.rotationNotice = "";
        render();
        break;
      case "rotation-turn": {
        const puzzle = s.puzzlePlacement;
        if (puzzle.selected !== undefined) puzzle.shapes[puzzle.selected] = turnPiece(puzzle.shapes[puzzle.selected]);
        s.rotationNotice = "";
        render();
        break;
      }
      case "rotation-place": placeRotationPiece(s, Number(index)); break;
      case "rotation-undo":
        s.puzzlePlacement.placed.pop();
        s.rotationNotice = "";
        render();
        break;
      case "rotation-skip":
        if (!expireRotation(s) && s.feedback === undefined) {
          reviewAnswer(s, undefined, false);
          recordRotationAnswer(s, "skipped");
          s.progress++;
          s.feedback = "已跳过";
          quizNext();
        }
        break;
      case "rotation-submit":
        show("交卷？", "<p>交卷后可回看所有题目和答案，包括未完成的题。</p>", btn("rotation-confirm", "交卷", "primary") + btn("close", "继续答题"));
        break;
      case "rotation-confirm": if (!expireRotation(s)) finishRotationMixed(s, false); break;
      case "rotation-pair": selectRotationCard(s, Number(index)); break;
      case "stroop-pair": pairHit(s, Number(index)); break;
      case "hide-pairs": s.pairPreview = false; render(); break;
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
    resumeShortcut() {
      const state = newestSavedRun();
      return state ? `<div class="action-row mind-resume">${resumeLink(state)}</div>` : "";
    },
    startPreset({ game, options, level }) {
      if (mindLevel(game, level)) start(game, level, true);
      else if (Object.hasOwn(mindNames, game) && checkMindSettings(game, options).values) start(game, undefined, true, options);
      else notify("无法打开这个练习预设。");
    },
    refresh,
    render(nextPage, game) {
      if (nextPage !== "mind-run" || active && active.game !== game) {
        clearInterval(tick);
        tick = undefined;
        if (page === "mind-run") { checkpoint(); clearTimeout(advance); active = undefined; }
      }
      if (nextPage === "mind-run" && Object.hasOwn(mindNames, game)) {
        if (!active) {
          active = savedRun(game);
          if (active && !active.done) resumeAdvance(active);
        }
        if (active && !tick) tick = setInterval(updateTime, 90);
      }
      const entering = page !== nextPage;
      if (page === "mind-history" && entering) {
        managingHistory = false;
        selectedHistory.clear();
      }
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
