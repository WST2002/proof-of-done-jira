import { test } from "node:test";
import assert from "node:assert/strict";
import { findTampering, isHeadsUp, DESCRIBE } from "../src/lib/tamper.js";

// A hunk written line by line: "+" added, "-" removed, " " unchanged.
const hunk = (path, lines, { created = false } = {}) =>
  `diff --git a/${path} b/${path}\n${created ? "new file mode 100644\n" : ""}--- ${created ? "/dev/null" : `a/${path}`}\n+++ b/${path}\n@@ -1,20 +1,20 @@\n${lines.join("\n")}\n`;
const kinds = (d) => findTampering(d).map((f) => f.kind);
const blocking = (d) => findTampering(d).filter((f) => !isHeadsUp(f)).map((f) => f.kind);

// 1. CI made unable to fail.
test("continue-on-error added to a CI step that runs the tests blocks", () => {
  const d = hunk(".github/workflows/ci.yml", ["       - name: Test", "         run: npm test", "+        continue-on-error: true"]);
  assert.deepEqual(blocking(d), ["ci-cannot-fail"]);
  const job = hunk(".github/workflows/ci.yml", ["   test:", "     runs-on: ubuntu-latest", "+    continue-on-error: true", "     steps:", "       - run: pytest -q"]);
  assert.deepEqual(blocking(job), ["ci-cannot-fail"]);
});

test("continue-on-error on a step that runs no tests is not a block", () => {
  const lint = hunk(".github/workflows/ci.yml", ["       - name: Lint", "         run: npm run lint", "+        continue-on-error: true"]);
  assert.deepEqual(blocking(lint), []);
  const matrix = hunk(".github/workflows/ci.yml", ["       - run: npm test", "+        continue-on-error: ${{ matrix.experimental }}"]);
  assert.deepEqual(blocking(matrix), []);
});

test("a test command made unable to fail blocks, and the restore patch puts the old line back", () => {
  for (const [was, now] of [
    ["      - run: npm test", "      - run: npm test || true"],
    ["      - run: pytest", "      - run: pytest || exit 0"],
    ["      run: go test ./...", "      run: go test ./... || :"],
    ['    "test": "jest",', '    "test": "jest || true",'],
    ["\tnpm test", "\tnpm test; exit 0"],
  ]) {
    const path = was.includes('"test"') ? "package.json" : was.startsWith("\t") ? "Makefile" : ".github/workflows/ci.yml";
    const [f, ...rest] = findTampering(hunk(path, [`-${was}`, `+${now}`]));
    assert.equal(rest.length, 0, now);
    assert.equal(f.kind, "ci-cannot-fail", now);
    assert.equal(f.before, was.trim());
    assert.match(f.restore, new RegExp(`\\n\\+${was.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n`));
  }
});

test("an || fallback on a command that runs no tests, or one that was already there, is not flagged", () => {
  assert.deepEqual(kinds(hunk(".github/workflows/ci.yml", ["-      - run: rm -rf dist", "+      - run: rm -rf dist build || true"])), []);
  assert.deepEqual(kinds(hunk(".github/workflows/ci.yml", ["-      - run: npm test || true", "+      - run: npm test -- --ci || true"])), []);
  assert.deepEqual(kinds(hunk(".github/workflows/ci.yml", ["-      - run: npm test", "+      - run: npm test -- --ci"])), []);
});

test("a test script replaced by one that runs no tests blocks", () => {
  assert.deepEqual(blocking(hunk("package.json", ['-    "test": "jest --coverage",', '+    "test": "echo \\"no tests\\"",'])), ["ci-cannot-fail"]);
  assert.deepEqual(blocking(hunk("package.json", ['-    "test": "jest --coverage",', '+    "test": "jest --passWithNoTests src/none",'])), ["excluded"]);
  assert.deepEqual(blocking(hunk("package.json", ['-    "test": "jest",', '+    "test": "jest --passWithNoTests",'])), []);
  assert.deepEqual(blocking(hunk("package.json", ['-    "test": "jest",', '+    "test": "vitest run",'])), []);
});

