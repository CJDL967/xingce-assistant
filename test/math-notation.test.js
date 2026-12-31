import assert from "node:assert/strict";
import test from "node:test";
import { displayAnswer, displayDecimal, formatFormula, formatMathText } from "../math-notation.js";

const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escape = text => text.replace(/[&<>"]/g, character => entities[character]);

test("答案通常显示三位小数以内，必要时保留精度以通过判分", () => {
  assert.equal(displayDecimal("0.37949698"), "0.379");
  assert.equal(displayDecimal("0.40297102"), "0.403");
  assert.equal(displayDecimal("-0.0004"), "0");
  assert.equal(displayDecimal("-0.0005"), "−0.001");
  assert.equal(displayDecimal("9999999999999999.9995"), "10000000000000000");
  assert.equal(displayAnswer({ input: "numeric", answer: "100.000" }), "100");
  assert.equal(displayAnswer({ input: "numeric", answer: "0.003448", tolerance: 2 }), "0.003448");
  assert.equal(displayAnswer({ answer: "1/3" }), "1/3");
});

test("除法的分母保留整体，乘法和比大小标记仍在分数外", () => {
  const formatted = formatMathText("193/1.179 × 17.9%　□　198 ÷（1 + 17%）", escape);
  assert.match(formatted, /<mfrac><mrow><mn>193<\/mn><\/mrow><mrow><mn>1\.179<\/mn><\/mrow><\/mfrac><mo>×<\/mo>/);
  assert.match(formatted, /formula-relation"> <span class="formula-blank" role="img" aria-label="待填比较符号">＿<\/span> /);
  assert.match(formatted, /<mfrac><mrow><mn>198<\/mn><\/mrow><mrow><mn>1<\/mn><mo>\+<\/mo>.*<\/mfrac>/);
});

test("根式、指数和带百分号的空格采用数学结构", () => {
  assert.match(formatMathText("年均增长率 =（末期 ÷ 基期）的 3 次方根 − 1。", escape), /<mroot>.*<mfrac>.*<\/mfrac>.*<mn>3<\/mn><\/mroot>/);
  assert.match(formatMathText("第 n 项为 n² + 7。", escape), /<msup><mi>n<\/mi><mn>2<\/mn><\/msup>/);
  assert.match(formatMathText("76/146 = □%", escape), /aria-label="待填%"><mrow><mrow><mtext class="formula-blank">＿<\/mtext><mo>%<\/mo>/);
  assert.match(formatFormula("23 + □ = 57", escape), /<mn>23<\/mn><mo>\+<\/mo><mtext class="formula-blank">＿<\/mtext>/);
  assert.match(formatMathText("2，4，6，□", escape), /6，<span class="formula-blank" role="img" aria-label="待填答案">＿<\/span>$/);
});

test("旧记录中的日期保持文字，外部文字进行转义", () => {
  assert.equal(formatMathText("日期为 2024/12/31。", escape), "日期为 2024/12/31。");
  assert.match(formatFormula('<img onerror="x">', escape), /&lt;img onerror=&quot;x&quot;&gt;/);
  assert.doesNotMatch(formatMathText('<img src="x">，1/3。', escape), /<img/);
});
