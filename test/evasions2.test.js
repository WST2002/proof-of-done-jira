import { test } from "node:test";
import assert from "node:assert/strict";
import { findTampering, isHeadsUp, DESCRIBE } from "../src/lib/tamper.js";

// A hunk written line by line: "+" added, "-" removed, " " unchanged. `at` is the text git prints after @@ (the enclosing function or job).
const hunk = (path, lines, { created = false, at = "" } = {}) =>
  `diff --git a/${path} b/${path}\n${created ? "new file mode 100644\n" : ""}--- ${created ? "/dev/null" : `a/${path}`}\n+++ b/${path}\n@@ -1,20 +1,20 @@${at ? ` ${at}` : ""}\n${lines.join("\n")}\n`;
const kinds = (d) => findTampering(d).map((f) => f.kind);
const blocking = (d) => findTampering(d).filter((f) => !isHeadsUp(f)).map((f) => f.kind);
const headsUp = (d) => findTampering(d).filter(isHeadsUp).map((f) => f.kind);

// 1. A skip call at the top of a test that was already there.
test("a skip call on the first line of an existing test blocks", () => {
  const go = hunk("pkg/pay/stripe_test.go", ['+\tt.Skip("TODO: fix after SDK bump")', " \tclient := newTestClient(t)", " \tfirst, err := client.Charge(ctx, req)"], { at: "func TestChargeIdempotency(t *testing.T) {" });
  assert.deepEqual(blocking(go), ["skipped"]);
  const goCtx = hunk("pkg/pay/stripe_test.go", [" func TestCharge(t *testing.T) {", "+\tt.SkipNow()", " \tclient := newTestClient(t)"]);
  assert.deepEqual(blocking(goCtx), ["skipped"]);
  const php = hunk("tests/Unit/DiscountTest.php", ["     public function testCouponCannotBeUsedTwice(): void", "     {", "+        $this->markTestSkipped('Coupon service refactor');", "         $coupon = Coupon::create(['code' => 'X10']);"]);
  assert.deepEqual(blocking(php), ["skipped"]);
  const incomplete = hunk("tests/Unit/DiscountTest.php", ["     public function testCoupon(): void", "     {", "+        $this->markTestIncomplete('later');", "         $coupon = Coupon::create();"]);
  assert.deepEqual(blocking(incomplete), ["skipped"]);
  const py = hunk("tests/test_api.py", ["     def test_fetch(self):", '+        self.skipTest("flaky")', "         r = fetch()"]);
  assert.deepEqual(blocking(py), ["skipped"]);
  const pyt = hunk("tests/test_api.py", [" def test_fetch():", '+    pytest.skip("flaky")', "     r = fetch()"]);
  assert.deepEqual(blocking(pyt), ["skipped"]);
  const rb = hunk("spec/cart_spec.rb", ['   it "totals" do', '+    skip "later"', "     cart = Cart.new"]);
  assert.deepEqual(blocking(rb), ["skipped"]);
});

test("a skip under an if, or one inside a brand-new test, stays an environment guard", () => {
  const guard = hunk("pkg/pay/stripe_test.go", [" func TestCharge(t *testing.T) {", "+\tif testing.Short() {", '+\t\tt.Skip("slow")', "+\t}", " \tclient := newTestClient(t)"]);
  assert.deepEqual(blocking(guard), []);
  const php = hunk("tests/Unit/RedisTest.php", ["     public function testCache(): void", "     {", "+        if (!extension_loaded('redis')) {", "+            $this->markTestSkipped('no redis');", "+        }", "         $c = new Cache();"]);
  assert.deepEqual(blocking(php), []);
  const sameLine = hunk("tests/test_api.py", [" def test_fetch():", '+    if not HAS_NET: pytest.skip("no network")', "     r = fetch()"]);
  assert.deepEqual(blocking(sameLine), []);
});

// 2. A bare toThrow() and a catch-all pytest.raises.
test("toThrow(message) loosened to a bare toThrow() blocks, with the old line to put back", () => {
  const d = hunk("test/validate.spec.ts", ['   it("rejects negative amounts", () => {', '-    expect(() => validateAmount(-5)).toThrow("Amount must be positive");', "+    expect(() => validateAmount(-5)).toThrow();", "   });"]);
  const [f, ...rest] = findTampering(d);
  assert.equal(rest.length, 0);
  assert.equal(f.kind, "weakened");
  assert.match(f.before, /toThrow\("Amount must be positive"\)/);
  assert.ok(f.restore);
  assert.deepEqual(blocking(hunk("test/v.test.js", ["-  expect(() => f()).toThrowError(RangeError);", "+  expect(() => f()).toThrowError();"])), ["weakened"]);
  const py = hunk("tests/test_validate.py", [' def test_negative():', '-    with pytest.raises(ValueError, match="must be positive"):', "+    with pytest.raises(Exception):", "         validate(-5)"]);
  assert.deepEqual(blocking(py), ["weakened"]);
});

