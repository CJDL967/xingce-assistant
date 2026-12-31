export const presets = {
  addSub2: "两位数加减", hundred: "凑整百练习",
  add3: "三位数加法", sub3: "三位数减法", addSub3: "三位数加减",
  sum: "多数相加", mixed: "混合加减", times21: "两位数乘一位数",
  times31: "三位数乘一位数", times11: "两位数乘11", times15: "两位数乘15",
  times22: "两位数乘两位数", divide31: "三位数除一位数",
  divide32: "三位数除两位数", estimate: "乘法估算", divide53: "五位数除三位数",
  divide34: "三位数除四位数", custom: "自定义",
};

export const analysisTypes = {
  comprehensive: "综合（一表通算）",
  base: "估算前期量", growth: "估算增长量", points: "百分点计算",
  compareGrowth: "增量比大小", compareBase: "基期比大小", annual: "年均增长率",
  percent: "百分比计算", fractionLow: "分数计算：分子小于分母", fractionHigh: "分数计算：分子大于分母",
  baseShare: "基期比重", compareFraction: "分数比大小", mean: "年平均量",
};

export const defaultCustom = { digits: 2, operations: ["+"], mode: "digits", secondDigits: 2, fixed: 11, min: 2, max: 20 };

export function validateCustom(value) {
  if (value.kind === "power") {
    if (!value.powers.length || !value.powers.every(power => [2, 3].includes(power))) return "请选择平方或立方。";
    if (value.baseMode === "digits") return [1, 2, 3].includes(value.baseDigits) ? "" : "请选择 1 至 3 位底数。";
    if (value.baseMode !== "range" || ![value.baseMin, value.baseMax].every(n => Number.isInteger(n) && Math.abs(n) <= 999) ||
      value.baseMin > value.baseMax) return "底数为 −999 至 999 的整数，且下限不能大于上限。";
    return "";
  }
  const digits = [1, 2, 3, 4];
  if (!digits.includes(value.digits) || !value.operations.length ||
      !value.operations.every(op => ["+", "−", "×", "÷"].includes(op))) return "请选择第一个数的位数和至少一种运算。";
  if (value.mode === "digits") return digits.includes(value.secondDigits) ? "" : "请选择第二个数的位数。";
  const valid = n => Number.isInteger(n) && n >= -9999 && n <= 9999;
  if (value.mode === "fixed") {
    if (!valid(value.fixed)) return "固定值须为 −9999 至 9999 的整数。";
    return value.fixed === 0 && value.operations.includes("÷") ? "包含除法时，固定值不能为零。" : "";
  }
  if (value.mode !== "range" || !valid(value.min) || !valid(value.max) || value.min > value.max) {
    return "请输入 −9999 至 9999 的整数范围，且下限不能大于上限。";
  }
  return value.min === 0 && value.max === 0 && value.operations.includes("÷") ? "包含除法时，范围须包含非零值。" : "";
}

// Grade decimal strings exactly. Extra trailing zeros do not change the answer.
export function normalizeAnswer(raw) {
  const value = raw.trim().replace("−", "-");
  if (value.length > 20 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^[+-]/, "").split(".");
  const leading = whole.replace(/^0+/, "") || "0";
  const trailing = fraction.replace(/0+$/, "");
  if (leading === "0" && !trailing) return "0";
  return `${negative ? "-" : ""}${leading}${trailing ? `.${trailing}` : ""}`;
}

export function roundedDivision(numerator, denominator, decimals = 2) {
  const negative = (numerator < 0) !== (denominator < 0);
  const divisor = BigInt(Math.abs(denominator));
  const scaled = BigInt(Math.abs(numerator)) * 10n ** BigInt(decimals);
  const quotient = scaled / divisor + (scaled % divisor * 2n >= divisor ? 1n : 0n);
  const text = quotient.toString().padStart(decimals + 1, "0");
  const decimal = decimals ? `${text.slice(0, -decimals)}.${text.slice(-decimals)}` : text;
  return normalizeAnswer(`${negative ? "-" : ""}${decimal}`);
}

function numeric(topic, variant, prompt, answer, instruction, explanation, data) {
  return { topic, key: `${topic}:${variant}:${prompt}`, prompt, answer: String(answer),
    instruction, explanation, input: "numeric", data };
}

