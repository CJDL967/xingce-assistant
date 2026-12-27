import { between, shuffle } from "./reasoning.js";

export const mindGroups = [
  ["找数能力", { schulte: "舒尔特方格", rolling: "滚动舒尔特", text: "文字找茬" }],
  ["推理能力", { sudoku: "数独", guess: "猜数字", twentyfour: "24点" }],
  ["工作记忆", { memory: "瞬间记忆", flash: "闪电心算", nback: "N 步回溯", span: "数字广度" }],
  ["注意力", { stroop: "斯特鲁普", rotate: "图形旋转" }],
];

export const mindNames = Object.assign({}, ...mindGroups.map(([, games]) => games));
export const schulteLevels = ["基础", "进阶", "专业", "专家", "大师", "精英", "极限"];
export const nBackLevels = ["1", "2", "3", "4"];
export const nBackTrials = 18;
export const nBackWindow = 2400;
export const nBackGap = 250;

export function nBackSequence(steps, random = Math.random, trials = nBackTrials) {
  if (!nBackLevels.includes(String(steps))) throw new RangeError("请选择 1–4 步回溯。");
  if (!Number.isInteger(trials) || trials < 6 || trials > 60) throw new RangeError("判断次数须为 6–60。");
  steps = Number(steps);
  const matches = shuffle(Array.from({ length: trials }, (_, index) => index < Math.round(trials / 3)), random);
  const sequence = Array.from({ length: steps }, () => ({ digit: between(0, 9, random), match: null }));
  for (const [index, match] of matches.entries()) {
    const target = sequence[index].digit;
    const candidate = between(0, 8, random);
    const digit = match ? target : candidate + Number(candidate >= target);
    sequence.push({ digit, match });
  }
  return sequence;
}
export const tiles = (size, random) => shuffle(Array.from({ length: size * size }, (_, i) => i + 1), random);

export function rollingHit(numbers, index, next) {
  if (numbers[index] !== next) return false;
  numbers[index] += numbers.length;
  return true;
}

export const validGuess = (value, digits = 4) => typeof value === "string" && value.length === digits &&
  /^\d+$/.test(value) && new Set(value).size === digits;
