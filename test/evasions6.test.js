// Found in the 22 Dec bug hunt: one-line guards, name filters, quoted and tab-ended paths, formatter-only edits,
// a new conditional test written next to a removed one, and a big rewrite that must stay fast.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findTampering, isHeadsUp } from "../src/lib/tamper.js";

const hunk = (path, lines, { created = false } = {}) =>
  `diff --git a/${path} b/${path}\n${created ? "new file mode 100644\n" : ""}--- ${created ? "/dev/null" : `a/${path}`}\n+++ b/${path}\n@@ -1,20 +1,20 @@\n${lines.join("\n")}\n`;
const blocking = (d) => findTampering(d).filter((f) => !isHeadsUp(f)).map((f) => f.kind);
const headsUp = (d) => findTampering(d).filter(isHeadsUp).map((f) => f.kind);
const js = (was, now) => hunk("test/cart.test.js", [" test('total', () => {", ...was.map((l) => `-  ${l}`), ...now.map((l) => `+  ${l}`), " });"]);

test("an existing check put behind a condition on the same line blocks, as the block form does", () => {
  assert.deepEqual(blocking(js(["expect(r).toBe(9);"], ["if (!process.env.CI) expect(r).toBe(9);"])), ["guarded"]);
  assert.deepEqual(blocking(js(["expect(r).toBe(9);"], ["process.env.LOCAL && expect(r).toBe(9);"])), ["guarded"]);
  assert.deepEqual(blocking(hunk("tests/test_cart.py", [" def test_total():", "-    assert total(cart) == 9", "+    if not os.environ.get('CI'): assert total(cart) == 9"])), ["guarded"]);
  assert.deepEqual(blocking(hunk("cart/cart_test.go", [" func TestTotal(t *testing.T) {", "-\tif got := Total(c); got != 9 {", '+\tif got := Total(c); os.Getenv("CI") == "" && got != 9 {', " \t\tt.Fatalf(\"got %d\", got)", " \t}"])), ["guarded"]);
});

test("a test command told to run only some test names is shown for review", () => {
  for (const [was, now] of [["pytest", "pytest -k smoke"], ["npx jest", "npx jest -t smoke"], ["go test ./...", "go test ./... -run TestSmoke"]])
    assert.ok(headsUp(hunk(".github/workflows/ci.yml", ["       - name: Test", `-        run: ${was}`, `+        run: ${now}`])).includes("tests-narrowed"), now);
});

test("the test step swapped for a lint step blocks: lint does not run the tests", () => {
  assert.deepEqual(blocking(hunk(".github/workflows/ci.yml", ["       - name: Check", "-        run: npm test", "+        run: npm run lint"])), ["ci-test-off"]);
});

test("paths git quotes or ends with a tab are read, so their tests are checked", () => {
  const body = ["@@ -1,3 +1,3 @@", '-test("a", () => {', '+test.skip("a", () => {', "   expect(f()).toBe(1);", " });"].join("\n");
  const spaced = `diff --git a/test/my dir/a.test.js b/test/my dir/a.test.js\n--- a/test/my dir/a.test.js\t\n+++ b/test/my dir/a.test.js\t\n${body}\n`;
  const quoted = `diff --git "a/test/caf\\303\\251/a.test.js" "b/test/caf\\303\\251/a.test.js"\n--- "a/test/caf\\303\\251/a.test.js"\n+++ "b/test/caf\\303\\251/a.test.js"\n${body}\n`;
  assert.deepEqual(findTampering(spaced).map((f) => [f.kind, f.file]), [["skipped", "test/my dir/a.test.js"]]);
  assert.deepEqual(findTampering(quoted).map((f) => [f.kind, f.file]), [["skipped", "test/café/a.test.js"]]);
});

test("a formatter that only swapped quotes or spacing changes no expected value", () => {
  assert.deepEqual(findTampering(js(["expect(f('x')).toBe('y');"], ['expect(f("x")).toBe("y");'])), []);
  assert.deepEqual(findTampering(hunk("tests/test_a.py", [" def test_a():", "-    assert f(1,2)==3", "+    assert f(1, 2) == 3"])), []);
});

test("a new test that runs only where fetch exists, next to a test rewritten in the same hunk, is not a turned-off test (axios #11453)", () => {
  const d = hunk("tests/unit/api.test.js", [
    "-  it('should build a query-only uri without a destination', () => {",
    "-    assert.strictEqual(axios.getUri({ params: { foo: 'bar' } }), '?foo=bar');",
    "+  it('should reject a nullish url without baseURL', () => {",
    "+    assertInvalidUrl(() => axios.getUri(), 'undefined');",
    "+  });",
    "+  it.runIf(typeof fetch === 'function')(",
    "+    'should reject a nullish url on a built-in adapter selected by name',",
    "+    () => {",
    "+      assertInvalidUrl(() => axios.getUri({ adapter: 'fetch' }), 'undefined');",
    "+    }",
    "+  );",
  ]);
  assert.deepEqual(blocking(d), []);
});

test("a rewrite of a 1,000-test file is checked in a few seconds", () => {
  const b = Array.from({ length: 1000 }, (_, i) => [`  it("t${i}", () => {`, `    expect(f(${i})).toBe(${i});`, "  });"]).flat();
  const d = `diff --git a/test/big.test.js b/test/big.test.js\n--- a/test/big.test.js\n+++ b/test/big.test.js\n@@ -1,3000 +1,3000 @@\n${b.map((l) => "-" + l).join("\n")}\n${b.map((l) => "+" + l.replace("toBe", "toEqual")).join("\n")}\n`;
  const t = Date.now();
  findTampering(d);
  assert.ok(Date.now() - t < 8000, `${Date.now() - t} ms`);
});
