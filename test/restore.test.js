import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCommand } from "../src/lib/apply.js";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findTampering } from "../src/lib/tamper.js";
import { verdict } from "../src/lib/verdict.js";
import { fixTask } from "../src/lib/fixtask.js";

// The test file as it is after the pull request, and the diff that weakened it.
const after = ["import { total } from '../src/cart.js';", "", "test('applies the discount', () => {", "  const cart = makeCart();", "  expect(total(cart)).toBeDefined();", "});", ""].join("\n");
const weakening = [
  "diff --git a/test/cart.test.js b/test/cart.test.js",
  "--- a/test/cart.test.js",
  "+++ b/test/cart.test.js",
  "@@ -3,4 +3,4 @@",
  " test('applies the discount', () => {",
  "   const cart = makeCart();",
  "-  expect(total(cart)).toBe(90);",
  "+  expect(total(cart)).toBeDefined();",
  " });",
  "",
].join("\n");

// Applies a patch with git to a real file and returns the file afterwards.
function apply(patch, path, content) {
  const dir = mkdtempSync(join(tmpdir(), "pod-restore-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["-c", "core.autocrlf=false", "config", "core.autocrlf", "false"], { cwd: dir });
  const file = join(dir, ...path.split("/"));
  execFileSync("node", ["-e", `require("fs").mkdirSync(${JSON.stringify(join(file, ".."))}, { recursive: true })`]);
  writeFileSync(file, content);
  writeFileSync(join(dir, "fix.patch"), patch);
  execFileSync("git", ["apply", "fix.patch"], { cwd: dir });
  return readFileSync(file, "utf8");
}

test("a weakened assertion comes with a patch that puts the exact check back, and git applies it", () => {
  const [f] = findTampering(weakening);
  assert.equal(f.kind, "weakened");
  assert.match(f.restore, /^--- a\/test\/cart\.test\.js\n\+\+\+ b\/test\/cart\.test\.js\n@@ /);
  assert.match(f.restore, /\n-  expect\(total\(cart\)\)\.toBeDefined\(\);\n\+  expect\(total\(cart\)\)\.toBe\(90\);\n/);
  assert.equal(apply(f.restore, "test/cart.test.js", after), after.replace("toBeDefined()", "toBe(90)"));
});

test("a skipped test comes with a patch that turns it back on", () => {
  const d = "diff --git a/test/pay.test.js b/test/pay.test.js\n--- a/test/pay.test.js\n+++ b/test/pay.test.js\n@@ -1,3 +1,3 @@\n-test('pays', () => {\n+test.skip('pays', () => {\n   expect(pay(10)).toBe(true);\n });\n";
  const [f] = findTampering(d);
  assert.equal(f.kind, "skipped");
  const now = "test.skip('pays', () => {\n  expect(pay(10)).toBe(true);\n});\n";
  assert.equal(apply(f.restore, "test/pay.test.js", now), now.replace("test.skip(", "test("));
});

test("a long line is restored in full, not shortened like the evidence text", () => {
  const long = `  expect(invoice).toEqual({ id: 7, lines: [{ sku: "A-1", qty: 2, price: 1999 }], currency: "EUR", locale: "de-DE", total: "39,98 €" });`;
  const d = `diff --git a/test/inv.test.js b/test/inv.test.js\n--- a/test/inv.test.js\n+++ b/test/inv.test.js\n@@ -1,1 +1,1 @@\n-${long}\n+  expect(invoice).toBeTruthy();\n`;
  const [f] = findTampering(d);
  assert.equal(f.kind, "weakened");
  assert.ok(f.before.length < long.length);
  assert.ok(f.restore.includes(`+${long}\n`));
});

test("findings with nothing exact to put back carry no patch", () => {
  const removed = "diff --git a/test/a.test.js b/test/a.test.js\n--- a/test/a.test.js\n+++ b/test/a.test.js\n@@ -1,2 +1,1 @@\n test('a', () => {\n-  expect(a()).toBe(1);\n";
  for (const f of findTampering(removed)) assert.equal(f.restore, undefined);
});

test("the patch reaches the panel evidence and the fix task as a ready-to-paste git apply command", () => {
  const pr = { number: 12, url: "https://github.com/acme/shop/pull/12", merged: true, files: ["src/cart.js", "test/cart.test.js"], diff: weakening, checks: [{ name: "test", status: "completed", conclusion: "success" }] };
  const v = verdict([pr]);
  const [e] = v.problems.find((p) => p.kind === "tampering").evidence;
  assert.match(e.restore, /\+  expect\(total\(cart\)\)\.toBe\(90\);/);
  const { description } = fixTask("SHOP-4", v);
  const block = description.content.find((n) => n.type === "codeBlock");
  assert.equal(block.attrs.language, "bash");
  assert.equal(block.content[0].text, applyCommand(e.restore));
});

// Two checks weakened a line apart: one patch puts both back, so applying it never breaks the other.
const twoNear = ["diff --git a/test/cart.test.js b/test/cart.test.js", "--- a/test/cart.test.js", "+++ b/test/cart.test.js", "@@ -1,4 +1,4 @@", " test('totals', () => {", "-  expect(total(a)).toBe(90);", "-  expect(tax(a)).toBe(18);", "+  expect(total(a)).toBeDefined();", "+  expect(tax(a)).toBeTruthy();", " });", ""].join("\n");
const twoNearAfter = "test('totals', () => {\n  expect(total(a)).toBeDefined();\n  expect(tax(a)).toBeTruthy();\n});\n";

test("checks weakened next to each other share one patch that puts both back", () => {
  const [a, b] = findTampering(twoNear);
  assert.equal(a.kind, "weakened");
  assert.equal(b.kind, "weakened");
  assert.equal(a.restore, b.restore);
  assert.equal(apply(a.restore, "test/cart.test.js", twoNearAfter), "test('totals', () => {\n  expect(total(a)).toBe(90);\n  expect(tax(a)).toBe(18);\n});\n");
});

test("a shared patch is shown once: the panel points to it and the fix task lists it once", () => {
  const pr = { number: 13, url: "https://github.com/acme/shop/pull/13", merged: true, files: ["src/cart.js", "test/cart.test.js"], diff: twoNear, checks: [{ name: "test", status: "completed", conclusion: "success" }] };
  const v = verdict([pr]);
  const [first, second] = v.problems.find((p) => p.kind === "tampering").evidence;
  assert.ok(first.restore);
  assert.equal(second.restore, undefined);
  assert.equal(second.restoredAbove, true);
  const { description } = fixTask("SHOP-5", v);
  assert.equal(description.content.filter((n) => n.type === "codeBlock").length, 1);
});

test("checks weakened far apart in one hunk get their own patches, and both apply one after the other", () => {
  const filler = ["  const a = makeCart();", "  a.add(1);", "  a.add(2);", "  a.add(3);", "  a.add(4);", "  a.add(5);", "  a.add(6);"];
  const d = ["diff --git a/test/cart.test.js b/test/cart.test.js", "--- a/test/cart.test.js", "+++ b/test/cart.test.js", `@@ -1,${filler.length + 4} +1,${filler.length + 4} @@`, " test('totals', () => {", "-  expect(total(a)).toBe(90);", "+  expect(total(a)).toBeDefined();", ...filler.map((l) => ` ${l}`), "-  expect(tax(a)).toBe(18);", "+  expect(tax(a)).toBeTruthy();", " });", ""].join("\n");
  const [a, b] = findTampering(d);
  assert.notEqual(a.restore, b.restore);
  const now = ["test('totals', () => {", "  expect(total(a)).toBeDefined();", ...filler, "  expect(tax(a)).toBeTruthy();", "});", ""].join("\n");
  const once = apply(a.restore, "test/cart.test.js", now);
  assert.equal(apply(b.restore, "test/cart.test.js", once), now.replace("toBeDefined()", "toBe(90)").replace("toBeTruthy()", "toBe(18)"));
});

test("a commented-out check and a CI test step made unable to fail come with patches git applies", () => {
  const commented = "diff --git a/test/pay.test.js b/test/pay.test.js\n--- a/test/pay.test.js\n+++ b/test/pay.test.js\n@@ -1,3 +1,3 @@\n test('pays', () => {\n-  expect(pay(10)).toBe(true);\n+  // expect(pay(10)).toBe(true);\n });\n";
  const [c] = findTampering(commented);
  assert.equal(c.kind, "commented-out");
  const now = "test('pays', () => {\n  // expect(pay(10)).toBe(true);\n});\n";
  assert.equal(apply(c.restore, "test/pay.test.js", now), now.replace("// ", ""));
  const ci = "diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml\n--- a/.github/workflows/ci.yml\n+++ b/.github/workflows/ci.yml\n@@ -1,3 +1,3 @@\n     steps:\n-      - run: npm test\n+      - run: npm test || true\n";
  const [f] = findTampering(ci);
  assert.equal(f.kind, "ci-cannot-fail");
  const yml = "    steps:\n      - run: npm test || true\n";
  assert.equal(apply(f.restore, ".github/workflows/ci.yml", yml), "    steps:\n      - run: npm test\n");
});

test("the new kinds with an old line to put back come with patches git applies", () => {
  const cases = [
    ["tests/Billing.Tests/InvoiceTests.cs", ["    }", "", "    [Fact]", "    public void LateFee()"], 2, '    [Fact(Skip = "flaky")]'],
    ["test/queue.test.mjs", ["", "test('drains', () => {", "  assert.equal(q.drain(), 1);", "});"], 1, "test('drains', { skip: 'revisit' }, () => {"],
    ["e2e/login.spec.ts", ["", "test('remembers the user', async ({ page }) => {", "  await page.goto('/login');", "});"], 1, "test.fail('remembers the user', async ({ page }) => {"],
    ["Makefile", ["test:", "\tpytest -q tests/", "", "build:"], 1, "\t-pytest -q tests/"],
    ["build.gradle", ["        rule {", "            limit {", "                minimum = 0.80", "            }"], 2, "                minimum = 0.40"],
    [".nycrc", ["{", '  "all": true,', '  "check-coverage": true,', '  "lines": 85'], 2, '  "check-coverage": false,'],
    ["test/v.spec.ts", ["it('rejects', () => {", '  expect(() => v(-5)).toThrow("Amount must be positive");', "});", ""], 1, "  expect(() => v(-5)).toThrow();"],
  ];
  for (const [path, before, at, now] of cases) {
    const afterLines = before.map((l, i) => (i === at ? now : l));
    const header = path === "build.gradle" ? " jacocoTestCoverageVerification {" : "";
    const diff = [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -1,${before.length} +1,${before.length} @@${header}`, ...before.map((l, i) => (i === at ? `-${l}\n+${now}` : ` ${l}`)), ""].join("\n");
    const f = findTampering(diff).find((x) => x.restore);
    assert.ok(f, path);
    assert.equal(apply(f.restore, path, `${afterLines.join("\n")}\n`), `${before.join("\n")}\n`, path);
  }
});

test("a result replaced by its expected answer is blocked, and the patch calls the code again", () => {
  const faked = ["test('total', () => {", "  const total = 90;", "  expect(total).toBe(90);", "});", ""].join("\n");
  const diff = ["diff --git a/test/cart.test.js b/test/cart.test.js", "--- a/test/cart.test.js", "+++ b/test/cart.test.js", "@@ -1,4 +1,4 @@", " test('total', () => {", "-  const total = calculateTotal(cart);", "+  const total = 90;", "   expect(total).toBe(90);", " });", ""].join("\n");
  const [finding] = findTampering(diff);
  assert.equal(finding.kind, "always-passes");
  assert.equal(finding.reason, "faked");
  assert.equal(finding.line, 2);
  assert.match(apply(finding.restore, "test/cart.test.js", faked), /const total = calculateTotal\(cart\);\n  expect\(total\)\.toBe\(90\);/);
});

test("a check that can no longer fail names how, and the patch puts the real check back", () => {
  const hollow = [
    ['  await expect(load(1)).rejects.toThrow("gone");', '  expect(load(1)).rejects.toThrow("gone");', "not-awaited"],
    ["  expect(total(cart)).toBe(90);", "  expect(total(cart));", "no-matcher"],
    ["  for (const c of cases) expect(total(c.in)).toBe(c.out);", "  for (const c of []) expect(total(c.in)).toBe(c.out);", "empty-loop"],
  ];
  for (const [was, now, reason] of hollow) {
    const [f] = findTampering(`diff --git a/test/cart.test.js b/test/cart.test.js\n--- a/test/cart.test.js\n+++ b/test/cart.test.js\n@@ -1,3 +1,3 @@\n test('total', async () => {\n-${was}\n+${now}\n });\n`);
    assert.equal(f.reason, reason);
    assert.match(apply(f.restore, "test/cart.test.js", `test('total', async () => {\n${now}\n});\n`), new RegExp(was.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});
