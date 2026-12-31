import assert from "node:assert/strict";
import test from "node:test";
import { parseBackup, serializeBackup, summarize, validAttempt, wrongQuestions } from "../learning.js";
import { calculationQuestion } from "../calculation.js";
import { generateQuestion } from "../questions.js";
import { dailyRecommendation, entryOutcome, planQuestions, roundEntries, skillDrill, skillProgress, splitPracticeAttempts,
  trainingLengths, trainingLevels } from "../training-plan.js";

test("每日与限时题组覆盖四个模块，题目唯一且每一题可判分和备份", () => {
  for (const mode of ["daily", "mixed"]) {
    for (const minutes of Object.keys(trainingLengths).map(Number)) {
      for (const level of Object.keys(trainingLevels)) {
        const questions = planQuestions(mode, minutes, level, []);
        const topics = [...new Set(questions.map(question => question.topic))].sort();
        assert.deepEqual(topics, ["analysis", "arithmetic", "toFraction", "toPercent"]);
        assert.equal(questions.length, trainingLengths[minutes]);
        assert.equal(new Set(questions.map(question => question.key)).size, questions.length);
        assert.ok(questions.every(question => question.explanation && question.instruction));
        const entries = roundEntries({ id: "round", mode, level, minutes, started: 0, finished: 1000, expired: false, questions,
          items: questions.map(question => ({ answer: question.answer, elapsed: 100, marked: false })) });
        assert.ok(entries.every(validAttempt), JSON.stringify(entries.find(entry => !validAttempt(entry))));
        assert.ok(entries.every(entry => entryOutcome(entry) === "correct"));
        assert.deepEqual(parseBackup(serializeBackup(entries)), JSON.parse(JSON.stringify(entries)));
      }
    }
  }
});

test("统计按计算题型区分易错与用时偏长，每日优先安排薄弱项", () => {
  const entries = [];
  for (let index = 0; index < 13; index++) {
    // The earlier sample must contain three distinct first attempts.
    const multiply = calculationQuestion("calc", "times21", undefined, () => (index + 0.5) / 90);
    const divide = calculationQuestion("calc", "divide31", undefined, () => (index + 0.5) / 900);
    entries.push({ id: `m-${index}`, at: index, question: multiply, selected: "0", elapsed: 5000 });
    entries.push({ id: `d-${index}`, at: index, question: divide, selected: divide.answer, elapsed: 35000 });
  }
  const progress = skillProgress(entries);
  assert.equal(progress.find(item => item.key === "multiply").reason, "容易算错");
  assert.equal(progress.find(item => item.key === "divide").reason, "用时偏长");
  assert.equal(progress.find(item => item.key === "divide").previous.total, 3);
  assert.equal(dailyRecommendation(entries).focus[0].key, "multiply");
  const adaptive = planQuestions("daily", 20, "normal", entries);
  assert.ok(adaptive.filter(question => ["两位数乘一位数", "两位数乘11"].includes(question.variant)).length >= 5);
  const legacy = { ...generateQuestion("arithmetic"), prompt: "144 ÷ 12", answer: "12" };
  assert.equal(skillProgress([{ id: "old", at: 1, elapsed: 1000, question: legacy, selected: "12" }])
    .find(item => item.key === "divide").recent.total, 1);
});

test("交卷保留跳过、未答、错答和标记，用时和未答项可还原且不污染错题统计", () => {
  const questions = planQuestions("mixed", 5, "normal", []).slice(0, 4);
  const entries = roundEntries({ id: "mixed", mode: "mixed", minutes: 5, level: "normal", started: 0, finished: 300000,
    expired: true, questions, items: [
      { elapsed: 28, skipped: true, marked: true },
      { elapsed: 0, marked: false },
      { elapsed: 50, answer: questions[2].answer, marked: false },
      { elapsed: 200, answer: "0", marked: true },
    ] });
  assert.deepEqual(entries.map(entryOutcome), ["skipped", "unanswered", "correct", "wrong"]);
  assert.deepEqual(entries.map(entry => entry.elapsed), [28, 0, 50, 200]);
  assert.equal(entries[0].run.marked, true);
  assert.equal(entries[1].run.expired, true);
  assert.equal(wrongQuestions(entries).length, 1);
  assert.equal(summarize(entries).total, 2);
  assert.ok(entries.every(validAttempt));
});


test("复练保留自己的正确率，首次作答决定薄弱项，新题检测避开已遇到的题", () => {
  const first = calculationQuestion("calc", "times21");
  const sample = [
    { id: "retry", at: 2, question: first, selected: first.answer, elapsed: 1000 },
    { id: "first", at: 1, question: first, selected: "0", elapsed: 25000 },
    { id: "explicit-review", at: 3, question: calculationQuestion("calc", "times21"), selected: "0", elapsed: 2000, reviewed: true },
  ];
  assert.deepEqual(splitPracticeAttempts(sample).first.map(item => item.id), ["first"]);
  const stats = skillProgress(sample).find(item => item.key === "multiply");
  assert.equal(stats.recent.accuracy, 0);
  assert.equal(stats.review.accuracy, .5);
  for (const [skill, mode] of [["multiply", "calc"], ["base", "fill"], ["toFraction", "calc"]]) {
    const drill = skillDrill(skill, sample);
    assert.equal(drill.mode, mode);
    assert.equal(drill.questions.length, 5);
    assert.equal(new Set(drill.questions.map(item => item.key)).size, 5);
    assert.ok(drill.questions.every(item => !sample.some(entry => entry.question.key === item.key)));
  }
});