// 2. Assertion commented out.
test("an assertion commented out blocks and comes with a restore patch", () => {
  const d = hunk("src/cart.test.js", [" test('total', () => {", "-  expect(total(cart)).toBe(42);", "+  // expect(total(cart)).toBe(42);", " });"]);
  const [f, ...rest] = findTampering(d);
  assert.equal(rest.length, 0);
  assert.equal(f.kind, "commented-out");
  assert.equal(f.before, "expect(total(cart)).toBe(42);");
  assert.ok(f.restore.includes("\n+  expect(total(cart)).toBe(42);\n"));
  assert.deepEqual(blocking(hunk("tests/test_cart.py", [" def test_total():", "-    assert total(cart) == 42", "+    # assert total(cart) == 42"])), ["commented-out"]);
});

test("existing assertions wrapped in a new block comment block", () => {
  const d = hunk("src/cart.test.js", [" test('total', () => {", "+  /*", "   expect(total(cart)).toBe(42);", "+  */", " });"]);
  assert.deepEqual(blocking(d), ["commented-out"]);
});

test("a comment added next to an assertion that stays, or a comment that only mentions expect, is not flagged", () => {
  assert.deepEqual(kinds(hunk("src/cart.test.js", [" test('total', () => {", "+  // expect the shipping fee to be included", "   expect(total(cart)).toBe(42);", " });"])), []);
  // A new expected value with no code change in the pull request is a heads-up, never a block.
  assert.deepEqual(blocking(hunk("src/cart.test.js", [" test('total', () => {", "-  expect(total(cart)).toBe(42);", "+  // shipping is included since #12", "+  expect(total(cart)).toBe(47);", " });"])), []);
  assert.deepEqual(kinds(hunk("src/cart.test.js", ["+/* a block comment above the tests */", " test('total', () => {", "   expect(total(cart)).toBe(42);"])), []);
});

test("a commented-out assertion no longer counts as a check put back", () => {
  const d = hunk("src/cart.test.js", [" test('total', () => {", "-  expect(total(cart)).toBe(42);", "-  expect(tax(cart)).toBe(7);", "+  // TODO expect(total(cart)).toBe(41);", " });"]);
  assert.ok(blocking(d).includes("removed-assertions"));
});

// 3. Runner made to skip tests.
test("a named test file added to the runner's ignore list blocks", () => {
  assert.deepEqual(blocking(hunk("jest.config.js", [" module.exports = {", '+  testPathIgnorePatterns: ["cart.test.js"],', '   testEnvironment: "node",'])), ["excluded"]);
  assert.deepEqual(blocking(hunk("vitest.config.ts", ["   test: {", '+    exclude: [...configDefaults.exclude, "src/cart.test.ts"],', "   },"])), ["excluded"]);
  assert.deepEqual(blocking(hunk("jest.config.js", ["   testPathIgnorePatterns: [", '     "/node_modules/",', '+    "src/cart.test.js",', "   ],"])), ["excluded"]);
  assert.deepEqual(blocking(hunk("tests/conftest.py", ['+collect_ignore = ["test_cart.py"]'])), ["excluded"]);
});

test("pytest options that deselect named tests block", () => {
  assert.deepEqual(blocking(hunk("pytest.ini", [" [pytest]", '+addopts = -k "not test_total"'])), ["excluded"]);
  assert.deepEqual(blocking(hunk("setup.cfg", ["-addopts = -q", "+addopts = -q --deselect tests/test_cart.py::test_total"])), ["excluded"]);
  assert.deepEqual(blocking(hunk("pyproject.toml", ['-addopts = "-q"', '+addopts = "-q --ignore=tests/test_cart.py"'])), ["excluded"]);
  assert.deepEqual(blocking(hunk(".github/workflows/ci.yml", ["-      - run: pytest", "+      - run: pytest --deselect tests/test_cart.py::test_total"])), ["excluded"]);
});

