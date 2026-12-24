import test from "node:test";
import assert from "node:assert/strict";
import { reasoningSet, reasoningTypes } from "../reasoning.js";
import { combine, compareGuess, fraction, memoryHit, operations, puzzle24, rollingHit, rotateClockwise,
  rotationQuestion, secretDigits, solution24, stroopQuestion, sudoku, sudokuSolutions, tiles, validGuess } from "../mind-model.js";
import { bestTimes, validActivity } from "../activities.js";
import { decodeBackup, serializeBackup } from "../learning.js";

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
