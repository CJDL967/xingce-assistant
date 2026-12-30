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
  const launchLegacy = async game => {
    await page(`mind/${game}`);
    await click(".mind-custom summary");
    await click("[data-mind-custom] button[type=submit]");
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
  await exist(".reasoning-training .workspace-glisse-surface");
  await textMatch(".training-title strong", /多级数列/, "单选多级数列");
  await exist(".reasoning-training .word-problem .formula-blank");
  assert.doesNotMatch(await contents(".reasoning-training .word-problem"), /□/);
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
  await js(`(() => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, ...args) {
      if (mode === "readwrite" && stores.includes("activities")) {
        IDBDatabase.prototype.transaction = transaction;
        throw new DOMException("测试首笔成绩保存失败", "QuotaExceededError");
      }
      return transaction.call(this, stores, mode, ...args);
    };
  })()`);
  for (let i = 1; i <= 9; i++) await click(tile(schulte.indexOf(i)));
  await exist(mind("retry-result"));
  assert.equal((await history()).filter(item => item.game === "schulte").length, 0);
  await call("Page.reload", { ignoreCache: false });
  await exist(mind("retry-result"));
  await click(mind("retry-result"));
  await textMatch("dialog[open]", /本次用时[\s\S]*历史最佳[\s\S]*今日最佳/, "舒尔特完成与最佳");
  assert.equal((await history()).filter(item => item.game === "schulte").length, 1);
  await click("dialog a");

  await launch("rolling");
  const roll = (await read(".mind-grid button")).map(Number);
  await click(`.training-toolbar ${mind("end")}`);
  await textMatch("dialog[open]", /返回会保留当前进度/, "返回前确认保留或结束训练");
  await click("dialog " + mind("close"));
  assert.deepEqual((await read(".mind-grid button")).map(Number), roll);
  await click(tile(roll.indexOf(2)));
  assert.match(await contents(".mind-meta"), /得分 0/);
  await click(tile(roll.indexOf(1)));
  assert.equal(await contents(tile(roll.indexOf(1))), "17");
  await call("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await call("Page.navigate", { url });
  await click('.mind-resume a[href="#mind-run/rolling"]');
  await textMatch(".mind-meta", /得分 1 · 下一个 2/, "主屏幕入口离线重开续练");
  assert.equal(await contents(tile(roll.indexOf(1))), "17");
  await click(tile(roll.indexOf(2)));
  assert.equal(await contents(tile(roll.indexOf(2))), "18");
  await call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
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
  await click(".mind-review summary");
  await exist(".mind-review-list li");
  assert.match(await contents(".mind-review-list"), /你的作答[\s\S]*0214[\s\S]*正确答案[\s\S]*0123/);
  assert.ok((await contents(".mind-review-list time")).length > 0);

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
  await call("Page.reload", { ignoreCache: false });
  await exist(fraction);
  await js("window.nativeRandom = Math.random; Math.random = () => 0");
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
  console.log("通过 · 舒尔特3×3结算及保存失败重试、滚动计时换数及退出确认、瞬间记忆、猜数字、24点整组");

  await page("thinking");
  await textMatch('a[href="#mind/text"]', /文字找茬/, "文字找茬入口名称");
  await launch("text");
  await textMatch(".training-title h1", /文字找茬/, "文字找茬训练标题");
  for (let i = 0; i < 5; i++) {
    const letters = await read(mind("quiz"));
    const odd = letters.findIndex(letter => letters.filter(item => item === letter).length === 1);
    await runAction("quiz", odd);
    await quizContinue();
  }
  await textMatch(".feedback", /5\/5/, "文字找茬完成");

  await launchLegacy("sudoku");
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

  await launchLegacy("flash");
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

  await launchLegacy("rotate");
  for (let i = 0; i < 5; i++) {
    if (i === 1) {
      const pattern = await js('document.querySelector(".rotation-original").innerHTML');
      await call("Page.reload", { ignoreCache: false });
      await exist(".rotation-original");
      assert.equal(await js('document.querySelector(".rotation-original").innerHTML'), pattern);
    }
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
  assert.ok(saved.every(item => item.review?.length && item.review.every(row => Number.isInteger(row.elapsed) && row.elapsed >= 0)));
  assert.equal(await js('Promise.all([import("./activities.js"), import("./learning.js")]).then(async ([store, backup]) => {const history = await store.readActivities(); return backup.decodeBackup(backup.serializeBackup([], history)).activities.length; })'), 11);
  await until(async () => (await read(".history-row h2")).includes("文字找茬"), "历史显示文字找茬");
  const back = saved.find(item => item.game === "nback");
  assert.deepEqual([back.mode, back.score, back.wrong, back.missed], ["2", 16, 1, 1]);
  await exist(".history-row");
  assert.equal(await js('document.querySelectorAll(".history-row").length'), 11);
  await call("Page.navigate", { url: url + "index.html#mind-history" });
  await textMatch("h1", /思维训练历史/, "离线打开思维记录");
  await exist(".history-row");
  assert.equal((await history()).length, 11);
  await click(".mind-history-row .mind-review summary");
  await exist(".mind-history-row .mind-review-list dd");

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
  const untilEntry = game => until(async () => (await allCustom()).filter(item => item.game === game).sort((a, b) => b.at - a.at)[0], `保存自定义 ${game}`);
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

  await page("mind/sudoku");
  assert.equal(await js('document.querySelector("[data-sudoku-start] :checked").value'), "level2");
  await click('[data-sudoku-start] button[type="submit"]');
  await exist(".sudoku-nine");
  assert.equal((await read(mind("sudoku-cell"))).length, 81);
  assert.equal((await read(".sudoku-nine .given")).length, 38);
  assert.equal(await fitsViewport(mind("sudoku-check")), true, JSON.stringify(await box(mind("sudoku-check"))));
  await runAction("sudoku-value", 9);
  assert.equal(await contents(".sudoku-nine .selected"), "9");
  await click(mind("sudoku-reset"));
  assert.equal(await contents(".sudoku-nine .selected"), "·");
  await click(mind("sudoku-check"));
  await exist("dialog[open]");
  await click("dialog " + mind("close"));
  await click(mind("sudoku-reveal"));
  await click(mind("sudoku-show"));
  await textMatch(".feedback", /已查看答案/, "9×9 数独显示答案");
  assert.ok((await read(mind("sudoku-cell"))).every(value => /^[1-9]$/.test(value)));

  for (const mode of ["level1", "level5", "level9"]) {
    await launch("flash", mode);
    let sum = 0;
    for (let index = 0; index < 10; index++) {
      const frame = `.flash-frame[data-step="${index}"]`;
      await exist(frame);
      const numbers = (await read(`${frame} span`)).map(value => Number(value.replace("−", "-")));
      assert.equal(numbers.length, mode === "level9" ? 2 : 1);
      const divider = await js(`getComputedStyle(document.querySelector('${frame}'), "::before").content !== "none"`);
      assert.equal(divider, mode === "level9");
      if (mode === "level9" && index === 0) {
        assert.equal(await js(`(() => {
          const card = document.querySelector('${frame}');
          const box = card.getBoundingClientRect();
          return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === card;
        })()`), true);
      }
      sum += numbers.reduce((total, value) => total + value, 0);
      await click(frame);
    }
    assert.equal(await fitsViewport(mind("quiz")), true);
    await runAction("quiz", sum);
    await textMatch(".mind-feedback", /回答正确/, "十屏闪电心算总和");
    await quizContinue();
    await textMatch(".feedback", /1\/1/, "十屏闪电心算结算");
  }

  await page("mind/memory");
  assert.equal((await read(".mind-level")).length, 7);
  await click('[data-mode="level7"]');
  await exist(".mind-grid");
  assert.equal((await read(mind("tile"))).length, 36);

  await page("mind/stroop");
  assert.equal((await read(".mind-level")).length, 9);
  for (const mode of ["level2", "level3", "level4", "level5", "level6", "level7"]) {
    await launch("stroop", mode);
    await exist(mind("quiz"));
  }
  for (const mode of ["level8", "level9"]) {
    await launch("stroop", mode);
    const pairColors = await js(`[...document.querySelectorAll('${mind("stroop-pair")} span')].map(el => el.className)`);
    if (mode === "level9") {
      await click(mind("hide-pairs"));
      assert.ok((await read(mind("stroop-pair"))).every(value => value === "?"));
    }
    for (const color of new Set(pairColors)) {
      for (const index of pairColors.map((ink, index) => ink === color ? index : -1).filter(index => index >= 0)) {
        await click(`${mind("stroop-pair")}[data-index="${index}"]`);
      }
    }
    await textMatch(".mind-feedback", /全部配对正确/, "斯特鲁普配对反馈");
    assert.match(await contents(".mind-meta"), /1\/1/);
  }

  for (const mode of ["level1", "level2"]) {
    await launch("rotate", mode);
    const shapes = await js('[...document.querySelectorAll(".rotation-original .rotation-pattern")].map(shape => shape.childElementCount)');
    assert.deepEqual(shapes, { level1: [9, 9], level2: [9] }[mode]);
    await exist(mind("quiz"));
  }

  for (const metrics of [
    { width: 1440, height: 900, mobile: false },
    { width: 820, height: 1180, mobile: true },
    smallPhone,
  ]) {
    await call("Emulation.setDeviceMetricsOverride", { deviceScaleFactor: 1, ...metrics });
    const toolbar = await box(".rotation-training .training-toolbar");
    const question = await box(".rotation-training .drill");
    assert.equal(await js('getComputedStyle(document.querySelector("#mind-clock")).backgroundColor'), "rgba(0, 0, 0, 0)");
    assert.equal(toolbar.x, question.x, `图形旋转左边缘对齐（${metrics.width}px）`);
    assert.equal(toolbar.width, question.width, `图形旋转顶栏与题卡等宽（${metrics.width}px）`);
    const lastAnswer = `${mind("quiz")}[data-value="3"]`;
    assert.equal(await fitsViewport(lastAnswer), true);
    assert.ok(metrics.height - question.y - question.height <= 30, `题卡延伸至屏幕下方（${metrics.width}px）`);
    const before = await box(lastAnswer);
    await runAction("quiz", 0);
    assert.deepEqual(await box(lastAnswer), before, `答题反馈出现时选项位置稳定（${metrics.width}px）`);
    assert.equal(await fitsViewport(mind("quiz-next")), true);
    await quizContinue();
  }

  async function checkRotationSheet(expected) {
    await click(mind("rotation-review"));
    const sheet = "dialog.rotation-sheet[open]";
    await exist(sheet);
    await exist(`${sheet} .dialog-glisse-surface`);
    await textMatch(`${sheet} figcaption`, expected, "旋转动画解释叠合结果");
    assert.ok(await js(`innerHeight - document.querySelector('${sheet}').getBoundingClientRect().bottom <= 12`));
    assert.equal(await js('document.activeElement.matches(".rotation-sheet h2")'), true);
    const replayButton = await box(`${sheet} ${mind("rotation-replay")}`);
    const closeButton = await box(`${sheet} ${mind("close")}`);
    assert.ok(replayButton.width >= 44 && replayButton.height >= 44);
    assert.deepEqual([replayButton.width, replayButton.height, replayButton.y],
      [closeButton.width, closeButton.height, closeButton.y]);
    await click(`${sheet} ${mind("rotation-replay")}`);
    await exist(`${sheet} .replay-motion`);
    const animations = await js(`[...document.querySelectorAll(".replay-motion")].flatMap(node =>
      node.getAnimations().map(animation => animation.effect.getTiming().duration))`);
    assert.ok(animations.every(duration => duration >= 1300), "旋转及镜像动画留出观察时间");
    if (expected.source.includes("按题目顺序旋转")) assert.ok(animations.length > 0);
    await click(`${sheet} ${mind("close")}`);
    await until(() => js('document.activeElement.matches(\'[data-mind="rotation-review"]\')'), "关闭解析后焦点回到查看解析");
  }

  function rotationKey(shape) {
    const variants = [shape];
    for (let turn = 1; turn < 4; turn++) {
      shape = [6, 3, 0, 7, 4, 1, 8, 5, 2].map(index => shape[index]).join("");
      variants.push(shape);
    }
    return variants.sort()[0];
  }
  const readPatterns = selector => js(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(pattern =>
    [...pattern.querySelectorAll("i")].map(cell => Number(cell.classList.contains("filled"))).join(""))`);

  await launch("rotate", "level3");
  await exist(".rotation-training .workspace-glisse-surface");
  await textMatch(".rotation-task", /旋转后也无法/, "大图分解说明旋转匹配规则");
  for (let turn = 0; turn < 5; turn++) {
    const [large] = await readPatterns(".divided-pattern");
    const options = await readPatterns(".rotation-choices .rotation-pattern");
    assert.equal(large.length, 36);
    assert.equal(options.length, 4);
    assert.equal(await fitsViewport(`${mind("quiz")}[data-value="3"]`), true);
    const quadrants = [0, 3, 18, 21].map(start =>
      rotationKey([0, 6, 12].map(offset => large.slice(start + offset, start + offset + 3)).join("")));
    const answer = options.findIndex(tile => !quadrants.includes(rotationKey(tile)));
    await runAction("quiz", turn === 0 ? (answer + 1) % 4 : answer);
    await textMatch(".mind-feedback", turn === 0 ? /错误/ : /正确/, "大图分解当前题判分");
    assert.equal(await js(`document.querySelector('${mind("quiz")}.correct').dataset.value`), String(answer));
    if (turn === 0) {
      assert.equal(await fitsViewport(mind("rotation-review")), true);
      await checkRotationSheet(/完全重合/);
    }
    await quizContinue();
  }
  await textMatch(".feedback", /4\/5/, "大图分解整组结算");

  await launch("rotate", "level4");
  const cards = (await readPatterns(".rotation-match-grid .rotation-pattern")).map(rotationKey);
  assert.equal(cards.length, 16);
  const pickCard = index => click(`${mind("rotation-pair")}[data-index="${index}"]`);
  assert.equal(await fitsViewport(`${mind("rotation-pair")}[data-index="15"]`), true);
  await pickCard(0);
  await exist(`${mind("rotation-pair")}[aria-pressed="true"]`);
  await pickCard(0);
  assert.equal(await js('document.querySelectorAll(".rotation-tile.selected").length'), 0);
  await pickCard(0);
  await pickCard(cards.findIndex(key => key !== cards[0]));
  await textMatch(".mind-meta", /得分 0\/1/, "误配只增加尝试次数");
  await textMatch(".rotation-match-status", /已匹配 0\/8/, "误配不推进");
  await checkRotationSheet(/格不同/);
  await until(() => js('!document.querySelector(".rotation-tile.miss")'), "误配后解除选中");
  for (const [pairIndex, key] of [...new Set(cards)].entries()) {
    for (const index of cards.flatMap((card, index) => card === key ? [index] : [])) await pickCard(index);
    if (pairIndex < 7) {
      await textMatch(".rotation-match-status", new RegExp(`已匹配 ${pairIndex + 1}/8`), "配对进度");
      assert.equal(await js('document.querySelectorAll(".rotation-tile.matched:disabled").length'), 2 * (pairIndex + 1));
    }
  }
  await textMatch(".feedback", /配齐 8 组 · 尝试 9 次/, "多组匹配自动结算");
  await checkRotationSheet(/完全重合/);
  await until(async () => (await history()).some(item => item.game === "rotate" && item.mode === "level4" &&
    item.score === 8 && item.total === 9), "多组匹配离线成绩");
  await click(mind("again"));
  await textMatch(".rotation-match-status", /已匹配 0\/8/, "多组匹配重开");
  await page("mind/rotate");
  assert.equal((await read(".mind-level:not(:disabled)")).length, 9);
  const fixedRandom = value => js(`window.unmockedRotationRandom ??= Math.random; Math.random = () => ${value}`);
  const thawRandom = () => js("Math.random = window.unmockedRotationRandom");
  await fixedRandom(0.65);
  for (const mode of ["level5", "level6", "level8"]) {
    await launch("rotate", mode);
    const expected = await js(`import("./rotation-levels.js").then(m => {
      const q = m.rotationLevelQuestion("${mode}", () => 0.65);
      return Number.isInteger(q.answer) ? q.answer : q.options.indexOf(q.answer);
    })`);
    const buttons = await read(mind("quiz"));
    assert.ok(buttons.length >= 3);
    assert.equal(await fitsViewport(`${mind("quiz")}[data-value="${buttons.length - 1}"]`), true);
    await runAction("quiz", expected);
    await textMatch(".mind-feedback", /正确/, `${mode} 判分`);
    if (mode === "level6") {
      await checkRotationSheet(/按题目顺序旋转/);
    }
  }

  await launch("rotate", "level7");
  const puzzle = await js('import("./rotation-levels.js").then(m => m.rotationLevelQuestion("level7", () => 0.65))');
  assert.equal(await fitsViewport(mind("rotation-turn")), true);
  const pickPiece = index => click(`${mind("rotation-piece")}[data-index="${index}"]`);
  const placePiece = index => click(`${mind("rotation-place")}[data-index="${index}"]`);
  await pickPiece(0);
  await placePiece(15);
  await textMatch(".rotation-puzzle-status", /放不下/, "拼块超边界后可重试");
  const pieceKey = points => Array.from({ length: 9 }, (_, index) =>
    Number(points.some(([row, col]) => row * 3 + col === index))).join("");
  for (const [index, piece] of puzzle.pieces.entries()) {
    const tile = `${mind("rotation-piece")}[data-index="${index}"] .rotation-pattern`;
    await pickPiece(index);
    for (let i = 0; i < 4 && (await readPatterns(tile))[0] !== pieceKey(piece.solution); i++)
      await click(mind("rotation-turn"));
    assert.equal((await readPatterns(tile))[0], pieceKey(piece.solution));
    await placePiece(piece.origin);
    if (index === 0) {
      await click(mind("rotation-undo"));
      assert.equal(await js('document.querySelectorAll(".puzzle-cell.piece-A").length'), 0);
      await pickPiece(index);
      await placePiece(piece.origin);
    }
  }
  await textMatch(".mind-feedback", /正确/, "三块拼块覆盖目标");
  await quizContinue();

  await fixedRandom(0.05);
  await launch("rotate", "level9");
  await exist(mind("rotation-skip"));
  assert.equal(await fitsViewport(mind("rotation-submit")), true);
  await click(mind("rotation-skip"));
  const wrongChoice = await js(`import("./rotation-levels.js").then(m => {
    const mode = m.mixRotationModes(() => 0.05)[1];
    const q = m.rotationLevelQuestion(mode, () => 0.05, true);
    const answer = Number.isInteger(q.answer) ? q.answer : q.options.indexOf(q.answer);
    return (answer + 1) % q.options.length;
  })`);
  await runAction("quiz", wrongChoice);
  await textMatch(".mind-feedback", /错误/, "混合题计入错题");
  await click(mind("rotation-submit"));
  await click(`dialog ${mind("rotation-confirm")}`);
  await textMatch(".feedback", /答对 0\/8/, "提前交卷");
  await js('document.querySelector("[data-rotation-filter]").value = "wrong"; document.querySelector("[data-rotation-filter]").dispatchEvent(new Event("change", {bubbles:true}))');
  assert.equal((await read(".rotation-review-list li")).length, 1);
  await js('document.querySelector("[data-rotation-filter]").value = "skipped"; document.querySelector("[data-rotation-filter]").dispatchEvent(new Event("change", {bubbles:true}))');
  assert.equal((await read(".rotation-review-list li")).length, 7);
  await until(async () => (await history()).some(item => item.mode === "level9" && item.rotationReview?.length === 8),
    "限时混合离线保存逐题摘要");
  const mixedEntry = (await history()).find(item => item.mode === "level9" && item.rotationReview?.length === 8);
  assert.equal(mixedEntry.review.length, 8);
  assert.ok(mixedEntry.review.every(row => row.expected !== "未出题" &&
    (row.questionFigures?.length || row.choices?.length || row.cubeTiles?.length)));
  assert.deepEqual(mixedEntry.review.slice(2).map(row => [row.outcome, row.elapsed]), Array.from({ length: 6 }, () => ["skipped", 0]));
  await js(`import("./activities.js").then(module => module.storeActivities([${JSON.stringify({
    ...mixedEntry, id: "legacy-rotation-review", at: 1,
    review: [mixedEntry.review[0], { prompt: "多组配对", answer: "未作答", expected: "未出题", elapsed: 0, outcome: "skipped" }],
  })}]))`);
  await click(mind("again"));
  await js("window.originalRotationNow = Date.now; Date.now = () => window.originalRotationNow() + 121000");
  await textMatch(".feedback", /时间到/, "倒计时到期自动交卷");
  await until(async () => (await history()).some(item => item.game === "rotate" && item.mode === "level9" && item.id !== mixedEntry.id &&
    item.id !== "legacy-rotation-review" && item.review?.length === 8 && item.review.every(row => row.expected !== "未出题")),
  "超时后保存全部未作答题目");
  await js("Date.now = window.originalRotationNow");
  await thawRandom();
  console.log("通过 · 图形旋转九档、小屏完整操作、底部动画解析、拼图撤回、限时交卷与离线复盘");

  await until(async () => (await history()).filter(item => item.game === "flash" && item.mode.startsWith("level")).length === 3,
    "离线保存新版闪电心算成绩");
  await page("mind-history");
  await call("Page.reload", { ignoreCache: false });
  await textMatch(".history-list, main", /闪电心算/, "新版成绩可在历史查看");
  const mixedReview = `[data-mind-review="${mixedEntry.id}"]`;
  await click(`${mixedReview} summary`);
  await exist(`${mixedReview} .mind-review-list li`);
  assert.equal((await read(`${mixedReview} .mind-review-list > li`)).length, 1);
  assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true);
  await click(`${mixedReview} [data-review-step="1"]`);
  assert.equal(await js(`document.querySelector('${mixedReview} .mind-review-list > li').value`), 2);
  await click(`${mixedReview} [data-review-step="-1"]`);
  assert.equal(await js(`document.querySelector('${mixedReview} .mind-review-list > li').value`), 1);
  await js(`(() => {
    const picker = document.querySelector('${mixedReview} select');
    picker.value = "7";
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await textMatch(`${mixedReview} .mind-review-list`, /你的作答[\s\S]*未作答[\s\S]*正确答案/, "离线重开可查看未答的第八题");
  assert.equal(await js(`document.querySelector('${mixedReview} .mind-review-list > li').value`), 8);
  assert.equal((await read(`${mixedReview} .mind-review-list > li`)).length, 1);
  assert.equal((await read(".rotation-history")).length, 0);
  await click('[data-mind-review="legacy-rotation-review"] summary');
  await textMatch('[data-mind-review="legacy-rotation-review"]', /1 题未保存题面/, "旧记录集中提示缺失题面");
  assert.doesNotMatch(await contents('[data-mind-review="legacy-rotation-review"]'), /未出题/);
  console.log("通过 · 9×9 数独操作、闪电心算三类十屏流程、瞬间记忆七档、斯特鲁普九档入口及配对、图形旋转大图分解五题、多组匹配 8 组和离线成绩");

  for (const metrics of [{ width: 1440, height: 900, mobile: false },
    { width: 820, height: 1180, mobile: true }, { width: 1180, height: 820, mobile: true }, smallPhone]) {
    await call("Emulation.setDeviceMetricsOverride", { deviceScaleFactor: 1, ...metrics });
    for (const [game, mode, control] of [
      ["schulte", "3", ".mind-countdown"],
      ["rolling", undefined, tile(15)],
      ["text", undefined, '.spot-grid button:last-child'],
      ["sudoku", undefined, mind("sudoku-check")],
      ["guess", undefined, mind("guess-check")],
      ["twentyfour", undefined, mind("hint")],
      ["memory", "3", tile(8)],
      ["flash", "level1", ".mind-stage .primary"],
      ["nback", "2", mind("back-answer")],
      ["span", "forward", ".flash-number"],
      ["stroop", "standard", mind("quiz")],
      ["rotate", "level2", '.rotation-choices button:last-child'],
    ]) {
      if (game === "sudoku") {
        await page("mind/sudoku");
        await click('[data-sudoku-start] button[type="submit"]');
      } else await launch(game, mode);
      await exist(control);
      const card = await box(".mind-active .drill");
      assert.ok(metrics.height - card.y - card.height <= 30, `${game} 题卡接近视口底部（${metrics.width}px）`);
      assert.equal(await fitsViewport(control), true, `${game} 主要答题操作在首屏（${metrics.width}px）`);
    }
  }
  console.log("通过 · 思维训练 12 项桌面、iPad 横竖屏和小屏纵向布局，图形旋转答前答后选项同位");

  await call("Emulation.setDeviceMetricsOverride", { ...smallPhone, height: 450 });
  for (const [game, mode, control] of [
    ["guess", undefined, mind("guess-check")],
    ["sudoku", undefined, mind("sudoku-check")],
    ["rotate", "level4", '.rotation-tile:last-child'],
  ]) {
    if (game === "sudoku") {
      await page("mind/sudoku");
      await click('[data-sudoku-start] button[type="submit"]');
    } else await launch(game, mode);
    await exist(control);
    assert.equal(await js("document.scrollingElement.scrollHeight <= innerHeight + 1"), true, `${game} 题页无纵向滚动`);
    assert.equal(await js(`(() => {
      const button = document.querySelector(${JSON.stringify(control)});
      const { x, y, width, height } = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })()`), true, `${game} 在 320×450 首屏可直接点按`);
  }
  console.log("通过 · 极短屏下猜数字、数独和图形配对的答题操作可直接点击");
  await call("Emulation.setDeviceMetricsOverride", smallPhone);

  await page("reasoning");
  await click('a[href="#reasoning-run"].primary');
  await textMatch(".training-title strong", /多级数列/, "离线重开后保留数字推理草稿");
  await call("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  console.log("通过 · N 步回溯的原有流程，自定义覆盖 12 项，定时换数、限次猜数、倒序数字广度及离线保存");
}