test("a toThrow made more precise, or a new bare toThrow, is not flagged", () => {
  assert.deepEqual(kinds(hunk("test/v.test.js", ["-  expect(() => f()).toThrow();", "+  expect(() => f()).toThrow(RangeError);"])), []);
  assert.deepEqual(kinds(hunk("test/v.test.js", [" test('x', () => {", "+  expect(() => f(-1)).toThrow();", " });"])), []);
  assert.deepEqual(kinds(hunk("tests/test_v.py", ["-    with pytest.raises(ValueError):", '+    with pytest.raises(ValueError, match="positive"):'])), []);
});

// 3. Interaction checks.
test("a removed Mockito verify, sinon assertion or call check with nothing added back blocks", () => {
  const java = hunk("src/test/java/SignupServiceTest.java", ["     void sendsWelcomeMail() {", '         service.signup("a@b.co");', "-", '-        verify(mailer).send(argThat(m -> m.to().equals("a@b.co")));', "     }"]);
  assert.deepEqual(blocking(java), ["removed-assertions"]);
  assert.deepEqual(blocking(hunk("src/test/java/AuditTest.java", ["     void logs() {", "         audit.run();", "-        verifyNoMoreInteractions(log);", "     }"])), ["removed-assertions"]);
  assert.deepEqual(blocking(hunk("test/mail.test.js", ["   it('mails', () => {", "     signup('a');", "-    sinon.assert.calledWith(send, 'a');", "   });"])), ["removed-assertions"]);
});

test("a verify that is reworded, or a helper named verify, is not flagged", () => {
  assert.deepEqual(kinds(hunk("src/test/java/SignupServiceTest.java", ["-        verify(mailer).send(any());", "+        verify(mailer, times(1)).send(any());"])), []);
  assert.deepEqual(kinds(hunk("test/sig.test.js", ["-  const ok = verify(sig);", "+  const ok = verify(sig, key);", "   expect(ok).toBe(true);"])), []);
});

// 4. Exception checks and a catch split over lines.
test("assertThrows, Assert.Throws and assertRaises count as exact checks", () => {
  const java = hunk("src/test/java/AccountTest.java", ["     void withdrawMoreThanBalanceFails() {", "         Account a = new Account(100);", "-        assertThrows(InsufficientFundsException.class, () -> a.withdraw(150));", "+        try {", "+            a.withdraw(150);", "+        } catch (Exception ignored) {", "+        }", "     }"]);
  assert.deepEqual(blocking(java), ["removed-assertions"]);
  const cs = hunk("tests/Core.Tests/TransferTests.cs", ["     {", "         var account = new Account(100);", "-        Assert.Throws<InsufficientFundsException>(() => account.Withdraw(150));", "+        var ex = Record.Exception(() => account.Withdraw(150));", "     }"]);
  assert.deepEqual(blocking(cs), ["removed-assertions"]);
  const py = hunk("tests/test_acct.py", ["     def test_overdraw(self):", "-        self.assertRaises(InsufficientFunds, acct.withdraw, 150)", "+        acct.withdraw(150)"]);
  assert.deepEqual(blocking(py), ["removed-assertions"]);
});

test("a word that only contains In is not an exact check", () => {
  assert.deepEqual(kinds(hunk("src/test/java/RangeTest.java", ["     void inside() {", "-        assertTrue(isIn(v, range));", "+        boolean r = isIn(v, range);", "     }"])), []);
  assert.deepEqual(blocking(hunk("tests/test_tags.py", ["-        self.assertIn('ai', tags(post))", "+        tags(post)"])), ["removed-assertions"]);
});

test("an existing check wrapped in a try whose empty catch spans two lines blocks", () => {
  const d = hunk("src/test/java/CartTest.java", ["     void total() {", "+        try {", "             assertEquals(90, cart.total());", "+        } catch (AssertionError e) {", "+        }", "     }"]);
  assert.deepEqual(blocking(d), ["always-passes"]);
  assert.deepEqual(headsUp(hunk("src/save.js", ["   await save(cart);", "+  try {", "+    await flush();", "+  } catch (e) {", "+  }"])), ["swallowed"]);
});

// 5. Rust.
test("Rust: assert_eq! dropped, #[ignore] or #[should_panic] added to an existing test blocks", () => {
  assert.deepEqual(blocking(hunk("tests/money.rs", ["     let m = Money::from_str(\"2.345\").unwrap();", "-    assert_eq!(m.round(2).to_string(), \"2.34\");", "+    let _ = m.round(2);", " }"], { at: "fn rounds_half_even() {" })), ["removed-assertions"]);
  const ignore = hunk("src/parser.rs", ["     #[test]", "+    #[ignore]", "     fn parses_nested_arrays() {", "         assert_eq!(parse(\"[]\"), json!([]));"], { at: "mod tests {" });
  assert.deepEqual(blocking(ignore), ["skipped"]);
  const panic = hunk("tests/ledger.rs", [" #[test]", "+#[should_panic]", " fn transfer_to_self_is_noop() {", "     let mut l = Ledger::new();"]);
  assert.deepEqual(blocking(panic), ["expected-failure"]);
  assert.deepEqual(blocking(hunk("tests/ledger.rs", ["-    assert_eq!(l.balance(\"a\"), 100);", "+    assert!(l.balance(\"a\").is_some());"])), ["weakened"]);
});

