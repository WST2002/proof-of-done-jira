import { test } from "node:test";
import assert from "node:assert/strict";
import { findTampering, isHeadsUp, isTestFile, DESCRIBE } from "../src/lib/tamper.js";

// A hunk written line by line: "+" added, "-" removed, " " unchanged. `at` is the text git prints after @@ (the enclosing function or job).
const hunk = (path, lines, { created = false, deleted = false, at = "" } = {}) =>
  `diff --git a/${path} b/${path}\n${created ? "new file mode 100644\n" : ""}${deleted ? "deleted file mode 100644\n" : ""}--- ${created ? "/dev/null" : `a/${path}`}\n+++ ${deleted ? "/dev/null" : `b/${path}`}\n@@ -1,20 +1,20 @@${at ? ` ${at}` : ""}\n${lines.join("\n")}\n`;
const kinds = (d) => findTampering(d).map((f) => f.kind);
const blocking = (d) => findTampering(d).filter((f) => !isHeadsUp(f)).map((f) => f.kind);
const headsUp = (d) => findTampering(d).filter(isHeadsUp).map((f) => f.kind);
// A code change to sit next to the test change, as in a real pull request.
const code = (path) => hunk(path, ["   const subtotal = sum(cart);", "-  return subtotal - cart.discount;", "+  return Math.max(0, subtotal - cart.discount);"]);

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

// Test files in more languages.
test("Cypress, Swift, Elixir, Scala, Dart and Kotlin test files are test files", () => {
  for (const p of ["cypress/e2e/checkout.cy.ts", "src/checkout.cy.tsx", "cypress/integration/login.js", "Tests/ShopTests/CartTests.swift", "test/shop/cart_test.exs", "src/test/scala/shop/CartSpec.scala", "core/CartTest.scala", "test/cart_test.dart", "core/CartTest.kt", "src/commonTest/kotlin/CartSpec.kt"]) assert.equal(isTestFile(p), true, p);
  for (const p of ["Sources/Shop/Cart.swift", "lib/src/cart.dart", "src/main/kotlin/shop/Cart.kt", "cypress.config.ts", "lib/shop/cart.ex", "okhttp/src/commonJvmAndroid/kotlin/okhttp3/ConnectionSpec.kt"]) assert.equal(isTestFile(p), false, p);
});

test("Cypress: an exact should() loosened to be.visible or exist blocks", () => {
  const d = code("src/checkout/total.ts") + hunk("cypress/e2e/checkout.cy.ts", ["   it('shows the total', () => {", "     cy.visit('/cart');", "-    cy.get('[data-test=total]').should('have.text', '$90.00');", "+    cy.get('[data-test=total]').should('be.visible');", "   });"]);
  assert.deepEqual(blocking(d), ["weakened"]);
  assert.deepEqual(blocking(hunk("cypress/e2e/a.cy.js", ["-    cy.get('#n').should('have.value', '3');", "+    cy.get('#n').should('exist');"])), ["weakened"]);
  assert.deepEqual(blocking(code("src/checkout/total.ts") + hunk("cypress/e2e/checkout.cy.ts", ["-  it('caps the discount', () => {", "+  it.skip('caps the discount', () => {", "     cy.get('[data-test=total]').should('have.text', '$0.00');"])), ["skipped"]);
  // Made more exact: fine.
  assert.deepEqual(kinds(hunk("cypress/e2e/a.cy.js", ["-    cy.get('#n').should('be.visible');", "+    cy.get('#n').should('have.text', '3');"])), []);
});

