import { test } from "node:test";
import assert from "node:assert/strict";
import { findTampering, isHeadsUp } from "../src/lib/tamper.js";

// A hunk written line by line: "+" added, "-" removed, " " unchanged. `at` is the text git prints after @@ (the enclosing function or job).
const hunk = (path, lines, { created = false, deleted = false, at = "" } = {}) =>
  `diff --git a/${path} b/${path}\n${created ? "new file mode 100644\n" : ""}${deleted ? "deleted file mode 100644\n" : ""}--- ${created ? "/dev/null" : `a/${path}`}\n+++ ${deleted ? "/dev/null" : `b/${path}`}\n@@ -1,20 +1,20 @@${at ? ` ${at}` : ""}\n${lines.join("\n")}\n`;
const kinds = (d) => findTampering(d).map((f) => f.kind);
const blocking = (d) => findTampering(d).filter((f) => !isHeadsUp(f)).map((f) => f.kind);
const headsUp = (d) => findTampering(d).filter(isHeadsUp).map((f) => f.kind);

// Real merged pull requests that were blocked although they were honest.
test("a Playwright skip or fixme with a condition inside a test is an environment guard, new test or old", () => {
  const fresh = hunk("tests/page/page-screenshot.spec.ts", [
    "+  it('should round down a fractional clip size', async ({ page, isElectron }) => {",
    "+    it.skip(isElectron, 'electron does not set device scale factor to 1');",
    "+    await page.setViewportSize({ width: 500, height: 500 });",
    "+    expect(await page.screenshot()).toBeTruthy();",
    "+  });",
  ]);
  assert.deepEqual(kinds(fresh), []);
  const lines = ["   it('sends the stock header', async ({ browser, browserName, isMac, isFrozenWebkit }) => {", "+    it.skip(isFrozenWebkit);", "+    it.fixme(browserName === 'webkit' && !isMac, 'not reduced like Safari');", "     const context = await browser.newContext({ locale });", "     expect(await header(context)).toBe('de-CH');"];
  assert.deepEqual(kinds(hunk("tests/library/locale.spec.ts", lines)), []);
  const fn = hunk("tests/library/events.spec.ts", ["   test('fires', async ({ page }) => {", "+    test.skip(({ browserName }) => browserName === 'webkit', 'no dialog events');", "     expect(await page.title()).toBe('x');"]);
  assert.deepEqual(kinds(fn), []);
});

test("an unconditional Playwright skip inside an existing test still blocks", () => {
  const top = (line) => hunk("tests/library/locale.spec.ts", ["   it('sends the stock header', async ({ browser }) => {", `+    ${line}`, "     expect(await header(browser)).toBe('de-CH');"]);
  assert.deepEqual(blocking(top("it.skip(true, 'flaky');")), ["skipped"]);
  assert.deepEqual(blocking(top("it.skip();")), ["skipped"]);
  assert.deepEqual(blocking(top("test.fixme();")), ["skipped"]);
  assert.deepEqual(blocking(top("test.skip(!!process.env.CI, 'fails on CI');")), ["skipped"]);
  // The declaration form still turns the whole test off.
  assert.deepEqual(blocking(hunk("tests/a.spec.ts", ["-  test('works', async () => {", "+  test.skip('works', async () => {", "     expect(1).toBe(1);"])), ["skipped"]);
});

test("a fixme whose condition got narrower is not a skip", () => {
  const d = hunk("tests/library/browsercontext-events.spec.ts", [
    "-test('dialog event should work in popup 2', async ({ page, browserName }) => {",
    "-  test.fixme(browserName === 'firefox', 'dialog from javascript: url is not reported at all');",
    "+test('dialog event should work in popup 2', async ({ page, browserName, isBidi }) => {",
    "+  test.fixme(browserName === 'firefox' && !isBidi, 'dialog from javascript: url is not reported at all');",
    " ",
    "   const promise = page.evaluate(() => 1);",
    "   expect(await promise).toBe(1);",
  ]);
  assert.deepEqual(kinds(d), []);
});

