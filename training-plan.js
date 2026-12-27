import { analysisTypes, calculationQuestion, presets } from "./calculation.js";
import { dayKey, isCorrect, summarize } from "./learning.js";
import { generateQuestion, topics } from "./questions.js";

export const trainingModes = { daily: "今日训练", mixed: "限时计算综合练习" };
export const trainingLengths = { 5: 8, 10: 16, 20: 24 };
export const trainingLevels = { easy: "基础", normal: "标准", hard: "进阶" };
export const practiceSkills = {
  toFraction: { name: "百化分", target: 7 },
  toPercent: { name: "分化百", target: 7 },
  add: { name: "加减", target: 12, variants: [["addSub2", "hundred"], ["add3", "sub3", "addSub3"], ["sum", "mixed"]] },
  multiply: { name: "乘法", target: 15, variants: [["times21", "times11"], ["times31", "times15"], ["times22", "estimate"]] },
  divide: { name: "除法", target: 20, variants: [["divide31"], ["divide32"], ["divide53", "divide34"]] },
  base: { name: "基期和增量", target: 27, variants: [["percent", "fractionLow"], ["base", "growth"], ["compareBase", "compareGrowth"]] },
  share: { name: "比重和平均量", target: 27, variants: [["points", "fractionHigh"], ["baseShare", "compareFraction"], ["annual", "mean"]] },
};

const skills = Object.keys(practiceSkills);
const groups = [["toFraction"], ["toPercent"], ["add", "multiply", "divide"], ["base", "share"]];
const levels = Object.keys(trainingLevels);
const skillByVariant = new Map(skills.flatMap(key => {
  const group = practiceSkills[key].variants?.flat() ?? [];
  return group.map(variant => [presets[variant] ?? analysisTypes[variant], key]);
}));

function skillFor(question) {
  if (["toFraction", "toPercent"].includes(question.topic)) return question.topic;
  const known = skillByVariant.get(question.variant);
  if (known) return known;
  if (question.topic === "arithmetic") {
    if (question.prompt.includes("÷")) return "divide";
    if (question.prompt.includes("×")) return "multiply";
    if (question.prompt.includes("+") || question.prompt.includes(" − ")) return "add";
  }
  if (question.topic === "analysis") {
    if (/^(?:analysis|practical):(?:base|baseDifference|growth|rate|interval|combined):/.test(question.key)) return "base";
    if (/^(?:analysis|practical):(?:share|average):/.test(question.key)) return "share";
  }
}

export function splitPracticeAttempts(attempts) {
  const first = [], repeat = [];
  const seen = new Set();
  const ordered = [...attempts].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  for (const entry of ordered) {
    if (entry.selected === null) continue;
    const key = entry.question.key;
    (entry.reviewed || seen.has(key) ? repeat : first).push(entry);
    seen.add(key);
  }
  return { first, repeat };
}

function generateSkillQuestion(key, difficulty, slot, random) {
  const variants = practiceSkills[key].variants?.[levels.indexOf(difficulty)];
  return variants
    ? calculationQuestion(groups[2].includes(key) ? "calc" : "fill", variants[slot % variants.length], undefined, random)
    : generateQuestion(key, random, difficulty);
}

export function skillDrill(key, attempts, random = Math.random) {
  if (!Object.hasOwn(practiceSkills, key)) return null;
  const skill = skillProgress(attempts).find(item => item.key === key);
  const seen = new Set(attempts.map(entry => entry.question.key));
  const questions = [];
  for (let index = 0; index < 400 && questions.length < 5; index++) {
    const question = generateSkillQuestion(key, skill.level, index, random);
    if (seen.has(question.key)) continue;
    seen.add(question.key);
    questions.push(question);
  }
  return { label: skill.name, questions, mode: groups[3].includes(key) ? "fill" : "calc", skill: key };
}