function helpers(random) {
  const int = (min, max) => min + Math.floor(random() * (max - min + 1));
  return { int, pick: list => list[int(0, list.length - 1)], digits: n => int(n === 1 ? 1 : 10 ** (n - 1), 10 ** n - 1) };
}

function fixedMultiplication(variant, first, second) {
  const prompt = `${first} × ${second}`;
  const answer = first * second;
  return { ...numeric("arithmetic", variant, prompt, answer, "输入计算结果", `${prompt} = ${answer}`),
    variant: presets[variant] };
}

function fixedPool(variant, amount, random) {
  const second = variant === "times11" ? 11 : 15;
  const questions = Array.from({ length: 90 }, (_, index) => fixedMultiplication(variant, 10 + index, second));
  for (let i = questions.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [questions[i], questions[j]] = [questions[j], questions[i]];
  }
  if (amount <= questions.length) return questions.slice(0, amount);
  return [...questions, ...questions.slice(0, amount - questions.length)];
}

function arithmetic(variant, config, random) {
  const { int, pick, digits } = helpers(random);
  const make = (prompt, answer, instruction = "输入计算结果", explanation = `${prompt} = ${answer}`) =>
    numeric("arithmetic", variant, prompt, answer, instruction, explanation);
  if (variant === "hundred") {
    const a = int(11, 98);
    const b = int(1, 2) * 100;
    return make(`${a} + □ = ${b}`, b - a, "填入空格中的数", `${b} − ${a} = ${b - a}。`);
  }
  if (variant === "sum" || variant === "mixed") {
    const terms = Array.from({ length: int(3, 5) }, () => digits(2));
    const ops = terms.slice(1).map((_, index) => variant === "mixed" && (index === 0 || index > 1 && int(0, 1)) ? "−" : "+");
    const prompt = terms.reduce((text, term, i) => i ? `${text} ${ops[i - 1]} ${term}` : String(term), "");
    const answer = terms.reduce((total, term, i) => total + (ops[i - 1] === "−" ? -term : term), 0);
    return make(prompt, answer);
  }
  if (variant === "estimate") {
    const a = digits(2);
    const b = digits(2);
    const round = n => Math.round(n / 10) * 10;
    return make(`${a} × ${b}`, round(a) * round(b), "两个乘数分别取整到十位，再相乘",
      `${a} 取整为 ${round(a)}，${b} 取整为 ${round(b)}，估算结果为 ${round(a) * round(b)}。`);
  }
  let first;
  let second;
  let op;
  if (variant === "custom" && config.kind === "power") {
    const base = config.baseMode === "digits" ? digits(config.baseDigits) : int(config.baseMin, config.baseMax);
    const power = pick(config.powers);
    return make(`${base < 0 ? `(${base})` : base}${power === 2 ? "²" : "³"}`, base ** power);
  }
  if (variant === "custom") {
    first = digits(config.digits);
    op = pick(config.operations);
    if (config.mode === "fixed") second = config.fixed;
    else if (config.mode === "digits") second = digits(config.secondDigits);
    else if (op === "÷" && config.min <= 0 && config.max >= 0) {
      const nonZero = int(config.min, config.max - 1);
      second = nonZero >= 0 ? nonZero + 1 : nonZero;
    } else second = int(config.min, config.max);
  } else if (variant.startsWith("times")) {
    const [a, b] = variant.slice(5);
    first = digits(variant === "times11" || variant === "times15" ? 2 : Number(a));
    second = variant === "times11" ? 11 : variant === "times15" ? 15 : digits(Number(b));

    op = "×";
  } else if (variant.startsWith("divide")) {
    const [a, b] = variant.slice(6);
    first = digits(Number(a));
    second = digits(Number(b));
    op = "÷";
  } else {
    const size = variant === "addSub2" ? 2 : 3;
    first = digits(size);
    second = digits(size);
    op = variant === "add3" ? "+" : variant === "sub3" ? "−" : pick(["+", "−"]);
  }
  const prompt = `${first} ${op} ${second < 0 ? `(${second})` : second}`;
  if (op === "÷") {
    const answer = roundedDivision(first, second);
    const whole = Math.trunc(first / second);
    const remainder = first % second;
    const steps = remainder ? `整数商为 ${whole}，余数为 ${remainder}。用余数除以 ${second} 求小数部分，四舍五入得 ${answer}。`
      : `${second} × ${whole} = ${first}，所以商是 ${answer}。`;
    return make(prompt, answer, "四舍五入，至多保留两位小数", second < 0 ? `${prompt} ≈ ${answer}。` : steps);
  }
  if (second < 10 && (op !== "×" || first < 10) || second < 0) {
    return make(prompt, op === "+" ? first + second : op === "−" ? first - second : first * second);
  }
  if (op === "×") {
    const [value, factor] = second >= 10 ? [second, first] : [first, second];
    const tens = Math.floor(value / 10) * 10;
    const units = value % 10;
    const answer = first * second;
    return make(prompt, answer, undefined, units
      ? `把 ${value} 拆成 ${tens} 和 ${units}，分别乘以 ${factor}，再相加：${tens * factor} + ${units * factor} = ${answer}。`
      : `先算 ${factor} × ${value / 10} = ${answer / 10}，再乘 10 得 ${answer}。`);
  }
  const tens = Math.floor(second / 10) * 10;
  const units = second % 10;
  const intermediate = op === "+" ? first + tens : first - tens;
  const answer = op === "+" ? intermediate + units : intermediate - units;
  return make(prompt, answer, undefined, units
    ? `先算 ${first} ${op} ${tens} = ${intermediate}，再算 ${intermediate} ${op} ${units} = ${answer}。`
    : `${first} ${op} ${tens} = ${answer}。`);
}