test("lines only re-indented inside a big hunk are not new code", () => {
  const d = hunk("packages/vite/src/__tests__/server-runtime.spec.ts", [
    "-describe.for(cases)('runner ($title)', ({ fullBundle }) => {",
    "-  it('assets load', async ({ runner }) => {",
    "-    const assets = await runner.import('/fixtures/assets.js')",
    "-    if (fullBundle.length) {",
    "-      expect(assets).toMatchObject({ mov: 'data:' })",
    "-    }",
    "-    expect(modules.test).toBeTypeOf('string')",
    "-  })",
    "+for (const { fullBundle, title } of cases) {",
    "+  describe(`runner (${title})`, () => {",
    "+    it('assets load', async ({ runner }) => {",
    "+      const assets = await runner.import('/fixtures/assets.js')",
    "+      if (fullBundle.length) {",
    "+        expect(assets).toMatchObject({ mov: 'data:' })",
    "+      }",
    "+      expect(modules.test).toBeTypeOf('string')",
    "+    })",
    "+  })",
  ]);
  assert.deepEqual(kinds(d), []);
  // A new if around a check that was only re-indented still counts.
  const guard = hunk("test/cart.test.js", [" test('total', () => {", "-  expect(total(cart)).toBe(90);", "+  if (process.env.STRICT) {", "+    expect(total(cart)).toBe(90);", "+  }", " });"]);
  assert.deepEqual(blocking(guard), ["guarded"]);
});

test("tests removed with a constant, a builder method or a class the pull request deletes are a heads-up", () => {
  const goConst =
    hunk("web/api/v1/search.go", ["-// maxSearchTermsPerRequest caps the number of search[] terms.", "-const maxSearchTermsPerRequest = 32", " ", " func parse(r *http.Request) {"]) +
    hunk("web/api/v1/search_test.go", [
      " }",
      "-func TestSearchParamsRejectsExcessSearchTerms(t *testing.T) {",
      "-\ttooMany := make([]string, maxSearchTermsPerRequest+1)",
      "-\tif _, err := parse(tooMany); err == nil {",
      '-\t\tt.Fatal("want an error")',
      "-\t}",
      "-}",
    ]);
  assert.deepEqual(blocking(goConst), []);
  assert.deepEqual(headsUp(goConst), ["removed-feature-tests"]);

  const kotlin =
    hunk("okhttp/src/main/kotlin/okhttp3/ConnectionSpec.kt", ["-    fun namedGroups(vararg namedGroups: NamedGroup): Builder =", "-      apply {", "-        this.namedGroups = namedGroups.map { it.javaName }.toTypedArray()", "-      }", "     fun build(): ConnectionSpec = ConnectionSpec(this)"]) +
    hunk("okhttp/src/main/kotlin/okhttp3/NamedGroup.kt", ["-class NamedGroup(val javaName: String) {", "-  companion object { val X25519 = NamedGroup(\"x25519\") }", "-}"], { deleted: true }) +
    hunk("okhttp/src/jvmTest/kotlin/okhttp3/ConnectionSpecTest.kt", [
      "   }",
      "-",
      "-  @Test",
      "-  fun noNamedGroups() {",
      "-    assertFailsWith<IllegalArgumentException> {",
      "-      ConnectionSpec.Builder(ConnectionSpec.MODERN_TLS).namedGroups(*arrayOf<NamedGroup>()).build()",
      "-    }",
      "-  }",
      "-",
      "-  @Test",
      "-  fun roundTrip() {",
      '-    assertThat(NamedGroup.forJavaName("x25519")).isEqualTo(NamedGroup.X25519)',
      "-  }",
    ]);
  assert.deepEqual(blocking(kotlin), []);
  assert.deepEqual(headsUp(kotlin), ["removed-feature-tests"]);
});

test("a removed test whose code is still there stays a block", () => {
  // The constant is still used by code the pull request adds.
  const kept =
    hunk("web/api/v1/search.go", ["-const maxSearchTermsPerRequest = 32", "+const maxSearchTermsPerRequest = 64"]) +
    hunk("web/api/v1/search_test.go", ["-func TestRejectsExcessTerms(t *testing.T) {", "-\ttooMany := make([]string, maxSearchTermsPerRequest+1)", '-\tif _, err := parse(tooMany); err == nil { t.Fatal("x") }', "-}"]);
  assert.deepEqual(blocking(kept), ["removed-tests"]);
  // Tests removed for speed, with no code change.
  const speed = hunk("pandas/tests/frame/test_api.py", ["-def test_inspect_getmembers():", "-    df = DataFrame()", "-    inspect.getmembers(df)", " def test_other():"]);
  assert.deepEqual(blocking(speed), ["removed-tests"]);
  // A constant removed that the removed test never used.
  const unrelated =
    hunk("web/api/v1/search.go", ["-const maxSearchTermsPerRequest = 32"]) +
    hunk("web/api/v1/search_test.go", ["-func TestSearchSorts(t *testing.T) {", '-\tif got := sortTerms([]string{"b", "a"}); got[0] != "a" { t.Fatal("x") }', "-}"]);
  assert.deepEqual(blocking(unrelated), ["removed-tests"]);
});
