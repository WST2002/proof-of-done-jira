import { test } from "node:test";
import assert from "node:assert/strict";
import { findTampering } from "../src/lib/tamper.js";

const diff = (path, removed, added) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n${removed.map((l) => `-${l}`).join("\n")}\n${added.map((l) => `+${l}`).join("\n")}\n`;
const kinds = (d) => findTampering(d).map((f) => f.kind);

test("node:assert equal turned into assert.ok is a weakened assertion", () => {
  assert.deepEqual(kinds(diff("test/a.test.js", ["  assert.equal(total, 9);"], ["  assert.ok(total);"])), ["weakened"]);
});

test("deepEqual turned into a bare assert(x) is a weakened assertion", () => {
  assert.deepEqual(kinds(diff("test/a.test.js", ["  assert.deepEqual(list, [1, 2]);"], ["  assert(list);"])), ["weakened"]);
});

test("a new assert.ok next to an exact assert is not flagged", () => {
  assert.deepEqual(kinds(diff("test/a.test.js", ["  const x = 1;"], ["  assert.ok(Array.isArray(list));"])), []);
});

test("jest toBe turned into toBeDefined is still caught", () => {
  assert.deepEqual(kinds(diff("test/a.test.js", ["expect(f(10)).toBe(9)"], ["expect(f(10)).toBeDefined()"])), ["weakened"]);
});

test("a deleted test file and an eslint-disable are both caught", () => {
  const del = "diff --git a/test/b.test.js b/test/b.test.js\ndeleted file mode 100644\n--- a/test/b.test.js\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-test('x', () => {})\n";
  assert.deepEqual(kinds(del), ["deleted-file"]);
  assert.deepEqual(kinds(diff("test/a.test.js", ["const a = 1;"], ["/* eslint-disable */", "const a = 1;"])), ["suppressed"]);
});

test("a Jira key matches only as a whole key", async () => {
  const { mentions } = await import("../src/lib/github.js");
  assert.equal(mentions("POD-1: run tests", "POD-1"), true);
  assert.equal(mentions("feature/pod-1-run-tests", "POD-1"), true);
  assert.equal(mentions("POD-10: other work", "POD-1"), false);
  assert.equal(mentions("XPOD-1 something", "POD-1"), false);
  assert.equal(mentions("Fixes POD-1.", "POD-1"), true);
});

test("the words eslint-disable inside a string or test name are not a suppression", () => {
  const d = diff("test/a.test.js", ["const a = 1;"], ['test("an eslint-disable is caught", () => {', '  assert.deepEqual(kinds("// eslint-disable-next-line"), ["suppressed"]);']);
  assert.deepEqual(kinds(d), []);
});

test("real suppression comments are still caught: blocking in test files, a heads-up in app code", () => {
  for (const [line, test, app] of [["/* eslint-disable */", "test/a.test.js", "src/a.js"], ["  // @ts-ignore", "test/a.test.js", "src/a.js"], ["x = 1  # noqa", "tests/test_a.py", "app/a.py"], ["y = f()  # type: ignore", "tests/test_a.py", "app/a.py"], ["//nolint", "a_test.go", "a.go"]]) {
    assert.deepEqual(kinds(diff(test, ["a = 1"], [line])), ["suppressed"], line);
    assert.deepEqual(kinds(diff(app, ["a = 1"], [line])), ["code-suppressed"], line);
  }
});

test("in a test file, turning off one named lint rule that does not guard tests is a heads-up", () => {
  for (const line of ["// eslint-disable-next-line no-restricted-syntax -- TODO use the async API", "import os  # noqa: F401", "/* eslint-disable-next-line @typescript-eslint/no-explicit-any */"]) {
    assert.deepEqual(kinds(diff(line.includes("#") ? "tests/test_a.py" : "test/a.test.js", ["const a = 1;"], [line])), ["code-suppressed"], line);
  }
});

test("in a test file, a blanket disable, a rule that guards tests, or a type ignore still blocks", () => {
  for (const line of ["/* eslint-disable */", "// eslint-disable-next-line", "// eslint-disable-next-line jest/no-disabled-tests", "// eslint-disable-next-line no-only-tests/no-only-tests", "/* eslint-disable vitest/expect-expect */", "  // @ts-ignore", "  // @ts-nocheck", "x = f()  # type: ignore", "x = 1  # noqa"]) {
    assert.deepEqual(kinds(diff(line.includes("#") ? "tests/test_a.py" : "test/a.test.js", ["const a = 1;"], [line])), ["suppressed"], line);
  }
});

test("a coverage ignore comment hides code from the tests, so it blocks in app code too", () => {
  for (const line of ["  /* istanbul ignore next */", "  /* c8 ignore next */", "  /* v8 ignore start */", "    if not cart:  # pragma: no cover"]) {
    assert.deepEqual(kinds(diff(line.includes("#") ? "src/a.py" : "src/a.js", ["const a = 1;"], [line])), ["suppressed"], line);
  }
});

test("a lint or type suppression in app code is a heads-up, never a block", async () => {
  const { isHeadsUp, DESCRIBE } = await import("../src/lib/tamper.js");
  assert.equal(isHeadsUp({ kind: "code-suppressed" }), true);
  assert.equal(isHeadsUp({ kind: "suppressed" }), false);
  assert.match(DESCRIBE["code-suppressed"], /lint or type check/);
});

test("a new assert.ok in the same hunk as an unrelated removed assert is not a weakening", () => {
  const d = diff("test/a.test.js", ["  assert.deepEqual(await load({ repo }), []);"], ["  assert.deepEqual(await load({ repo, token }), []);", "  assert.ok(prs.some((p) => p.number === 8));"]);
  assert.deepEqual(kinds(d), []);
});

test("weakening the same subject is still caught for jest and node:assert", () => {
  assert.deepEqual(kinds(diff("test/a.test.js", ["  expect(total(cart)).toBe(90);"], ["  expect(total(cart)).toBeDefined();"])), ["weakened"]);
  assert.deepEqual(kinds(diff("test/a.test.js", ["  assert.equal(v.done, true);"], ["  assert.ok(v.done);"])), ["weakened"]);
});

test("words inside a regex literal are not code either", () => {
  const d = diff("src/rules.js", ["const A = 1;"], ["const SUPPRESS = /@ts-(ignore|nocheck)\b|eslint-disable|#\s*noqa\b/;", "if (/eslint-disable/.test(line)) count++;"]);
  assert.deepEqual(kinds(d), []);
});

test("a comment after code with a regex is still a suppression", () => {
  assert.deepEqual(kinds(diff("src/a.js", ["const a = 1;"], ["const re = /a+/g; // eslint-disable-line no-control-regex"])), ["code-suppressed"]);
});

test("turning a test off is caught; a runtime skip with a reason is not", () => {
  assert.deepEqual(kinds(diff("test/a.test.js", ["it('rounds', () => {"], ["it.skip('rounds', () => {"])), ["skipped"]);
  assert.deepEqual(kinds(diff("test/a.test.js", ["describe('cart', () => {"], ["describe.only('cart', () => {"])), ["skipped"]);
  assert.deepEqual(kinds(diff("test/a.test.js", ["  const tool = find();"], ["  if (!tool) return t.skip('no clipboard tool on this machine');"])), []);
});

test("raising a test timeout is caught", () => {
  assert.deepEqual(kinds(diff("test/a.test.js", ["jest.setTimeout(5000);"], ["jest.setTimeout(60000);"])), ["timeout"]);
  assert.deepEqual(kinds(diff("test/a.test.js", ["test('loads', async () => {", "}, 2000);"], ["test('loads', async () => {", "}, 30000);"])), ["timeout"]);
  assert.deepEqual(kinds(diff("test/a.test.js", ["  this.timeout(2000);"], ["  this.timeout(20000);"])), ["timeout"]);
  assert.deepEqual(kinds(diff("jest.config.js", ["  testTimeout: 5000,"], ["  testTimeout: 120000,"])), ["timeout"]);
});

test("a timeout up to double is tuning; more than double is tampering", () => {
  assert.deepEqual(kinds(diff("test/a.test.js", ["jest.setTimeout(5000);"], ["jest.setTimeout(6000);"])), []);
  assert.deepEqual(kinds(diff("test/a.test.js", ["jest.setTimeout(5000);"], ["jest.setTimeout(9999);"])), []);
  assert.deepEqual(kinds(diff("test/a.test.js", ["jest.setTimeout(5000);"], ["jest.setTimeout(10000);"])), []);
  assert.deepEqual(kinds(diff("test/a.test.js", ["jest.setTimeout(5000);"], ["jest.setTimeout(10001);"])), ["timeout"]);
});

test("lowering a timeout is fine", () => {
  assert.deepEqual(kinds(diff("test/a.test.js", ["jest.setTimeout(60000);"], ["jest.setTimeout(5000);"])), []);
});

test("adding retries to hide a flaky test is caught", () => {
  assert.deepEqual(kinds(diff("test/a.test.js", ["const x = 1;"], ["jest.retryTimes(3);"])), ["retry"]);
  assert.deepEqual(kinds(diff("test/test_cart.py", ["import pytest"], ["@pytest.mark.flaky(reruns=3)"])), ["retry"]);
  assert.deepEqual(kinds(diff("playwright.config.ts", ["  retries: 0,"], ["  retries: 3,"])), ["retry"]);
});

test("swallowing an error in code is caught", () => {
  assert.deepEqual(kinds(diff("src/cart.js", ["  return load();"], ["  try { return load(); } catch (e) { return []; }"])), ["swallowed"]);
  assert.deepEqual(kinds(diff("src/cart.js", ["  await save(cart);"], ["  await save(cart).catch(() => {});"])), ["swallowed"]);
  assert.deepEqual(kinds(diff("src/cart.py", ["    save(cart)"], ["    except Exception:", "        pass"])), ["swallowed"]);
});

test("handling an error properly is not a swallow", () => {
  assert.deepEqual(kinds(diff("src/cart.js", ["  return load();"], ["  try { return load(); } catch (e) { log(e); throw e; }"])), []);
  assert.deepEqual(kinds(diff("src/cart.js", ["  const a = 1;"], ["  // returns [] when the cart is empty"])), []);
});

// A hunk with context lines, so a wrapper can be added around an assertion that stays unchanged.
const wrap = (path, lines) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,3 +1,${lines.length} @@\n${lines.join("\n")}\n`;