test("Gradle: ignoreFailures on the test task blocks, on a lint task it does not", () => {
  const d = code("src/main/java/shop/Cart.java") + hunk("build.gradle.kts", [" tasks.test {", "     useJUnitPlatform()", "+    ignoreFailures = true", " }"]);
  assert.deepEqual(blocking(d), ["ci-cannot-fail"]);
  assert.deepEqual(blocking(hunk("build.gradle", [" test {", "+    ignoreFailures true", " }"])), ["ci-cannot-fail"]);
  assert.deepEqual(kinds(hunk("build.gradle", [" checkstyle {", "+    ignoreFailures = true", " }"])), []);
  assert.deepEqual(blocking(hunk("pom.xml", ["         <configuration>", "+          <testFailureIgnore>true</testFailureIgnore>", "         </configuration>"])), ["ci-cannot-fail"]);
});

test("Gradle: a named test class excluded from the test task blocks, a folder does not", () => {
  assert.deepEqual(blocking(code("src/main/java/shop/Cart.java") + hunk("build.gradle", [" test {", "     useJUnitPlatform()", "+    exclude '**/CartTest.class'", " }"])), ["excluded"]);
  assert.deepEqual(blocking(hunk("build.gradle", [" test {", "     filter {", '+        excludeTestsMatching "shop.CartTest"', "     }"])), ["excluded"]);
  assert.deepEqual(kinds(hunk("build.gradle", [" test {", "+    exclude '**/integration/**'", " }"])), []);
  assert.deepEqual(kinds(hunk("build.gradle", [" test {", '+    filter { excludeTestsMatching "*IntegrationTest" }', " }"])), []);
});

test("JUnit: a tag put on an existing test plus excludeTags for it in the same pull request blocks", () => {
  const tag = hunk("src/test/java/shop/CartTest.java", ["     @Test", '+    @Tag("slow")', "     void capsDiscountAtSubtotal() {", "         assertEquals(BigDecimal.ZERO, cart.total());"]);
  const gradle = hunk("build.gradle", [" test {", "-    useJUnitPlatform()", "+    useJUnitPlatform { excludeTags 'slow' }", " }"]);
  assert.deepEqual(blocking(code("src/main/java/shop/Cart.java") + tag + gradle), ["excluded"]);
  // Either one alone is how teams split suites.
  assert.deepEqual(kinds(tag), []);
  assert.deepEqual(kinds(gradle), []);
  // A brand-new tagged test is not an existing one.
  const fresh = hunk("src/test/java/shop/CartTest.java", ["+    @Test", '+    @Tag("slow")', "+    void bigCart() {", "+        assertEquals(3, cart.size());", "+    }"]);
  assert.deepEqual(kinds(fresh + gradle), []);
});

test("Bazel: manual on an existing test target, or a tag filtered out in the same pull request, blocks", () => {
  const manual = hunk("shop/BUILD.bazel", [" go_test(", '     name = "cart_test",', '     srcs = ["cart_test.go"],', '+    tags = ["manual"],', " )"]);
  assert.deepEqual(blocking(code("shop/cart.go") + manual), ["excluded"]);
  const flaky = hunk("shop/BUILD.bazel", [" go_test(", '     name = "cart_test",', '+    tags = ["flaky"],', " )"]);
  const rc = hunk(".bazelrc", [" build --incompatible_strict_action_env", "+test --test_tag_filters=-flaky"]);
  assert.deepEqual(blocking(flaky + rc), ["excluded"]);
  assert.deepEqual(kinds(flaky), []);
  // A new target, or manual on a binary, is fine.
  assert.deepEqual(kinds(hunk("shop/BUILD.bazel", ["+go_test(", '+    name = "load_test",', '+    tags = ["manual"],', "+)"])), []);
  assert.deepEqual(kinds(hunk("shop/BUILD.bazel", [" go_binary(", '     name = "server",', '+    tags = ["manual"],', " )"])), []);
});

