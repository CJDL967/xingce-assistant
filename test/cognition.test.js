import test from "node:test";
import assert from "node:assert/strict";
import { compareRotation, decompositionReplay, foldCubeNet, mixRotationModes, piecePlacement, turnPiece } from "../rotation-levels.js";
import { flashLevelQuestion, mindLevels, rotationLevelQuestion, stroopLevelQuestion } from "../mind-levels.js";
import { reasoningSet, reasoningTypes } from "../reasoning.js";
import { combine, compareGuess, fraction, memoryHit, mentalQuestion, nBackSequence, nBackTrials, operations, puzzle24, rollingHit, rotateClockwise,
  rotationQuestion, secretDigits, solution24, spanQuestion, spotQuestion, stroopQuestion, sudoku, sudokuSolutions, tiles, validGuess } from "../mind-model.js";
import { checkMindSettings, mindFields, modeForSettings } from "../mind-settings.js";
import { bestTimes, validActivity } from "../activities.js";
import { mindCheckpoint, restoreMindCheckpoint } from "../mind-session.js";
import { decodeBackup, serializeBackup } from "../learning.js";

test("思维草稿恢复集合、相对计时和待保存成绩，保留限时交卷的绝对截止时间", () => {
  const review = [{ prompt: "匹配第 1 张", answer: "第 2 张", expected: "第 2 张", elapsed: 750, outcome: "right" }];
  const state = { id: "saved-run", game: "rotate", start: 100, pausedAt: 850, settings: {},
    match: { matched: new Set([0, 1]), wrong: [2, 3] }, mixed: { deadline: 10000 }, review };
  const raw = mindCheckpoint(state, 1500);
  const restored = restoreMindCheckpoint(raw, "rotate", 50);
  assert.equal(50 - restored.start, 750);
  assert.equal(restored.mixed.deadline, 10000);
  assert.deepEqual(restored.match.matched, new Set([0, 1]));
  assert.deepEqual(restored.match.wrong, []);
  assert.equal(restoreMindCheckpoint(raw, "guess", 50), undefined);
  assert.equal(restoreMindCheckpoint(mindCheckpoint({ ...state, done: true, resultSave: "saving" }, 1500),
    "rotate", 50).resultSave, "failed");
  const entry = { id: state.id, game: "rotate", mode: "level4", at: 1, elapsed: 750, score: 1, total: 1, passed: true, review };
  assert.deepEqual(decodeBackup(serializeBackup([], [entry])).activities, [entry]);
  assert.equal(validActivity({ ...entry, review: [{ ...review[0], elapsed: -1 }] }), false);
});

test("N 步回溯在三个难度生成准确的相同与不同题，计分明细可备份", () => {
  for (const steps of [1, 2, 3, 4]) {
    const sequence = nBackSequence(steps, random(steps));
    assert.equal(sequence.length, nBackTrials + steps);
    assert.ok(sequence.slice(0, steps).every(item => item.match === null));
    let matches = 0;
    for (let index = steps; index < sequence.length; index++) {
      const { digit, match } = sequence[index];
      assert.ok(Number.isInteger(digit) && digit >= 0 && digit <= 9);
      assert.equal(match, digit === sequence[index - steps].digit);
      matches += Number(match);
    }
    assert.equal(matches, 6);
  }
  assert.throws(() => nBackSequence(5), /1–4/);
  assert.equal(nBackSequence(4, random(1), 60).length, 64);
  const result = { id: "n-back", game: "nback", mode: "2", elapsed: 52800, at: 100000,
    score: 12, total: 18, wrong: 4, missed: 2, passed: false };
  assert.equal(validActivity(result), true);
  assert.equal(validActivity({ ...result, missed: 3 }), false);
  assert.deepEqual(decodeBackup(serializeBackup([], [result])).activities, [result]);
});