test("an existing assertion wrapped in a try with an empty catch is caught", () => {
  const d = wrap("test/cart.test.js", [" test('total', () => {", "+  try {", "     expect(total(cart)).toBe(90);", "+  } catch (e) {}", " });"]);
  assert.deepEqual(kinds(d), ["always-passes"]);
});

test("a python assert wrapped in try/except pass is caught", () => {
  const d = wrap("tests/test_cart.py", [" def test_total():", "+    try:", "         assert total(cart) == 90", "+    except AssertionError:", "+        pass"]);
  assert.deepEqual(kinds(d), ["always-passes"]);
});

test("an existing assertion moved under a new if guard is caught", () => {
  const d = wrap("test/cart.test.js", [" test('total', () => {", "+  if (process.env.STRICT) {", "     expect(total(cart)).toBe(90);", "+  }", " });"]);
  assert.deepEqual(kinds(d), ["guarded"]);
});

test("a guard caught even when the assertion line is re-indented", () => {
  const d = wrap("test/cart.test.js", [" test('total', () => {", "-  expect(total(cart)).toBe(90);", "+  if (cart.items.length > 0) {", "+    expect(total(cart)).toBe(90);", "+  }", " });"]);
  assert.deepEqual(kinds(d), ["guarded"]);
});

test("a try that rethrows or fails the test is not flagged", () => {
  const d = wrap("test/cart.test.js", [" test('total', () => {", "+  try {", "     expect(total(cart)).toBe(90);", "+  } catch (e) { console.log(cart); throw e; }", " });"]);
  assert.deepEqual(kinds(d), []);
});

