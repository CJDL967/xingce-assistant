export const reasoningTypes = {
  basic: "基础数列", levels: "多级数列", powers: "幂次数列", recurrence: "递推数列",
  factors: "因数分解", fractions: "分数数列", partition: "机械划分", multiple: "多重数列",
  figure: "图形数列", cycle: "周期数列",
};

export function shuffle(items, random = Math.random) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

export const between = (min, max, random = Math.random) => min + Math.floor(random() * (max - min + 1));

export function reasoningQuestion(type, random = Math.random) {
  if (!Object.hasOwn(reasoningTypes, type)) throw new RangeError("未知数字推理题型");
  const a = between(2, 18, random);
  const d = between(2, 9, random);
  const sequence = fn => Array.from({ length: 6 }, (_, index) => fn(index));
  let values;
  let format = String;
  let explanation;
  switch (type) {
    case "basic":
      values = sequence(i => a + d * i);
      explanation = `相邻两项的差固定为 ${d}。`;
      break;
    case "levels":
      values = sequence(i => a + d * i + i * (i - 1) / 2);
      explanation = `相邻差从 ${d} 开始，每次增加 1。`;
      break;
    case "powers":
      values = sequence(i => (i + 1) ** 2 + a);
      explanation = `第 n 项为 n² + ${a}。`;
      break;
    case "recurrence":
      values = [a, a + d];
      while (values.length < 6) values.push(values.at(-1) + values.at(-2));
      explanation = "从第三项起，每一项等于前两项之和。";
      break;
    case "factors":
      values = sequence(i => (i + a) * (i + a + d));
      explanation = `两组连续整数分别从 ${a} 和 ${a + d} 开始，对应位置相乘。`;
      break;
    case "fractions":
      values = sequence(i => a + d * i);
      format = value => `${value}/${a + d + 6}`;
      explanation = `分母保持不变，分子每项加 ${d}。`;
      break;
    case "partition":
      values = sequence(i => (a + i) * 100 + (10 + d * i));
      explanation = `每项从右往左分成两位和其余数字。左半每次加 1，右半每次加 ${d}。`;
      break;
    case "multiple":
      values = [a, a * d, a + 2, a * d + 3, a + 4, a * d + 6];
      explanation = "奇数项每次加 2，偶数项每次加 3。";
      break;
    case "figure": {
      const shapes = shuffle(["●", "▲", "■"], random);
      const phase = between(0, 5, random);
      values = sequence(i => phase + i);
      format = value => shapes[value % 3].repeat(Math.floor(value / 3) + 1);
      explanation = `形状按 ${shapes.join("、")} 循环，每完成一轮，每项多一个相同图形。`;
      break;
    }
    case "cycle":
      values = [a, a + d, a - d, a, a + d, a - d];
      explanation = "前三项为一组，之后依序循环。";
      break;
  }
  const value = values.pop();
  const answer = format(value);
  const offsets = type === "figure" ? [-1, 1, 2] : [-1, 1, d + 1];
  const options = shuffle([answer, ...offsets.map(offset => format(value + offset))], random);
  const prompt = `${values.map(format).join(type === "figure" ? "　" : "，")}，□`;
  return {
    key: `reasoning:${type}:${prompt}`, topic: "reasoning", variant: reasoningTypes[type],
    prompt, instruction: "选择数列中的下一项", answer, options, explanation: `${explanation} 所求为 ${answer}。`,
  };
}

export function reasoningSet(keys, random = Math.random) {
  if (!keys.length || keys.some(key => !Object.hasOwn(reasoningTypes, key))) throw new Error("请至少选择一种题型。");
  const distinct = new Map();
  for (const type of shuffle([...new Set(keys)], random)) {
    const question = reasoningQuestion(type, random);
    distinct.set(question.key, question);
  }
  for (let tries = 0; tries < 800 && distinct.size < 10; tries++) {
    const item = reasoningQuestion(keys[between(0, keys.length - 1, random)], random);
    if (!distinct.has(item.key)) distinct.set(item.key, item);
  }
  if (distinct.size < 10) throw new Error("暂未生成足量的不重复题目，请重试。");
  return shuffle([...distinct.values()], random);
}