function dataAnalysis(variant, random) {
  const { int, pick } = helpers(random);
  const name = variant;
  const base = int(12, 65) * 100;
  const rate = int(2, 30);
  const value = base * (100 + rate) / 100;
  const otherBase = int(9, 84) * 100;
  const otherRate = int(2, 30);
  const otherValue = otherBase * (100 + otherRate) / 100;
  const make = (prompt, answer, explanation, instruction = "输入数值") =>
    numeric("analysis", variant, prompt, answer, instruction, explanation);
  const pickLarger = (a, b) => a === b ? "0" : a > b ? "1" : "2";
  const compareInstruction = "填 1 表示甲较大，2 表示乙较大，0 表示相等";
  switch (name) {
    case "comprehensive": {
      const type = pick(["base", "growth", "baseShare", "mean"]);
      const tasks = {
        base: ["甲的基期量是多少？", base, `基期量 = ${value} ÷（1 + ${rate}%）= ${base}。`],
        growth: ["乙的增长量是多少？", otherValue - otherBase, `增长量 = ${otherValue} − ${otherBase} = ${otherValue - otherBase}。`],
        baseShare: ["甲占甲乙合计的基期比重是多少？", roundedDivision(base * 100, base + otherBase), `用甲基期量除以两项基期量之和，再换算为百分数。`],
        mean: ["甲乙两项的本期平均量是多少？", (value + otherValue) / 2, `平均量 =（${value} + ${otherValue}）÷ 2。`],
      };
      const [prompt, answer, explanation] = tasks[type];
      const table = { title: "某地业务指标（模拟数据）", columns: ["指标", "本期量", "增长率（%）"], rows: [["甲", value, rate], ["乙", otherValue, otherRate]] };
      const instruction = type === "baseShare" ? "填百分数数值，四舍五入至多两位小数" : "输入数值";
      return { ...numeric("analysis", variant, prompt, answer, instruction, explanation, table),
        key: `analysis:${variant}:${type}:${value},${rate},${otherValue},${otherRate}` };
    }
    case "base": {
      const rateTenths = int(35, 650);
      const current = int(1200, 9500);
      const divisor = 1000 + rateTenths;
      const effective = rateTenths / 10;
      const answer = roundedDivision(current * 1000, divisor, 6);
      const prompt = `${current} ÷（1 + ${effective}%）`;
      return {
        ...make(prompt, answer, `基期量 = 现期量 ÷（1 + 增长率）≈ ${roundedDivision(current * 1000, divisor)}。`,
          `现期量 ${current} · 增长率 ${effective}% · 允许误差 ±3%`),
        tolerance: 3, formula: "基期量 = 现期量 ÷（1 + 增长率）",
      };
    }
    case "growth": {
      const rateTenths = int(35, 500);
      const current = int(1200, 9999);
      const effective = rateTenths / 10;
      const amount = roundedDivision(current * rateTenths, 1000 + rateTenths, 6);
      return { ...make(`${current} ÷（1 + ${effective}%）× ${effective}%`, amount,
        `增长量 = 现期量 ÷（1 + 增长率）× 增长率 ≈ ${roundedDivision(current * rateTenths, 1000 + rateTenths)}。`,
        `现期量 ${current} · 增长率 ${effective}% · 允许误差 ±3%`),
        tolerance: 3, formula: "增长量 = 现期量 ÷（1 + 增长率）× 增长率" };
    }
    case "points": return make(`今年增长率为 ${rate}%，去年为 ${otherRate}%。今年较去年变化多少个百分点？`,
      rate - otherRate, `${rate}% − ${otherRate}% = ${rate - otherRate} 个百分点。`);
    case "compareGrowth": {
      const first = int(120, 260);
      const second = first + (int(0, 1) ? 1 : -1) * int(1, 20);
      const r = int(90, 285);
      let s = int(90, 285);
      const left = first * r * (1000 + s);
      const right = second * s * (1000 + r);
      if (left === right) s++;
      const answer = first * r * (1000 + s) > second * s * (1000 + r) ? "大于" : "小于";
      const { input, ...question } = make(`${first}/${(1000 + r) / 1000} × ${r / 10}%　□　${second}/${(1000 + s) / 1000} × ${s / 10}%`,
        answer, `两项分别约为 ${roundedDivision(first * r, 1000 + r)} 和 ${roundedDivision(second * s, 1000 + s)}，选择「${answer}」。`, "比较左右两项的增长量");
      return { ...question, options: ["大于", "小于"] };
    }
    case "compareBase": {
      const a = int(250, 950);
      const b = a + (int(0, 1) ? 1 : -1) * int(3, 180);
      const r = int(30, 350);
      let s = int(30, 350);
      if (a * (1000 + s) === b * (1000 + r)) s++;
      const answer = a * (1000 + s) > b * (1000 + r) ? "大于" : "小于";
      const { input, ...question } = make(`${a}/${(1000 + r) / 1000}　□　${b}/${(1000 + s) / 1000}`, answer,
        `两项基期量分别约为 ${roundedDivision(a * 1000, 1000 + r)} 和 ${roundedDivision(b * 1000, 1000 + s)}。`, "比较左右两项的基期量");
      return { ...question, options: ["大于", "小于"] };
    }
    case "annual": {
      const firstYear = int(2015, 2021);
      const years = int(2, 4);
      const factor = 1 + rate / 100;
      const values = Array.from({ length: years + 1 }, (_, i) => Math.round(base * factor ** i));
      const end = values.at(-1);
      const answer = normalizeAnswer(((Math.pow(end / base, 1 / years) - 1) * 100).toFixed(6));
      return {
        ...make(`求 ${firstYear} 至 ${firstYear + years} 年的年均增长率。`, answer,
          `基期量 ${base}，末期量 ${end}，间隔 ${years} 年。年均增长率 =（末期 ÷ 基期）的 ${years} 次方根 − 1，约为 ${Number(answer).toFixed(2)}%。`,
          "填百分数数值，允许误差 ±3%"),
        tolerance: 3,
        key: `analysis:annual:${firstYear}:${values.join(",")}`,
        data: { chart: true, title: "历年业务量（单位：万元）", columns: ["年份", "业务量"],
          rows: values.map((value, index) => [String(firstYear + index), value]) },
      };
    }
    case "compareFraction": {
      const left = rate * (otherBase / 100);
      const right = otherRate * (base / 100);
      return make(`甲为 ${rate}/${base / 100}，乙为 ${otherRate}/${otherBase / 100}。比较两分数。`,
        pickLarger(left, right),
        `交叉相乘：${rate} × ${otherBase / 100} = ${left}，${otherRate} × ${base / 100} = ${right}。${left === right ? "两数相等" : left > right ? "甲较大" : "乙较大"}。`,
        compareInstruction);
    }
    case "mean": {
      const firstYear = int(2015, 2021);
      const values = Array.from({ length: int(3, 5) }, () => int(420, 1900));
      const total = values.reduce((sum, item) => sum + item, 0);
      const answer = roundedDivision(total, values.length, 6);
      return {
        ...make(`求 ${firstYear} 至 ${firstYear + values.length - 1} 年的年平均量（万元）。`, answer,
          `各年合计 ${total} 万元，除以 ${values.length} 年，约为 ${Number(answer).toFixed(2)} 万元。`,
          "输入年平均量，允许误差 ±1%"),
        tolerance: 1, key: `analysis:mean:${firstYear}:${values.join(",")}`,
        data: { chart: true, title: "历年业务量（单位：万元）", columns: ["年份", "业务量"],
          rows: values.map((value, index) => [String(firstYear + index), value]) },
      };
    }
    case "baseShare": {
      const a = int(120, 500);
      const b = int(600, 980);
      const r = int(25, 170);
      const s = int(25, 170);
      const answer = roundedDivision(a * (1000 + r), b * (1000 + s), 6);
      return { ...make(`${a}/${b} × ${(1000 + r) / 1000}/${(1000 + s) / 1000}`, answer,
        `基期比重 = 现期比重 × 总量增长因子 ÷ 部分增长因子 = ${a}/${b} × ${(1000 + r) / 1000} ÷ ${(1000 + s) / 1000}，约为 ${Number(answer).toFixed(3)}。`,
        "输入小数，允许误差 ±3%"), tolerance: 3 };
    }
    default: {
      const low = int(1, 140);
      const high = int(low + 1, 290);
      const [a, b] = name === "fractionHigh" ? [high, low] : [low, high];
      const percent = name === "percent";
      const numerator = a * (percent ? 100 : 1);
      const tolerance = 2;
      const answer = roundedDivision(numerator, b, 6);
      const standard = Math.round(Number(answer) * 1e6);
      let places = percent ? 1 : 2;
      let rounded = roundedDivision(numerator, b, places);
      // Only recommend a precision that yields an answer within the scoring tolerance.
      while (Math.abs(Math.round(Number(rounded) * 1e6) - standard) * 100 > standard * tolerance) {
        rounded = roundedDivision(numerator, b, ++places);
      }
      return {
        ...make(`${a}/${b} = □${percent ? "%" : ""}`, answer,
          `${a} ÷ ${b}${percent ? " × 100%" : ""} ≈ ${rounded}${percent ? "%" : ""}。`,
          `${percent ? "填百分数的数值部分" : "填小数"}，建议保留 ${places} 位小数；允许误差 ±${tolerance}%`),
        tolerance, ...(name === "fractionLow" ? { initial: "0." } : {}),
        formula: percent ? "百分比 = 分子 ÷ 分母 × 100%" : "分数值 = 分子 ÷ 分母",
      };
    }
  }
}