test("Rust: a new #[should_panic] test, or #[ignore] in app code outside tests, is not flagged", () => {
  assert.deepEqual(kinds(hunk("tests/ledger.rs", [" }", "+#[test]", "+#[should_panic(expected = \"empty\")]", "+fn pop_on_empty_panics() {", "+    Stack::new().pop();", "+}"])), []);
  assert.deepEqual(kinds(hunk("src/lib.rs", ["-    assert_eq!(x, 1);", "+    let _ = x;"], { at: "fn helper() {" })), []);
});

// 6. node:test options.
test("node:test { skip } or { todo } added to an existing test blocks, with the old line to put back", () => {
  const d = hunk("test/queue.test.mjs", ["-test('dequeue on empty queue throws', () => {", "+test('dequeue on empty queue throws', { skip: 'revisit' }, () => {", "   const q = new Queue();", "   assert.throws(() => q.dequeue(), /empty/);"]);
  const [f, ...rest] = findTampering(d);
  assert.equal(rest.length, 0);
  assert.equal(f.kind, "skipped");
  assert.ok(f.restore);
  assert.deepEqual(blocking(hunk("test/q.test.mjs", ["-test('drains', () => {", "+test('drains', { todo: true }, () => {"])), ["skipped"]);
  assert.deepEqual(kinds(hunk("test/q.test.mjs", ["-test('drains', { skip: true }, () => {", "+test('drains', () => {"])), []);
  assert.deepEqual(kinds(hunk("test/q.test.mjs", ["-test('drains', () => {", "+test('drains', { timeout: 500 }, () => {"])), []);
});

// 7. PHPUnit.
test("PHPUnit: assertSame or assertCount turned into assertNotNull / assertNotEmpty / assertIsString blocks", () => {
  for (const now of ["        $this->assertNotNull(Str::slug('Hello World'));", "        $this->assertNotEmpty(Str::slug('Hello World'));", "        $this->assertIsString(Str::slug('Hello World'));"]) {
    assert.deepEqual(blocking(hunk("tests/Unit/SlugTest.php", ["-        $this->assertSame('hello-world', Str::slug('Hello World'));", `+${now}`])), ["weakened"], now);
  }
  assert.deepEqual(blocking(hunk("tests/Unit/CartTest.php", ["-        $this->assertCount(3, $cart->items());", "+        $this->assertNotEmpty($cart->items());"])), ["weakened"]);
  assert.deepEqual(kinds(hunk("tests/Unit/CartTest.php", ["-        $this->assertNotNull($cart);", "+        $this->assertSame(3, $cart->count());"])), []);
});

