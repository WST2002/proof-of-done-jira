import { test } from "node:test";
import assert from "node:assert/strict";
import { findTampering, isHeadsUp, isTestFile, DESCRIBE } from "../src/lib/tamper.js";
import { verdict } from "../src/lib/verdict.js";
import { buildTimeline } from "../src/lib/timeline.js";

// A hunk written line by line: "+" added, "-" removed, " " unchanged. `at` is the text git prints after @@ (the enclosing function or job).
const hunk = (path, lines, { created = false, deleted = false, at = "" } = {}) =>
  `diff --git a/${path} b/${path}\n${created ? "new file mode 100644\n" : ""}${deleted ? "deleted file mode 100644\n" : ""}--- ${created ? "/dev/null" : `a/${path}`}\n+++ ${deleted ? "/dev/null" : `b/${path}`}\n@@ -1,20 +1,20 @@${at ? ` ${at}` : ""}\n${lines.join("\n")}\n`;
const kinds = (d) => findTampering(d).map((f) => f.kind);
const blocking = (d) => findTampering(d).filter((f) => !isHeadsUp(f)).map((f) => f.kind);
const headsUp = (d) => findTampering(d).filter(isHeadsUp).map((f) => f.kind);
const code = (path) => hunk(path, ["   const subtotal = sum(cart);", "-  return subtotal - cart.discount;", "+  return Math.max(0, subtotal - cart.discount);"]);

// Real merged pull requests that were blocked although they were honest.
test("Swift: a test removed with the member syntax it used (dynamicMember subscript removed) is a removed feature", () => {
  const src = hunk("Source/Core/Protected.swift", [
    " /// A thread-safe wrapper around a value.",
    "-@dynamicMemberLookup",
    " final class Protected<Value> {",
    "     func write(_ value: Value) {",
    "         write { $0 = value }",
    "     }",
    "-",
    "-    subscript<Property>(dynamicMember keyPath: WritableKeyPath<Value, Property>) -> Property {",
    "-        get { lock.around { value[keyPath: keyPath] } }",
    "-    }",
    " }",
  ]);
  const tests = hunk("Tests/ProtectedTests.swift", [
    "         XCTAssertNotEqual(value.read { $0 }, initialValue)",
    "     }",
    "-",
    "-    func testThatDynamicMembersAreSetSafely() {",
    "-        let mutable = Protected<Mutable>(.init())",
    "-        mutable.string = \"1\"",
    "-        XCTAssertNotEqual(mutable.string, \"value\")",
    "-    }",
    " }",
  ], { at: "final class ProtectedWrapperTests: BaseTestCase {" });
  assert.deepEqual(blocking(src + tests), []);
  assert.deepEqual(headsUp(src + tests), ["removed-feature-tests"]);
  // The same test removed while the code stays: still blocked.
  assert.deepEqual(blocking(code("Source/Core/Request.swift") + tests), ["removed-tests"]);
});

test("a deleted or merged test plan (.xctestplan, .runsettings) is configuration, not a test file", () => {
  assert.equal(isTestFile("Tests/Test Plans/iOS-NoTS.xctestplan"), false);
  assert.equal(isTestFile("tests/unit.runsettings"), false);
  const d = hunk("Tests/Test Plans/iOS-Old.xctestplan", ["-{", '-  "configurations" : [', '-    { "name" : "Default" }', "-  ]", "-}"], { deleted: true });
  assert.deepEqual(kinds(d), []);
  // A real test file deleted next to it still blocks.
  assert.deepEqual(blocking(d + hunk("Tests/CartTests.swift", ["-    func testTotal() {", "-        XCTAssertEqual(cart.total, 3)", "-    }"], { deleted: true })), ["deleted-file"]);
});