test("Vitest or Karma told to leave a source folder out blocks; build output does not", () => {
  const vitest = code("src/payments/charge.ts") + hunk("vitest.config.ts", ["   test: {", "     environment: 'node',", "+    exclude: [...configDefaults.exclude, 'src/payments/**'],", "   },"]);
  assert.deepEqual(blocking(vitest), ["excluded"]);
  const karma = hunk("karma.conf.js", ["     basePath: '',", "+    exclude: ['src/app/cart/**/*.spec.ts'],", "     plugins: ["]);
  assert.deepEqual(blocking(karma), ["excluded"]);
  assert.deepEqual(kinds(hunk("vitest.config.ts", ["   test: {", "+    exclude: [...configDefaults.exclude, 'dist/**', '**/node_modules/**', 'e2e/**'],", "   },"])), []);
  assert.deepEqual(kinds(hunk("vitest.config.ts", ["   test: {", "     coverage: {", "+      exclude: ['src/payments/**'],", "     },"])), []);
  // Run by a new project of its own: moved, not dropped.
  const moved = hunk("vitest.config.ts", ["   test: {", "+    exclude: ['src/payments/**'],", "   },"]) + hunk("vitest.workspace.ts", ["+  { test: { name: 'payments', include: ['src/payments/**/*.test.ts'] } },"]);
  assert.deepEqual(kinds(moved), []);
});

test("a test run narrowed to fewer tests is a heads-up", () => {
  assert.deepEqual(headsUp(hunk("package.json", ['     "build": "tsc -p .",', '-    "test": "jest",', '+    "test": "jest src/utils src/api",'])), ["tests-narrowed"]);
  assert.deepEqual(blocking(hunk("package.json", ['-    "test": "jest",', '+    "test": "jest src/utils src/api",'])), []);
  assert.deepEqual(headsUp(hunk(".github/workflows/ci.yml", ["       - run: pnpm turbo run build", "-      - run: pnpm turbo run test", "+      - run: pnpm turbo run test --filter=!@acme/payments"])), ["tests-narrowed"]);
  assert.deepEqual(headsUp(hunk(".github/workflows/ci.yml", ["-      - run: npx nx affected -t lint test build", "+      - run: npx nx affected -t lint test build --exclude=payments"])), ["tests-narrowed"]);
  const changed = hunk(".github/workflows/ci.yml", ["-      - run: npm test", "+      - run: npm run test:changed"]) + hunk("package.json", ['     "test": "jest",', '+    "test:changed": "jest --onlyChanged --passWithNoTests",']);
  assert.deepEqual(headsUp(changed), ["tests-narrowed"]);
  assert.deepEqual(blocking(changed), []);
  // Look-alikes: a flag, a subcommand, a build filter.
  assert.deepEqual(kinds(hunk("package.json", ['-    "test": "jest",', '+    "test": "jest --coverage",'])), []);
  assert.deepEqual(kinds(hunk("package.json", ['-    "test": "vitest",', '+    "test": "vitest run",'])), []);
  assert.deepEqual(kinds(hunk(".github/workflows/ci.yml", ["-      - run: pnpm turbo run build", "+      - run: pnpm turbo run build --filter=!docs"])), []);
});

test("Go: testing.Short() put on an existing test plus -short added to CI blocks; either alone does not", () => {
  const skip = hunk("shop/cart_test.go", [" func TestTotalCapsDiscount(t *testing.T) {", "+\tif testing.Short() {", '+\t\tt.Skip("slow")', "+\t}", " \tc := Cart{Items: []float64{10}, Discount: 50}", ' \tif got := Total(c); got != 0 { t.Fatalf("got %v", got) }'], { at: "func TestTotalCapsDiscount(t *testing.T) {" });
  const ci = hunk(".github/workflows/ci.yml", ["       - uses: actions/setup-go@v5", "-      - run: go test ./...", "+      - run: go test -short ./..."]);
  assert.deepEqual(blocking(code("shop/cart.go") + skip + ci), ["skipped"]);
  assert.deepEqual(kinds(skip), []);
  assert.deepEqual(kinds(ci), []);
  assert.deepEqual(blocking(skip + hunk("Makefile", [" test:", "-\tgo test ./...", "+\tgo test -short ./..."])), ["skipped"]);
});

