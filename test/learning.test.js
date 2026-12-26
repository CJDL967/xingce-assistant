import test from "node:test";
import assert from "node:assert/strict";
import { analysisTypes, defaultCustom, difficultyLabels, makePracticalSet, makeSet, normalizeAnswer, oneTableQuestions, practicalTypes, presets, roundedDivision, validateCustom } from "../calculation.js";
import { isCorrect, parseBackup, practiceHistory, practiceRuns, serializeBackup, summarize, weekActivity, wrongQuestions } from "../learning.js";
import { generateQuestion } from "../questions.js";

function random(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

test("百化分与分化百的选项唯一，换算正确", () => {
  const rng = random(350);
  for (let i = 0; i < 150; i++) {
    for (const type of ["toFraction", "toPercent"]) {
      const question = generateQuestion(type, rng);
      const [top, bottom] = (type === "toFraction" ? question.answer : question.prompt).split("/").map(Number);
      const rate = parseFloat(type === "toFraction" ? question.prompt : question.answer);
      assert.equal(top * 10000, Math.round(rate * 100) * bottom);
      assert.equal(new Set(question.options).size, 4);
    }
  }
});

test("全部基础计算预设支持快速、正常和 100 题，检查题池去重边界", () => {
  const rng = random(578);
  for (const key of Object.keys(presets)) {
    // The two-digit round-to-hundred generator has enough distinct operands for 100.
    for (const amount of [10, 15, 100]) {
      const items = makeSet("calc", [key], amount, defaultCustom, rng);
      assert.equal(items.length, amount);
      const unique = ["times11", "times15"].includes(key) ? Math.min(90, amount) : amount;
      assert.equal(new Set(items.map(item => item.key)).size, unique);
      assert.equal(new Set(items.slice(0, unique).map(item => item.key)).size, unique);
      if (amount > unique) assert.notEqual(items[unique - 1].key, items[unique].key);
      for (const item of items) assert.equal(normalizeAnswer(item.answer), item.answer);
    }
  }
});

test("标准和幂运算配置校验除零、非法范围、空选及题量上界", () => {
  assert.match(validateCustom({ ...defaultCustom, operations: [] }), /至少/);
  assert.match(validateCustom({ ...defaultCustom, operations: ["÷"], fixed: 0, mode: "fixed" }), /零/);
  assert.match(validateCustom({ ...defaultCustom, min: 3, max: -3, mode: "range" }), /上限/);
  assert.match(validateCustom({ kind: "power", baseMode: "range", baseMin: -1000, baseMax: 1, powers: [3] }), /999/);
  assert.throws(() => makeSet("calc", ["custom"], 101), /题量/);
  const powers = makeSet("calc", ["custom"], 15, { kind: "power", baseMode: "digits", baseDigits: 2, powers: [2, 3] }, random(8));
  for (const { prompt, answer } of powers) assert.equal(Number(answer), parseInt(prompt, 10) ** (prompt.endsWith("²") ? 2 : 3));
  assert.throws(() => makeSet("calc", ["custom"], 10, { kind: "power", baseMode: "range", baseMin: 5, baseMax: 5, powers: [2] }), /不重复/);
  assert.equal(normalizeAnswer("−00.5000"), "-0.5");
  assert.equal(normalizeAnswer("1e3"), null);
  assert.equal(normalizeAnswer(""), null);
  assert.equal(roundedDivision(-1, 8), "-0.13");
  assert.equal(roundedDivision(1, 8), "0.13");
});

test("资料分析填空的原端具体判定样例与网页判分", () => {
  const base = (current, divisor) => ({ answer: roundedDivision(current * 1000, divisor, 6), tolerance: 3 });
  assert.equal(isCorrect(base(1376, 1553), "886"), true);
  assert.equal(isCorrect(base(8518, 1592), "1"), false);
  assert.equal(isCorrect({ answer: roundedDivision(9922 * 178, 1178, 6), tolerance: 3 }, "1500"), true);
  assert.equal(isCorrect({ answer: roundedDivision(100, 19, 6), tolerance: 2 }, "5.3"), true);
  assert.equal(isCorrect({ answer: roundedDivision(310 * 1126, 814 * 1097, 6), tolerance: 3 }, "0.391"), true);
  assert.equal(isCorrect({ answer: roundedDivision(138, 282, 6), tolerance: 2 }, "0.489"), true);
  assert.ok(193 * 179 * 1170 > 198 * 170 * 1179);
  assert.ok(577 * 1059 > 420 * 1104);
  assert.equal(isCorrect({ answer: "100", tolerance: 3 }, "97"), true);
  assert.equal(isCorrect({ answer: "100", tolerance: 3 }, "103.000001"), false);
});

test("填空各题型可成组，年均增长率和年平均量含图表，比较题为二选一", () => {
  const rng = random(92);
  for (const key of Object.keys(analysisTypes)) {
    if (key === "comprehensive") continue;
    const variable = ["annual", "mean"].includes(key);
    const questions = makeSet("fill", [key], variable ? 5 : 10, defaultCustom, rng);
    for (const question of questions) {
      if (variable) assert.equal(question.data.chart, true);
      if (["compareGrowth", "compareBase"].includes(key)) assert.deepEqual(question.options, ["大于", "小于"]);
      if (question.input) assert.equal(isCorrect(question, question.answer), true);
    }
  }
});

test("填空支持自定义 1 至 100 题，保留基础计算的题量边界", () => {
  const rng = random(738);
  for (const key of Object.keys(analysisTypes).filter(key => key !== "comprehensive")) {
    assert.equal(makeSet("fill", [key], 1, defaultCustom, rng).length, 1);
    const full = makeSet("fill", [key], 100, defaultCustom, rng);
    assert.equal(full.length, 100);
    assert.equal(new Set(full.map(item => item.key)).size, 100);
  }
  for (const amount of [0, 1.5, 101]) assert.throws(() => makeSet("fill", ["base"], amount), /题量/);
  assert.throws(() => makeSet("calc", ["addSub2"], 1), /题量/);
});

test("一表通随机复盘样例与自定义 13 项结果", () => {
  const randomResult = oneTableQuestions([565, 674, 14.7, 43.4]);
  assert.deepEqual(randomResult.slice(0, 2).map(q => Number(q.answer).toFixed(2)), ["492.59", "470.01"]);
  assert.equal(isCorrect(randomResult[0], "493"), true);
  assert.equal(isCorrect(randomResult[1], "1"), false);
  const custom = oneTableQuestions([100, 200, 10, 20]);
  assert.deepEqual(custom.map(q => Number(q.answer).toFixed(2)),
    ["90.91", "166.67", "9.09", "33.33", "50.00", "54.55", "-4.55", "-8.33", "257.58", "75.76", "32.00", "16.47", "32.00"]);
  assert.ok(oneTableQuestions([0, 0, 10, 20]).some(q => q.answer === "无法计算"));
});

test("实战题七种类型、随机、三档难度、两种呈现均能生成合法选项和备份", () => {
  const rng = random(1229);
  for (const type of Object.keys(practicalTypes)) for (const difficulty of Object.keys(difficultyLabels)) {
    for (const presentation of ["material", "formula"]) {
      const questions = makePracticalSet({ type, difficulty, presentation, amount: 25 }, rng);
      for (const question of questions) {
        assert.equal(new Set(question.options).size, 4);
        assert.ok(question.options.includes(question.answer));
        assert.equal(question.data && presentation, question.data ? "material" : undefined);
      }
      const entries = questions.map((question, i) => ({ id: `id-${i}`, question, selected: question.answer, at: i, elapsed: 12 }));
      assert.deepEqual(parseBackup(serializeBackup(entries)), JSON.parse(JSON.stringify(entries)));
    }
  }
  assert.throws(() => makePracticalSet({ type: "base", difficulty: "normal", presentation: "material", amount: 51 }), /题量/);
});

test("统计、分组历史及错题掌握状态按真实判分更新", () => {
  const question = { ...generateQuestion("toFraction", random(2)) };
  const wrong = question.options.find(item => item !== question.answer);
  const run = { id: "run", mode: "calc", label: "样例", amount: 10, started: 1234, settings: "正序键盘" };
  const entries = [
    { question, selected: wrong, elapsed: 1000, at: 2000, id: "a", run: { ...run, position: 1 } },
    { question, selected: question.answer, elapsed: 2000, at: 3000, id: "b", run: { ...run, position: 2 } },
  ];
  assert.deepEqual(summarize(entries), { total: 2, correct: 1, accuracy: .5, average: 1500, elapsed: 3000 });
  assert.deepEqual(wrongQuestions(entries).map(item => [item.misses, item.resolved]), [[1, true]]);
  const removed = { [question.key]: entries[0].at };
  assert.deepEqual(wrongQuestions(entries, removed), []);
  const laterMiss = { ...entries[0], id: "c", at: 4000 };
  assert.deepEqual(wrongQuestions([...entries, laterMiss], removed), [{ attempt: laterMiss, misses: 1, resolved: false }]);
  assert.equal(practiceRuns(entries, "calc")[0].entries.length, 2);
  assert.equal(weekActivity(entries, new Date(3000)).at(-1).count, 2);
  assert.deepEqual(parseBackup(serializeBackup(entries)), entries);
  assert.throws(() => parseBackup('{"version":0}'), /格式/);
});

test("按题型汇总、匹配为空以及每页 10 条，且实战全量与过滤统计独立", () => {
  const question = generateQuestion("toFraction", random(21));
  const wrong = question.options.find(value => value !== question.answer);
  const basic = Array.from({ length: 13 }, (_, i) => ({
    id: String(i), question, selected: i === 0 ? wrong : question.answer, at: i, elapsed: 1000,
    run: { id: String(i), mode: "calc", label: i < 2 ? "两位数加减" : "三位数加法", amount: 1, position: 1, started: i },
  }));
  assert.equal(practiceHistory(basic, "calc").visible.length, 10);
  assert.equal(practiceHistory(basic, "calc", "", 2).visible.length, 3);
  const two = practiceHistory(basic, "calc", "两位数加减", 2);
  assert.equal(two.page, 1);
  assert.equal(two.matching.length, 2);
  assert.equal(two.filteredStats.accuracy, .5);
  assert.equal(practiceHistory(basic, "calc", "凑整百练习").filteredStats.accuracy, null);
  const practical = Array.from({ length: 10 }, (_, i) => ({
    id: String(i), question, selected: [0, 5, 6].includes(i) ? question.answer : wrong, at: i, elapsed: 1600,
    run: { id: i < 5 ? "first" : "second", mode: "practical", label: i < 5 ? "随机" : "基期量",
      amount: 5, position: i % 5 + 1, started: i < 5 ? 0 : 1 },
  }));
  const selected = practiceHistory(practical, "practical", "随机");
  const empty = practiceHistory(practical, "practical", "拉动增长");
  assert.equal(selected.matching.length, 1);
  assert.equal(selected.filteredStats.accuracy, .2);
  assert.equal(empty.matching.length, 0);
  assert.deepEqual(empty.overallStats, { total: 10, correct: 3, accuracy: .3, average: 1600, elapsed: 16000 });
});