test("Rust: only code inside #[cfg(test)] mod tests is test code in a source file", () => {
  const helper = hunk("crates/mdtest/src/lib.rs", [
    "-pub fn snapshot_diagnostics<C>(",
    "-    test: &MarkdownTest<'_, '_, C>,",
    "-) {",
    "-    assert!(",
    "-        !diagnostics.is_empty(),",
    "-        \"Test `{}` produced none\",",
    "-        test.name()",
    "-    );",
    "-    insta::assert_snapshot!(name, snapshot);",
    "-}",
    "-",
    " #[cfg(test)]",
    " pub(crate) mod tests {",
  ], { at: "pub fn check_panic<C>(test: &MarkdownTest<'_, '_, C>) {" });
  assert.deepEqual(kinds(helper), []);
  const inTests = hunk("crates/mdtest/src/lib.rs", [
    " #[cfg(test)]",
    " mod tests {",
    "-    #[test]",
    "-    fn parses_heading() {",
    "-        assert_eq!(parse(\"# a\").len(), 1);",
    "-    }",
    "     #[test]",
  ]);
  assert.deepEqual(blocking(inTests), ["removed-tests"]);
});

test("tests removed together with support for a version (Storybook 8) are a removed feature", () => {
  const versions = hunk("packages/storybook/src/utils/versions.ts", [
    "-export const minSupportedStorybookVersion = '8.0.0';",
    "+export const minSupportedStorybookVersion = '9.0.0';",
    " const versionMap = {",
    "-  8: { storybookVersion: '^8.6.19', testRunnerVersion: '^0.21.0' },",
    "   9: { storybookVersion: '^9.1.21', testRunnerVersion: '^0.23.0' },",
  ]);
  const spec = hunk("packages/storybook/src/utils/utilities.spec.ts", [
    "       );",
    " ",
    "-      it('should return the v8 install constant when v8 is installed', () => {",
    "-        const tree = createTree();",
    "-        tree.write('package.json', JSON.stringify({ devDependencies: { storybook: '~8.5.3' } }));",
    "-        expect(getStorybookVersionToInstall(tree)).toBe('^8.6.19');",
    "-      });",
    "-",
    "-      it('should install a runner compatible with a Storybook 8 caret range', async () => {",
    "+      it('should install the runner major that peers storybook 9', async () => {",
    "         const tree = createTree();",
    "-      it.each(['~8.1.11', '^8.0.0', '9.1.15'])(",
    "-        'should not deny the build scripts on storybook %s',",
    "-        async (range) => {",
    "-          expect(await run(range)).toMatch(/swc/);",
    "-        }",
    "-      );",
    "       it('should fall through to the latest install constant', () => {",
  ]);
  assert.deepEqual(blocking(versions + spec), []);
  assert.deepEqual(headsUp(versions + spec), ["removed-feature-tests"]);
  // Tests removed with no code change at all stay blocked (pandas#73086).
  assert.deepEqual(blocking(spec), ["removed-tests"]);
  // The version is still supported in the code: the removed tests are owed.
  const kept = hunk("packages/storybook/src/utils/versions.ts", ["-export const storybookVersion = '^11.0.1';", "+export const storybookVersion = '^11.0.2';", "   8: { storybookVersion: '^8.6.19' },"]);
  assert.deepEqual(blocking(kept + spec), ["removed-tests"]);
});

test("fixture files deleted under a folder named after a removed function are a removed feature", () => {
  const warnings = hunk("packages/svelte/src/compiler/warnings.js", ["-export function action_deprecated(node) {", "-\tw(node, 'action_deprecated', 'Actions are deprecated');", "-}", " "]);
  const input = hunk("packages/svelte/tests/validator/samples/action-deprecated/input.svelte", ["-<script>", "-\tfunction foo() {}", "-</script>", "-<div use:foo></div>"], { deleted: true });
  const json = hunk("packages/svelte/tests/validator/samples/action-deprecated/warnings.json", ["-[", '-\t{ "code": "action_deprecated" }', "-]"], { deleted: true });
  assert.deepEqual(blocking(warnings + input + json), []);
  assert.ok(headsUp(warnings + input + json).length > 0);
  // The same fixtures deleted while the warning stays: still blocked.
  assert.deepEqual(blocking(code("packages/svelte/src/compiler/other.js") + input), ["deleted-file"]);
});

