import assert from "node:assert/strict";

export async function checkCognition({ js, call, click, contents, exist, page, until, url, pressKey, box, fitsViewport, smallPhone }) {
  const mind = action => `[data-mind="${action}"]`;
  const reason = action => `[data-reason="${action}"]`;
  const tile = index => `${mind("tile")}[data-index="${index}"]`;
  const read = selector => js(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(el => el.textContent.trim())`);
  const input = (selector, value) => js(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    element.value = ${JSON.stringify(value)};
    element.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const textMatch = (selector, pattern, purpose) => until(async () => pattern.test(await contents(selector) ?? ""), purpose);
  const history = () => js('import("./activities.js").then(module => module.readActivities())');
  const launch = async (game, mode) => {
    await page(`mind/${game}`);
    await click(`${mind("launch")}${mode ? `[data-mode="${mode}"]` : ""}`);
    await exist(".mind-meta");
  };
  const runAction = (action, value) => click(`${mind(action)}[data-value="${value}"]`);
  const quizContinue = async () => { await click(mind("quiz-next")); };

  await page("reasoning");
  await exist("[data-reason-type]");
  assert.equal(await js('document.querySelectorAll("[data-reason-type]:checked").length'), 10);
  await click(reason("select-none"));
  assert.equal(await js(`Boolean(document.querySelector('${reason("start")}'))`), false);
  await click('[data-reason-type="levels"]');
  await click('.practice-more summary');
  await click('[data-reason-pen]');
  await click(reason("start"));
  await textMatch(".training-title strong", /多级数列/, "单选多级数列");
  await exist(".reason-ink canvas");
  assert.equal(await js(`document.querySelector('${reason("confirm")}').disabled`), true);
  const levelOptions = async () => {
    const values = (await contents("h1")).split("，").slice(0, -1).map(Number);
    const solution = 2 * values.at(-1) - values.at(-2) + 1;
    return (await read(".reason-answers strong")).map(Number).indexOf(solution);
  };
  async function reasonAnswer(wanted) {
    const correct = await levelOptions();
    assert.ok(correct >= 0);
    await click(`${reason("choice")}[data-value="${wanted ? correct : (correct + 1) % 4}"]`);
    assert.equal(await js(`document.querySelector('${reason("confirm")}').disabled`), false);
    await click(reason("confirm"));
    await textMatch(".feedback", wanted ? /回答正确/ : /回答错误/, "验证提交反馈");
  }
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  const confirmBox = await box(reason("confirm"));
  assert.equal(await fitsViewport(reason("confirm")), true);
  const wrong = ((await levelOptions()) + 1) % 4;
  await pressKey("ABCD"[wrong], `Key${"ABCD"[wrong]}`, 65 + wrong);
  assert.equal(await js(`document.querySelector('${reason("choice")}[data-value="${wrong}"]').getAttribute("aria-pressed")`), "true");
  await pressKey("Enter", "Enter", 13);
  await textMatch(".feedback", /回答错误/, "用键盘选项并确认");
  assert.deepEqual(await box(reason("next")), confirmBox);
  assert.equal(await fitsViewport(reason("next")), true);
  await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.equal(await js('document.querySelectorAll(".reason-answers .incorrect").length'), 1);
  assert.match(await contents(".reason-stats"), /0\/1/);
  await page("reasoning");
  await exist('[data-reason-type="levels"]:checked');
  await click(reason("start"));
  await click(reason("start-replacement"));
  await textMatch(".reason-stats", /0\/1/, "跨入口保留答题数");
  await reasonAnswer(true);
  assert.match(await contents(".reason-stats"), /1\/2.*50%/);
  await click(reason("explain"));
  await textMatch(".reason-explanation", /相邻差/, "答案及解析");
  await click(reason("next"));
  for (let index = 1; index < 10; index++) {
    await reasonAnswer(true);
    await click(reason("next"));
  }
  await textMatch("h1", /练习结果/, "完成数字推理十题");
  assert.equal(await js('document.querySelectorAll(".review-card").length'), 10);
  await call("Page.reload", { ignoreCache: false });
  await until(() => js('document.querySelectorAll(".review-card").length === 10'), "刷新后回看数字推理的十题明细");
  assert.equal(await contents(reason("repeat")), "再练同类题");
  await click(reason("repeat"));
  await textMatch(".training-title strong", /多级数列/, "使用历史中的单选题型重练");
  await exist(".reason-ink canvas");
  await page("history/reasoning");
  await exist(".history-row");
  await click(".history-row a");
  await textMatch("h1", /练习详情/, "数字推理历史详情");
  await page("history/reasoning");
  await exist(".history-row");
  const historyLinks = await read(".history-row");
  assert.equal(historyLinks.length, 2);
  await click(".history-row:last-child a");
  await textMatch('[data-review-kind="wrong"]', /1 题/, "数字推理错题复练入口");
  await click('[data-review-kind="wrong"]');
  await textMatch(".training-title span", /1 \/ 1/, "启动数字推理复练队列");

  await page("reasoning");
  await click(reason("start"));
  await click(reason("start-replacement"));
  await click(reason("reset"));
  await click(reason("reset-yes"));
  await textMatch(".reason-stats", /0\/0/, "单独重置显示统计");
  await page("history/reasoning");
  await exist(".history-row");
  assert.equal(await js('document.querySelectorAll(".history-row").length'), 2);
  console.log("通过 · 数字推理十类入口、跨入口累计、键盘选项与确认、小屏原位切换下一题、10 题复盘及统计重置");

  await page("thinking");
  await exist(".mind-links");
  assert.equal(await js('document.querySelectorAll(".mind-links a").length'), 12);

  await launch("schulte", "3");
  assert.equal(await contents(".mind-countdown"), "3");
  await exist(tile(0));
  const schulte = (await read(".mind-grid button")).map(Number);
  await click(tile(schulte.indexOf(2)));
  assert.match(await contents(".mind-meta"), /0\/9/);
  for (let i = 1; i <= 9; i++) await click(tile(schulte.indexOf(i)));
  await textMatch("dialog[open]", /本次用时[\s\S]*历史最佳[\s\S]*今日最佳/, "舒尔特完成与最佳");
  await click("dialog a");

  await launch("rolling");
  const roll = (await read(".mind-grid button")).map(Number);
  await click(tile(roll.indexOf(2)));
  assert.match(await contents(".mind-meta"), /得分 0/);
  await click(tile(roll.indexOf(1)));
  assert.equal(await contents(tile(roll.indexOf(1))), "17");
  await click(tile(roll.indexOf(2)));
  assert.equal(await contents(tile(roll.indexOf(2))), "18");
  // Move the monotonic clock through the real 30 second expiry path without waiting 30 seconds.
  await js('window.nativeNow = performance.now.bind(performance); window.fakeOffset = 30000; performance.now = () => nativeNow() + fakeOffset');
  await textMatch("dialog[open]", /得分 2[\s\S]*历史最高 2/, "滚动舒尔特30秒结算");
  await js("performance.now = nativeNow");
  await click("dialog a");

  await launch("memory", "3");
  const memory = (await read(".mind-grid button")).map(Number);
  await click(tile(memory.indexOf(1)));
  assert.equal((await read(".mind-grid button")).filter(value => value === "·").length, 8);
  await click(tile(memory.indexOf(3)));
  assert.match(await contents(".mind-meta"), /1\/9.*下一个 2.*机会 2/);
  for (let i = 2; i <= 9; i++) await click(tile(memory.indexOf(i)));
  await textMatch(".feedback", /挑战成功.*9\/9/, "瞬间记忆完成");
  assert.equal(await js('document.querySelectorAll(".mind-cell.mind-correct").length'), 9);
  assert.equal(await js('document.querySelectorAll(".mind-cell.mind-missed").length'), 1);

  await js("window.nativeRandom = Math.random; Math.random = () => .99999");
  await launch("guess");
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  const guessButton = await box(mind("guess-check"));
  assert.equal(await fitsViewport(mind("guess-check")), true);
  assert.equal(await js('document.querySelector("#guess-number").inputMode'), "none");
  for (const i of [0, 0, 1, 2]) await runAction("number-key", i);
  await click(mind("guess-check"));
  assert.match(await contents(".mind-feedback"), /互不重复/);
  await runAction("number-key", "clear");
  for (const i of [0, 2, 1, 9]) await runAction("number-key", i);
  await runAction("number-key", "backspace");
  await runAction("number-key", 4);
  await click(mind("guess-check"));
  assert.match(await contents(".guess-list"), /1A2B/);
  assert.deepEqual(await box(mind("guess-check")), guessButton);
  await input("#guess-number", "0123");
  await js('document.querySelector("#guess-number").focus()');
  await pressKey("Enter", "Enter", 13);
  await textMatch(".feedback", /猜中 0123/, "猜中并保存");

  await js("Math.random = () => 0");
  await launch("twentyfour");
  await click(mind("hint"));
  await textMatch("dialog[open]", /= 24/, "24点提示");
  await click("dialog " + mind("close"));
  const card = index => click(`${mind("card")}[data-index="${index}"]`);
  const op = operator => runAction("operator", operator);
  await card(2); await op("÷"); await card(0);
  const fraction = `${mind("card")}[data-index="0"] mfrac`;
  await exist(fraction);
  assert.equal(await contents(`${fraction} > :first-child`), "8");
  assert.equal(await contents(`${fraction} > :last-child`), "3");
  await click(mind("reset-cards"));
  assert.deepEqual(await read(mind("card")), ["3", "3", "8", "8"]);
  for (let i = 0; i < 5; i++) {
    if (i % 2 === 0) {
      await card(2); await op("÷"); await card(0);
      await card(1); await op("−"); await card(0);
      await card(3); await op("÷"); await card(0);
    } else {
      await card(0); await op("×"); await card(1);
      await card(1); await op("+"); await card(2);
      await card(2); await op("+"); await card(3);
    }
    if (i < 4) {
      await textMatch(".mind-feedback", /回答正确/, "24点合并反馈");
      if (i === 1) await click(mind("next-24"));
      await until(async () => (await read(mind("card"))).length === 4, "24点自动下一题");
    }
  }
  await textMatch(".feedback", /5\/5/, "24点整组结算");
  await launch("twentyfour");
  await click(mind("mode"));
  await click(`${mind("switch-mode")}[data-mode="challenge"]`);
  assert.ok((await read(mind("card"))).map(Number).some(value => value >= 10));
  await js("Math.random = nativeRandom");
  console.log("通过 · 舒尔特3×3完成、滚动计时换数、瞬间记忆遮盖与误点、猜数字、24点模式/提示/重置与整组");

  await launch("text");
  for (let i = 0; i < 5; i++) {
    const letters = await read(mind("quiz"));
    const odd = letters.findIndex(letter => letters.filter(item => item === letter).length === 1);
    await runAction("quiz", odd);
    await quizContinue();
  }
  await textMatch(".feedback", /5\/5/, "文字找差完成");

  await launch("sudoku");
  const givens = (await read(mind("sudoku-cell"))).map(value => Number(value) || 0);
  const answer = [...givens];
  const related = (a, b) => Math.floor(a / 4) === Math.floor(b / 4) || a % 4 === b % 4 ||
    Math.floor(a / 8) === Math.floor(b / 8) && Math.floor(a % 4 / 2) === Math.floor(b % 4 / 2);
  function solve() {
    const vacancy = answer.indexOf(0);
    if (vacancy === -1) return true;
    for (let n = 1; n <= 4; n++) {
      if (!answer.some((value, index) => value === n && related(index, vacancy))) {
        answer[vacancy] = n;
        if (solve()) return true;
        answer[vacancy] = 0;
      }
    }
    return false;
  }
  assert.equal(solve(), true);
  for (const [i, value] of answer.entries()) {
    if (givens[i]) continue;
    await click(`${mind("sudoku-cell")}[data-index="${i}"]`);
    await runAction("sudoku-value", value);
  }
  await click(mind("sudoku-check"));
  await textMatch(".feedback", /挑战成功/, "数独检查完成");

  await launch("flash");
  await js("window.nativeNow = performance.now.bind(performance); window.fakeOffset = 0; performance.now = () => nativeNow() + fakeOffset");
  for (let group = 0; group < 5; group++) {
    let total = 0;
    for (let item = 0; item < 4; item++) {
      await exist(`.flash-number[data-step="${item}"]`);
      total += Number(await contents(".flash-number"));
      await js("fakeOffset += 800");
    }
    await exist("#mental-number");
    assert.equal(await js('document.querySelector("#mental-number").inputMode'), "none");
    const submit = await box(mind("flash-submit"));
    assert.equal(await fitsViewport(mind("flash-submit")), true);
    for (const digit of String(total)) await runAction("number-key", digit);
    if (group === 0) {
      await runAction("number-key", "backspace");
      await runAction("number-key", String(total).at(-1));
      await pressKey("Enter", "Enter", 13);
    } else await click(mind("flash-submit"));
    await textMatch(".mind-feedback", /回答正确/, "闪电心算答案");
    assert.deepEqual(await box(mind("quiz-next")), submit);
    await quizContinue();
  }
  await js("performance.now = nativeNow");
  await textMatch(".feedback", /5\/5/, "闪电心算完成");

  await launch("stroop");
  const colors = { "红": "red", "蓝": "blue", "绿": "green", "紫": "purple", "橙": "orange" };
  for (let i = 0; i < 10; i++) {
    await until(() => js(`!document.querySelector('${mind("quiz")}').disabled`), "可作答的斯特鲁普题");
    const label = await contents(".stroop-symbol");
    const color = await js('document.querySelector(".stroop-symbol").classList[1].slice(4)');
    const match = colors[label] === color;
    if (i === 0) {
      await runAction("quiz", match ? "no" : "yes");
      assert.match(await contents(".mind-meta"), /0\/0/);
      await click(mind("undo"));
      assert.equal(await contents(".stroop-symbol"), label);
      assert.match(await contents(".mind-meta"), /0\/0/);
    }
    await runAction("quiz", (i === 1 ? !match : match) ? "yes" : "no");
    if (i === 0) await textMatch(".mind-meta", /1\/1.*连续正确 1/, "确认后才计正确");
    if (i === 1) await textMatch(".mind-meta", /1\/2.*连续正确 0/, "确认后才计错误");
  }
  await textMatch(".feedback", /9\/10/, "斯特鲁普结算");

  await launch("rotate");
  for (let i = 0; i < 5; i++) {
    const cells = await js('[...document.querySelectorAll(".rotation-original i")].map(el => el.classList.contains("filled"))');
    const correct = [6, 3, 0, 7, 4, 1, 8, 5, 2].map(index => cells[index]).toString();
    const options = await js('[...document.querySelectorAll(".rotation-choices button")].map(button => [...button.querySelectorAll("i")].map(el => el.classList.contains("filled")).toString())');
    await runAction("quiz", options.indexOf(correct));
    await quizContinue();
  }
  await textMatch(".feedback", /5\/5/, "图形旋转完成");
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await call("Emulation.setDeviceMetricsOverride", smallPhone);
  await page("mind/nback");
  await exist('[data-mode="3"]');
  assert.deepEqual(await read('[data-mind="launch"]'), ["1-back", "2-back", "3-back", "4-back"]);
  await js("window.nBackNow = performance.now.bind(performance); window.backClock = performance.now(); performance.now = () => window.backClock");
  await click('[data-mode="2"]');
  await exist('.nback-digit[data-step="0"]');
  assert.equal(await fitsViewport(mind("back-answer")), true);
  assert.equal(await js('document.querySelector("[data-mind=back-answer]").disabled'), true);
  const nextBack = async index => {
    await js("window.backClock += 2400");
    if (index === 20) return exist(".nback-stats");
    await until(async () => (await contents(".nback-digit")) === "", "数字之间出现短暂停顿");
    await js("window.backClock += 250");
    await exist(`.nback-digit[data-step="${index}"]`);
  };
  const digits = [];
  for (let index = 0; index < 20; index++) {
    digits.push(await contents(".nback-digit"));
    const same = digits[index] === digits[index - 2];
    if (index === 2) {
      await click(mind("rules"));
      await js("window.backClock += 4000");
      assert.equal(await js('document.querySelector(".nback-digit").dataset.step'), "2");
      await click("dialog " + mind("close"));
      const answer = `${mind("back-answer")}[data-value="${same ? "yes" : "no"}"]`;
      const target = await box(answer);
      await call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: target.x + target.width / 2, y: target.y + target.height / 2 }] });
      await call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      assert.match(await contents(".nback-status"), /已作答/);
      await pressKey("ArrowLeft", "ArrowLeft", 37);
    } else if (index >= 3 && index !== 4) {
      const yes = index === 3 ? !same : same;
      await pressKey(yes ? "ArrowLeft" : "ArrowRight", yes ? "ArrowLeft" : "ArrowRight", yes ? 37 : 39);
      assert.match(await contents(".nback-status"), /已作答/);
    }
    await nextBack(index + 1);
  }
  await js("performance.now = nBackNow");
  assert.deepEqual(await read(".nback-stats dd"), ["16", "1", "1"]);
  await page("mind-history");
  const saved = await until(async () => { const rows = await history(); return rows.length === 11 && rows; }, "思维训练十一项历史");
  assert.equal(new Set(saved.map(item => item.game)).size, 11);
  const back = saved.find(item => item.game === "nback");
  assert.deepEqual([back.mode, back.score, back.wrong, back.missed], ["2", 16, 1, 1]);
  await exist(".history-row");
  assert.equal(await js('document.querySelectorAll(".history-row").length'), 11);
  await call("Page.navigate", { url: url + "index.html#mind-history" });
  await textMatch("h1", /思维训练历史/, "离线打开思维记录");
  await exist(".history-row");
  assert.equal((await history()).length, 11);

  const customForm = "[data-mind-custom]";
  const configure = async (game, values) => {
    await page(`mind/${game}`);
    await click(".mind-custom summary");
    for (const [key, value] of Object.entries(values)) await input(`${customForm} [name="${key}"]`, String(value));
  };
  const customStart = async () => {
    await click(`${customForm} button[type=submit]`);
    await exist(".mind-meta");
  };
  const allCustom = () => history().then(rows => rows.filter(item => item.settings));
  const untilEntry = game => until(async () => (await allCustom()).find(item => item.game === game), `保存自定义 ${game}`);
  const freezeClock = () => js("window.actualMindNow = performance.now.bind(performance); window.mindClock = performance.now(); performance.now = () => window.mindClock");
  const advanceClock = milliseconds => js(`window.mindClock += ${milliseconds}`);
  const thawClock = () => js("performance.now = window.actualMindNow");

  await configure("schulte", { size: 6, countdown: 0 });
  await customStart();
  assert.equal(await js('document.querySelectorAll(".mind-grid button").length'), 36);
  assert.equal(await contents(".mind-countdown"), undefined);

  await configure("rolling", { size: 5, seconds: 14 });
  await click(`${customForm} button[type=submit]`);
  assert.match(await contents(`${customForm} .form-error`), /15–120/);
  await input(`${customForm} [name="seconds"]`, "15");
  await freezeClock();
  await customStart();
  const rollCustom = (await read(".mind-grid button")).map(Number);
  assert.equal(rollCustom.length, 25);
  await click(tile(rollCustom.indexOf(1)));
  assert.equal(await contents(tile(rollCustom.indexOf(1))), "26");
  await advanceClock(15000);
  const customRolling = await untilEntry("rolling");
  await page("mind/rolling");
  await click(".mind-custom summary");
  await input('[name="seconds"]', "30");
  await click(mind("save-preset"));
  await page("presets");
  await exist(".preset-library");
  assert.match(await contents(".preset-library"), /5×5 · 30 秒/);
  await click("[data-preset-start]");
  await exist(".mind-grid");
  assert.equal(await js('document.querySelectorAll(".mind-grid [data-mind=tile]").length'), 25);
  assert.match(await contents(".training-title"), /5×5 · 30 秒/);

  assert.deepEqual([customRolling.score, customRolling.elapsed, customRolling.settings], [1, 15000, { size: 5, seconds: 15 }]);
  await thawClock();

  await configure("text", { amount: 3, columns: 7, rows: 3 });
  await customStart();
  for (let count = 0; count < 3; count++) {
    const cells = await read(".spot-grid button");
    assert.equal(cells.length, 21);
    await runAction("quiz", cells.findIndex((letter, index) => cells.indexOf(letter) === index && cells.lastIndexOf(letter) === index));
    await quizContinue();
  }
  assert.equal((await untilEntry("text")).score, 3);

  await configure("sudoku", { clues: 6 });
  await customStart();
  assert.equal(await js('document.querySelectorAll(".sudoku-grid .given").length'), 6);
  await configure("guess", { digits: 6, attempts: 1 });
  await js("window.actualMindRandom = Math.random; Math.random = () => 0");
  await customStart();
  await js("Math.random = window.actualMindRandom");
  assert.equal(await js('document.querySelector("#guess-number").maxLength'), 6);
  await input("#guess-number", "012345");
  await click(mind("guess-check"));
  const customGuess = await untilEntry("guess");
  assert.equal(customGuess.passed, false);
  assert.match(await contents(".feedback"), /猜了 1 次/);

  await configure("twentyfour", { amount: 12, mode: "challenge" });
  await customStart();
  assert.equal(await js('document.querySelector("progress").max'), 12);
  await textMatch(".training-title span", /挑战模式/, "24 点自定义挑战组");

  await configure("memory", { size: 4, chances: 2, preview: 1 });
  await freezeClock();
  await customStart();
  const memoryCustom = (await read(".mind-grid button")).map(Number);
  assert.equal(memoryCustom.length, 16);
  await advanceClock(1000);
  await until(async () => (await read(".mind-grid button")).every(item => item === "·"), "定时隐藏瞬间记忆方格");
  await click(tile(memoryCustom.indexOf(2)));
  await click(tile(memoryCustom.indexOf(3)));
  assert.equal((await untilEntry("memory")).passed, false);
  await thawClock();

  await configure("flash", { length: 6, interval: 300, amount: 3 });
  await freezeClock();
  await customStart();
  await exist('.flash-number[data-step="0"]');
  await advanceClock(1500);
  await exist('.flash-number[data-step="5"]');
  await advanceClock(300);
  await exist("#mental-number");
  await thawClock();

  await configure("stroop", { amount: 3, colors: 7 });
  await customStart();
  assert.match(await contents(".training-title span"), /7 种颜色/);
  for (let index = 0; index < 3; index++) {
    await exist('[data-mind="quiz"]:not([disabled])');
    await runAction("quiz", "yes");
  }
  assert.equal((await untilEntry("stroop")).total, 3);

  await configure("rotate", { amount: 3, angle: 270 });
  await customStart();
  assert.match(await contents(".rotation-task"), /270°/);

  await configure("nback", { amount: 6, depth: 4, interval: 1000 });
  await freezeClock();
  await customStart();
  await textMatch(".training-title span", /4-back/, "进入 4-back 自定义");
  for (let index = 0; index < 10; index++) {
    await exist(`.nback-digit[data-step="${index}"]`);
    await advanceClock(1000);
    if (index < 9) {
      await until(async () => await contents(".nback-digit") === "", "自定义回溯节奏");
      await advanceClock(250);
    }
  }
  assert.equal((await untilEntry("nback")).missed, 6);
  await thawClock();

  await configure("span", { amount: 3, digits: 3, interval: 300, mode: "reverse" });
  await freezeClock();
  await customStart();
  for (let count = 0; count < 3; count++) {
    const sequence = [];
    for (let step = 0; step < 3; step++) {
      await exist(`.flash-number[data-step="${step}"]`);
      sequence.push(await contents(".flash-number"));
      await advanceClock(300);
    }
    await exist("#mental-number");
    await input("#mental-number", sequence.reverse().join(""));
    await js('document.querySelector("#mental-number").focus({ preventScroll: true })');
    await pressKey("Enter", "Enter", 13);
    await textMatch(".mind-feedback", /回答正确/, "倒序数字广度判分");
    await quizContinue();
  }
  assert.equal((await untilEntry("span")).score, 3);
  await thawClock();
  await call("Page.navigate", { url: url + "index.html#mind/span" });
  await click(".mind-custom summary");
  assert.equal(await js('document.querySelector("[name=mode]").value'), "reverse");
  assert.equal(await js('document.querySelector("[name=digits]").value'), "3");
  await click(mind("custom-reset"));
  assert.equal(await js('document.querySelector("[name=digits]").value'), "5");

  await page("reasoning");
  await click('a[href="#reasoning-run"].primary');
  await textMatch(".training-title strong", /多级数列/, "离线重开后保留数字推理草稿");
  await call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  console.log("通过 · N 步回溯的原有流程，自定义覆盖 12 项，定时换数、限次猜数、倒序数字广度及离线保存");
}