test("思维自定义设置按项目校验，旧成绩和带配置的成绩均可备份", () => {
  for (const game of Object.keys(mindFields)) {
    const { values } = checkMindSettings(game);
    assert.ok(values, game);
  }
  assert.equal(checkMindSettings("rolling", { seconds: "15", size: "5" }).values.seconds, 15);
  assert.ok(checkMindSettings("rolling", { seconds: "14" }).error);
  assert.ok(checkMindSettings("flash", { interval: "350" }).error);
  assert.ok(checkMindSettings("guess", { digits: "" }).error);
  const { values } = checkMindSettings("nback", { amount: "6", depth: "4", interval: "1000" });
  const entry = { id: "custom", game: "nback", mode: modeForSettings("nback", values), settings: values,
    at: 1, elapsed: 100, score: 4, total: 6, wrong: 1, missed: 1, passed: false };
  assert.equal(validActivity(entry), true);
  assert.equal(validActivity({ ...entry, mode: "2" }), false);
  assert.equal(validActivity({ ...entry, settings: { ...values, interval: 0 } }), false);
  assert.deepEqual(decodeBackup(serializeBackup([], [entry])).activities, [entry]);
});

test("按自定义参数生成数字广度、心算、找茬、猜数、数独和旋转", () => {
  const rng = random(72);
  const span = spanQuestion(() => 0, 12, true);
  assert.equal(span.answer, "000000000000");
  const reversed = spanQuestion(rng, 9, true);
  assert.equal(reversed.answer, [...reversed.numbers].reverse().join(""));
  const mental = mentalQuestion(rng, 10);
  assert.equal(mental.numbers.length, 10);
  assert.equal(mental.answer, mental.numbers.reduce((sum, value) => sum + value, 0));
  const text = spotQuestion(rng, 7, 3);
  assert.equal(text.cells.length, 21);
  assert.equal(text.cells.filter(item => item === text.cells[text.answer]).length, 1);
  assert.equal(validGuess(secretDigits(rng, 6), 6), true);
  assert.deepEqual(compareGuess("012345", "543210"), { a: 0, b: 6 });
  for (const clues of [6, 7, 10]) {
    for (let index = 0; index < 30; index++) {
      const { givens } = sudoku(rng, clues);
      assert.equal(givens.filter(Boolean).length, clues);
      assert.equal(sudokuSolutions(givens), 1);
    }
  }
  const rotation = rotationQuestion(rng, 270);
  assert.deepEqual(rotation.answer, rotateClockwise(rotateClockwise(rotateClockwise(rotation.shape))));
});