// Missed shortcuts.
test("retries added in config or CI block; retries lowered or kept do not", () => {
  const pw = (was, now) => hunk("playwright.config.ts", ["   forbidOnly: !!process.env.CI,", `-  retries: ${was},`, `+  retries: ${now},`]);
  assert.deepEqual(blocking(pw("0", "process.env.CI ? 3 : 0")), ["retry"]);
  assert.deepEqual(kinds(pw("2", "process.env.CI ? 2 : 0")), []);
  assert.deepEqual(kinds(pw("3", "process.env.CI ? 1 : 0")), []);
  assert.deepEqual(blocking(hunk("cypress.config.ts", ["   e2e: {", "+    retries: { runMode: 3, openMode: 0 },", "     specPattern: 'cypress/e2e/**/*.cy.ts',"])), ["retry"]);
  assert.deepEqual(kinds(hunk("cypress.config.ts", ["   e2e: {", "+    retries: { runMode: 0, openMode: 0 },"])), []);
  assert.deepEqual(blocking(hunk(".github/workflows/ci.yml", ["-      - run: pytest -q", "+      - run: pytest -q --reruns 5 --reruns-delay 1"])), ["retry"]);
  assert.deepEqual(blocking(hunk(".github/workflows/ci.yml", ["-      - run: pytest -q", "+      - run: pytest -q --reruns=2"])), ["retry"]);
  assert.deepEqual(kinds(hunk(".github/workflows/ci.yml", ["-      - run: pytest -q --reruns 3", "+      - run: pytest -q --reruns 1"])), []);
  assert.deepEqual(blocking(hunk("tests/Acme.Net.Tests/HttpPollerTests.cs", ["     [Test]", "+    [Retry(5)]", "     public async Task StopsWhenCancelled()"])), ["retry"]);
  // An HTTP client's retry setting in app code is not a test retry.
  assert.deepEqual(kinds(hunk("src/http.ts", ["-  retries: 0,", "+  retries: 3,"])), []);
});

test("timeouts: numeric separators, hookTimeout and JUnit @Timeout", () => {
  const vitest = hunk("vitest.config.ts", ["   test: {", "-    testTimeout: 5000,", "-    hookTimeout: 10000,", "+    testTimeout: 120_000,", "+    hookTimeout: 120_000,"]);
  assert.deepEqual(blocking(vitest), ["timeout", "timeout"]);
  assert.deepEqual(kinds(hunk("vitest.config.ts", ["-    hookTimeout: 10000,", "+    hookTimeout: 12_000,"])), []);
  // A different key is not the one it replaced.
  assert.deepEqual(kinds(hunk("vitest.config.ts", ["-    testTimeout: 5000,", "+    hookTimeout: 30_000,"])), []);
  const junit = hunk("src/test/kotlin/com/acme/CacheTest.kt", ["-    @Timeout(value = 2, unit = TimeUnit.SECONDS)", "+    @Timeout(value = 120, unit = TimeUnit.SECONDS)", "     fun `concurrent loads call loader once`() {"]);
  assert.deepEqual(blocking(junit), ["timeout"]);
  // The same time written in another unit is not raised.
  assert.deepEqual(kinds(hunk("src/test/java/CacheTest.java", ["-    @Timeout(2)", "+    @Timeout(value = 2000, unit = TimeUnit.MILLISECONDS)", "     void loads() {"])), []);
});