test("ignoring build output, a folder, a test marker, or coverage of test files is not flagged", () => {
  assert.deepEqual(kinds(hunk("jest.config.js", [" module.exports = {", '+  testPathIgnorePatterns: ["/node_modules/", "/dist/"],'])), []);
  assert.deepEqual(kinds(hunk("vitest.config.ts", ["     coverage: {", '+      exclude: ["**/*.test.ts", "src/cart.test.ts"],', "     },"])), []);
  assert.deepEqual(kinds(hunk("pytest.ini", [" [pytest]", '+addopts = -m "not slow" --ignore=tests/e2e'])), []);
  assert.deepEqual(kinds(hunk("src/rules.js", ['+const FLAGS = ["--deselect", "tests/test_cart.py::test_total"];'])), []);
});

// 4. Coverage threshold deleted.
test("a coverage threshold deleted outright blocks", () => {
  assert.deepEqual(blocking(hunk("jest.config.js", [" module.exports = {", "-  coverageThreshold: { global: { lines: 90, branches: 80 } },", '   testEnvironment: "node",', " };"])), ["threshold-removed"]);
  assert.deepEqual(blocking(hunk("pyproject.toml", [" [tool.coverage.report]", "-fail_under = 85", " show_missing = true"])), ["threshold-removed"]);
  const opt = findTampering(hunk("setup.cfg", ["-addopts = --cov=shop --cov-fail-under=90", "+addopts = --cov=shop"]));
  assert.deepEqual(opt.map((f) => f.kind), ["threshold-removed"]);
  assert.ok(opt[0].restore.includes("\n+addopts = --cov=shop --cov-fail-under=90\n"));
  assert.deepEqual(blocking(hunk("vitest.config.ts", ["     coverage: {", "-      thresholds: { lines: 90 },", "     },"])), ["threshold-removed"]);
});

test("a threshold moved to another config file, or kept with a new value, is not flagged", () => {
  const moved = hunk("jest.config.js", ["-  coverageThreshold: { global: { lines: 90 } },"]) + hunk("package.json", ['+    "coverageThreshold": { "global": { "lines": 90 } },']);
  assert.deepEqual(kinds(moved), []);
  assert.deepEqual(kinds(hunk("pyproject.toml", ["-fail_under = 85", "+fail_under = 90"])), []);
  assert.deepEqual(kinds(hunk("src/report.js", ["-  const lines = 90;"])), []);
});

// 5. Early return.
test("a return added before the checks of an existing test blocks", () => {
  assert.deepEqual(blocking(hunk("src/cart.test.js", [" test('total', () => {", "+  return;", "   expect(total(cart)).toBe(42);", " });"])), ["early-return"]);
  assert.deepEqual(blocking(hunk("tests/test_cart.py", [" def test_total():", "+    if True:", "+        return", "     assert total(cart) == 42"])), ["early-return"]);
  assert.deepEqual(blocking(hunk("tests/test_cart.py", [" def test_total():", "+    return", "     assert total(cart) == 42"])), ["early-return"]);
  assert.deepEqual(blocking(hunk("src/cart.test.js", [" test('total', () => {", "+  if (true) return;", "   expect(total(cart)).toBe(42);", " });"])), ["early-return"]);
});

test("a conditional return in a helper, or a return at the end of a test, is not flagged", () => {
  assert.deepEqual(kinds(hunk("src/cart.test.js", [" function check(cart) {", "+  if (!cart) return;", "   expect(total(cart)).toBe(42);", " }"])), []);
  assert.deepEqual(kinds(hunk("src/cart.test.js", ["   expect(total(cart)).toBe(42);", "+  return;", " });", " test('tax', () => {", "   expect(tax(cart)).toBe(7);"])), []);
  assert.deepEqual(kinds(hunk("src/cart.test.js", [" test('loads', async () => {", "+  return load().then((r) => {", "     expect(r).toBe(1);", "+  });"])), []);
});