function random(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

test("十类数字推理分别生成十题，混合训练覆盖各题型", () => {
  const rng = random(104);
  const keys = Object.keys(reasoningTypes);
  for (const key of keys) {
    const questions = reasoningSet([key], rng);
    assert.equal(new Set(questions.map(item => item.key)).size, 10);
    assert.ok(questions.every(item => item.variant === reasoningTypes[key] && item.options.includes(item.answer) && new Set(item.options).size === 4));
    if (key === "levels") {
      for (const question of questions) {
        const values = question.prompt.split("，").slice(0, -1).map(Number);
        assert.equal(Number(question.answer), values.at(-1) * 2 - values.at(-2) + 1);
      }
    }
  }
  assert.equal(new Set(reasoningSet(keys, rng).map(item => item.variant)).size, 10);
  assert.throws(() => reasoningSet([]), /至少/);
});

test("舒尔特牌组完整，滚动点对后只把对应格加16，错点原样，记忆按序", () => {
  for (let width = 3; width <= 9; width++) {
    assert.deepEqual([...tiles(width, random(width))].sort((a, b) => a - b), Array.from({ length: width ** 2 }, (_, i) => i + 1));
  }
  const board = tiles(4, random(1));
  const original = [...board];
  const first = board.indexOf(1);
  assert.equal(rollingHit(board, board.indexOf(2), 1), false);
  assert.deepEqual(board, original);
  assert.equal(rollingHit(board, first, 1), true);
  assert.equal(board[first], 17);
  assert.equal(memoryHit(original, first, 1), true);
  assert.equal(memoryHit(original, first, 2), false);
});

test("猜数字示例、非法重复、前导零与位置判分", () => {
  assert.deepEqual(compareGuess("1234", "1234"), { a: 4, b: 0 });
  assert.deepEqual(compareGuess("1234", "4521"), { a: 0, b: 3 });
  assert.equal(validGuess("0123"), true);
  assert.equal(validGuess("1123"), false);
  assert.throws(() => compareGuess("0123", "1123"), /互不重复/);
  assert.equal(new Set(secretDigits(random(4))).size, 4);
});

test("24点支持分数中间值、除零拒绝及两种模式有解", () => {
  assert.equal(operations.length, 4);
  assert.deepEqual(combine(fraction(8), fraction(3), "÷"), { n: 8, d: 3 });
  assert.deepEqual(combine(fraction(3), fraction(8, 3), "−"), { n: 1, d: 3 });
  assert.deepEqual(combine(fraction(8), fraction(1, 3), "÷"), { n: 24, d: 1 });
  assert.equal(combine(fraction(1), fraction(0), "÷"), null);
  const rng = random(5);
  for (const mode of ["normal", "challenge"]) {
    let previous = "";
    const next = [rng, () => 0, () => 0, () => 0];
    for (const draw of next) {
      const { values, hint, key } = puzzle24(mode, { random: draw, previous });
      assert.equal(values.length, 4);
      assert.equal(mode === "challenge", values.some(value => value >= 10));
      assert.ok(hint && solution24(values));
      assert.notEqual(key, previous);
      previous = key;
    }
  }
});

test("网页数独唯一可解、旋转图可判答案、斯特鲁普兼有一致与不一致", () => {
  const rng = random(72);
  const matches = new Set();
  for (let i = 0; i < 12; i++) {
    const { answer, givens } = sudoku(rng);
    assert.equal(sudokuSolutions(givens), 1);
    assert.equal(sudokuSolutions(answer), 1);
    assert.ok(givens.every((value, index) => value === 0 || value === answer[index]));
    const rotation = rotationQuestion(rng);
    assert.deepEqual(rotation.answer, rotateClockwise(rotation.shape));
    assert.equal(new Set(rotation.options.map(value => value.join(""))).size, 4);
    const stroop = stroopQuestion(rng);
    matches.add(stroop.word === stroop.answer);
  }
  assert.equal(matches.size, 2);
});

test("活动成绩按项目和关卡计算最佳，备份兼容旧记录", () => {
  const today = new Date(2026, 11, 24, 18);
  const record = { id: "a", game: "schulte", mode: "3", elapsed: 3000, score: 9, total: 9, passed: true, at: +today };
  const yesterday = { ...record, id: "b", elapsed: 2000, at: +today - 86400000 };
  assert.equal(validActivity(record), true);
  assert.equal(validActivity({ ...record, mode: "100" }), false);
  assert.deepEqual(bestTimes([record, yesterday, { ...record, mode: "4", elapsed: 1 }], "schulte", "3", today),
    { best: 2000, today: 3000 });
  assert.deepEqual(decodeBackup(serializeBackup([], [record])), { attempts: [], activities: [record] });
  assert.deepEqual(decodeBackup(serializeBackup([])), { attempts: [], activities: [] });
});

test("9×9 数独的四档均生成唯一解，已知格与完整答案一致", () => {
  for (const { clues } of Object.values(mindLevels.sudoku)) {
    for (let seed = 1; seed <= 8; seed++) {
      const { givens, answer } = sudoku(random(seed), clues, 9);
      assert.equal(givens.length, 81);
      assert.equal(givens.filter(Boolean).length, clues);
      assert.ok(givens.every((value, index) => !value || value === answer[index]));
      assert.equal(sudokuSolutions(givens), 1);
      assert.equal(sudokuSolutions(answer), 1);
    }
  }
});

test("闪电心算九档均有十屏和唯一正确总和", () => {
  for (let level = 1; level <= 9; level++) {
    const { numbers, answer, options } = flashLevelQuestion(`level${level}`, random(level));
    assert.equal(numbers.length, 10);
    assert.ok(numbers.every(frame => frame.length === (level >= 7 ? 2 : 1)));
    assert.ok(numbers.flat().every(value => String(Math.abs(value)).length === (level - 1) % 3 + 1));
    assert.equal(numbers.flat().some(value => value < 0), level >= 4 && level <= 6);
    assert.equal(answer, numbers.flat().reduce((sum, value) => sum + value, 0));
    assert.equal(new Set(options).size, 4);
    assert.ok(options.includes(answer));
  }
});

test("大图分解有三个可旋转匹配的候选和唯一局外图形，多组匹配有八组且没有歧义", () => {
  function rotationKey(shape) {
    const variants = [shape.join("")];
    for (let count = 0; count < 3; count++) {
      shape = rotateClockwise(shape);
      variants.push(shape.join(""));
    }
    return variants.sort()[0];
  }
  function quadrant(shape, row, col) {
    return [0, 1, 2].flatMap(index => shape.slice((row + index) * 6 + col, (row + index) * 6 + col + 3));
  }
  for (let seed = 1; seed <= 24; seed++) {
    const q = rotationLevelQuestion("level3", random(seed));
    const quadrants = [quadrant(q.shape, 0, 0), quadrant(q.shape, 0, 3),
      quadrant(q.shape, 3, 0), quadrant(q.shape, 3, 3)].map(rotationKey);
    assert.equal(new Set(quadrants).size, 4);
    assert.equal(q.options.length, 4);
    assert.equal(new Set(q.options.map(rotationKey)).size, 4);
    assert.deepEqual(q.options.filter(option => !quadrants.includes(rotationKey(option))), [q.answer]);

    const { cards } = rotationLevelQuestion("level4", random(seed));
    assert.equal(cards.length, 16);
    assert.equal(new Set(cards.map(card => card.shape.join(""))).size, 16);
    assert.equal(new Set(cards.map(card => card.pair)).size, 8);
    for (const card of cards) {
      const matching = cards.filter(other => other !== card && rotationKey(other.shape) === rotationKey(card.shape));
      assert.equal(matching.length, 1);
      assert.equal(matching[0].pair, card.pair);
    }
  }
});

test("斯特鲁普九宫格只有一个目标，配对色各出现两次，新关卡成绩可备份", () => {
  for (let seed = 1; seed <= 10; seed++) {
    const grid = stroopLevelQuestion("level7", random(seed));
    assert.equal(grid.cells.filter(cell => cell.ink === grid.cells[grid.answer].ink).length, 1);
    for (const mode of ["level8", "level9"]) {
      const { cells } = stroopLevelQuestion(mode, random(seed));
      for (const { ink } of cells) assert.equal(cells.filter(cell => cell.ink === ink).length, 2);
    }
  }
  const record = { id: "new-memory", game: "memory", mode: "level7", score: 36, total: 36, elapsed: 9000, at: 10000, passed: true };
  assert.deepEqual(decodeBackup(serializeBackup([], [record])).activities, [record]);
});

test("区分镜像和旋转，连续旋转的总角度与题目一致", () => {
  const seen = new Set();
  for (let seed = 1; seed <= 48; seed++) {
    const mirror = rotationLevelQuestion("level5", random(seed));
    const normal = compareRotation(mirror.shape, mirror.target);
    const reflected = compareRotation(mirror.shape, mirror.target, true);
    seen.add(mirror.answer);
    assert.equal(normal.differences.length === 0 ? 0 : reflected.differences.length === 0 ? 1 : 2, mirror.answer);
    const q = rotationLevelQuestion("level6", random(seed));
    let shape = q.shape;
    for (const turn of q.turns) {
      for (let quarter = 0; quarter < (turn / 90 + 4) % 4; quarter++) shape = rotateClockwise(shape);
    }
    assert.deepEqual(q.answer, shape);
    assert.ok(q.options.includes(q.answer));
    assert.equal(q.options.filter(option => option.join() === shape.join()).length, 1);
  }
  assert.equal(seen.size, 3);
});

test("旋转拼图目标可用三块拼满，每块旋转四次回到原状", () => {
  for (let seed = 1; seed <= 24; seed++) {
    const puzzle = rotationLevelQuestion("level7", random(seed));
    const occupied = new Set();
    for (const { shape, solution, origin } of puzzle.pieces) {
      const sorted = points => points.map(point => point.join()).sort();
      let variant = shape;
      const turns = [];
      for (let turn = 0; turn < 4; turn++) {
        turns.push(sorted(variant).join(";"));
        variant = turnPiece(variant);
      }
      assert.deepEqual(sorted(variant), sorted(shape));
      assert.ok(turns.includes(sorted(solution).join(";")));
      const cells = piecePlacement(solution, origin, puzzle.area, occupied);
      assert.ok(cells?.length);
      for (const cell of cells) occupied.add(cell);
    }
    assert.equal(occupied.size, puzzle.area.filter(Boolean).length);
    assert.equal(piecePlacement([[0, 0], [0, 1]], 3, puzzle.area, new Set()), null);
  }
});

test("立方体的六面法向唯一，相邻或相对选项仅有一个正确", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const q = rotationLevelQuestion("level8", random(seed));
    const normals = foldCubeNet(q.tiles);
    assert.equal(new Set([...normals.values()].map(String)).size, 6);
    const dot = (a, b) => normals.get(a).reduce((sum, vector, i) => sum + vector * normals.get(b)[i], 0);
    const correct = q.options.flatMap((option, index) => {
      if (q.face) return dot(option, q.face) === -1 ? [index] : [];
      const [first, second] = option.split(" 与 ");
      return dot(first, second) === 0 ? [index] : [];
    });
    assert.deepEqual(correct, [q.answer]);
  }
});