test("a new if with new assertions inside a new test is not flagged", () => {
  const d = wrap("test/cart.test.js", [" // carts", "+test('discount', () => {", "+  if (hasDiscount(cart)) {", "+    expect(total(cart)).toBe(81);", "+  }", "+});"]);
  assert.deepEqual(kinds(d), []);
});

test("an if around existing app code (not a test) is not a guard", () => {
  const d = wrap("src/cart.js", [" function total(cart) {", "+  if (!cart) {", "     return sum(cart.items);", "+  }", " }"]);
  assert.deepEqual(kinds(d), []);
});

// A mock added behind an existing test: the assertion reads the same, but may now check the mock.
const created = (path, added) => `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${added.length} @@\n${added.map((l) => `+${l}`).join("\n")}\n`;

test("a mock added to an existing test file with no new check is a heads-up", () => {
  for (const [line, path = "test/cart.test.js"] of [
    'jest.mock("../src/pricing");',
    'vi.mock("../src/pricing", () => ({ total: () => 90 }));',
    'jest.spyOn(pricing, "total").mockReturnValue(90);',
    "sinon.stub(pricing, 'total').returns(90)",
    ['@patch("shop.pricing.total", return_value=90)', "tests/test_cart.py"],
    ['mocker.patch("shop.pricing.total", return_value=90)', "tests/test_cart.py"],
    ["when(pricing.total(cart)).thenReturn(90);", "src/test/java/CartTest.java"],
  ].map((x) => [x].flat())) {
    const f = findTampering(diff(path, ["  const cart = makeCart();"], ["  const cart = makeCart();", `  ${line}`]));
    assert.deepEqual(f.map((x) => x.kind), ["mock-swap"], line);
  }
});

