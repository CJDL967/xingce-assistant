import test from "node:test";
import assert from "node:assert/strict";
import { analysisTypes, calculationQuestion, defaultCustom, difficultyLabels, makePracticalSet, makeSet, normalizeAnswer, oneTableQuestions, practicalTypes, presets, roundedDivision, validateCustom } from "../calculation.js";
import { acceptedAnswerRange, isCorrect, memorySchedule, parseBackup, practiceDeletionImpact, practiceHistory, practiceRuns, reviewQueues, serializeBackup, summarize, weekActivity, wrongQuestions } from "../learning.js";
import { generateQuestion } from "../questions.js";

function random(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

test("删除题组预览重算统计与待复习/已掌握，保留已有错题移除记录", () => {
  const question = generateQuestion("toFraction", random(8));
  const removed = { ...question, key: "previously-removed" };
  const other = { ...question, key: "only-miss-in-deleted-run" };
  const miss = question.options.find(option => option !== question.answer);
  const attempts = [
    { id: "a", at: 1, elapsed: 1000, question, selected: miss, run: { id: "earlier", mode: "calc", position: 1 } },
    { id: "b", at: 2, elapsed: 2000, question, selected: question.answer, run: { id: "selected", mode: "calc", position: 1 } },
    { id: "c", at: 3, elapsed: 2000, question: other, selected: miss, run: { id: "selected", mode: "calc", position: 2 } },
    { id: "d", at: 4, elapsed: 1000, question: removed, selected: miss, run: { id: "unselected", mode: "fill", position: 1 } },
  ];
  const impact = practiceDeletionImpact(attempts, "calc", new Set(["selected", "unselected"]), { [removed.key]: 4 });
  assert.deepEqual(impact.groups.map(group => group.id), ["selected"]);
  assert.deepEqual([...impact.ids], ["b", "c"]);
  assert.equal(impact.answered, 2);
  assert.deepEqual(impact.before, { total: 4, correct: 1, accuracy: .25, average: 1500, elapsed: 6000 });
  assert.deepEqual(impact.after, { total: 2, correct: 0, accuracy: 0, average: 1000, elapsed: 2000 });
  assert.deepEqual(impact.mistakesBefore, { open: 1, mastered: 1 });
  assert.deepEqual(impact.mistakesAfter, { open: 1, mastered: 0 });
});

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

test("可接受范围与判题共用精确边界，含负数、小数和零", () => {
  const check = (question, min, max, below, above) => {
    assert.deepEqual(acceptedAnswerRange(question), { min, max });
    assert.equal(isCorrect(question, min), true);
    assert.equal(isCorrect(question, max), true);
    assert.equal(isCorrect(question, below), false);
    assert.equal(isCorrect(question, above), false);
  };
  check({ answer: "100", tolerance: 5 }, "95", "105", "94.99999999999999999999", "105.00000000000000000001");
  check({ answer: "-100", tolerance: 5 }, "-105", "-95", "-105.0001", "-94.9999");
  check({ answer: "0.391234", tolerance: 3 }, "0.37949698", "0.40297102", "0.379496979", "0.402971021");
  check({ answer: "0", tolerance: 5 }, "0", "0", "-0.00001", "0.00001");
  for (const [answer, min, max] of [["0.391234", "0.38", "0.402"], ["-0.391234", "-0.402", "-0.38"],
    ["0.003448", "0.00337904", "0.00351696"], ["100", "97", "103"]]) {
    const question = { answer, tolerance: answer === "0.003448" ? 2 : 3 };
    assert.deepEqual(acceptedAnswerRange(question, 3), { min, max });
    assert.equal(isCorrect(question, min), true);
    assert.equal(isCorrect(question, max), true);
  }
  assert.equal(isCorrect({ input: "numeric", answer: "5.00" }, "005"), true);
  assert.equal(isCorrect({ input: "numeric", answer: "5.00" }, "5.0001"), false);
  assert.equal(isCorrect({ answer: "01" }, "1"), false);
  assert.equal(acceptedAnswerRange({ answer: "100" }), null);
  assert.equal(acceptedAnswerRange({ answer: "无法计算", tolerance: 5 }), null);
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
      if (["percent", "fractionLow", "fractionHigh"].includes(key)) {
        const suggested = question.explanation.match(/≈ (\d+(?:\.\d+)?)/)[1];
        assert.equal(isCorrect(question, suggested), true);
      }
    }
  }
  const samples = [0, 0, 0, 0, 0, 0.9999];
  const tiny = calculationQuestion("fill", "fractionLow", defaultCustom, () => samples.shift());
  assert.match(tiny.instruction, /保留 4 位/);
  assert.match(tiny.explanation, /≈ 0\.0034/);
  assert.equal(isCorrect(tiny, "0.0034"), true);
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


test("复练队列区分错题、跳过和标记，按原题序合并去重", () => {
  const make = (id, selected, omitted, marked = false) => ({
    id, question: { key: id, answer: "12" }, selected, omitted, run: { marked },
  });
  const skipped = make("第一题", null, "skipped", true);
  const wrong = make("第二题", "2");
  const markedCorrect = make("第三题", "12", undefined, true);
  const plainOmitted = make("第四题", null, "unanswered");
  const markedOmitted = make("第五题", null, "unanswered", true);
  const queues = reviewQueues([skipped, wrong, markedCorrect, plainOmitted, markedOmitted, { ...wrong }]);
  assert.deepEqual(queues.wrong, [wrong]);
  assert.deepEqual(queues.skipped, [skipped]);
  assert.deepEqual(queues.marked, [skipped, markedCorrect, markedOmitted]);
  assert.deepEqual(queues.all, [skipped, wrong, markedCorrect, markedOmitted]);
});


test("间隔复习回放旧记录，到期答对延长、提前答对不延后、再次答错缩短", () => {
  const day = 86_400_000;
  const retry = 20 * 60_000;
  const start = 1_800_000_000_000;
  const question = { key: "growth", input: "numeric", answer: "100", tolerance: 3 };
  const entry = (id, selected, at) => ({ id, question, selected, at });
  const missed = entry("first", "80", start);
  const correct = entry("correct", "99", start + 1000);
  const early = entry("early", "103", correct.at + day - 1);
  const due = entry("due", "102", correct.at + day);
  const lapse = entry("lapse", "50", due.at + 100);
  const ignored = entry("skipped", null, lapse.at + retry);
  assert.deepEqual(memorySchedule([missed], {}, start).due.map(card => card.dueAt), [start]);
  assert.equal(memorySchedule([correct, early, missed], {}, early.at).upcoming[0].dueAt, correct.at + day);
  assert.equal(memorySchedule([missed, early, correct], {}, due.at).due[0].dueAt, due.at);
  assert.equal(memorySchedule([due, early, correct, missed], {}, due.at).upcoming[0].dueAt, due.at + 3 * day);
  assert.equal(memorySchedule([due, early, correct, missed, lapse], {}, lapse.at).upcoming[0].dueAt, lapse.at + retry);
  assert.equal(memorySchedule([ignored, due, early, correct, missed, lapse], {}, ignored.at).due[0].step, 0);
  assert.deepEqual(memorySchedule([correct, early, missed], { growth: missed.at }, early.at), { due: [], upcoming: [] });
  assert.deepEqual(memorySchedule([correct, early], {}, early.at), { due: [], upcoming: [] });
});

test("间隔复习按最早到期排序且长期复习最多间隔 90 天", () => {
  const day = 86_400_000;
  const start = 1_800_000_000_000;
  const question = { key: "tracked", answer: "a" };
  const entries = [{ id: "miss", question, selected: "b", at: start }];
  let at = start + 1000;
  for (const interval of [1, 3, 7, 14, 30, 60, 90, 90]) {
    entries.push({ id: String(at), question, selected: "a", at });
    const next = memorySchedule(entries, {}, at).upcoming[0].dueAt;
    assert.equal(next, at + interval * day);
    at = next;
  }
  entries.push({ id: "earlier", question: { ...question, key: "earlier" }, selected: "b", at: start + 1 });
  entries.push({ id: "later", question: { ...question, key: "later" }, selected: "b", at: start + 2 });
  assert.deepEqual(memorySchedule(entries, {}, at).due.map(card => card.question.key), ["earlier", "later", "tracked"]);
});