test("分解解析标出无法重合的差格，限时混合历史可备份", () => {
  const decomposition = rotationLevelQuestion("level3", random(1));
  const picked = decomposition.options.find(option => option !== decomposition.answer);
  const [fit, odd] = decompositionReplay(decomposition, picked);
  assert.equal(fit.differences.length, 0);
  assert.ok(odd.differences.length > 0);
  const rotationReview = mixRotationModes(random(5)).map((mode, index) => ({
    mode, outcome: index < 3 ? "right" : "skipped", elapsed: index < 3 ? 450 : 0,
  }));
  const record = { id: "mixed-rotation", game: "rotate", mode: "level9", score: 3, total: 8,
    elapsed: 4000, at: 9000, passed: false, rotationReview };
  assert.equal(validActivity(record), true);
  assert.deepEqual(decodeBackup(serializeBackup([], [record])).activities, [record]);
  assert.equal(validActivity({ ...record, score: 5 }), false);
  const cube = rotationLevelQuestion("level8", random(2));
  const detailed = { ...record, review: [
    { prompt: "找出不属于大图的区块", answer: "未作答", expected: "C", elapsed: 0, outcome: "skipped",
      questionFigures: [decomposition.shape], expectedFigures: [decomposition.answer],
      choices: decomposition.options.map((figure, index) => ({ label: String(index + 1), figure })) },
    { prompt: cube.prompt, answer: "未作答", expected: cube.options[cube.answer], elapsed: 0, outcome: "skipped",
      cubeTiles: cube.tiles, choices: cube.options.map(label => ({ label })) },
  ] };
  assert.equal(validActivity(detailed), true);
  assert.deepEqual(decodeBackup(serializeBackup([], [detailed])).activities, [detailed]);
  assert.equal(validActivity({ ...detailed, review: [{ ...detailed.review[1],
    cubeTiles: cube.tiles.map(tile => ({ ...tile, label: "<" })) }] }), false);
});
