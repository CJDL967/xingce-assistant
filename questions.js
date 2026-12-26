export const topics = {
  toFraction: { name: "百化分", detail: "把百分数换成最简分数", mark: "%", tone: "lime" },
  toPercent: { name: "分化百", detail: "把分数快速换成百分数", mark: "½", tone: "violet" },
  arithmetic: { name: "四则速算", detail: "练习加、减、乘、除心算", mark: "×", tone: "peach" },
  reasoning: { name: "数字推理", detail: "练习数列规律", mark: "123", tone: "violet" },
  analysis: { name: "资料分析", detail: "练习增长率、比重与基期量", mark: "chart", tone: "blue" },
};

const fractions = [[1, 2], [1, 4], [3, 4], [1, 5], [2, 5], [3, 5], [4, 5], [1, 8],
  [3, 8], [5, 8], [7, 8], [1, 16], [3, 16], [5, 16], [7, 16], [1, 20], [3, 20], [7, 20],
  [9, 20], [1, 25], [3, 25], [7, 25], [9, 25], [13, 25], [1, 40], [3, 40], [7, 40], [1, 50]];

const integer = (min, max, random) => min + Math.floor(random() * (max - min + 1));
const oneDecimal = value => value.toFixed(1);

function shuffle(items, random) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = integer(0, index, random);
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

const conversionPools = {
  easy: fractions.filter(([, denominator]) => denominator <= 8),
  normal: fractions.filter(([, denominator]) => denominator >= 5 && denominator <= 25),
  hard: fractions.filter(([, denominator]) => denominator >= 16),
};

function conversion(topic, random, level) {
  const pool = Object.hasOwn(conversionPools, level) ? conversionPools[level] : fractions;
  const [numerator, denominator] = pool[integer(0, pool.length - 1, random)];
  const asFraction = ([top, bottom]) => `${top}/${bottom}`;
  const asPercent = ([top, bottom]) => {
    const hundredths = Math.round(top * 10000 / bottom);
    const remainder = hundredths % 100;
    const decimal = remainder ? "." + String(remainder).padStart(2, "0").replace(/0$/, "") : "";
    return `${Math.floor(hundredths / 100)}${decimal}%`;
  };
  const fraction = asFraction([numerator, denominator]);
  const rate = asPercent([numerator, denominator]);
  const toFraction = topic === "toFraction";
  const format = toFraction ? asFraction : asPercent;
  const candidates = fractions.filter(([top, bottom]) => top !== numerator || bottom !== denominator);
  const nearby = candidates.sort(([a, b], [c, d]) =>
    Math.abs(a / b - numerator / denominator) - Math.abs(c / d - numerator / denominator)).slice(0, 8);
  return {
    key: `${topic}:${fraction}`,
    topic,
    prompt: toFraction ? rate : fraction,
    instruction: toFraction ? "换算成最简分数" : "换算成百分数",
    answer: toFraction ? fraction : rate,
    options: shuffle([format([numerator, denominator]), ...shuffle(nearby, random).slice(0, 3).map(format)], random),
    explanation: toFraction
      ? `${rate} = ${rate.slice(0, -1)} ÷ 100，约分得 ${fraction}。`
      : `${numerator} ÷ ${denominator} × 100% = ${rate}。`,
  };
}

function numericQuestion(question, value, step, format, random) {
  const offsets = shuffle([-2, -1, 1, 2, 3, -3], random).slice(0, 3);
  return {
    ...question,
    answer: format(value),
    options: shuffle([value, ...offsets.map(offset => value + offset * step)].map(format), random),
  };
}

function arithmetic(random) {
  const op = ["+", "−", "×", "÷"][integer(0, 3, random)];
  let first = integer(32, 499, random);
  let second = integer(12, first, random);
  let value;
  let step;
  switch (op) {
    case "+":
      value = first + second;
      step = 10;
      break;
    case "−":
      first += second + 20;
      value = first - second;
      step = 10;
      break;
    case "×":
      first = integer(12, 89, random);
      second = integer(3, 19, random);
      value = first * second;
      step = second;
      break;
    case "÷":
      second = integer(3, 19, random);
      value = integer(12, 89, random);
      first = second * value;
      step = 1;
      break;
  }
  const prompt = `${first} ${op} ${second}`;
  return numericQuestion({
    key: `arithmetic:${prompt}`, topic: "arithmetic", prompt, instruction: "计算下列算式",
    explanation: op === "÷"
      ? `${second} × ${value} = ${first}，所以 ${prompt} = ${value}。`
      : `${prompt} = ${value}。`,
  }, value, step, String, random);
}

function analysis(random) {
  const labels = ["公共交通", "商贸物流", "文化旅游"];
  const rows = labels.map(label => {
    const previous = integer(45, 120, random) * 10;
    const current = previous + integer(5, 28, random) * 10;
    return [label, previous, current];
  });
  const index = integer(0, rows.length - 1, random);
  const [label, previous, current] = rows[index];
  const total = rows.reduce((sum, row) => sum + row[2], 0);
  const form = integer(0, 2, random);
  const data = {
    title: "某市服务业分行业营业收入（模拟数据，单位：万元）",
    columns: ["行业", "上年", "本年"],
    rows,
  };
  const question = {
    key: `analysis:${form}:${index}:${rows.flatMap(row => row.slice(1)).join(",")}`,
    topic: "analysis",
    data,
  };
  if (form === 0) {
    const rate = (current - previous) / previous * 100;
    return numericQuestion({
      ...question, instruction: "百分数保留 1 位小数",
      prompt: `本年${label}营业收入同比增长百分之几？`,
      explanation: `增长率 =（本年 − 上年）÷ 上年 =（${current} − ${previous}）÷ ${previous} ≈ ${oneDecimal(rate)}%。`,
    }, rate, 1.5, value => `${oneDecimal(value)}%`, random);
  }
  if (form === 1) {
    const rate = current / total * 100;
    return numericQuestion({
      ...question, instruction: "百分数保留 1 位小数",
      prompt: `本年${label}营业收入占表中三行业合计的比重是多少？`,
      explanation: `比重 = 部分 ÷ 整体 = ${current} ÷ ${total} ≈ ${oneDecimal(rate)}%。`,
    }, rate, 1.5, value => `${oneDecimal(value)}%`, random);
  }
  // Choose an exact growth factor and scale the baseline so the current value is integral.
  const baseline = previous + previous % 20;
  const rate = integer(2, 6, random) * 5;
  const reported = baseline * (100 + rate) / 100;
  return numericQuestion({
    ...question,
    key: `analysis:base:${label}:${baseline}:${rate}`,
    data: undefined,
    instruction: "按题中数据求基期量",
    prompt: `本年某市${label}营业收入为 ${reported} 万元，同比增长 ${rate}%。上年收入为多少万元？`,
    explanation: `基期量 = 现期量 ÷（1 + 增长率）= ${reported} ÷（1 + ${rate}%）= ${baseline} 万元。`,
  }, baseline, 20, String, random);
}

export function generateQuestion(topic, random = Math.random, level) {
  switch (topic) {
    case "arithmetic": return arithmetic(random);
    case "analysis": return analysis(random);
    case "toFraction":
    case "toPercent": return conversion(topic, random, level);
    default: throw new RangeError("未知训练类型");
  }
}