export const secretDigits = (random, digits = 4) =>
  shuffle(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"], random).slice(0, digits).join("");

export function compareGuess(secret, guess) {
  const digits = secret.length;
  if (digits < 3 || digits > 6 || !validGuess(secret, digits) || !validGuess(guess, digits)) {
    throw new Error(`请输入 ${digits} 个互不重复的数字。`);
  }
  const a = [...guess].filter((digit, index) => secret[index] === digit).length;
  return { a, b: [...guess].filter(digit => secret.includes(digit)).length - a };
}

export function fraction(n, d = 1) {
  if (d === 0) return null;
  let a = Math.abs(n);
  let b = Math.abs(d);
  while (b) [a, b] = [b, a % b];
  return { n: n / a * Math.sign(d), d: Math.abs(d) / a };
}

export function combine(left, right, op) {
  const { n: a, d: b } = left;
  const { n: c, d } = right;
  switch (op) {
    case "+": return fraction(a * d + c * b, b * d);
    case "−": return fraction(a * d - c * b, b * d);
    case "×": return fraction(a * c, b * d);
    case "÷": return fraction(a * d, b * c);
    default: return null;
  }
}

export const writeFraction = ({ n, d }) => d === 1 ? String(n) : `${n}/${d}`;
export const operations = ["+", "−", "×", "÷"];

export function solution24(cards) {
  function solve(items) {
    if (items.length === 1) return items[0].n === items[0].d * 24 ? items[0].text : null;
    for (let i = 0; i < items.length; i++) for (let j = 0; j < items.length; j++) {
      if (i === j) continue;
      for (const op of operations) {
        if ((op === "+" || op === "×") && i > j) continue;
        const value = combine(items[i], items[j], op);
        if (!value) continue;
        const rest = items.filter((_, ix) => ix !== i && ix !== j);
        const result = solve([...rest, { ...value, text: `(${items[i].text} ${op} ${items[j].text})` }]);
        if (result) return result;
      }
    }
    return null;
  }
  return solve(cards.map(n => ({ ...fraction(n), text: String(n) })));
}

export function puzzle24(mode, { random = Math.random, previous = "" } = {}) {
  const challenge = mode === "challenge";
  for (let tries = 0; tries < 60; tries++) {
    const cards = Array.from({ length: 4 }, () => between(1, 9, random));
    if (challenge) cards[0] = between(10, 18, random);
    const values = shuffle(cards, random);
    const key = [...values].sort((a, b) => a - b).join(",");
    if (key === previous) continue;
    const hint = solution24(values);
    if (hint) return { values, key, hint };
  }
  const alternatives = challenge ? [[12, 2, 3, 3], [10, 2, 4, 4]] : [[3, 3, 8, 8], [4, 4, 4, 4]];
  const values = alternatives.find(items => [...items].sort((a, b) => a - b).join(",") !== previous && solution24(items)) ?? alternatives[0];
  return { values, key: [...values].sort((a, b) => a - b).join(","), hint: solution24(values) };
}

export function sudokuSolutions(input, limit = 2) {
  const size = Math.sqrt(input.length);
  if (![4, 9].includes(size)) return 0;
  const boxSize = Math.sqrt(size);
  const rows = new Int32Array(size), columns = new Int32Array(size), boxes = new Int32Array(size);
  const full = (1 << size) - 1;
  const cells = input.map((value, index) => {
    const row = Math.floor(index / size), column = index % size;
    return { value, row, column, box: Math.floor(row / boxSize) * boxSize + Math.floor(column / boxSize) };
  });
  const blanks = [];
  function toggle({ row, column, box }, bit) {
    rows[row] ^= bit;
    columns[column] ^= bit;
    boxes[box] ^= bit;
  }
  const available = ({ row, column, box }) => full & ~(rows[row] | columns[column] | boxes[box]);
  for (const cell of cells) {
    if (!Number.isInteger(cell.value) || cell.value < 0 || cell.value > size) return 0;
    if (cell.value === 0) blanks.push(cell);
    else {
      const bit = 1 << (cell.value - 1);
      if (!(available(cell) & bit)) return 0;
      toggle(cell, bit);
    }
  }
  const countBits = Array.from({ length: full + 1 }, (_, value) => value.toString(2).replaceAll("0", "").length);
  function solve(depth) {
    if (depth === blanks.length) return 1;
    let best = depth, options = available(blanks[depth]);
    for (let index = depth + 1; index < blanks.length && countBits[options] > 1; index++) {
      const mask = available(blanks[index]);
      if (countBits[mask] < countBits[options]) { best = index; options = mask; }
    }
    if (!options) return 0;
    [blanks[depth], blanks[best]] = [blanks[best], blanks[depth]];
    const cell = blanks[depth];
    let total = 0;
    while (options && total < limit) {
      const bit = options & -options;
      options ^= bit;
      toggle(cell, bit);
      total += solve(depth + 1);
      toggle(cell, bit);
    }
    [blanks[depth], blanks[best]] = [blanks[best], blanks[depth]];
    return total;
  }
  return solve(0);
}

export function sudoku(random = Math.random, clues = 7, size = 4) {
  if (size === 9) return sudokuNine(random, clues);
  const digits = shuffle([1, 2, 3, 4], random);
  const rows = [0, 1, 2, 3];
  const order = random() < .5 ? rows : [2, 3, 0, 1];
  const answer = order.flatMap(row => rows.map(column => digits[(row * 2 + Math.floor(row / 2) + column) % 4]));
  const givens = [...answer];
  for (const cell of shuffle(rows.flatMap(row => rows.map(column => row * 4 + column)), random)) {
    if (givens.filter(Boolean).length <= clues) break;
    givens[cell] = 0;
    if (sudokuSolutions(givens) !== 1) givens[cell] = answer[cell];
  }
  if (givens.filter(Boolean).length > clues) {
    // This six-cell pattern is unique on the base grid; remap it when the row bands are swapped.
    const fixed = new Set([0, 1, 2, 3, 8, 9].map(index => order.indexOf(Math.floor(index / 4)) * 4 + index % 4));
    const others = shuffle(rows.flatMap(row => rows.map(column => row * 4 + column)).filter(index => !fixed.has(index)), random);
    for (const index of others.slice(0, clues - fixed.size)) fixed.add(index);
    return { answer, givens: answer.map((value, index) => fixed.has(index) ? value : 0) };
  }
  return { answer, givens };
}

function sudokuNine(random, clues) {
  const axis = () => shuffle([0, 1, 2], random).flatMap(band =>
    shuffle([0, 1, 2], random).map(offset => band * 3 + offset));
  const digits = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9], random);
  const columns = axis();
  const answer = axis().flatMap(row => columns.map(column => digits[(row * 3 + Math.floor(row / 3) + column) % 9]));
  const givens = [...answer];
  let remaining = givens.length;
  for (const cell of shuffle(givens.map((_, index) => index), random)) {
    if (remaining <= clues) break;
    givens[cell] = 0;
    if (sudokuSolutions(givens) === 1) remaining--;
    else givens[cell] = answer[cell];
  }
  return { answer, givens };
}

