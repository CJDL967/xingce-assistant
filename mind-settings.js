import { nBackLevels, nBackTrials, nBackWindow } from "./mind-model.js";

const range = (label, value, min, max, step = 1) => ({ label, value, min, max, step });
const choice = (label, value, options) => ({ label, value, options });
const seconds = (label, value, minimum, maximum) => range(label, value, minimum, maximum);
const speed = (value, min, max) => range("单个数字显示（毫秒）", value, min, max, 100);
const rounds = value => range("每组题量", value, 3, 30);

export const mindFields = {
  schulte: { size: range("方格边长", 3, 3, 9), countdown: seconds("准备倒数（秒）", 3, 0, 10) },
  rolling: { size: range("方格边长", 4, 3, 6), seconds: seconds("限时（秒）", 30, 15, 120) },
  text: { amount: rounds(5), columns: range("每行字数", 5, 3, 7), rows: range("行数", 4, 3, 7) },
  sudoku: { clues: choice("提示数字", 7, { 6: "6 个 · 进阶", 7: "7 个 · 标准", 10: "10 个 · 入门" }) },
  guess: { digits: range("数字位数", 4, 3, 6), attempts: range("最多次数（0 为不限）", 0, 0, 30) },
  twentyfour: { amount: rounds(5), mode: choice("出题模式", "normal", { normal: "正常", challenge: "挑战" }) },
  memory: { size: range("方格边长", 3, 3, 5), chances: range("乱猜机会", 3, 1, 12), preview: seconds("预览秒数（0 为手动）", 0, 0, 30) },
  flash: { amount: rounds(5), length: range("每题数字数量", 4, 3, 10), interval: speed(800, 300, 2500) },
  nback: { amount: range("判断次数", nBackTrials, 6, 60), depth: range("回溯步数", 1, 1, nBackLevels.length),
    interval: range("作答时间（毫秒）", nBackWindow, 1000, 5000, 100) },
  span: { amount: rounds(5), digits: range("每题数字位数", 5, 3, 12), interval: speed(900, 300, 2500),
    mode: choice("回忆顺序", "forward", { forward: "正序", reverse: "倒序" }) },
  stroop: { amount: rounds(10), colors: choice("颜色种类", 5, { 3: "3 种", 5: "5 种", 7: "7 种" }) },
  rotate: { amount: rounds(5), angle: choice("旋转角度", 90, { 90: "顺时针 90°", 180: "180°", 270: "顺时针 270°", 0: "混合角度" }) },
};

export const standardMode = game => ({ schulte: "3", memory: "3", nback: "1", twentyfour: "normal", span: "forward" })[game] ?? "standard";

function defaultValues(game, mode) {
  const values = Object.fromEntries(Object.entries(mindFields[game]).map(([key, field]) => [key, field.value]));
  if (game === "schulte" || game === "memory") values.size = Number(mode);
  if (game === "nback") values.depth = Number(mode);
  if (game === "twentyfour" || game === "span") values.mode = mode;
  return values;
}

export function checkMindSettings(game, raw, mode = standardMode(game)) {
  if (!Object.hasOwn(mindFields, game)) return { error: "未知训练项目。" };
  const fields = mindFields[game];
  const values = defaultValues(game, mode);
  for (const [key, field] of Object.entries(fields)) {
    const input = raw?.[key] ?? values[key];
    const value = typeof field.value === "number" && typeof input === "string" && /^\d+$/.test(input)
      ? Number(input) : input;
    const valid = field.options ? typeof value === typeof field.value && Object.hasOwn(field.options, value) :
      Number.isSafeInteger(value) && value >= field.min && value <= field.max && (value - field.min) % field.step === 0;
    if (!valid) return { error: field.options ? `请选择有效的${field.label}。` :
      `${field.label}须为 ${field.min}–${field.max} 的整数${field.step > 1 ? `，步长为 ${field.step}` : ""}。`, key };
    values[key] = value;
  }
  return { values };
}

export function modeForSettings(game, values) {
  if (game === "schulte" || game === "memory") return String(values.size);
  if (game === "nback") return String(values.depth);
  if (game === "twentyfour" || game === "span") return values.mode;
  return "standard";
}

export function validMindRecordSettings(game, mode, raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const { values } = checkMindSettings(game, raw, mode);
  return Boolean(values && modeForSettings(game, values) === mode &&
    Object.keys(values).length === Object.keys(raw).length && Object.keys(values).every(key => raw[key] === values[key]));
}