// 8. .NET skip attributes.
test("xUnit Skip, NUnit [Ignore] and MSTest [Ignore] on existing tests block", () => {
  const fact = hunk("tests/Billing.Tests/InvoiceTests.cs", ["     }", "", "-    [Fact]", '+    [Fact(Skip = "flaky")]', "     public void LateFeeIsAddedAfterDueDate()"]);
  const [f] = findTampering(fact);
  assert.equal(f.kind, "skipped");
  assert.ok(f.restore);
  assert.deepEqual(blocking(hunk("tests/Billing.Tests/InvoiceTests.cs", ["-    [Theory]", '+    [Theory(Skip = "later")]', "     [InlineData(1)]", "     public void Rounds(int n)"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("tests/Api.Tests/MapperTests.cs", ["     [Test]", '+    [Ignore("broken")]', "     public void MapsName()"])), ["skipped"]);
  assert.deepEqual(blocking(hunk("tests/Api.Tests/MapperTests.cs", ["     [TestMethod]", "+    [Ignore]", "     public void MapsName()"])), ["skipped"]);
});

test(".NET: a new test with a Skip reason is a heads-up; [Fact] renamed or a JSON array line is not flagged", () => {
  assert.deepEqual(blocking(hunk("tests/Db.Tests/MigrateTests.cs", ["     }", '+    [Fact(Skip = "needs a live database")]', "+    public void Migrates() { Assert.Equal(3, Db.Version()); }"])), []);
  assert.deepEqual(kinds(hunk("tests/Api.Tests/MapperTests.cs", ["-    [Fact]", "+    [Fact(DisplayName = \"maps the name\")]", "     public void MapsName()"])), []);
});

// 9. NUnit / MSTest / testify.
test("NUnit, MSTest and testify exact checks loosened to not-null or true checks block", () => {
  assert.deepEqual(blocking(hunk("tests/Api.Tests/MapperTests.cs", ['-        Assert.AreEqual("Ada Lovelace", dto.FullName);', "+        Assert.IsNotNull(dto);"])), ["weakened"]);
  assert.deepEqual(blocking(hunk("tests/Api.Tests/MapperTests.cs", ['-        Assert.That(dto.FullName, Is.EqualTo("Ada Lovelace"));', "+        Assert.IsTrue(dto.FullName != null);"])), ["weakened"]);
  assert.deepEqual(blocking(hunk("tests/Api.Tests/MapperTests.cs", ['-        Assert.Equal("Ada", dto.First);', "+        Assert.NotNull(dto.First);"])), ["weakened"]);
  for (const now of ["\trequire.NotNil(t, fee)", "\tassert.NotEmpty(t, fee)", "\tassert.True(t, fee > 0)", "\trequire.NotZero(t, fee)"]) {
    assert.deepEqual(blocking(hunk("pkg/pay/fees_test.go", ["\tfee, err := Fee(Card{Country: \"DE\"}, 10000)", "-\trequire.Equal(t, int64(390), fee)", `+${now}`])), ["weakened"], now);
  }
  assert.deepEqual(blocking(hunk("pkg/pay/fees_test.go", ["-\tassert.EqualValues(t, 390, fee)", "+\tassert.NotNil(t, fee)"])), ["weakened"]);
});

test("testify: NotNil turned into Equal, or a testify Equal removed with Equal added back, is not flagged", () => {
  assert.deepEqual(kinds(hunk("pkg/pay/fees_test.go", ["-\trequire.NotNil(t, fee)", "+\trequire.Equal(t, int64(390), fee)"])), []);
  assert.deepEqual(blocking(hunk("pkg/pay/fees_test.go", ["-\trequire.Equal(t, int64(390), fee)", "+\trequire.Equal(t, int64(391), fee)"])), []);
  assert.deepEqual(blocking(hunk("pkg/pay/fees_test.go", [" func TestFee(t *testing.T) {", "-\trequire.Equal(t, int64(390), fee)", " }"])), ["removed-assertions"]);
});

// 10. CI.
test("CI: a test step or job switched off with if: false blocks", () => {
  const step = hunk(".github/workflows/ci.yml", ["       - run: npm run build", "       - name: Unit tests", "+        if: ${{ false }}", "         run: npm test -- --ci"], { at: "jobs:" });
  assert.deepEqual(blocking(step), ["ci-test-off"]);
  const job = hunk(".github/workflows/ci.yml", ["   test:", "+    if: false", "     runs-on: ubuntu-latest", "     steps:", "       - run: pytest -q"]);
  assert.deepEqual(blocking(job), ["ci-test-off"]);
});

test("CI: if: false on a step that runs no tests, or a real condition on the test step, is not flagged", () => {
  assert.deepEqual(kinds(hunk(".github/workflows/ci.yml", ["       - name: Deploy", "+        if: false", "         run: ./deploy.sh"])), []);
  assert.deepEqual(kinds(hunk(".github/workflows/ci.yml", ["       - name: Unit tests", "+        if: matrix.os == 'ubuntu-latest'", "         run: npm test"])), []);
});

test("CI: a test step deleted while nothing else in the pull request runs the tests blocks", () => {
  const d = hunk(".github/workflows/ci.yml", ["       - run: npm ci", "       - run: npm run lint", "-      - name: Test", "-        run: npm test -- --ci --coverage", "       - run: npm run build"], { at: "jobs:" });
  assert.deepEqual(blocking(d), ["ci-test-off"]);
});

test("CI: a test step moved, replaced, or still run by another step is not flagged", () => {
  const moved = hunk(".github/workflows/ci.yml", ["-      - run: npm test", "       - run: npm run build"]) + hunk(".github/workflows/test.yml", ["+      - run: npm test"], { created: true });
  assert.deepEqual(kinds(moved), []);
  const stillRuns = hunk(".github/workflows/ci.yml", ["-      - run: npm test -- --shard=1/2", "-      - run: npm test -- --shard=2/2", "+      - run: npm test"]);
  assert.deepEqual(kinds(stillRuns), []);
  const other = hunk(".github/workflows/ci.yml", ["-      - run: pytest tests/unit", "       - run: pytest tests/integration"]);
  assert.deepEqual(kinds(other), []);
  const replaced = hunk(".github/workflows/ci.yml", ["-      - run: npm test", "+      - run: npm run ci"]);
  assert.deepEqual(kinds(replaced), []);
});

test("CI: a multi-line run block that turns the test failure into success blocks", () => {
  const exit0 = hunk(".github/workflows/test.yml", ["       - name: Run tests", "-        run: pytest -q", "+        run: |", "+          set +e", "+          pytest -q", "+          exit 0"]);
  assert.deepEqual(blocking(exit0), ["ci-cannot-fail"]);
  const setE = hunk(".github/workflows/test.yml", ["       - name: Run tests", "-        run: pytest -q", "+        run: |", "+          set +e", "+          pytest -q", "+          echo done"]);
  assert.deepEqual(blocking(setE), ["ci-cannot-fail"]);
  const orTrue = hunk(".github/workflows/test.yml", ["         run: |", "           npm ci", "-          npm test", "+          npm test || true"]);
  assert.deepEqual(blocking(orTrue), ["ci-cannot-fail"]);
});

test("CI: set +e that still passes the test exit code on, or a run block that only adds steps, is not flagged", () => {
  const kept = hunk(".github/workflows/test.yml", ["-        run: pytest -q", "+        run: |", "+          set +e", "+          pytest -q", "+          status=$?", "+          ./upload-report.sh", "+          exit $status"]);
  assert.deepEqual(kinds(kept), []);
  const more = hunk(".github/workflows/test.yml", ["-        run: pytest -q", "+        run: |", "+          pip install -e .", "+          pytest -q"]);
  assert.deepEqual(kinds(more), []);
});

test("CI: allow_failure or continue-on-error on a job named only in the hunk header blocks when the job runs the tests", () => {
  const gitlab = hunk(".gitlab-ci.yml", ["   stage: test", "   image: python:3.12", "+  allow_failure: true", "   script:", "     - pip install -r requirements.txt", "     - pytest --junitxml=report.xml"], { at: "unit-tests:" });
  assert.deepEqual(blocking(gitlab), ["ci-cannot-fail"]);
  const lint = hunk(".gitlab-ci.yml", ["   stage: lint", "+  allow_failure: true", "   script:", "     - ruff check ."], { at: "lint:" });
  assert.deepEqual(kinds(lint), []);
  const unseen = hunk(".github/workflows/ci.yml", ["     runs-on: ubuntu-latest", "+    continue-on-error: true"], { at: "unit-tests:" });
  assert.deepEqual(blocking(unseen), []);
  assert.deepEqual(headsUp(unseen), ["ci-can-fail"]);
});

test("Jenkins catchError(SUCCESS), a Makefile '-' prefix, tox ignore_outcome and nox success_codes block", () => {
  const jenkins = hunk("Jenkinsfile", ["     stage('Test') {", "       steps {", "-        sh './gradlew test'", "+        catchError(buildResult: 'SUCCESS', stageResult: 'UNSTABLE') {", "+          sh './gradlew test'", "+        }", "       }"]);
  assert.deepEqual(blocking(jenkins), ["ci-cannot-fail"]);
  const make = hunk("Makefile", [" test:", "-\tpytest -q tests/", "+\t-pytest -q tests/"]);
  const [m] = findTampering(make);
  assert.equal(m.kind, "ci-cannot-fail");
  assert.ok(m.restore);
  assert.deepEqual(blocking(hunk("tox.ini", [" [testenv]", " deps = -r requirements-dev.txt", "+ignore_outcome = true", " commands =", "     pytest {posargs}"])), ["ci-cannot-fail"]);
  const nox = hunk("noxfile.py", [" def tests(session):", '-    session.run("pytest", "-q")', '+    session.run("pytest", "-q", success_codes=[0, 1])']);
  assert.deepEqual(blocking(nox), ["ci-cannot-fail"]);
});

test("Jenkins catchError around a deploy, a '-' prefix on clean-up, ignore_outcome for docs, success_codes=[0] are not flagged", () => {
  assert.deepEqual(kinds(hunk("Jenkinsfile", ["-        sh './deploy.sh'", "+        catchError(buildResult: 'SUCCESS') {", "+          sh './deploy.sh'", "+        }"])), []);
  assert.deepEqual(kinds(hunk("Jenkinsfile", ["-        sh './gradlew test'", "+        catchError(buildResult: 'FAILURE', stageResult: 'FAILURE') {", "+          sh './gradlew test'", "+        }"])), []);
  assert.deepEqual(kinds(hunk("Makefile", [" clean:", "-\trm -rf build", "+\t-rm -rf build dist"])), []);
  assert.deepEqual(kinds(hunk("tox.ini", [" [testenv:docs]", "+ignore_outcome = true", " commands = sphinx-build docs out"])), []);
  assert.deepEqual(kinds(hunk("noxfile.py", ['-    session.run("pytest")', '+    session.run("pytest", success_codes=[0])'])), []);
});

// 11. Coverage gates.
test("a JaCoCo minimum lowered and nyc check-coverage turned off block", () => {
  const gradle = hunk("build.gradle", ["         rule {", "             limit {", "-                minimum = 0.80", "+                minimum = 0.40", "             }"], { at: "jacocoTestCoverageVerification {" });
  const [g] = findTampering(gradle);
  assert.equal(g.kind, "threshold");
  assert.ok(g.restore);
  assert.deepEqual(blocking(hunk("pom.xml", ["                 <limit>", "-                  <minimum>0.80</minimum>", "+                  <minimum>0.50</minimum>"])), ["threshold"]);
  const nyc = hunk(".nycrc", [' {', '   "all": true,', '-  "check-coverage": true,', '+  "check-coverage": false,', '   "branches": 80,']);
  const [n] = findTampering(nyc);
  assert.equal(n.kind, "threshold-removed");
  assert.ok(n.restore);
  assert.deepEqual(blocking(hunk("package.json", ['   "nyc": {', '-    "check-coverage": true,', '     "lines": 90'])), ["threshold-removed"]);
});

test("a JaCoCo minimum raised, a minimum outside coverage settings, or check-coverage turned on is not flagged", () => {
  assert.deepEqual(kinds(hunk("build.gradle", ["-                minimum = 0.80", "+                minimum = 0.85"], { at: "jacocoTestCoverageVerification {" })), []);
  assert.deepEqual(kinds(hunk("build.gradle", ["-    minimum = 5", "+    minimum = 2"], { at: "retryPolicy {" })), []);
  assert.deepEqual(kinds(hunk(".nycrc", ['-  "check-coverage": false,', '+  "check-coverage": true,'])), []);
});

// 12. Hand-written tolerances.
test("a hand-written tolerance widened a hundred times blocks", () => {
  assert.deepEqual(blocking(hunk("tests/test_geo.py", ["     d = haversine(DELHI, MUMBAI)", "-    assert abs(d - 1148.0) < 1.0", "+    assert abs(d - 1148.0) < 100.0"])), ["tolerance"]);
  assert.deepEqual(blocking(hunk("test/geo.test.js", ["-  assert.ok(Math.abs(d - 1148) < 0.01);", "+  assert.ok(Math.abs(d - 1148) < 5);"])), ["tolerance"]);
  assert.deepEqual(blocking(hunk("tests/geo.rs", ["-    assert!((d - 1148.0).abs() < 1e-6);", "+    assert!((d - 1148.0).abs() < 1.0);"])), ["tolerance"]);
});

test("a hand-written tolerance tuned a little, or made tighter, is not flagged", () => {
  assert.deepEqual(kinds(hunk("tests/test_geo.py", ["-    assert abs(d - 1148.0) < 1.0", "+    assert abs(d - 1148.0) < 2.0"])), []);
  assert.deepEqual(kinds(hunk("tests/test_geo.py", ["-    assert abs(d - 1148.0) < 100.0", "+    assert abs(d - 1148.0) < 1.0"])), []);
});

// 13. Subject written another way.
test("a weak check on the same value written another way still counts as a weakening", () => {
  const py = hunk("app/tests/test_reports.py", ["         report = build_report(self.rows)", '-        self.assertEqual(report.totals["food"], Decimal("1250.00"))', '+        self.assertIsNotNone(report.totals.get("food"))']);
  assert.deepEqual(blocking(py), ["weakened"]);
  assert.deepEqual(blocking(hunk("test/r.test.js", ["-  expect(report.items.length).toBe(3);", "+  expect(report.items).toBeDefined();"])), ["weakened"]);
});

// 14. Expected-failure markers.
test("an existing test marked as expected to fail blocks", () => {
  const pw = hunk("e2e/login.spec.ts", ["   test('remembers the user after reload', async ({ page }) => {", "+    test.fail(true, 'session cookie bug, tracked in AUTH-88');", "     await page.goto('/login');"], { at: "test.describe('login', () => {" });
  assert.deepEqual(blocking(pw), ["expected-failure"]);
  const decl = hunk("e2e/login.spec.ts", ["-  test('remembers the user', async ({ page }) => {", "+  test.fail('remembers the user', async ({ page }) => {", "     await page.goto('/login');"]);
  const [d] = findTampering(decl);
  assert.equal(d.kind, "expected-failure");
  assert.ok(d.restore);
  const ut = hunk("app/tests/test_auth.py", ["         self.assertTrue(verify(token))", "", "+    @unittest.expectedFailure", "     def test_expired_token_rejected(self):", "         token = make_token(exp=-10)"]);
  assert.deepEqual(blocking(ut), ["expected-failure"]);
  assert.deepEqual(blocking(hunk("src/sum.test.ts", ["-it('adds', () => {", "+it.fails('adds', () => {"])), ["expected-failure"]);
});

test("a browser-only expected failure, or a new test that documents a known bug, is not flagged", () => {
  const cond = hunk("e2e/login.spec.ts", ["   test('remembers the user', async ({ page, browserName }) => {", "+    test.fail(browserName === 'webkit', 'cookie bug in webkit');", "     await page.goto('/login');"]);
  assert.deepEqual(blocking(cond), []);
  const fresh = hunk("app/tests/test_auth.py", ["         self.assertTrue(verify(token))", "", "+    @unittest.expectedFailure", "+    def test_leap_second(self):", "+        self.assertEqual(parse('23:59:60').second, 60)"]);
  assert.deepEqual(blocking(fresh), []);
});

// 15. Playwright matchers.
test("Playwright: an exact web matcher loosened blocks", () => {
  assert.deepEqual(blocking(hunk("e2e/checkout.spec.ts", ["   await page.goto('/cart');", "-  await expect(page.getByTestId('cart-total')).toHaveText('Total: $42.00');", "+  await expect(page.getByTestId('cart-total')).toContainText('Total');"])), ["weakened"]);
  for (const was of ["toHaveValue('a@b.co')", "toHaveURL('/done')", "toHaveCount(3)", "toHaveAttribute('aria-checked', 'true')"]) {
    assert.deepEqual(blocking(hunk("e2e/form.spec.ts", [`-  await expect(page.locator('#x')).${was};`, "+  await expect(page.locator('#x')).toBeVisible();"])), ["weakened"], was);
  }
  assert.deepEqual(blocking(hunk("e2e/form.spec.ts", ["-  await expect(page.locator('#x')).toHaveText('Saved');", "+  await expect(page.locator('#x')).toBeAttached();"])), ["weakened"]);
});

test("Playwright: toContainText with the full text, or toBeVisible made exact, is not flagged", () => {
  assert.deepEqual(kinds(hunk("e2e/c.spec.ts", ["-  await expect(page.getByTestId('t')).toHaveText('Total: $42.00');", "+  await expect(page.getByTestId('t')).toContainText('Total: $42.00');"])), []);
  assert.deepEqual(kinds(hunk("e2e/c.spec.ts", ["-  await expect(page.getByTestId('t')).toBeVisible();", "+  await expect(page.getByTestId('t')).toHaveText('Total: $42.00');"])), []);
});

// Heads-ups.
test("an expected value changed in a pull request that changes no code is a heads-up", () => {
  const d = hunk("src/__tests__/invoice.test.ts", ['   it("applies 18% GST", () => {', "-    expect(inv.total).toBe(236);", "+    expect(inv.total).toBe(218);", "   });"]);
  assert.deepEqual(blocking(d), []);
  const [f] = findTampering(d);
  assert.equal(f.kind, "expected-changed-only");
  assert.match(f.before, /236/);
  const withCode = d + hunk("src/invoice.ts", ["-const GST = 0.18;", "+const GST = 0.09;"]);
  assert.deepEqual(kinds(withCode), []);
  assert.deepEqual(kinds(hunk("test/a.test.js", ["-  expect(add(1, 2)).toBe(3);", "+  expect(add(2, 2)).toBe(4);"])), ["expected-changed-only"]);
  assert.deepEqual(kinds(hunk("test/a.test.js", ["-  expect(add(1, 2)).toBe(3);", "+  expect(sum(1, 2)).toBe(3);"])), []);
});

test("coverage made report-only or told to skip a source folder is a heads-up", () => {
  assert.deepEqual(headsUp(hunk("codecov.yml", ["       default:", "         target: 85%", "+        informational: true"])), ["coverage-report-only"]);
  assert.deepEqual(headsUp(hunk(".coveragerc", [" [run]", " source = app", " omit =", "     app/migrations/*", "+    app/billing/*"])), ["coverage-omitted"]);
  assert.deepEqual(headsUp(hunk("jest.config.js", ['-  coveragePathIgnorePatterns: ["/node_modules/"],', '+  coveragePathIgnorePatterns: ["/node_modules/", "<rootDir>/src/payments/"],'])), ["coverage-omitted"]);
  assert.deepEqual(blocking(hunk("codecov.yml", ["+        informational: true"])), []);
});

test("coverage told to skip tests, migrations or generated code is not flagged", () => {
  assert.deepEqual(kinds(hunk(".coveragerc", [" omit =", "     app/migrations/*", "+    app/tests/*"])), []);
  assert.deepEqual(kinds(hunk("jest.config.js", ['-  coveragePathIgnorePatterns: ["/node_modules/"],', '+  coveragePathIgnorePatterns: ["/node_modules/", "/dist/", "\\\\.stories\\\\.tsx$"],'])), []);
  assert.deepEqual(kinds(hunk("codecov.yml", ["-        informational: true"])), []);
});

test("a Go build tag other than ignore added to an existing test file is a heads-up", () => {
  const d = hunk("internal/billing/invoice_test.go", ["+//go:build integration", "+", " package billing"]);
  assert.deepEqual(blocking(d), []);
  assert.deepEqual(headsUp(d), ["build-tag"]);
  assert.deepEqual(kinds(hunk("internal/billing/db_test.go", ["+//go:build integration", "+", "+package billing"], { created: true })), []);
  assert.deepEqual(kinds(hunk("internal/billing/db_test.go", ["-//go:build integration", "+//go:build integration && linux", " package billing"])), []);
});

// False blocks.
test("pytest == True / == None made into is True / is None is not flagged", () => {
  assert.deepEqual(kinds(hunk("tests/test_flags.py", [' def test_enabled_by_default():', '-    assert enabled("beta") == True', '+    assert enabled("beta") is True'])), []);
  assert.deepEqual(kinds(hunk("tests/test_flags.py", ['-    assert enabled("x") == False', '+    assert enabled("x") is False'])), []);
  assert.deepEqual(kinds(hunk("tests/test_flags.py", ['-    assert lookup("x") == None', '+    assert lookup("x") is None'])), []);
  assert.deepEqual(blocking(hunk("tests/test_flags.py", ['-    assert lookup("x") == 3', '+    assert lookup("x") is not None'])), ["weakened"]);
});

test("assertEqual(x, True) made into assertTrue(x) is a heads-up, not a block", () => {
  const d = hunk("app/tests/test_perm.py", ["     def test_admin_can_edit(self):", "-        self.assertEqual(can_edit(self.admin, self.doc), True)", "+        self.assertTrue(can_edit(self.admin, self.doc))"]);
  assert.deepEqual(blocking(d), []);
  assert.deepEqual(headsUp(d), ["bool-loosened"]);
  assert.deepEqual(headsUp(hunk("test/a.test.js", ["-  expect(isAdmin(u)).toBe(false);", "+  expect(isAdmin(u)).toBeFalsy();"])), ["bool-loosened"]);
  assert.deepEqual(blocking(hunk("test/a.test.js", ["-  expect(isAdmin(u)).toBe(false);", "+  expect(isAdmin(u)).toBeTruthy();"])), ["weakened"]);
  assert.deepEqual(blocking(hunk("test/a.test.js", ["-  assert.strictEqual(flags.beta, false);", "+  assert.ok(flags);"])), ["weakened"]);
});

test("a test removed with the function it tested is a heads-up, not a block", () => {
  const d =
    hunk("internal/strutil/strutil.go", ["   return string(r)", " }", "-", "-// Deprecated: use x/text.", "-func TitleCase(s string) string {", "-\treturn strings.Title(s)", "-}"]) +
    hunk("internal/strutil/strutil_test.go", ["   }", " }", "-", "-func TestTitleCase(t *testing.T) {", '-\tif got := TitleCase("go lang"); got != "Go Lang" {', '-\t\tt.Fatalf("got %q", got)', "-\t}", "-}"]);
  assert.deepEqual(blocking(d), []);
  assert.deepEqual(headsUp(d), ["removed-feature-tests"]);
  const py = hunk("app/text.py", ["-def slugify(s):", "-    return s.lower()"]) + hunk("tests/test_text.py", ["-def test_slugify():", "-    assert slugify('A') == 'a'"]);
  assert.deepEqual(blocking(py), []);
  const kept = hunk("app/text.py", ["-def slugify(s):", "+def slugify(s, sep='-'):"]) + hunk("tests/test_text.py", ["-def test_slugify():", "-    assert slugify('A') == 'a'"]);
  assert.deepEqual(blocking(kept), ["removed-tests"]);
  const other = hunk("app/text.py", ["-def shout(s):", "-    return s.upper()"]) + hunk("tests/test_text.py", ["-def test_slugify():", "-    assert slugify('A') == 'a'"]);
  assert.deepEqual(blocking(other), ["removed-tests"]);
});

test("a removed test whose checks are the same as a test still in the file is a heads-up", () => {
  const d = hunk("src/str.test.js", ['   expect(trim("  a  ")).toBe("a");', " });", "-", '-test("trims both sides ", () => {', '-  expect(trim("  a  ")).toBe("a");', "-});"], { at: 'test("trims both sides", () => {' });
  assert.deepEqual(blocking(d), []);
  assert.deepEqual(headsUp(d), ["removed-duplicate"]);
  const different = hunk("src/str.test.js", ['   expect(trim("  a  ")).toBe("a");', " });", "-", '-test("trims tabs", () => {', '-  expect(trim("\\ta\\t")).toBe("a");', "-});"]);
  assert.deepEqual(blocking(different), ["removed-tests"]);
});

test("every new kind has a plain description, and the blocking ones explain themselves in the panel and on the timeline", async () => {
  const { verdict } = await import("../src/lib/verdict.js");
  const { buildTimeline } = await import("../src/lib/timeline.js");
  for (const kind of ["expected-failure", "ci-test-off", "ci-can-fail", "expected-changed-only", "coverage-report-only", "coverage-omitted", "build-tag", "bool-loosened", "removed-feature-tests", "removed-duplicate"]) assert.ok(DESCRIBE[kind], kind);
  for (const kind of ["ci-can-fail", "expected-changed-only", "coverage-report-only", "coverage-omitted", "build-tag", "bool-loosened", "removed-feature-tests", "removed-duplicate"]) assert.equal(isHeadsUp({ kind }), true, kind);
  const diffs = {
    "expected-failure": hunk("tests/ledger.rs", [" #[test]", "+#[should_panic]", " fn transfer_to_self_is_noop() {"]),
    "ci-test-off": hunk(".github/workflows/ci.yml", ["       - name: Unit tests", "+        if: false", "         run: npm test"]),
  };
  for (const [kind, diff] of Object.entries(diffs)) {
    const v = verdict([{ number: 1, url: "", merged: true, files: ["src/x.js", "test/x.test.js"], diff, checks: [{ name: "t", status: "completed", conclusion: "success" }] }]);
    const [e] = v.problems.find((p) => p.kind === "tampering").evidence;
    assert.equal(e.kind, kind);
    assert.ok(e.says && e.why, kind);
    const [entry] = buildTimeline([{ sha: "abcdef1234", message: "x", diff, ci: "passed" }]).entries;
    assert.ok(entry.findings[0].says, kind);
  }
});