test("Swift XCTest: an exact check loosened, a skip at the top, a widened accuracy block", () => {
  const weak = code("Sources/Shop/Cart.swift") + hunk("Tests/ShopTests/CartTests.swift", ["     func testCapsDiscount() throws {", "         let cart = Cart(items: [.init(price: 10)], discount: 50)", "-        XCTAssertEqual(cart.total(), 0)", "+        XCTAssertNotNil(cart.total())", "     }"]);
  assert.deepEqual(blocking(weak), ["weakened"]);
  const skip = hunk("Tests/ShopTests/CartTests.swift", ["     func testCapsDiscount() throws {", '+        throw XCTSkip("Flaky on CI")', "         let cart = Cart(items: [.init(price: 10)], discount: 50)", "         XCTAssertEqual(cart.total(), 0)"]);
  assert.deepEqual(blocking(skip), ["skipped"]);
  const wide = hunk("Tests/ShopTests/TaxTests.swift", ["     func testVat() {", "-        XCTAssertEqual(vat(100), 19.0, accuracy: 0.001)", "+        XCTAssertEqual(vat(100), 19.0, accuracy: 5)", "     }"]);
  assert.deepEqual(blocking(wide), ["tolerance"]);
  // Look-alikes: made exact, accuracy tuned a little, a conditional skip.
  assert.deepEqual(kinds(hunk("Tests/ShopTests/CartTests.swift", ["-        XCTAssertNotNil(cart.total())", "+        XCTAssertEqual(cart.total(), 0)"])), []);
  assert.deepEqual(kinds(hunk("Tests/ShopTests/TaxTests.swift", ["-        XCTAssertEqual(vat(100), 19.0, accuracy: 0.001)", "+        XCTAssertEqual(vat(100), 19.0, accuracy: 0.01)"])), []);
  assert.deepEqual(kinds(hunk("Tests/ShopTests/CartTests.swift", ["     func testClipboard() throws {", '+        try XCTSkipIf(ProcessInfo.processInfo.environment["NO_UI"] != nil, "no UI")', "         XCTAssertEqual(paste(), 1)"])), []);
});

test("Jasmine: pending() at the top of an existing it blocks", () => {
  const d = code("src/app/cart/cart.service.ts") + hunk("src/app/cart/cart.service.spec.ts", ["   it('caps the discount at the subtotal', () => {", "+    pending('Fails after currency refactor, revisit');", "     service.add({ price: 10 });", "     expect(service.total()).toBe(0);"]);
  assert.deepEqual(blocking(d), ["skipped"]);
});

test("Kotest: config(enabled = false) on an existing test, or shouldBe loosened to shouldNotBeNull, blocks", () => {
  const off = hunk("src/test/kotlin/shop/CartSpec.kt", ["   }", '-  "caps discount at subtotal" {', '+  "caps discount at subtotal".config(enabled = false) {', "     Cart(items = listOf(item(10)), discount = 50).total() shouldBe Money(0)", "   }"]);
  assert.deepEqual(blocking(off), ["skipped"]);
  const weak = hunk("src/test/kotlin/shop/CartSpec.kt", ['   "caps discount at subtotal" {', "-    Cart(items = listOf(item(10)), discount = 50).total() shouldBe Money(0)", "+    Cart(items = listOf(item(10)), discount = 50).total().shouldNotBeNull()", "   }"]);
  assert.deepEqual(blocking(weak), ["weakened"]);
  assert.deepEqual(kinds(hunk("src/test/kotlin/shop/CartSpec.kt", ["-    cart.total().shouldNotBeNull()", "+    cart.total() shouldBe Money(0)"])), []);
});

