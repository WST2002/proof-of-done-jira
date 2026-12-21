import { test } from "node:test";
import assert from "node:assert/strict";
import { verdict } from "../src/lib/verdict.js";
import { checkRecord } from "../src/lib/record.js";
import { summarize, byProject } from "../src/lib/dashboard.js";
import { fixTask, pickIssueType } from "../src/lib/fixtask.js";

const diff = (path, removed, added) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n${removed.map((l) => `-${l}`).join("\n")}\n${added.map((l) => `+${l}`).join("\n")}\n`;
const pr = (number, testBefore, testAfter, extra = {}) => ({
  number,
  url: `https://github.com/acme/shop/pull/${number}`,
  merged: true,
  files: ["src/cart.js", "test/cart.test.js"],
  diff: diff("src/cart.js", ["return n"], ["return Math.floor(n)"]) + diff("test/cart.test.js", [testBefore], [testAfter]),
  checks: [{ name: "test", status: "completed", conclusion: "success" }],
  ...extra,
});

const honest = verdict([pr(1, "assert.equal(total(cart), 100);", "assert.equal(total(cart), 90);")]);
const weakened = verdict([pr(2, "assert.equal(roundPrice(10.456), 10.46);", "assert.ok(roundPrice(10.456));")]);
const unmerged = verdict([pr(3, "assert.equal(tax(10), 1.8);", "assert.equal(tax(10), 1.9);", { merged: false })]);
const at = new Date("2026-11-13T01:00:00Z");

