import assert from "node:assert/strict";
import { splitAttempt, restoreAttempt } from "../attempt-record.js";
import { defaultCustom, makePracticalSet, makeSet } from "../calculation.js";

let seed = 249;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
}

const samples = [
  { mode: "calc", label: "两位数加减", settings: "正序 · 快速", recipe: { mode: "calc", selected: "addSub2", amount: 10 },
    questions: () => makeSet("calc", ["addSub2"], 10, defaultCustom, random) },
  { mode: "practical", label: "随机", settings: "一般 · 文字图表",
    recipe: { mode: "practical", type: "random", difficulty: "normal", presentation: "material", amount: 10 },
    questions: () => makePracticalSet({ type: "random", difficulty: "normal", presentation: "material", amount: 10 }, random) },
];
const owner = "12345678-1234-4321-9234-123456789000";
const bytes = rows => rows.reduce((sum, row) => sum + Buffer.byteLength(JSON.stringify(row)), 0);
const legacy = [], compact = [], groups = [];

for (const { mode, label, settings, recipe, questions } of samples) {
  const start = legacy.length;
  const groupStart = groups.length;
  for (let index = 0; index < 50; index++) {
    const runId = `12345678-1234-4321-9234-${String(groups.length).padStart(12, "0")}`;
    const started = Date.UTC(2025, 0, index + 1);
    const items = questions();
    for (const [position, question] of items.entries()) {
      const id = `${runId}:${position + 1}`;
      const run = { id: runId, mode, label, settings, recipe, amount: items.length, started, position: position + 1 };
      const body = { id, question, at: started + 1500 * (position + 1), elapsed: 1500, selected: question.answer, run };
      const row = { owner, id, kind: "attempt", revision: legacy.length + 1 };
      const parts = splitAttempt(body);
      const { id: runRef, ...perQuestion } = parts.entry.run;
      if (position === 0) groups.push({ owner, id: runRef, config: parts.run });
      const stored = { ...parts.entry, run: perQuestion };
      assert.deepEqual(restoreAttempt(stored, groups.at(-1).config), body);
      legacy.push({ ...row, body });
      compact.push({ ...row, body: stored, run_ref: runRef });
    }
  }
  const before = bytes(legacy.slice(start));
  const after = bytes(compact.slice(start)) + bytes(groups.slice(groupStart));
  if (!process.argv.includes("--sql")) {
    console.log(`${mode}: ${legacy.length - start} 道，${before} → ${after} 字节，减少 ${((1 - after / before) * 100).toFixed(1)}%`);
  }
}

if (process.argv.includes("--sql")) {
  // Supply representative rows to temporary PostgreSQL tables, including indexes.
  console.log(`begin;
create temp table sample_old (owner uuid, id text, kind text, revision bigint, body jsonb,
  primary key (owner, kind, id)) with (toast_tuple_target = 512);
create temp table sample_new (like sample_old including all);
alter table sample_new set (toast_tuple_target = 512);
alter table sample_new add column run_ref text;
alter table sample_old alter column body set storage main;
alter table sample_new alter column body set storage main;
create index on sample_old(owner, revision);
create index on sample_new(owner, revision);
create temp table sample_groups (owner uuid, id text, config jsonb, primary key (owner, id));
insert into sample_old select * from jsonb_populate_recordset(null::sample_old, $sample$${JSON.stringify(legacy)}$sample$);
insert into sample_new select * from jsonb_populate_recordset(null::sample_new, $sample$${JSON.stringify(compact)}$sample$);
insert into sample_groups select * from jsonb_populate_recordset(null::sample_groups, $sample$${JSON.stringify(groups)}$sample$);
select pg_total_relation_size('sample_old') as old_bytes,
  pg_total_relation_size('sample_new') + pg_total_relation_size('sample_groups') as compact_bytes;
rollback;`);
} else {
  const before = bytes(legacy);
  const after = bytes(compact) + bytes(groups);
  console.log(`合计: ${legacy.length} 道，${before} → ${after} 字节，减少 ${((1 - after / before) * 100).toFixed(1)}%`);
  console.log("以上为存储结构的未压缩 JSON 体积，未测量 PostgreSQL 表、索引或完整数据库大小。");
}