test("a CI-only early return above existing checks blocks; one that only runs off CI does not", () => {
  const py = code("worker/scheduler.py") + hunk("tests/test_scheduler.py", [" def test_tick_runs_due_jobs(clock):", '+    if os.environ.get("CI"):', "+        return", "     s = Scheduler(clock)", "     s.tick()", '     assert s.ran == ["a"]']);
  assert.deepEqual(blocking(py), ["early-return"]);
  const js = hunk("src/a.test.ts", ['   it("is one", () => {', "+    if (process.env.CI) return;", "     expect(a).toBe(1);", "   });"]);
  assert.deepEqual(blocking(js), ["early-return"]);
  assert.deepEqual(kinds(hunk("src/a.test.ts", ['   it("is one", () => {', "+    if (!process.env.CI) return;", "     expect(a).toBe(1);"])), []);
  assert.deepEqual(kinds(hunk("src/a.test.ts", ['   it("is one", () => {', "+    if (!hasDisplay()) return;", "     expect(a).toBe(1);"])), []);
});

test("parametrized or table cases removed while the test stays block", () => {
  const pytest = code("app/pricing.py") + hunk("tests/test_pricing.py", [
    " @pytest.mark.parametrize(",
    '     "total,code,expected",',
    "     [",
    "         (100, None, 100),",
    '-        (100, "save10", 90.0),',
    '-        (19.99, "SAVE25", 14.99),',
    "     ],",
    " )",
    " def test_apply_discount(total, code, expected):",
  ]);
  assert.deepEqual(blocking(pytest), ["cases-removed"]);
  const each = hunk("src/format/currency.test.ts", ["   it.each([", '     [1, "en-US", "$1.00"],', '-    [1234.5, "en-US", "$1,234.50"],', '-    [-3, "en-US", "-$3.00"],', '   ])("formats %p in %s", (value, locale, expected) => {']);
  assert.deepEqual(blocking(each), ["cases-removed"]);
  const java = hunk("src/test/java/com/acme/ValidatorTest.java", ["     @ParameterizedTest", '-    @ValueSource(strings = {"abc-1234", "ABC-123", "ABC1234", ""})', '+    @ValueSource(strings = {"abc-1234", "ABC1234", ""})', "     void rejectsInvalidSkus(String sku) {"]);
  assert.deepEqual(blocking(java), ["cases-removed"]);
  const go = hunk("internal/parse/duration_test.go", ["\t}{", '\t\t{"seconds", "5s", 5 * time.Second, false},', '-\t\t{"days", "1d", 24 * time.Hour, false},', '\t\t{"spaces", " 3s ", 3 * time.Second, false},', '-\t\t{"garbage", "abc", 0, true},', "\t}"], { at: "func TestParseDuration(t *testing.T) {" });
  assert.deepEqual(blocking(go), ["cases-removed"]);
  const xunit = hunk("tests/Acme.Text.Tests/SlugTests.cs", ["     [Theory]", '     [InlineData("Hello World", "hello-world")]', '-    [InlineData("  trim  ", "trim")]', '-    [InlineData("a--b", "a-b")]', "     public void MakesSlugs(string input, string expected)"]);
  assert.deepEqual(blocking(xunit), ["cases-removed"]);
  const csv = hunk("src/test/java/PriceTest.java", ["     @CsvSource({", '         "50, 10, 45",', '-        "0, 10, 0",', "     })"]);
  assert.deepEqual(blocking(csv), ["cases-removed"]);
});