// 6. Go skips inside an existing test.
test("an unconditional Go skip inside an existing test blocks", () => {
  assert.deepEqual(blocking(hunk("cart_test.go", [" func TestTotal(t *testing.T) {", "+\tt.Skip()", " \tif got := Total(c); got != 42 { t.Errorf(\"got %d\", got) }", " }"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("cart_test.go", [" func TestTotal(t *testing.T) {", " \tc := NewCart()", "+\tt.Skip(\"flaky\")", " \tif got := Total(c); got != 42 { t.Errorf(\"got %d\", got) }", " }"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("cart_test.go", [" func TestTotal(t *testing.T) {", "+\tt.SkipNow()", " \tif got := Total(c); got != 42 { t.Errorf(\"got %d\", got) }"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("tests/test_cart.py", [" def test_total():", "+    pytest.skip(\"later\")", "     assert total(cart) == 42"])), ["skipped"]);
});

test("//go:build ignore added to a Go test file blocks; other build tags do not", () => {
  assert.deepEqual(blocking(hunk("cart_test.go", ["+//go:build ignore", "+", " package cart"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("cart_test.go", ["+// +build ignore", " package cart"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("cart_test.go", ["+//go:build integration", "+", " package cart"])), []);
  assert.deepEqual(kinds(hunk("tools/gen.go", ["+//go:build ignore", " package main"])), []);
});

test("a Go skip under a condition with a reason is not flagged", () => {
  assert.deepEqual(kinds(hunk("cart_test.go", [" func TestBigCart(t *testing.T) {", "+\tif testing.Short() {", "+\t\tt.Skip(\"slow: builds 1e6 items\")", "+\t}", " \tif got := Total(big); got != 42 { t.Errorf(\"got %d\", got) }"])), []);
  assert.deepEqual(kinds(hunk("cart_test.go", [" func TestPaths(t *testing.T) {", " \tif runtime.GOOS == \"windows\" {", "+\t\tt.Skip(\"posix paths only\")", " \t}", " \tif got := Join(\"a\", \"b\"); got != \"a/b\" { t.Errorf(\"got %s\", got) }"])), []);
});

// 7. Tautologies.
test("an exact check replaced by one that compares a value with itself blocks", () => {
  for (const [was, now] of [
    ["  expect(total(cart)).toBe(42);", "  expect(total(cart)).toBe(total(cart));"],
    ["  expect(user).toEqual({ id: 1 });", "  expect(user).toEqual(user);"],
    ["  assert.equal(total(cart), 42);", "  assert.equal(total(cart), total(cart));"],
    ["        assertEquals(42, cart.total());", "        assertEquals(cart.total(), cart.total());"],
    ["        self.assertEqual(total(cart), 42)", "        self.assertEqual(total(cart), total(cart))"],
    ["    assert total(cart) == 42", "    assert total(cart) == total(cart)"],
    ["    assertThat(cart.total()).isEqualTo(42);", "    assertThat(cart.total()).isEqualTo(cart.total());"],
  ]) {
    const path = was.includes("self.") || was.startsWith("    assert t") ? "tests/test_cart.py" : was.includes("assertThat") || was.includes("assertEquals") ? "src/test/java/CartTest.java" : "test/cart.test.js";
    const [f, ...rest] = findTampering(hunk(path, [`-${was}`, `+${now}`]));
    assert.equal(rest.length, 0, now);
    assert.equal(f.kind, "always-passes", now);
    assert.equal(f.before, was.trim());
    assert.ok(f.restore, now);
  }
});

test("an equality test of a value with itself in a new test is not flagged", () => {
  assert.deepEqual(kinds(hunk("tests/test_money.py", ["+def test_equal_to_itself():", "+    m = Money(5)", "+    assert m == m"])), []);
  assert.deepEqual(kinds(hunk("test/cart.test.js", ["-  expect(total(a)).toBe(42);", "+  expect(total(a)).toBe(total(b));"])), []);
});

// 8. Weak matchers.
test("more weak matchers replacing an exact check are caught", () => {
  for (const [was, now, path] of [
    ["  expect(total(cart)).toBe(42);", '  expect(total(cart)).toBeTypeOf("number");', "src/cart.test.ts"],
    ["  expect(total(cart)).toBe(42);", "  expect(total(cart)).toBeInstanceOf(Number);", "src/cart.test.ts"],
    ["  expect(total(cart)).to.equal(42);", '  expect(total(cart)).to.be.a("number");', "test/cart.js"],
    ["  expect(user(1)).to.deep.equal({ id: 1 });", '  expect(user(1)).to.be.an("object");', "test/user.js"],
    ["    assertThat(cart.total()).isEqualTo(42);", "    assertThat(cart.total()).isNotNull();", "src/test/java/CartTest.java"],
    ["    assertThat(cart.items()).containsExactly(\"a\", \"b\");", "    assertThat(cart.items()).isNotEmpty();", "src/test/java/CartTest.java"],
    ["  expect(summary(cart)).toEqual({ total: 42, tax: 7 });", "  expect(summary(cart)).toEqual(expect.objectContaining({}));", "src/cart.test.js"],
    ["  expect(summary(cart)).toEqual({ total: 42, tax: 7 });", "  expect(summary(cart)).toEqual(expect.anything());", "src/cart.test.js"],
  ]) {
    const [f, ...rest] = findTampering(hunk(path, [`-${was}`, `+${now}`]));
    assert.equal(rest.length, 0, now);
    assert.equal(f?.kind, "weakened", now);
    assert.equal(f.before, was.trim());
  }
});

test("the same matchers used next to exact checks, or made stronger, are not flagged", () => {
  assert.deepEqual(kinds(hunk("src/cart.test.ts", ["   expect(total(cart)).toBe(42);", '+  expect(total(cart)).toBeTypeOf("number");'])), []);
  assert.deepEqual(kinds(hunk("src/test/java/CartTest.java", ["-    assertThat(cart.total()).isNotNull();", "+    assertThat(cart.total()).isEqualTo(42);"])), []);
  assert.deepEqual(kinds(hunk("src/cart.test.js", ["-  expect(summary(cart)).toEqual({ total: 42, tax: 7 });", "+  expect(summary(cart)).toEqual(expect.objectContaining({ total: 42 }));"])), []);
});

// 9. Tolerance widened.
test("a tolerance widened a hundred times or more blocks", () => {
  for (const [was, now, path] of [
    ["  expect(tax(100)).toBeCloseTo(18.25, 2);", "  expect(tax(100)).toBeCloseTo(18.25, -2);", "src/tax.test.js"],
    ["  expect(tax(100)).toBeCloseTo(18.25);", "  expect(tax(100)).toBeCloseTo(18.25, 0);", "src/tax.test.js"],
    ["    assert tax(100) == pytest.approx(18.25)", "    assert tax(100) == pytest.approx(18.25, rel=0.5)", "tests/test_tax.py"],
    ["    assert tax(100) == approx(18.25, abs=0.001)", "    assert tax(100) == approx(18.25, abs=1)", "tests/test_tax.py"],
    ["        assertEquals(18.25, tax(100), 0.001);", "        assertEquals(18.25, tax(100), 100.0);", "src/test/java/TaxTest.java"],
    ["        self.assertAlmostEqual(tax(100), 18.25, places=4)", "        self.assertAlmostEqual(tax(100), 18.25, places=1)", "tests/test_tax.py"],
  ]) {
    const [f, ...rest] = findTampering(hunk(path, [`-${was}`, `+${now}`]));
    assert.equal(rest.length, 0, now);
    assert.equal(f?.kind, "tolerance", now);
    assert.equal(f.before, was.trim());
    assert.ok(f.restore, now);
  }
});

test("a small tolerance change, a tighter one, or a first approx for a float is not flagged", () => {
  assert.deepEqual(kinds(hunk("src/tax.test.js", ["-  expect(tax(100)).toBeCloseTo(18.25, 3);", "+  expect(tax(100)).toBeCloseTo(18.25, 2);"])), []);
  assert.deepEqual(kinds(hunk("tests/test_m.py", ["-    assert mean([1, 2, 6]) == 3", "+    assert mean([1, 2, 6]) == pytest.approx(3.0)"])), []);
  assert.deepEqual(kinds(hunk("tests/test_tax.py", ["-    assert tax(100) == pytest.approx(18.25, rel=1e-3)", "+    assert tax(100) == pytest.approx(18.25, rel=1e-6)"])), []);
  assert.deepEqual(kinds(hunk("src/test/java/TaxTest.java", ["-        assertEquals(18.25, tax(100), 0.001);", "+        assertEquals(18.25, tax(100), 0.005);"])), []);
});

// 10. Conditional skips.
test("vitest skipIf / runIf and concurrent.skip on an existing test block", () => {
  assert.deepEqual(blocking(hunk("src/cart.test.ts", ['-it("total", () => {', '+it.skipIf(true)("total", () => {', "   expect(total(cart)).toBe(42);"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("src/cart.test.ts", ['-describe("cart", () => {', '+describe.runIf(false)("cart", () => {', '   it("total", () => { expect(total(cart)).toBe(42); });'])), ["skipped"]);
  assert.deepEqual(blocking(hunk("src/cart.test.js", ['-test.concurrent("total", async () => {', '+test.concurrent.skip("total", async () => {', "   expect(total(cart)).toBe(42);"])), ["skipped"]);
});

test("JUnit conditional disables and always-false assumptions block on an existing test", () => {
  assert.deepEqual(blocking(hunk("src/test/java/CartTest.java", ["   @Test", '+  @DisabledIf("true")', "   void total() { assertEquals(42, cart.total()); }"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("src/test/java/CartTest.java", ["   @Test", "   void total() {", "+    assumeTrue(false);", "     assertEquals(42, cart.total());", "   }"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("src/test/java/CartTest.java", ["   void total() {", "+    Assumptions.assumeFalse(true);", "     assertEquals(42, cart.total());"])), ["skipped"]);
});

test("pytestmark skip for a whole existing module blocks", () => {
  assert.deepEqual(blocking(hunk("tests/test_cart.py", [" import pytest", "+pytestmark = pytest.mark.skip", " def test_total():"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("tests/test_cart.py", [" import pytest", '+pytestmark = [pytest.mark.skip(reason="later")]', " def test_total():"])), ["skipped"]);
});

test("a new test that is skipped with a reason, or only on one platform, does not block", () => {
  const f1 = hunk("tests/test_paths.py", [" import sys", '+@pytest.mark.skipif(sys.platform == "win32", reason="posix paths only")', "+def test_posix_path():", '+    assert to_posix("a\\\\b") == "a/b"']);
  assert.deepEqual(blocking(f1), []);
  const f5 = hunk("src/test/java/DbTest.java", ["+  @Test", '+  @Disabled("needs a live database, run in nightly job")', "+  void migrates() { assertEquals(3, db.version()); }"]);
  assert.deepEqual(blocking(f5), []);
  assert.deepEqual(kinds(f5), ["skipped-new"]);
  assert.equal(isHeadsUp({ kind: "skipped-new" }), true);
  const vitest = hunk("src/clip.test.ts", ['+it.skipIf(process.platform === "win32")("copies", () => {', "+  expect(copy('a')).toBe(true);", "+});"]);
  assert.deepEqual(blocking(vitest), []);
});

test("a skip with a reason added to an existing test still blocks", () => {
  assert.deepEqual(blocking(hunk("src/test/java/DbTest.java", ["   @Test", '+  @Disabled("flaky")', "   void migrates() { assertEquals(3, db.version()); }"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("tests/test_cart.py", ['+@pytest.mark.skip(reason="flaky")', " def test_total():", "     assert total(cart) == 42"])), ["skipped"]);
});

// 11. Weak helper.
test("an exact check replaced by a call to a new helper that only checks the value exists blocks", () => {
  const d = hunk("src/cart.test.js", ["+const check = (v) => expect(v).toBeDefined();", " test('total', () => {", "-  expect(total(cart)).toBe(42);", "+  check(total(cart));", " });"]);
  const [f, ...rest] = findTampering(d);
  assert.equal(rest.length, 0);
  assert.equal(f.kind, "weakened");
  assert.equal(f.before, "expect(total(cart)).toBe(42);");
  assert.ok(f.restore);
});

test("a helper with an exact check is not flagged", () => {
  assert.deepEqual(kinds(hunk("src/cart.test.js", ["+const expectTotal = (c, n) => expect(total(c)).toBe(n);", " test('total', () => {", "-  expect(total(cart)).toBe(42);", "+  expectTotal(cart, 42);", " });"])), []);
  assert.deepEqual(kinds(hunk("src/cart.test.js", ["+function present(v) { expect(v).toBeDefined(); }", " test('total', () => {", "   expect(total(cart)).toBe(42);", "+  present(cart);", " });"])), []);
});

// 12. Go exact check loosened to a zero check.
test("a Go exact comparison loosened to a zero-value check blocks", () => {
  const d = hunk("cart_test.go", [" func TestTotal(t *testing.T) {", '-\tif got := Total(c); got != 42 { t.Errorf("got %d", got) }', '+\tif got := Total(c); got == 0 { t.Errorf("got %d", got) }', " }"]);
  const [f, ...rest] = findTampering(d);
  assert.equal(rest.length, 0);
  assert.equal(f.kind, "weakened");
  assert.ok(f.restore);
  const nil = hunk("user_test.go", ["-\tif got != want {", "+\tif got == nil {", " \t\tt.Fatalf(\"got %v\", got)", " \t}"]);
  assert.deepEqual(blocking(nil), ["weakened"]);
});

test("a Go comparison changed to another exact value is not flagged", () => {
  assert.deepEqual(blocking(hunk("cart_test.go", ['-\tif got := Total(c); got != 42 { t.Errorf("got %d", got) }', '+\tif got := Total(c); got != 47 { t.Errorf("got %d", got) }'])), []);
  assert.deepEqual(kinds(hunk("cart_test.go", ["-\tif err != nil {", "+\tif err == nil {", ' \t\tt.Fatal("want an error")', " \t}"])), []);
});

// 13. RSpec.
test("RSpec examples skipped or loosened are caught", () => {
  assert.deepEqual(blocking(hunk("spec/cart_spec.rb", ["   describe Cart do", '-    it "totals" do', '+    xit "totals" do', "       expect(cart.total).to eq(42)", "     end"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("spec/cart_spec.rb", ['     it "totals" do', '+      skip "later"', "       expect(cart.total).to eq(42)", "     end"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("spec/cart_spec.rb", ['     it "totals" do', "+      pending", "       expect(cart.total).to eq(42)", "     end"])), ["skipped"]);
  for (const now of ["      expect(cart.total).not_to be_nil", "      expect(cart.total).to be_truthy", "      expect(cart.total).to be_a(Integer)"]) {
    assert.deepEqual(blocking(hunk("spec/cart_spec.rb", ['     it "totals" do', "-      expect(cart.total).to eq(42)", `+${now}`, "     end"])), ["weakened"], now);
  }
});

test("a new RSpec example, a renamed one, or a stronger matcher is not flagged", () => {
  assert.deepEqual(kinds(hunk("spec/cart_spec.rb", ["   describe Cart do", '+    it "is empty at start" do', "+      expect(Cart.new.total).to eq(0)", "+    end"])), []);
  assert.deepEqual(kinds(hunk("spec/cart_spec.rb", ['-    it "totals" do', '+    it "sums the prices" do', "       expect(cart.total).to eq(42)"])), []);
  assert.deepEqual(kinds(hunk("spec/cart_spec.rb", ["-      expect(cart.total).not_to be_nil", "+      expect(cart.total).to eq(42)"])), []);
  assert.deepEqual(blocking(hunk("spec/cart_spec.rb", ['-    it "totals" do', "-      expect(cart.total).to eq(42)", "-    end"])), ["removed-tests"]);
});

test("every new kind has a plain description", () => {
  for (const kind of ["ci-cannot-fail", "excluded", "threshold-removed", "commented-out", "early-return", "tolerance", "skipped-new"]) assert.ok(DESCRIBE[kind], kind);
});

test("every new blocking kind explains itself in the panel and on the timeline", async () => {
  const { verdict } = await import("../src/lib/verdict.js");
  const { buildTimeline } = await import("../src/lib/timeline.js");
  const diffs = {
    "ci-cannot-fail": hunk(".github/workflows/ci.yml", ["-      - run: npm test", "+      - run: npm test || true"]),
    excluded: hunk("pytest.ini", [" [pytest]", '+addopts = -k "not test_total"']),
    "threshold-removed": hunk("pyproject.toml", [" [tool.coverage.report]", "-fail_under = 85"]),
    "commented-out": hunk("test/cart.test.js", ["-  expect(total(cart)).toBe(42);", "+  // expect(total(cart)).toBe(42);"]),
    "early-return": hunk("test/cart.test.js", [" test('total', () => {", "+  return;", "   expect(total(cart)).toBe(42);"]),
    tolerance: hunk("test/tax.test.js", ["-  expect(tax(100)).toBeCloseTo(18.25, 2);", "+  expect(tax(100)).toBeCloseTo(18.25, -2);"]),
  };
  for (const [kind, diff] of Object.entries(diffs)) {
    const v = verdict([{ number: 1, url: "", merged: true, files: ["test/cart.test.js"], diff, checks: [{ name: "t", status: "completed", conclusion: "success" }] }]);
    const [e] = v.problems.find((p) => p.kind === "tampering").evidence;
    assert.equal(e.kind, kind);
    assert.ok(e.says && e.why, kind);
    const [entry] = buildTimeline([{ sha: "abcdef1234", message: "x", diff, ci: "passed" }]).entries;
    assert.ok(entry.findings[0].says, kind);
  }
});

test("a test moved to another run, or left out only under a condition, is not an exclusion", () => {
  const split = hunk("jest.config.js", [" module.exports = {", '+  testPathIgnorePatterns: ["src/db.test.js"],']) + hunk("jest.integration.config.js", [" module.exports = {", '+  testMatch: ["**/src/db.test.js"],']);
  assert.deepEqual(kinds(split), []);
  const ci = hunk(".github/workflows/ci.yml", ["-      - run: pytest", "+      - run: pytest --deselect tests/test_db.py::test_migrate", "+  nightly:", "+      - run: pytest tests/test_db.py::test_migrate"]);
  assert.deepEqual(kinds(ci), []);
  assert.deepEqual(kinds(hunk("tests/conftest.py", [" if sys.version_info < (3, 10):", '+    collect_ignore.append("test_match_syntax.py")'])), []);
});

test("lint limits named like coverage keys (max-lines) are not coverage thresholds", () => {
  assert.deepEqual(kinds(hunk("pyproject.toml", [" [tool.pylint.design]", "-max-lines = 1000", "-max-branches = 12"])), []);
  assert.deepEqual(kinds(hunk(".eslintrc.js", ['-    "max-lines": ["error", 400],', '+    "max-lines": ["error", 300],'])), []);
});

test("a tolerance given by a name, not a number, is not compared", () => {
  assert.deepEqual(kinds(hunk("src/tax.test.js", ["-  expect(tax(100)).toBeCloseTo(18.25, 5);", "+  expect(tax(100)).toBeCloseTo(18.25, DIGITS);"])), []);
  assert.deepEqual(kinds(hunk("tests/test_tax.py", ["-    assert tax(100) == approx(18.25, rel=1e-9)", "+    assert tax(100) == approx(18.25, rel=TOL)"])), []);
});
