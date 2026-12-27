import { between, shuffle } from "./reasoning.js";
import { inkColors, stroopQuestion } from "./mind-model.js";
export { rotationLevelQuestion } from "./rotation-levels.js";

const tier = (names, prefix = "level") => Object.fromEntries(names.map((name, index) =>
  [`${prefix}${index + 1}`, { label: `难度 ${index + 1}`, detail: name }]));
const digits = ["个位数", "两位数", "三位数"];
export const mindLevels = {
  sudoku: Object.fromEntries(["初级", "中级", "高级", "骨灰级"].map((label, index) =>
    [`level${index + 1}`, { label, clues: [45, 38, 34, 30][index] }])),
  memory: {
    3: { label: "入门", size: 3, preview: 0 },
    4: { label: "简单", size: 4, preview: 0 },
    5: { label: "一般", size: 5, preview: 0 },
    level4: { label: "提高", size: 4, preview: 8 },
    level5: { label: "困难", size: 5, preview: 8 },
    level6: { label: "最强大脑", size: 5, preview: 5 },
    level7: { label: "yyds", size: 6, preview: 5 },
  },
  flash: tier([...digits, ...digits.map(label => `${label}与负数`), ...digits.map(label => `双列${label}`)]),
  stroop: { standard: { label: "难度 1", detail: "颜色一致性判断" },
    ...Object.fromEntries(Object.entries(tier(["颜色一致性判断", "颜色与含义判断", "双文字关系判断", "三重关系判断",
      "带框颜色选择", "带框双文字判断", "九宫格颜色匹配", "配对消除", "记忆匹配"])).slice(1)) },
  rotate: tier(["基础判断", "旋转匹配", "大图分解", "多组匹配", "旋转还是镜像",
    "连续旋转", "旋转拼图", "立方体展开", "限时混合"]),
};
export const mindLevel = (game, mode) => Object.hasOwn(mindLevels, game) && Object.hasOwn(mindLevels[game], mode) ? mindLevels[game][mode] : undefined;
const levelNumber = mode => Number(mode.slice(5));

export function flashLevelQuestion(mode, random = Math.random) {
  const level = levelNumber(mode);
  const digit = (level - 1) % 3 + 1;
  const columns = level >= 7 ? 2 : 1;
  const numbers = Array.from({ length: 10 }, (_, step) => Array.from({ length: columns }, () =>
    between(10 ** (digit - 1), 10 ** digit - 1, random) * (level >= 4 && level <= 6 && step % 3 === 1 ? -1 : 1)));
  const answer = numbers.flat().reduce((sum, value) => sum + value, 0);
  const offset = Math.max(1, 10 ** (digit - 2));
  return { numbers, answer, options: shuffle([answer, answer - offset, answer + 2 * offset, answer - 3 * offset], random) };
}

export function stroopLevelQuestion(mode, random = Math.random) {
  const level = levelNumber(mode);
  const colors = shuffle(Object.keys(inkColors), random);
  const word = ink => ({ ink, word: colors[between(0, colors.length - 1, random)] });
  const equal = random() < .5;
  const [first, second, third] = colors;
  if (level === 2) {
    const q = stroopQuestion(random);
    const byInk = random() < .5;
    const target = byInk ? q.answer : q.word;
    const named = equal ? target : colors.find(color => color !== target);
    return { prompt: byInk ? `墨色是「${inkColors[named]}」吗？` : `字义是「${inkColors[named]}」吗？`,
      cells: [{ ink: q.answer, word: q.word }], answer: equal };
  }
  if (level === 3 || level === 4 || level === 6) {
    const cells = [word(first), word(second)];
    cells[1].word = equal ? first : second;
    if (level === 4) cells.push(word(equal ? first : third));
    if (level === 6) cells[0].framed = true;
    const prompt = level === 4 ? "左边的墨色同时等于中间的字义和右边的墨色吗？" :
      level === 6 ? "带框文字的墨色与另一文字的字义相同吗？" : "左边的墨色与右边的字义相同吗？";
    return { prompt, cells, answer: equal };
  }
  if (level === 5) {
    const reference = word(first);
    reference.framed = true;
    return { prompt: "选择带框文字的墨色。", cells: [reference], options: colors.slice(0, 4), answer: first };
  }
  if (level === 7) {
    const answer = between(0, 8, random);
    return { prompt: `点出墨色为「${inkColors[first]}」的格子。`, answer, grid: true,
      cells: Array.from({ length: 9 }, (_, index) => word(index === answer ? first : colors[1 + index % 6])) };
  }
  const pairColors = colors.slice(0, level === 8 ? 3 : 4);
  return { prompt: level === 8 ? "依次选择两个墨色相同的格子。" : "记住墨色的位置，翻开墨色相同的两格。",
    pairs: true, memory: level === 9, cells: shuffle([...pairColors, ...pairColors].map(word), random) };
}