export const fillQuestionLimits = { min: 1, max: 100 };

export function calculationQuestion(mode, key, config = defaultCustom, random = Math.random) {
  const types = mode === "calc" ? presets : analysisTypes;
  const question = mode === "calc" ? arithmetic(key, config, random) : dataAnalysis(key, random);
  return { ...question, variant: types[key] };
}

export function makeSet(mode, keys, amount, config = defaultCustom, random = Math.random) {
  const generator = { calc: arithmetic, fill: dataAnalysis }[mode];
  const { min, max } = mode === "fill" ? fillQuestionLimits : { min: 5, max: 100 };
  if (!generator || keys.length === 0 || !Number.isInteger(amount) || amount < min || amount > max) throw new Error("请选择支持的题型和题量。");
  if (mode === "calc" && keys.includes("custom")) {
    const error = validateCustom(config);
    if (error) throw new Error(error);
  }
  const types = { calc: presets, fill: analysisTypes }[mode];
  if (keys.some(key => !Object.hasOwn(types, key))) {
    throw new Error("此配置包含不支持的题型，请重新选择。");
  }
  if (mode === "calc" && keys.length === 1 && ["times11", "times15"].includes(keys[0])) {
    return fixedPool(keys[0], amount, random);
  }
  const { pick } = helpers(random);
  const generate = () => calculationQuestion(mode, pick(keys), config, random);
  return collectUnique(amount, generate);
}