export function skillProgress(attempts) {
  const buckets = Object.fromEntries(skills.map(key => [key, []]));
  const { first, repeat } = splitPracticeAttempts(attempts);
  const repeats = Object.fromEntries(skills.map(key => [key, []]));
  for (const entry of first) {
    const skill = skillFor(entry.question);
    if (skill) buckets[skill].push(entry);
  }
  for (const entry of repeat) {
    const skill = skillFor(entry.question);
    if (skill) repeats[skill].push(entry);
  }
  return skills.map(key => {
    const { name, target } = practiceSkills[key];
    const entries = buckets[key].sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
    const recent = summarize(entries.slice(0, 10));
    const previous = summarize(entries.slice(10, 20));
    const review = summarize(repeats[key].slice(-10));
    const pace = recent.average === null ? 0 : recent.average / (target * 1000);
    const risk = recent.total < 3 ? 1 + (recent.accuracy === null ? 0 : (1 - recent.accuracy) * .5) :
      (1 - recent.accuracy) * 3 + Math.max(0, Math.min(3, pace - 1));
    const reason = recent.total < 3 ? "需要更多样本" : recent.accuracy < .8 && pace > 1
      ? "易错且用时偏长" : recent.accuracy < .8 ? "容易算错" : pace > 1 ? "用时偏长" : "保持手感";
    const level = recent.total < 3 || recent.accuracy < .65 ? "easy" : recent.accuracy >= .9 && pace <= 1 ? "hard" : "normal";
    return { key, name, target, recent, previous, review, reason, level, risk };
  });
}

const prioritySkills = progress => [...progress].sort((a, b) => b.risk - a.risk || a.recent.total - b.recent.total).slice(0, 2);

export function dailyRecommendation(attempts, date = new Date()) {
  const day = dayKey(date);
  const finished = new Set(attempts.filter(entry => entry.run?.mode === "daily" && dayKey(new Date(entry.run.finished)) === day)
    .map(entry => entry.run.id)).size;
  return { finished, focus: prioritySkills(skillProgress(attempts)) };
}

export function planQuestions(mode, minutes, level, attempts, random = Math.random) {
  if (!Object.hasOwn(trainingModes, mode) || !Object.hasOwn(trainingLengths, minutes) ||
      !Object.hasOwn(trainingLevels, level)) throw new RangeError("请选择有效的训练设置。");
  const amount = trainingLengths[minutes];
  const stats = mode === "daily" ? skillProgress(attempts) : [];
  const priorities = prioritySkills(stats);
  const progress = Object.fromEntries(stats.map(item => [item.key, item]));
  const queue = groups.flatMap(group => group);
  const counts = new Map();
  const seen = new Set();
  const result = [];
  for (let index = 0; index < amount; index++) {
    const key = mode === "daily" && index >= queue.length && (index - queue.length) % 2 === 0
      ? priorities[Math.floor((index - queue.length) / 2) % priorities.length].key
      : queue[index % queue.length];
    const { variants } = practiceSkills[key];
    const difficulty = mode === "daily" ? progress[key].level : level;
    const band = variants?.[levels.indexOf(difficulty)];
    const slot = counts.get(key) ?? 0;
    counts.set(key, slot + 1);
    let question;
    for (let retry = 0; retry < 300; retry++) {
      question = band
        ? calculationQuestion(groups[2].includes(key) ? "calc" : "fill", band[(slot + retry) % band.length], undefined, random)
        : generateQuestion(key, random, difficulty);
      if (!seen.has(question.key)) break;
    }
    if (seen.has(question.key)) throw new Error("暂时无法生成足量的不同题目，请重试。");
    seen.add(question.key);
    result.push(question);
  }
  return result;
}

export function roundEntries(round) {
  return round.questions.map((question, index) => {
    const item = round.items[index];
    return {
      id: `${round.id}:${index + 1}`, at: round.finished, elapsed: item.elapsed, question,
      selected: item.answer ?? null,
      ...(item.answer === undefined ? { omitted: item.skipped ? "skipped" : "unanswered" } : {}),
      run: { id: round.id, mode: round.mode, label: trainingModes[round.mode], amount: round.questions.length, position: index + 1,
        started: round.started, finished: round.finished, expired: round.expired, marked: item.marked,
        settings: round.mode === "daily" ? `${round.minutes} 分钟 · 推荐题量` : `${round.minutes} 分钟 · ${trainingLevels[round.level]}` },
    };
  });
}

export function entryOutcome(entry) {
  return entry.omitted ?? (isCorrect(entry.question, entry.selected) ? "correct" : "wrong");
}

export const questionType = question => question.variant ?? topics[question.topic].name;