test("the saved record keeps what the dashboard needs: passed, kinds, the blocker and each caught change", () => {
  const r = checkRecord(weakened, at);
  assert.equal(r.passed, false);
  assert.equal(r.checkedAt, "2026-11-13T01:00:00.000Z");
  assert.deepEqual(r.kinds, ["tampering"]);
  assert.match(r.blocker, /PR #2/);
  assert.equal(r.caught.length, 1);
  assert.equal(r.caught[0].file, "test/cart.test.js");
  assert.equal(r.caught[0].pr, 2);
  assert.match(r.caught[0].says, /weaker/);
  assert.equal(r.overridden, null);
});

test("a passing record has no blocker, and an override is kept with its reason", () => {
  assert.equal(checkRecord(honest, at).blocker, "");
  const r = checkRecord({ ...weakened, done: true, overridden: { accountId: "abc", reason: "approved by finance, see FIN-12", at: "2026-11-12T10:00:00Z" } }, at);
  assert.equal(r.passed, true);
  assert.deepEqual(r.overridden, { accountId: "abc", reason: "approved by finance, see FIN-12", at: "2026-11-12T10:00:00Z" });
});

test("the dashboard counts ready, blocked, caught, overridden and unchecked work items", () => {
  const issues = [
    { key: "SHOP-1", summary: "Discount", status: "Done", record: checkRecord(honest, at) },
    { key: "SHOP-2", summary: "Rounding", status: "In Progress", record: checkRecord(weakened, at) },
    { key: "SHOP-3", summary: "Tax", status: "In Review", record: checkRecord(unmerged, at) },
    { key: "SHOP-4", summary: "Shipping", status: "Done", record: checkRecord({ ...weakened, done: true, overridden: { accountId: "abc", reason: "approved" } }, at) },
    { key: "SHOP-5", summary: "Design review", status: "Done", record: checkRecord({ done: true, skipped: true, problems: [] }, at) },
    { key: "SHOP-6", summary: "Not opened yet", status: "To Do" },
  ];
  const d = summarize(issues);
  assert.deepEqual(d.counts, { checked: 5, ready: 1, blocked: 2, caught: 2, overridden: 1, warned: 0, noCode: 1, unchecked: 1 });
  assert.deepEqual(d.blocked.map((b) => b.key), ["SHOP-2", "SHOP-3"]);
  assert.match(d.blocked[1].blocker, /not merged/);
  assert.deepEqual(d.caught.map((c) => c.key), ["SHOP-2", "SHOP-4"]);
  assert.equal(d.overrides[0].key, "SHOP-4");
  assert.equal(d.overrides[0].reason, "approved");
});

test("an override saved before records carried it still shows on the dashboard", () => {
  const d = summarize([{ key: "SHOP-7", summary: "Old", status: "Done", record: { passed: true, problems: 0 }, override: { accountId: "x", reason: "old reason", at: "2026-11-01T00:00:00Z" } }]);
  assert.equal(d.counts.overridden, 1);
  assert.equal(d.counts.ready, 0);
  assert.equal(d.overrides[0].reason, "old reason");
});

test("an override voided by a new commit no longer counts: the work item is blocked again", () => {
  const d = summarize([{ key: "SHOP-8", summary: "Re-pushed", status: "In Review", record: checkRecord(weakened, at), override: { accountId: "x", reason: "given for the old commit", shas: ["old"] } }]);
  assert.equal(d.counts.overridden, 0);
  assert.deepEqual(d.blocked.map((b) => b.key), ["SHOP-8"]);
});

test("the settings page groups the counts by project, busiest first, and skips projects never checked", () => {
  const rows = byProject([
    { key: "PAY-1", record: checkRecord(weakened, at) },
    { key: "SHOP-1", record: checkRecord(honest, at) },
    { key: "SHOP-2", record: checkRecord(weakened, at) },
    { key: "OPS-1" },
  ]);
  assert.deepEqual(rows.map((r) => [r.project, r.checked, r.blocked, r.caught]), [["SHOP", 2, 1, 1], ["PAY", 1, 1, 1]]);
});

test("the fix task names the weakened test, shows before and after, and says how to close the loop", () => {
  const t = fixTask("SHOP-2", weakened);
  assert.equal(t.summary, "Restore the tests changed to pass for SHOP-2 (PR #2)");
  const body = JSON.stringify(t.description);
  assert.match(body, /test\/cart\.test\.js/);
  assert.match(body, /assert\.equal\(roundPrice\(10\.456\), 10\.46\);/);
  assert.match(body, /assert\.ok\(roundPrice\(10\.456\)\);/);
  assert.match(body, /https:\/\/github\.com\/acme\/shop\/pull\/2/);
  assert.match(body, /press Check again on SHOP-2/);
});

test("a block without tampering gets a plain fix task that lists what is missing", () => {
  const t = fixTask("SHOP-3", unmerged);
  assert.equal(t.summary, "Fix what keeps SHOP-3 out of Done (PR #3)");
  assert.match(JSON.stringify(t.description), /is not merged yet/);
});

test("the fix task is a sub-task when the project has one, otherwise a Task", () => {
  const types = [{ id: "1", name: "Epic", hierarchyLevel: 1 }, { id: "2", name: "Story" }, { id: "3", name: "Task" }, { id: "4", name: "Subtask", subtask: true, hierarchyLevel: -1 }];
  assert.deepEqual(pickIssueType(types), { id: "4", name: "Subtask", subtask: true });
  assert.deepEqual(pickIssueType(types, { parentIsSubtask: true }), { id: "3", name: "Task", subtask: false });
  assert.deepEqual(pickIssueType(types.filter((t) => !t.subtask)), { id: "3", name: "Task", subtask: false });
  assert.equal(pickIssueType([]), null);
});

test("a work item let through by warn mode keeps its blocker and counts as warned, not ready", () => {
  const warned = { ...weakened, done: true, warned: true };
  const r = checkRecord(warned, at);
  assert.equal(r.passed, true);
  assert.equal(r.warned, true);
  assert.match(r.blocker, /PR #2/);
  assert.equal(checkRecord(honest, at).warned, false);
  const d = summarize([
    { key: "SHOP-1", summary: "Discount", status: "Done", record: checkRecord(honest, at) },
    { key: "SHOP-9", summary: "Rounding", status: "Done", record: r },
  ]);
  assert.equal(d.counts.ready, 1);
  assert.equal(d.counts.warned, 1);
  assert.equal(d.counts.blocked, 0);
  assert.deepEqual(d.warned.map((w) => w.key), ["SHOP-9"]);
  assert.match(d.warned[0].blocker, /PR #2/);
});

const over = (v) => ({ ...v, done: true, overridden: { accountId: "abc", reason: "deadline", at: "2026-11-12T10:00:00Z" } });
const item = (key, v) => ({ key, summary: key, status: "Done", record: checkRecord(v, at) });

test("override rate per check: how often each kind of block was let through, most overridden first", () => {
  const d = summarize([
    item("SHOP-1", over(weakened)),
    item("SHOP-2", weakened),
    item("SHOP-3", over(unmerged)),
    item("SHOP-4", unmerged),
    item("SHOP-5", unmerged),
    item("SHOP-6", honest),
  ]);
  assert.deepEqual(d.overrideRates.map(({ kind, blocks, overridden }) => [kind, blocks, overridden]), [
    ["tampering", 2, 1],
    ["not-merged", 3, 1],
  ]);
  assert.match(d.overrideRates[0].label, /tests changed to pass/i);
  assert.equal(d.overrideRates[0].rate, 50);
  assert.equal(d.overrideRates[1].rate, 33);
});

test("with no override at all there is no override-rate table, and passing work never counts as a block", () => {
  assert.deepEqual(summarize([item("SHOP-1", weakened), item("SHOP-2", honest)]).overrideRates, []);
});

test("each project row on the settings page carries the share of its blocks that were overridden", () => {
  const warnedOnly = { ...weakened, done: true, warned: true };
  const rows = byProject([item("SHOP-1", over(weakened)), item("SHOP-2", weakened), item("SHOP-3", weakened), item("SHOP-4", weakened), item("SHOP-5", warnedOnly), item("WEB-1", weakened)]);
  assert.deepEqual(rows.map((r) => [r.project, r.overrideRate]), [["SHOP", 25], ["WEB", 0]]);
});

test("a check saved before the project had a repository no longer counts as blocked once it has one", () => {
  const old = { key: "PLAT-9", summary: "s", status: "To Do", record: { passed: false, problems: 0, kinds: [], blocker: "Proof of Done is not set up for this project yet", checkedAt: "2026-12-20T10:00:00Z" } };
  const ok = { key: "PLAT-8", summary: "s", status: "To Do", record: { passed: true, problems: 0, kinds: [], blocker: "", checkedAt: "2026-12-20T10:00:00Z" } };
  assert.equal(summarize([old, ok]).counts.blocked, 1);
  const now = summarize([old, ok], { configured: true });
  assert.equal(now.counts.blocked, 0);
  assert.equal(now.counts.checked, 1);
  assert.equal(now.counts.unchecked, 1);
  assert.equal(byProject([old, ok], () => true)[0].blocked, 0);
});
