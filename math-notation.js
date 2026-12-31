import { isCorrect } from "./learning.js";

const operators = { "-": "−", "－": "−", "*": "×", "·": "·", "＋": "+", "＝": "=", "％": "%" };
const powers = { "²": "2", "³": "3", "⁴": "4" };
const tokenPattern = /\d+(?:\.\d+)?|[A-Za-z](?:_[A-Za-z0-9]+)?|\p{Script=Han}+|[^\s]/gu;
const atom = String.raw`(?:[（(][^()（）。，；？！]+[）)]|[-−]?\d+(?:\.\d+)?|[A-Za-z](?:_[A-Za-z0-9]+)?|□)`;
const exponent = String.raw`(?:[²³⁴]|\^\d+)`;
const operand = String.raw`${atom}(?:[%％]|${exponent})?`;
const infix = String.raw`\s*[/÷×*+＋−－=＝≈□-]\s*`;
const inlineFormula = new RegExp(String.raw`(?<![\w/])(?:${operand}(?:${infix}${operand})+|${atom}${exponent})(?![\w/])`, "gu");
const blankLine = "＿";
const blank = label => `<span class="formula-blank" role="img" aria-label="${label}">${blankLine}</span>`;
const textWithBlanks = (text, escape) => text.split("□").map(escape).join(blank("待填答案"));

export function displayDecimal(value) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) return value;
  const [, sign, whole, fraction = ""] = match;
  const digits = fraction.padEnd(4, "0");
  const rounded = BigInt(whole + digits.slice(0, 3)) + (digits[3] >= "5" ? 1n : 0n);
  const tail = String(rounded % 1000n).padStart(3, "0").replace(/0+$/, "");
  return `${rounded > 0n && sign ? "−" : ""}${rounded / 1000n}${tail ? `.${tail}` : ""}`;
}

export function displayAnswer(question) {
  if (question.input !== "numeric") return question.answer;
  const rounded = displayDecimal(question.answer);
  return isCorrect(question, rounded.replace("−", "-")) ? rounded : question.answer.replace(/^-/, "−");
}

export const mathOperator = value => `<mo>${value}</mo>`;
const mathRow = content => `<mrow>${content}</mrow>`;
const mathNumber = number => `<mn>${number}</mn>`;
export const mathIdentifier = (name, subscript) => `<msub><mi>${name}</mi><mtext>${subscript}</mtext></msub>`;
export const mathFraction = (above, below) => `<mfrac>${mathRow(above)}${mathRow(below)}</mfrac>`;
export const mathElement = (expression, label, className = "formula-math") =>
  `<math class="${className}" aria-label="${label}">${mathRow(expression)}</math>`;

function formulaAtoms(tokens, escape) {
  let cursor = 0;
  function readGroup(depth = 0) {
    const parts = [];
    while (cursor < tokens.length) {
      const token = tokens[cursor++];
      if (token === ")" && depth) break;
      if (token === "(" && depth < 12) {
        const inner = readGroup(depth + 1);
        const [particle, degree, root] = tokens.slice(cursor, cursor + 3);
        if (particle === "的" && /^\d+$/.test(degree ?? "") && root === "次方根") {
          parts.push({ html: `<mroot>${mathRow(inner)}${mathNumber(degree)}</mroot>` });
          cursor += 3;
        } else parts.push({ html: mathRow(mathOperator("(") + inner + mathOperator(")")), bare: inner });
      } else if (token === "÷" || token === "/") {
        parts.push({ html: mathOperator("÷"), divide: true });
      } else if (/^[−-]$/.test(token) && (!parts.length || parts.at(-1).operator || parts.at(-1).divide) &&
          /^\d/.test(tokens[cursor] ?? "")) {
        parts.push({ html: mathRow(mathOperator("−") + mathNumber(tokens[cursor++])) });
      } else if (Object.hasOwn(powers, token) && parts.length && !parts.at(-1).divide) {
        const base = parts.pop().html;
        parts.push({ html: `<msup>${base}${mathNumber(powers[token])}</msup>` });
      } else if (token === "^" && parts.length && /^\d+$/.test(tokens[cursor] ?? "") && !parts.at(-1).divide) {
        const base = parts.pop().html;
        parts.push({ html: `<msup>${base}${mathNumber(tokens[cursor++])}</msup>` });
      } else if (token === "%" && parts.length && !parts.at(-1).divide) {
        parts.push({ html: mathRow(parts.pop().html + mathOperator("%")) });
      } else if (token === "□") {
        parts.push({ html: `<mtext class="formula-blank">${blankLine}</mtext>` });
      } else if (/^\d/.test(token)) {
        parts.push({ html: mathNumber(token) });
      } else if (/^[A-Za-z]/.test(token)) {
        const [name, subscript] = token.split("_");
        parts.push({ html: subscript ? mathIdentifier(name, subscript) : `<mi>${name}</mi>` });
      } else if (/^\p{Script=Han}/u.test(token)) {
        parts.push({ html: `<mtext>${escape(token)}</mtext>` });
      } else {
        parts.push({ html: mathOperator(escape(operators[token] ?? token)), operator: true });
      }
    }
    const combined = [];
    for (let index = 0; index < parts.length; index++) {
      const item = parts[index];
      const previous = combined.at(-1);
      const next = parts[index + 1];
      if (item.divide && previous && next && !previous.operator && !previous.divide && !next.operator && !next.divide) {
        combined.pop();
        combined.push({ html: mathFraction(previous.bare ?? previous.html, next.bare ?? next.html) });
        index++;
      } else combined.push(item);
    }
    return combined.map(item => item.html).join("");
  }
  return readGroup();
}

export function formatFormula(source, escape) {
  if (/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s|\/?>)/.test(source)) return textWithBlanks(source, escape);
  return source.split(/([=＝≈]|(?<=[\w%％)）])\s+□\s+(?=[\w(（−-]))/u).map((part, index) => {
    const text = part.trim();
    if (!text) return "";
    if (index % 2) {
      const relation = text === "□" ? blank("待填比较符号") : escape(operators[text] ?? text);
      return `<span class="formula-relation"> ${relation} </span><wbr>`;
    }
    const tokens = text.replaceAll("（", "(").replaceAll("）", ")").replaceAll("％", "%")
      .replace(/\+\s*[-−]\s*(?=\d)/g, "−").match(tokenPattern);
    return mathElement(formulaAtoms(tokens, escape), escape(text.replaceAll("□", "待填")));
  }).join("");
}

export function formatMathText(source, escape) {
  return source.split(/([。，；：！？、])/u).map(part => {
    if (/^\s*(?:[\p{Script=Han}]{1,12}|[-−]?\d+(?:\.\d+)?%?)\s*[=＝]/u.test(part)) {
      return formatFormula(part, escape);
    }
    let end = 0;
    let html = "";
    for (const match of part.matchAll(inlineFormula)) {
      const text = match[0];
      const isDate = /^\d{4}([/-])\d{1,2}\1\d{1,2}$/.test(text);
      html += textWithBlanks(part.slice(end, match.index), escape) + (isDate ? escape(text) : formatFormula(text, escape));
      end = match.index + match[0].length;
    }
    return html + textWithBlanks(part.slice(end), escape);
  }).join("");
}