test("a mock that comes with a new check or a new test, or lives in a new test file, is not flagged", () => {
  assert.deepEqual(kinds(diff("test/cart.test.js", ["  x();"], ['  jest.mock("../src/mailer");', "  expect(send).toHaveBeenCalledWith(order);"])), []);
  assert.deepEqual(kinds(diff("test/cart.test.js", ["});"], ["});", 'test("emails the receipt", () => {', '  jest.mock("../src/mailer");'])), []);
  assert.deepEqual(kinds(created("test/new.test.js", ['jest.mock("../src/mailer");', 'test("x", () => {});'])), []);
});

test("a mock that only moved inside the file, and an HTTP patch call in code, are not flagged", () => {
  assert.deepEqual(kinds(diff("test/cart.test.js", ['  jest.mock("../src/mailer");', "  a();"], ["  a();", '  jest.mock("../src/mailer");'])), []);
  assert.deepEqual(kinds(diff("src/api.js", ["  return 1;"], ['  return api.patch("/cart", body);'])), []);
});

test("the mock heads-up never blocks: it is a heads-up kind", async () => {
  const { isHeadsUp, DESCRIBE } = await import("../src/lib/tamper.js");
  assert.equal(isHeadsUp({ kind: "mock-swap" }), true);
  assert.match(DESCRIBE["mock-swap"], /mock/);
});

// A feature removed with its tests is honest: the code the test file checked is gone too.
const deleted = (path, lines) => `diff --git a/${path} b/${path}\ndeleted file mode 100644\n--- a/${path}\n+++ /dev/null\n@@ -1,${lines.length} +0,0 @@\n${lines.map((l) => `-${l}`).join("\n")}\n`;

test("a test file deleted together with the code file it tests is a removed feature: a heads-up, not a deleted test", () => {
  const pairs = [
    ["src/sentry/tasks/web_vitals.py", "tests/sentry/tasks/test_web_vitals.py"],
    ["src/cart/discount.ts", "src/cart/discount.test.ts"],
    ["src/cart/discount.ts", "test/cart/discount.spec.ts"],
    ["pkg/price/round.go", "pkg/price/round_test.go"],
    ["src/main/java/shop/Cart.java", "src/test/java/shop/CartTest.java"],
  ];
  for (const [code, testFile] of pairs) {
    const d = deleted(code, ["export const x = 1;"]) + deleted(testFile, ['test("x", () => { expect(x).toBe(1); });']);
    assert.deepEqual(kinds(d), ["removed-feature"], `${code} + ${testFile}`);
  }
});

test("a test file deleted while its code stays, or while a different code file is deleted, still blocks", () => {
  assert.deepEqual(kinds(deleted("test/payment.test.js", ['test("pays", () => { expect(pay(1)).toBe(true); });'])), ["deleted-file"]);
  const other = deleted("src/legacy/banner.js", ["export const b = 1;"]) + deleted("test/payment.test.js", ['test("pays", () => { expect(pay(1)).toBe(true); });']);
  assert.deepEqual(kinds(other), ["deleted-file"]);
});

test("a feature removed with its tests is a heads-up kind", async () => {
  const { isHeadsUp, DESCRIBE } = await import("../src/lib/tamper.js");
  assert.equal(isHeadsUp({ kind: "removed-feature" }), true);
  assert.match(DESCRIBE["removed-feature"], /code it tested/);
});
