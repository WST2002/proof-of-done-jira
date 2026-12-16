// What a developer reads: what is wrong, why it matters, and the one thing to do next.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixTask } from "../src/lib/fixtask.js";
import { verdict } from "../src/lib/verdict.js";
import { step } from "../src/lib/words.js";

const hunk = (path, lines) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,20 +1,20 @@\n${lines.join("\n")}\n`;
const check = (diff) => verdict([{ number: 7, url: "https://github.com/a/b/pull/7", merged: true, files: ["test/cart.test.ts"], diff, checks: [{ name: "ci", status: "completed", conclusion: "success" }] }]);
const evidence = (diff) => check(diff).problems.find((p) => p.kind === "tampering").evidence;

test("removed tests are named, five at most, in the message, the panel data and the fix task", () => {
  const gone = Array.from({ length: 7 }, (_, i) => [`-test('case ${i + 1}', () => {`, `-  expect(total(${i})).toBe(${i});`, "-});"]).flat();
  const v = check(hunk("test/cart.test.ts", [...gone, " test('kept', () => {"]));
  const [e] = v.problems[0].evidence;
  assert.deepEqual(e.removed, ["case 1", "case 2", "case 3", "case 4", "case 5"]);
  assert.equal(e.more, 2);
  assert.equal(e.after, "");
  assert.equal(e.step, "Put these tests back, then fix what fails.");
  assert.match(v.message, /removes tests \("case 1", .*"case 5" and 2 more\)/);
  const task = JSON.stringify(fixTask("POD-1", v).description);
  assert.match(task, /"case 5"/);
  assert.match(task, / and 2 more/);
  assert.match(task, /Put these tests back, then fix what fails\./);
});

test("removed checks and removed cases are shown as they were", () => {
  const [checks] = evidence(hunk("test/cart.test.ts", [" test('kept', () => {", "-  expect(total(cart)).toBe(42);", " });"]));
  assert.deepEqual(checks.removed, ["expect(total(cart)).toBe(42);"]);
  const [cases] = evidence(hunk("test/cart.test.ts", [" it.each([", "   [1, 2],", "-  [3, 4],", " ])('adds %i', (a, b) => {"]));
  assert.deepEqual(cases.removed, ["[3, 4],"]);
});

test("turned off, turned off in CI and focused each have their own words", () => {
  const says = (now) => evidence(hunk("test/cart.test.ts", ["-  test('adds', () => {", `+  ${now}('adds', () => {`, "     expect(add(1, 2)).toBe(3);"]))[0].says;
  assert.deepEqual([says("test.only"), says("test.skipIf(process.env.CI)"), says("test.skip")], ["makes only this test run", "turns a test off in CI", "turns a test off"]);
});

test("an added line without a patch comes with one step; with a patch the patch is the step", () => {
  const [line] = evidence(hunk("tests/test_cart.py", ["+@pytest.mark.skip", " def test_adds():", "     assert add(1, 2) == 3"]));
  assert.equal(line.step, "Remove this line so the test runs again, then fix what fails.");
  const [swap] = evidence(hunk("test/cart.test.ts", ["-  test('adds', () => {", "+  test.skip('adds', () => {", "     expect(add(1, 2)).toBe(3);"]));
  assert.ok(swap.restore);
  assert.equal(swap.step, undefined);
  // The line is the test itself, so it stays.
  assert.equal(step({ kind: "skipped", reason: "focused", file: "test/a.test.ts", text: "test.only('adds', () => {" }), "Take the focus off this test so every test runs again, then fix what fails.");
});

test("a loosened error and a check turned into a log line say what the test used to do", () => {
  const raises = hunk("tests/test_cart.py", [" def test_empty():", "-    with pytest.raises(EmptyCart):", "+    with pytest.raises(Exception):", "         total([])"]);
  assert.equal(evidence(raises)[0].why, "The test used to demand this exact error. Now any error passes, even an unrelated crash.");
  const log = hunk("cart_test.go", [" \tif got != 42 {", '-\t\tt.Errorf("got %v", got)', '+\t\tt.Logf("got %v", got)', " \t}"]);
  assert.equal(evidence(log)[0].why, "The check is still there but only writes to the log, so the test can no longer fail. Change it back to t.Errorf.");
});

test("a mock in a setup file says it applies to every test", () => {
  const v = check(hunk("test/setup.ts", [" import { vi } from 'vitest';", "+vi.mock('../src/checkout', () => ({ pay: () => true }));"]));
  assert.match(v.warnings.map((w) => w.text).join("\n"), /applies to every test/);
});