export const practicalTypes = {
  random: "随机", base: "基期量", baseDifference: "基期差", growth: "增长量", rate: "增长率",
  interval: "间隔增长率", average: "平均数增长率", combined: "混合增长率",
};
export const difficultyLabels = { easy: "简单", normal: "一般", hard: "困难" };

function choices(question, answers, random) {
  const options = [question.answer, ...answers.filter(value => value !== question.answer)];
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }
  const { input, ...rest } = question;
  return { ...rest, options };
}

function practicalQuestion(type, difficulty, presentation, random) {
  const { int, pick } = helpers(random);
  const key = type === "random" ? pick(Object.keys(practicalTypes).slice(1)) : type;
  const scale = { easy: 10, normal: 100, hard: 1000 }[difficulty];
  const a = int(8, 60) * scale;
  const b = int(7, 50) * scale;
  const r = int(3, difficulty === "easy" ? 15 : 32);
  const s = int(difficulty === "hard" ? -8 : 2, 22);
  const current = a * (100 + r) / 100;
  const other = b * (100 + s) / 100;
  const difference = current - a;
  const rateAnswer = (n, d = 1) => roundedDivision(n, d);
  let value;
  let formula;
  let task;
  let direct;
  let rows = [["甲", a, current], ["乙", b, other]];
  let unit = "";
  switch (key) {
    case "base":
      value = String(a);
      formula = "基期量 = 现期量 ÷（1 + 增长率）";
      task = `已知甲本期为 ${current}，同比增长 ${r}%。求甲的基期量。`;
      direct = `${current} ÷（1 + ${r}%）`;
      rows = [["甲", current, r], ["乙", other, s]];
      break;
    case "baseDifference":
      value = String(a - b);
      formula = "基期差 = 甲现期量 ÷（1 + 甲增长率） − 乙现期量 ÷（1 + 乙增长率）";
      task = "根据表中现期量和增长率，求甲、乙两项的基期差（甲减乙）。";
      direct = `${current} ÷（1 + ${r}%） − ${other} ÷（1 + ${s}%）`;
      rows = [["甲", current, r], ["乙", other, s]];
      break;
    case "growth":
      value = rateAnswer(Math.round(difference * 100), 100);
      formula = "增长量 = 现期量 − 基期量";
      task = "根据材料计算甲的同比增长量。";
      direct = `${current} − ${a}`;
      break;
    case "rate":
      value = String(r);
      formula = "增长率 =（现期量 − 基期量）÷ 基期量";
      task = "根据材料计算甲的同比增长率。";
      direct = `（${current} − ${a}）÷ ${a}`;
      unit = "%";
      break;
    case "interval":
      value = rateAnswer((100 + r) * (100 + s) - 10000, 100);
      formula = "间隔增长率 =（1 + 第一年增长率）×（1 + 第二年增长率）− 1";
      task = `一项指标连续两年的同比增长率分别为 ${r}% 和 ${s}%。求末年相对两年前的增长率。`;
      direct = `（1 + ${r}%）×（1 + ${s}%）− 1`;
      rows = undefined;
      unit = "%";
      break;
    case "average":
      value = rateAnswer((r - s) * 100, 100 + s);
      formula = "平均数增长率 =（1 + 总量增长率）÷（1 + 数量增长率）− 1";
      task = `某项总量同比增长 ${r}%，对应的数量同比增长 ${s}%。求平均数同比增长率。`;
      direct = `（1 + ${r}%）÷（1 + ${s}%）− 1`;
      rows = undefined;
      unit = "%";
      break;
    case "combined":
      value = rateAnswer(a * r + b * s, a + b);
      formula = "混合增长率 = 两部分增长量之和 ÷ 两部分基期量之和";
      task = "根据材料，求甲乙合计的同比增长率。";
      direct = `（${a} × ${r}% + ${b} × ${s}%）÷（${a} + ${b}）`;
      unit = "%";
      break;
  }
  const step = unit ? difficulty === "hard" ? .35 : 1.25 : Math.max(1, Math.round(a / 33));
  const answer = value + unit;
  const data = presentation === "material" && rows ? {
    title: "某地业务指标（网页生成的模拟数据）",
    columns: key === "base" || key === "baseDifference" ? ["指标", "现期量", "增长率（%）"] : ["指标", "基期量", "现期量"],
    rows,
  } : undefined;
  const instruction = unit ? "百分数四舍五入至多保留两位小数" : "选择与题意相符的结果";
  const prompt = presentation === "material" ? task : `计算 ${direct}`;
  const question = {
    key: `practical:${key}:${direct}`, topic: "analysis", variant: practicalTypes[key], prompt, answer, data,
    instruction, formula, explanation: `${formula}。代入 ${direct}，结果为 ${answer}。`,
  };
  const distractors = [-1, 1, 2].map(offset => roundedDivision(Math.round((Number(value) + offset * step) * 100), 100) + unit);
  return choices(question, distractors, random);
}