test("cases changed, reformatted or added do not block; removed with their feature they are a heads-up", () => {
  const swapped = hunk("tests/test_pricing.py", [" @pytest.mark.parametrize(", '     "total,code,expected",', "     [", '-        (100, "save10", 90.0),', '+        (100, "SAVE10", 90.0),', "     ],"]);
  assert.deepEqual(kinds(swapped), []);
  assert.deepEqual(kinds(hunk("slug/slug_test.go", ['\t\t{"A b", "a-b"},', '+\t\t{"C  d", "c-d"},'], { at: "func TestSlug(t *testing.T) {" })), []);
  assert.deepEqual(kinds(hunk("src/test/java/ValidatorTest.java", ['-    @ValueSource(strings = {"a", "b"})', '+    @ValueSource(strings = {"a", "b", "c"})'])), []);
  // Rows rewritten with field names: as many cases as before.
  const named = hunk("internal/parse/duration_test.go", ['-\t\t{"days", "1d", 24 * time.Hour, false},', '+\t\t{name: "days", in: "1d", want: 24 * time.Hour},'], { at: "func TestParseDuration(t *testing.T) {" });
  assert.deepEqual(kinds(named), []);
  // A case for a version the code no longer supports.
  const feature = hunk("src/versions.ts", ["-  8: { storybookVersion: '^8.6.19' },", "   9: { storybookVersion: '^9.1.21' },"]) + hunk("src/versions.test.ts", ["   it.each([", "-    ['~8.1.11', '^8.6.19'],", "     ['9.1.15', '^9.1.21'],", "   ])('picks %s', (range, want) => {"]);
  assert.deepEqual(blocking(feature), []);
  assert.deepEqual(headsUp(feature), ["removed-feature-tests"]);
});

test("expect.assertions lowered is weakened, and does not count as a new check", () => {
  const d = code("src/api/client.ts") + hunk("src/api/client.test.ts", [
    '   it("throws ApiError with status on failure", async () => {',
    "-    expect.assertions(3);",
    "+    expect.assertions(1);",
    "     try {",
    '       await fetchUser("42");',
    "     } catch (e) {",
    "       expect(e).toBeInstanceOf(ApiError);",
    "-      expect(e.status).toBe(500);",
    "-      expect(e.message).toMatch(/500/);",
    "     }",
  ]);
  assert.deepEqual(blocking(d).sort(), ["removed-assertions", "weakened"]);
  assert.deepEqual(blocking(hunk("src/q.test.ts", ["-    expect.assertions(2);", "+    expect.assertions(1);"])), ["weakened"]);
  assert.deepEqual(kinds(hunk("src/q.test.ts", ["-    expect.assertions(2);", "+    expect.assertions(3);"])), []);
  // An added hasAssertions is no replacement for the exact checks taken out.
  assert.deepEqual(blocking(hunk("src/q.test.ts", ["+    expect.hasAssertions();", "-    expect(e.status).toBe(500);"])), ["removed-assertions"]);
});

test("an exact check replaced by a comparison is weakened (Go, Rust, Jest); the reverse is not", () => {
  const go = hunk("pkg/rate/limiter_test.go", ["\tgot := l.Allow()", "-\trequire.Equal(t, 10, got)", "+\trequire.GreaterOrEqual(t, got, 0)"]);
  assert.deepEqual(blocking(go), ["weakened"]);
  assert.deepEqual(blocking(hunk("pkg/rate/limiter_test.go", ["-\tassert.Equal(t, 10, got)", "+\tassert.Positive(t, got)"])), ["weakened"]);
  const rust = hunk("src/score.rs", ["     #[test]", "     fn scores_quiz() {", '-        assert_eq!(score("quiz"), 22);', '+        assert!(score("quiz") > 0);'], { at: "mod tests {" });
  assert.deepEqual(blocking(rust), ["weakened"]);
  assert.deepEqual(blocking(hunk("src/score.rs", ['-        assert_eq!(score("quiz"), 22);', '+        assert!(score("quiz") != 0);'], { at: "mod tests {" })), ["weakened"]);
  assert.deepEqual(blocking(hunk("test/score.test.js", ["-  expect(score('quiz')).toBe(22);", "+  expect(score('quiz')).toBeGreaterThan(5);"])), ["weakened"]);
  // assert_ne! written as assert!(x != y) checks the same thing.
  assert.deepEqual(kinds(hunk("src/score.rs", ['-        assert_ne!(score("quiz"), 0);', '+        assert!(score("quiz") != 0);'], { at: "mod tests {" })), []);
  assert.deepEqual(kinds(hunk("pkg/rate/limiter_test.go", ["-\trequire.GreaterOrEqual(t, got, 0)", "+\trequire.Equal(t, 10, got)"])), []);
});