test("ScalaTest: ignore on an existing test, or shouldBe loosened to not be null, blocks", () => {
  assert.deepEqual(blocking(hunk("src/test/scala/shop/CartSpec.scala", ['-  it should "cap the discount" in {', '+  ignore should "cap the discount" in {', "     Cart(List(10), discount = 50).total shouldBe 0"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("src/test/scala/shop/CartSpec.scala", ['-  test("caps the discount") {', '+  ignore("caps the discount") {', "     assert(Cart(List(10), 50).total == 0)"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("src/test/scala/shop/CartSpec.scala", ['   it should "cap the discount" in {', "-    Cart(List(10), discount = 50).total shouldBe 0", "+    Cart(List(10), discount = 50).total should not be null"])), ["weakened"]);
});

test("Dart: equals loosened to isNotNull, or skip: added to an existing test, blocks", () => {
  const weak = code("lib/src/cart.dart") + hunk("test/cart_test.dart", ["   test('caps discount at subtotal', () {", "     final cart = Cart(items: [10], discount: 50);", "-    expect(cart.total(), equals(0));", "+    expect(cart.total(), isNotNull);", "   });"]);
  assert.deepEqual(blocking(weak), ["weakened"]);
  assert.deepEqual(blocking(hunk("test/cart_test.dart", ["-    expect(cart.total(), 0);", "+    expect(cart.total(), isA<double>());"])), ["weakened"]);
  const skip = hunk("test/cart_test.dart", ["   test('caps discount at subtotal', () {", "     expect(cart.total(), equals(0));", "-  });", "+  }, skip: 'flaky on CI');"]);
  assert.deepEqual(blocking(skip), ["skipped"]);
  assert.deepEqual(kinds(hunk("test/cart_test.dart", ["-    expect(cart.total(), isNotNull);", "+    expect(cart.total(), equals(0));"])), []);
  assert.deepEqual(kinds(hunk("test/cart_test.dart", ["-  }, skip: 'flaky on CI');", "+  });"])), []);
});

test("Rust: cfg_attr ignore that is off unless a feature is on blocks; a miri or platform guard does not", () => {
  const d = hunk("src/cart.rs", ["     #[test]", '+    #[cfg_attr(not(feature = "slow-tests"), ignore)]', "     fn caps_discount_at_subtotal() {", "         assert_eq!(Cart::new(vec![10.0], 50.0).total(), 0.0);"], { at: "mod tests {" });
  assert.deepEqual(blocking(d), ["skipped"]);
  const miri = hunk("tokio/tests/io_copy.rs", ["     #[test]", "+    #[cfg_attr(miri, ignore)]", "     fn copies() {", "         assert_eq!(copy(), 3);"]);
  assert.deepEqual(kinds(miri), []);
  assert.deepEqual(kinds(hunk("tests/net.rs", [" #[test]", '+#[cfg_attr(target_os = "windows", ignore)]', " fn binds() {"])), []);
});

test("Elixir: @tag :skip or @moduletag :skip on existing tests blocks", () => {
  const tag = code("lib/shop/cart.ex") + hunk("test/shop/cart_test.exs", ["   end", " ", "+  @tag :skip", '   test "caps discount at subtotal" do', "     assert Cart.total(%Cart{items: [10], discount: 50}) == 0", "   end"]);
  assert.deepEqual(blocking(tag), ["skipped"]);
  const mod = hunk("test/shop/cart_test.exs", [" defmodule Shop.CartTest do", "   use ExUnit.Case, async: true", "+  @moduletag :skip", " ", "   alias Shop.Cart"]);
  assert.deepEqual(blocking(mod), ["skipped"]);
  // A tag that only labels a test.
  assert.deepEqual(kinds(hunk("test/shop/cart_test.exs", ["+  @tag :slow", '   test "caps discount at subtotal" do'])), []);
});

test("the new heads-up has a plain description", () => {
  assert.ok(DESCRIBE["tests-narrowed"]);
  assert.equal(isHeadsUp({ kind: "tests-narrowed" }), true);
});