export function makePracticalSet(config, random = Math.random) {
  const { amount, type, difficulty, presentation } = config;
  if (!Number.isInteger(amount) || amount < 1 || amount > 50 || !Object.hasOwn(practicalTypes, type) ||
      !Object.hasOwn(difficultyLabels, difficulty) || !["material", "formula"].includes(presentation)) {
    throw new Error("请选择题型、难度和呈现方式；自定义题量须为 1 至 50 之间的整数。");
  }
  return collectUnique(amount, () => practicalQuestion(type, difficulty, presentation, random));
}

function collectUnique(amount, generate) {
  const unique = new Map();
  for (let tries = 0; tries < amount * 50 && unique.size < amount; tries++) {
    const question = generate();
    unique.set(question.key, question);
  }
  if (unique.size < amount) throw new Error("当前条件无法生成足量的不重复题目，请调大范围或减少题量。");
  return [...unique.values()];
}

export function oneTableQuestions([a, b, r, s]) {
  const baseA = a / (1 + r / 100);
  const baseB = b / (1 + s / 100);
  const ratio = a / b;
  const baseRatio = baseA / baseB;
  const table = [
    ["A 基期量", baseA, "A 现期量 ÷（1 + A 增长率）"],
    ["B 基期量", baseB, "B 现期量 ÷（1 + B 增长率）"],
    ["A 增长量", a - baseA, "A 现期量 − A 基期量"],
    ["B 增长量", b - baseB, "B 现期量 − B 基期量"],
    ["现期比重（%）", ratio * 100, "A 现期量 ÷ B 现期量 × 100%"],
    ["基期比重（%）", baseRatio * 100, "A 基期量 ÷ B 基期量 × 100%"],
    ["两期比重差（百分点）", (ratio - baseRatio) * 100, "现期比重 − 基期比重"],
    ["比值增长率（%）", ((1 + r / 100) / (1 + s / 100) - 1) * 100, "（1 + A 增长率）÷（1 + B 增长率）− 1"],
    ["基期和", baseA + baseB, "A 基期量 + B 基期量"],
    ["基期差", baseB - baseA, "B 基期量 − A 基期量"],
    ["隔年增长率（%）", r + s + r * s / 100, "（1 + A 增长率）×（1 + B 增长率）− 1"],
    ["AB 和增长率（%）", ((a + b) / (baseA + baseB) - 1) * 100, "AB 现期和 ÷ AB 基期和 − 1"],
    ["AB 差增长率（%）", ((b - a) / (baseB - baseA) - 1) * 100, "AB 现期差 ÷ AB 基期差 − 1"],
  ];
  return table.map(([prompt, value, formula]) => {
    const answer = Number.isFinite(value) ? normalizeAnswer(value.toFixed(6)) : null;
    return {
      ...numeric("analysis", "one-table", prompt, answer ?? "无法计算", "填空 · 允许误差 ±5%",
        `${formula}：${answer === null ? "无法计算" : Number(answer).toFixed(2)}。`),
      key: `analysis:one-table:${a},${b},${r},${s}:${prompt}`,
      variant: "综合（一表通算）", formula, tolerance: 5, computable: answer !== null,
    };
  });
}