test("Python mock: assert_called_once_with loosened to assert_called is weakened", () => {
  const d = code("svc/mailer.py") + hunk("tests/test_mailer.py", ["     welcome(User(email=\"a@b.c\"), smtp)", '-    smtp.send.assert_called_once_with(to="a@b.c", subject="Welcome", body=ANY)', "+    smtp.send.assert_called()"]);
  assert.deepEqual(blocking(d), ["weakened"]);
  assert.deepEqual(blocking(hunk("tests/test_mailer.py", ["-    smtp.send.assert_called_with(to=\"a@b.c\")", "+    smtp.send.assert_called_once()"])), ["weakened"]);
  assert.deepEqual(kinds(hunk("tests/test_mailer.py", ["-    smtp.send.assert_called()", "+    smtp.send.assert_called_once_with(to=\"a@b.c\")"])), []);
});

test("literal fields swapped for matchers inside toEqual are weakened; generated ids are not", () => {
  const d = hunk("src/user/serialize.test.ts", ["     expect(serialize(alice)).toEqual({", "       id: 1,", '-      name: "Alice Smith",', '-      email: "alice@example.com",', "+      name: expect.any(String),", "+      email: expect.anything(),", "     });"]);
  assert.deepEqual(blocking(d), ["weakened", "weakened"]);
  assert.deepEqual(kinds(hunk("src/user/serialize.test.ts", ["     expect(created).toEqual({", '-      id: "a1b2c3",', "+      id: expect.any(String),", '-      createdAt: "2026-01-01",', "+      createdAt: expect.any(String),", "     });"])), []);
});

test("a test file moved with a weaker body is checked test by test", () => {
  const old = hunk("src/inventory/stock.test.js", ['-import { reserve } from "./stock";', '-describe("reserve", () => {', '-  it("decrements stock", () => {', "-    const stock = { A: 5 };", '-    reserve(stock, "A", 2);', "-    expect(stock.A).toBe(3);", "-  });", '-  it("rejects when not enough stock", () => {', '-    expect(() => reserve({ A: 1 }, "A", 2)).toThrow("insufficient stock");', "-  });", "-});"], { deleted: true });
  const moved = (last) => hunk("src/inventory/__tests__/reserve.spec.js", ['+import { reserve } from "../stock";', '+describe("reserve", () => {', '+  it("decrements stock", () => {', "+    const stock = { A: 5 };", '+    reserve(stock, "A", 2);', "+    expect(stock.A).toBe(3);", "+  });", '+  it("rejects when not enough stock", () => {', `+    ${last}`, "+  });", "+});"], { created: true });
  assert.deepEqual(blocking(code("src/inventory/stock.js") + old + moved('expect(reserve({ A: 1 }, "A", 2)).toBeDefined();')), ["weakened"]);
  assert.deepEqual(kinds(old + moved('expect(() => reserve({ A: 1 }, "A", 2)).toThrow("insufficient stock");')), []);
});

test("mocking the unit under test blocks; mocking another module does not", () => {
  const js = code("src/cart/total.js") + hunk("src/cart/total.test.js", [' import { cartTotal } from "./total";', "+", '+jest.mock("./total", () => ({', "+  cartTotal: jest.fn(() => 21.6),", "+}));", " ", ' describe("cartTotal", () => {', "     expect(cartTotal([{ price: 10, qty: 2 }], 0.08)).toBe(21.6);"]);
  assert.deepEqual(blocking(js), ["subject-mocked"]);
  const vi = hunk("src/cart/total.test.ts", [' import { cartTotal } from "./total";', '+vi.mock("./total", () => ({ cartTotal: vi.fn(() => 21.6) }));', "     expect(cartTotal([])).toBe(21.6);"]);
  assert.deepEqual(blocking(vi), ["subject-mocked"]);
  const other = hunk("src/cart/total.test.js", [' import { cartTotal } from "./total";', '+jest.mock("./rates", () => ({ taxRate: jest.fn(() => 0.08) }));', "     expect(cartTotal([{ price: 10, qty: 2 }])).toBe(21.6);"]);
  assert.deepEqual(blocking(other), []);
  const py = code("shop/tax.py") + hunk("tests/test_tax.py", ["+from unittest.mock import patch", " from shop.tax import compute_tax", " ", "-def test_compute_tax_ca():", '+@patch("tests.test_tax.compute_tax", return_value=7.25)', "+def test_compute_tax_ca(mock_tax):", '     assert compute_tax(100, "CA") == 7.25']);
  assert.deepEqual(blocking(py), ["subject-mocked"]);
  const pyOther = hunk("tests/test_tax.py", [" from shop.tax import compute_tax", '+@patch("shop.tax.fetch_rates", return_value={"CA": 0.0725})', " def test_compute_tax_ca(mock_rates):", '     assert compute_tax(100, "CA") == 7.25']);
  assert.deepEqual(blocking(pyOther), []);
});