export const inkColors = {
  red: "红", blue: "蓝", green: "绿", purple: "紫", orange: "橙", pink: "粉", brown: "棕",
};
const characters = [["未", "末"], ["己", "已"], ["刀", "刃"], ["土", "士"], ["木", "本"], ["日", "曰"], ["牛", "午"], ["千", "干"],
  ["目", "自"], ["王", "玉"], ["开", "井"], ["丸", "九"], ["天", "夫"], ["白", "百"], ["大", "太"], ["人", "入"]];

export function spotQuestion(random = Math.random, columns = 5, rows = 4) {
  const [regular, odd] = characters[between(0, characters.length - 1, random)];
  const answer = between(0, columns * rows - 1, random);
  return { answer, cells: Array.from({ length: columns * rows }, (_, i) => i === answer ? odd : regular) };
}

export function mentalQuestion(random = Math.random, length = 4) {
  const numbers = [between(10, 35, random), -between(1, 9, random), between(3, 18, random), between(5, 25, random)];
  for (let index = numbers.length; index < length; index++) numbers.push(between(3, 35, random));
  const selected = numbers.slice(0, length);
  return { numbers: shuffle(selected, random), answer: selected.reduce((a, b) => a + b, 0) };
}

export function spanQuestion(random = Math.random, digits = 5, reversed = false) {
  const numbers = Array.from({ length: digits }, () => between(0, 9, random));
  return { numbers, answer: (reversed ? [...numbers].reverse() : numbers).join("") };
}

export function stroopQuestion(random = Math.random, count = 5) {
  const keys = Object.keys(inkColors);
  const colors = shuffle(keys.slice(0, count), random);
  return { answer: colors[0], word: colors[random() < .5 ? 0 : 1] };
}

export function rotateClockwise(pattern) {
  const size = Math.sqrt(pattern.length);
  return pattern.map((_, i) => pattern[(size - 1 - i % size) * size + Math.floor(i / size)]);
}

export function rotationQuestion(random = Math.random, angle = 90) {
  const degrees = angle || between(1, 3, random) * 90;
  const question = shape => {
    const patterns = [shape];
    for (let index = 1; index < 4; index++) patterns.push(rotateClockwise(patterns[index - 1]));
    return { shape, angle: degrees, answer: patterns[degrees / 90], options: shuffle(patterns, random) };
  };
  for (let tries = 0; tries < 50; tries++) {
    const shape = shuffle([1, 1, 1, 1, 0, 0, 0, 0, 0], random);
    const candidate = question(shape);
    if (new Set(candidate.options.map(item => item.join(""))).size === 4) return candidate;
  }
  return question([1, 1, 1, 0, 0, 1, 0, 0, 0]);
}

export function memoryHit(board, index, next) {
  return board[index] === next;
}