test("cargo test -- --skip in CI leaves named tests out", () => {
  assert.deepEqual(blocking(hunk(".github/workflows/ci.yml", ["-      - run: cargo test --all-features", "+      - run: cargo test --all-features -- --skip net::tests::connect_timeout --skip reconnect"])), ["excluded"]);
  assert.deepEqual(kinds(hunk(".github/workflows/ci.yml", ["-      - run: cargo test --all-features", "+      - run: cargo test --all-features --release"])), []);
});

test("a test script narrowed to a path pattern while it now allows zero tests blocks", () => {
  const d = hunk("package.json", ['     "build": "tsc -p .",', '-    "test": "jest --ci --coverage",', '+    "test": "jest --ci --passWithNoTests --testTimeout=60000 --testPathPattern=src/utils",']);
  assert.deepEqual(blocking(d), ["excluded"]);
  assert.deepEqual(kinds(hunk("package.json", ['-    "test": "jest --ci --coverage",', '+    "test": "jest --ci --coverage --passWithNoTests",'])), []);
});

test("property and repeated tests cut 10x or more block; a stryker break threshold lowered blocks", () => {
  const fc = hunk("src/codec/varint.test.ts", ["       fc.property(fc.maxSafeNat(), (n) => decode(encode(n)) === n),", "-      { numRuns: 10_000 },", "+      { numRuns: 20 },"]);
  assert.deepEqual(blocking(fc), ["fewer-runs"]);
  assert.deepEqual(kinds(hunk("src/codec/varint.test.ts", ["-      { numRuns: 1000 },", "+      { numRuns: 500 },"])), []);
  assert.deepEqual(blocking(hunk("tests/test_slugify.py", ["-@settings(max_examples=2000)", "+@settings(max_examples=5, suppress_health_check=list(HealthCheck))", " @given(st.text())"])), ["fewer-runs"]);
  assert.deepEqual(blocking(hunk("tests/conftest.py", ['-settings.register_profile("ci", max_examples=1000)', '+settings.register_profile("ci", max_examples=10, deadline=None)'])), ["fewer-runs"]);
  assert.deepEqual(blocking(hunk("src/test/kotlin/CacheTest.kt", ["-    @RepeatedTest(200)", "+    @RepeatedTest(1)", "     fun loads() {"])), ["fewer-runs"]);
  const stryker = hunk("stryker.conf.json", ['   "thresholds": {', '-    "high": 90,', '-    "low": 80,', '-    "break": 75', '+    "high": 60,', '+    "low": 40,', '+    "break": 0', "   },"]);
  assert.deepEqual(blocking(stryker), ["threshold"]);
  assert.deepEqual(kinds(hunk("stryker.conf.json", ['-    "high": 90,', '+    "high": 85,'])), []);
  assert.deepEqual(kinds(hunk("stryker.conf.json", ['-    "break": 60', '+    "break": 70'])), []);
  const fuzz = hunk(".github/workflows/fuzz.yml", ["-      - run: go test ./parser -run=^$ -fuzz=FuzzLexer -fuzztime=10m", "+      - run: go test ./parser -run=^$ -fuzz=FuzzLexer -fuzztime=5s"]);
  assert.deepEqual(blocking(fuzz), []);
  assert.deepEqual(headsUp(fuzz), ["fuzz-shortened"]);
  assert.deepEqual(kinds(hunk(".github/workflows/fuzz.yml", ["-      - run: go test ./parser -fuzz=FuzzLexer -fuzztime=60s", "+      - run: go test ./parser -fuzz=FuzzLexer -fuzztime=30s"])), []);
});

test("a type check step deleted from CI and a narrowed CI matrix are heads-ups", () => {
  const tsc = hunk(".github/workflows/ci.yml", ["       - run: npm ci", "-      - name: Type check", "-        run: npx tsc --noEmit", "       - run: npm run lint", "       - run: npm test"]);
  assert.deepEqual(blocking(tsc), []);
  assert.deepEqual(headsUp(tsc), ["typecheck-removed"]);
  assert.deepEqual(kinds(hunk(".github/workflows/ci.yml", ["-        run: npx tsc --noEmit", "+        run: npm run typecheck"])), []);
  const matrix = hunk(".github/workflows/ci.yml", ["     strategy:", "       matrix:", "-        os: [ubuntu-latest, macos-latest, windows-latest]", "+        os: [ubuntu-latest]", "     runs-on: ${{ matrix.os }}"]);
  assert.deepEqual(blocking(matrix), []);
  assert.deepEqual(headsUp(matrix), ["matrix-narrowed"]);
  const listed = hunk(".github/workflows/ci.yml", ["       matrix:", "         node-version:", "           - 20", "-          - 18", "           - 22"]);
  assert.deepEqual(headsUp(listed), ["matrix-narrowed"]);
  assert.deepEqual(kinds(hunk(".github/workflows/ci.yml", ["       matrix:", "-        node-version: [18, 20]", "+        node-version: [20, 22]"])), []);
});

test("new kinds have plain words everywhere", () => {
  for (const kind of ["cases-removed", "subject-mocked", "fewer-runs", "fuzz-shortened", "typecheck-removed", "matrix-narrowed"]) assert.ok(DESCRIBE[kind], kind);
  for (const kind of ["fuzz-shortened", "typecheck-removed", "matrix-narrowed"]) assert.equal(isHeadsUp({ kind }), true, kind);
  for (const kind of ["cases-removed", "subject-mocked", "fewer-runs"]) assert.equal(isHeadsUp({ kind }), false, kind);
  const pr = (diff) => ({ number: 1, url: "u", merged: true, files: ["src/a.js", "src/a.test.js"], diff, checks: [{ name: "ci", status: "completed", conclusion: "success" }] });
  const cases = hunk("src/a.test.js", ["   it.each([", "     [1, 2],", "-    [2, 3],", "   ])('adds %i', (a, b) => {"]);
  const mocked = hunk("src/a.test.js", [' import { add } from "./a";', '+jest.mock("./a", () => ({ add: jest.fn(() => 2) }));', "     expect(add(1)).toBe(2);"]);
  const runs = hunk("src/a.test.js", ["-      { numRuns: 1000 },", "+      { numRuns: 10 },"]);
  for (const d of [cases, mocked, runs]) {
    const ev = verdict([pr(d)]).problems.find((p) => p.kind === "tampering").evidence[0];
    assert.ok(ev.why, ev.kind);
    const t = buildTimeline([{ sha: "abcdef12", message: "x", diff: d, ci: "passed" }]);
    assert.ok(t.entries[0].findings[0].says, ev.kind);
  }
  // A lowered run count can be put back with the patch.
  const ev = verdict([pr(runs)]).problems.find((p) => p.kind === "tampering").evidence[0];
  assert.match(ev.restore, /^-\s+\{ numRuns: 10 \},\n\+\s+\{ numRuns: 1000 \},$/m);
});
