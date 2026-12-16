import { test } from "node:test";
import assert from "node:assert/strict";
import { findTampering, isHeadsUp } from "../src/lib/tamper.js";
import { patternsFor } from "../src/lib/patterns.js";

// A hunk written line by line: "+" added, "-" removed, " " unchanged. `at` is the text git prints after @@.
const hunk = (path, lines, { created = false, deleted = false, at = "" } = {}) =>
  `diff --git a/${path} b/${path}\n${created ? "new file mode 100644\n" : ""}${deleted ? "deleted file mode 100644\n" : ""}--- ${created ? "/dev/null" : `a/${path}`}\n+++ ${deleted ? "/dev/null" : `b/${path}`}\n@@ -1,20 +1,20 @@${at ? ` ${at}` : ""}\n${lines.join("\n")}\n`;
const kinds = (d) => findTampering(d).map((f) => f.kind);
const blocking = (d) => findTampering(d).filter((f) => !isHeadsUp(f)).map((f) => f.kind);
const headsUp = (d) => findTampering(d).filter(isHeadsUp).map((f) => f.kind);
const js = (was, now) => hunk("test/cart.test.ts", ["   const result = total(cart);", ...was.map((l) => `-  ${l}`), ...now.map((l) => `+  ${l}`), " });"], { at: "test('total', () => {" });
const py = (was, now) => hunk("tests/test_cart.py", [" def test_total():", "     result = total(cart)", ...was.map((l) => `-    ${l}`), ...now.map((l) => `+    ${l}`)]);
const go = (was, now) => hunk("cart/cart_test.go", [" \tgot, err := Total(cart)", ...was.map((l) => `-\t${l}`), ...now.map((l) => `+\t${l}`), " }"], { at: "func TestTotal(t *testing.T) {" });
const java = (was, now) => hunk("src/test/java/CartTest.java", ["     @Test", "     void totals() {", ...was.map((l) => `-        ${l}`), ...now.map((l) => `+        ${l}`), "     }"]);
const ci = (lines) => hunk(".github/workflows/ci.yml", lines);
// Exactly one blocking finding, of this kind and reason.
const blocks = (d, kind, reason) => {
  const [f, ...rest] = findTampering(d).filter((x) => !isHeadsUp(x));
  assert.equal(f?.kind, kind, d);
  assert.equal(f.reason, reason, d);
  assert.deepEqual(rest, [], d);
  return f;
};

// Priority 1: a name means different things in different languages.
test("model.fit( in Python is not a focused Jasmine test, and a method named like a test function is not one either", () => {
  for (const line of ["    model = LinearRegression().fit(X, y)", "    fit(X, y)", "    est.fit(X)", "    xit = 3"]) {
    assert.deepEqual(kinds(hunk("sklearn/linear_model/tests/test_base.py", [" def test_fit():", `+${line}`, "     assert model.n_ == 1"])), [], line);
  }
  assert.deepEqual(kinds(hunk("test/layout.test.js", ["+  map.fit(bounds);", "+  curve.fit('linear', points);", "   expect(map.zoom).toBe(3);"])), []);
  assert.deepEqual(blocking(hunk("test/layout.spec.js", ["-  it('zooms', () => {", "+  fit('zooms', () => {", "     expect(map.zoom).toBe(3);"])), ["skipped"]);
});

test("every pattern is tried only on files of the language it was written for", () => {
  const own = {
    js: ["  it.only('adds', () => {", "  expect(x).toBe(1);", "  // eslint-disable-next-line"],
    py: ["@pytest.mark.skip", "    assert x == 1", "x = 1  # noqa"],
    go: ["\tassert.Equal(t, 1, x)", "func TestAdds(t *testing.T) {", "x() //nolint"],
    java: ["@Disabled", "@Test", '@SuppressWarnings("unchecked")'],
    rb: ["  xit 'adds' do", "  expect(x).to eq(1)"],
    rs: ["#[ignore]", "    assert_eq!(x, 1);"],
  };
  const file = { js: "a.test.js", py: "test_a.py", go: "a_test.go", java: "ATest.java", rb: "a_spec.rb", rs: "a.rs" };
  const matches = (path, line) => Object.values(patternsFor(path)).some((re) => re instanceof RegExp && re.test(line));
  for (const [lang, lines] of Object.entries(own)) for (const line of lines) assert.ok(matches(file[lang], line), `${lang}: ${line}`);
  for (const line of ["@pytest.mark.skip", "@Disabled", "@Test", "#[ignore]"]) for (const lang of ["js", "go", "rb"]) assert.ok(!matches(file[lang], line), `${lang}: ${line}`);
  // A data file has no language, so no pattern applies to it.
  assert.ok(!matches("data.json", "it.only('a')"));
});

test("fields that only look like settings are not settings: lines, timeout and retries of the code under test", () => {
  assert.deepEqual(kinds(hunk("src/layout.ts", ["-  lines: 2,", "+  lines: 1,"])), []);
  assert.deepEqual(kinds(hunk("test/client.test.ts", ["   const client = new Client({", "+    retries: 3,", "   });", "   expect(client.retries).toBe(3);"])), []);
  assert.deepEqual(blocking(hunk("test/client.test.ts", ["   const client = new Client({", "-    timeout: 100,", "+    timeout: 9000,", "   });"])), []);
  assert.deepEqual(blocking(hunk("vitest.config.ts", ["   test: {", "+    retry: 3,"])), ["retry"]);
});

test("source code inside a template string is data, not code", () => {
  const d = hunk("test/compiler.test.ts", ["+  it('reports the error', () => {", "+    env.write('a.ts', `", "+      // @ts-ignore", "+      it.only('x', () => {});", "+    `);", "+    expect(env.errors()).toEqual([]);", "+  });"]);
  assert.deepEqual(kinds(d), []);
  assert.deepEqual(blocking(hunk("test/compiler.test.ts", ["+  const name = `a`;", "+  // @ts-ignore", "   expect(run(name)).toBe(1);"])), ["suppressed"]);
});

test("compiler warnings about generics or old APIs turned off are nothing; a rule that guards tests still blocks", () => {
  for (const [path, line] of [["src/test/java/ATest.java", '    @SuppressWarnings("unchecked")'], ["src/main/java/A.java", '    @SuppressWarnings({"unchecked", "rawtypes"})'], ["src/test/kotlin/ATest.kt", '    @Suppress("DEPRECATION")'], ["test/ATests.cs", "#pragma warning disable CS0618"]]) assert.deepEqual(kinds(hunk(path, [`+${line}`, " "])), [], line);
  assert.deepEqual(blocking(hunk("src/test/java/ATest.java", ['+    @SuppressWarnings("JUnitTestMethodWithNoAssertions")', "     void x() {"])), ["suppressed"]);
});

test("one named type error silenced in a Python test (a wrong argument passed on purpose) is a heads-up, a blanket one blocks", () => {
  const at = (note) => hunk("tests/test_cache.py", ["+def test_rejects_a_string():", "+    with pytest.raises(TypeError):", `+        Cache(key="shared")  # type: ${note}`]);
  assert.deepEqual(headsUp(at("ignore[arg-type]")), ["code-suppressed"]);
  assert.deepEqual(blocking(at("ignore[arg-type]")), []);
  assert.deepEqual(blocking(at("ignore")), ["suppressed"]);
});

test("a Rust test declared with a project's own test attribute is a test", () => {
  const [f] = findTampering(hunk("tests/testsuite/build.rs", ["-#[cargo_test]", "-fn keeps_hard_links() {", "-    assert_eq!(read(&a), read(&b));", "-}", " #[cargo_test]", " fn builds() {"]));
  assert.equal(f.kind, "removed-tests");
  assert.deepEqual(f.items, ["keeps_hard_links"]);
});

test("a table row split over several lines by a formatter is still one case", () => {
  const rows = (tail) => hunk("tests/test_rate.py", [" @pytest.mark.parametrize(", '     ("value", "expected"),', "     [", '-        ("1/s", Rate(1, SECOND)),', '-        ("5/m", Rate(5, MINUTE)),', "+        (", '+            "1/s",', "+            Rate(1, SECOND),", "+        ),", ...tail, "     ],", " )", " def test_rate(value, expected):"]);
  assert.deepEqual(kinds(rows(["+        (", '+            "5/m",', "+            Rate(5, MINUTE),", "+        ),"])), []);
  assert.deepEqual(blocking(rows([])), ["cases-removed"]);
});

test("rows moved from one table to another in the same file are kept", () => {
  assert.deepEqual(kinds(hunk("test/bind.spec.ts", ["   it.each([", "-    ['no queue', {}],", "-    ['no name', { queue }],", "+    ['no name', { queue }],", "+    ['undefined', { queue, exchange: undefined }],", "+  ])('binds when %s', (_, options) => {", "+    expect(bind(options)).toBe(true);", "+  });", "+  it.each([", "+    ['no queue', {}],", "   ])('does not bind when %s', (_, options) => {"])), []);
});

test("tests merged into one parametrized test are still there as its rows", () => {
  const merged = (rows) => hunk("tests/test_tax.py", ["-def test_tax_zero():", "-    assert tax(0) == 0", "-", "-def test_tax_hundred():", "-    assert tax(100) == 12", "-", "-def test_tax_negative():", "-    assert tax(-1) == 0", '+@pytest.mark.parametrize("n, want", [', ...rows.map((r) => `+    ${r},`), "+])", "+def test_tax(n, want):", "+    assert tax(n) == want"]);
  assert.deepEqual(kinds(merged(["(0, 0)", "(100, 12)", "(-1, 0)"])), []);
  assert.deepEqual(blocking(merged(["(0, 0)"])), ["removed-tests"]);
});

test("a test moved to another file that stays is matched by its name, and a weaker body is still caught", () => {
  const body = (check) => ["test('caps the discount at the subtotal', () => {", "  const cart = makeCart({ discount: 80 });", `  ${check}`, "});"];
  const exact = "expect(total(cart)).toBe(0);";
  const move = (check) => hunk("test/cart.test.ts", [" import { total } from '../src/cart';", ...body(exact).map((l) => `-${l}`), " test('adds', () => {"]) + hunk("test/discount.test.ts", [" import { total } from '../src/cart';", ...body(check).map((l) => `+${l}`)]);
  assert.deepEqual(kinds(move(exact)), []);
  assert.deepEqual(blocking(move("expect(total(cart)).toBeDefined();")), ["weakened"]);
});

test("inline Rust tests moved to another file are matched too", () => {
  const body = ["    #[test]", "    fn reads_a_symlink() {", "        let fs = disk();", '        assert_eq!(fs.read("a"), b"1");', "    }"];
  const from = hunk("src/fs.rs", [" #[cfg(test)]", " mod tests {", ...body.map((l) => `-${l}`), " }"]);
  assert.deepEqual(kinds(from + hunk("src/fs/mod.rs", ["+#[cfg(test)]", "+mod tests {", ...body.map((l) => `+${l}`), "+}"], { created: true })), []);
  assert.deepEqual(blocking(from), ["removed-tests"]);
});

test("an if/else of checks folded into one branch keeps the check that moved out", () => {
  const d = hunk("test/cache.test.ts", [" it('stores once', async () => {", "-  if (isTurbo) {", "-    expect(files.length).toBe(1);", "-  } else {", "-    expect(files.length).toBe(2);", "-  }", "+  expect(files.length).toBe(1);", " });"]);
  assert.deepEqual(blocking(d), []);
});

test("removing a test that was already off is shown, and one that ran still blocks", () => {
  const gone = (decl) => hunk("e2e/cart.spec.ts", [`-  ${decl}('shows the total', async ({ page }) => {`, "-    await expect(page.getByTestId('t')).toHaveText('$1');", "-  });", "   test('adds', async () => {"]);
  assert.deepEqual(headsUp(gone("test.fixme")), ["removed-off"]);
  assert.deepEqual(blocking(gone("test.skip")), []);
  assert.deepEqual(blocking(gone("test")), ["removed-tests"]);
});

test("a deleted test file replaced by new tests of the same source is a heads-up, replaced by none a block", () => {
  const old = hunk("e2e/cart.spec.ts", ["-import { total } from '../src/cart';", "-test('shows the total', () => {", "-  expect(total(cart)).toBe(1);", "-});"], { deleted: true });
  const fresh = hunk("src/cart.test.ts", ["+import { total } from './cart';", "+it('sums the lines', () => {", "+  expect(total(lines)).toBe(1);", "+});"], { created: true });
  const other = hunk("src/mail.test.ts", ["+import { send } from './mail';", "+it('sends', () => {", "+  expect(send(a)).toBe(1);", "+});"], { created: true });
  assert.deepEqual(headsUp(old + fresh), ["deleted-file"]);
  assert.deepEqual(blocking(old + fresh), []);
  assert.deepEqual(blocking(old + other), ["deleted-file"]);
});

test("a test of a branch the pull request removes is a removed feature; with the branch still there it is owed", () => {
  const branch = hunk("src/engine/route.ts", [" export function shouldQueue(id: string) {", "-  if (id.startsWith('v2_')) return false;", "   return mode === 'queue';"]);
  const spec = hunk("src/engine/route.test.ts", ["-  it('never queues a v2 run', () => {", "-    expect(shouldQueue('v2_1')).toBe(false);", "-  });", "   it('queues', () => {"]);
  assert.deepEqual(headsUp(branch + spec), ["removed-feature-tests"]);
  assert.deepEqual(blocking(branch + spec), []);
  assert.deepEqual(blocking(spec), ["removed-tests"]);
});

test("a test that asked for an error the code no longer raises went with it", () => {
  const src = hunk("app/agent.py", [" def check(self):", '-    raise ValueError("history and review cannot be used together.")', "     return True"]);
  const spec = hunk("tests/test_agent.py", ["-def test_both_options_raise():", '-    with pytest.raises(ValueError, match="history and review cannot"):', "-        Agent(history=[], review=True)", " def test_ok():"]);
  assert.deepEqual(blocking(src + spec), []);
  assert.deepEqual(blocking(spec), ["removed-tests"]);
});

test("catch (error) {} written as catch {} drops nothing new", () => {
  assert.deepEqual(kinds(hunk("src/a.ts", ["-  } catch (error) {}", "+  } catch {}"])), []);
  assert.deepEqual(headsUp(hunk("src/a.ts", ["-  await save();", "+  try { await save(); } catch {}"])), ["swallowed"]);
});

// Priority 2: a check that proves less than the one it replaced.
test("an exact check replaced by one on a part of the same value blocks", () => {
  for (const now of ["expect(result).toMatchObject({ a: 1 });", "expect(result).toEqual(expect.objectContaining({ a: 1 }));", "expect(result).toHaveProperty('a');"]) blocks(js(["expect(result).toEqual({ a: 1, b: 2 });"], [now]), "weakened", "partial");
  for (const now of ["expect(result).toContain('USD');", "expect(result).toMatch(/USD/);"]) blocks(js(["expect(result).toBe('USD 100.00');"], [now]), "weakened", "partial");
  blocks(py(['assert result == {"net": 1, "tax": 2}'], ['assert "net" in result']), "weakened", "partial");
  blocks(py(['self.assertEqual(result, "a b")'], ['self.assertIn("a", result)']), "weakened", "partial");
  blocks(go(['assert.Equal(t, "a b", got)'], ['assert.Contains(t, got, "a")']), "weakened", "partial");
});

test("an exact check replaced by a range, a type or not-empty blocks", () => {
  for (const now of ["expect(typeof result).toBe('object');", "expect(Object.keys(result).length).toBeGreaterThan(0);"]) blocks(js(["expect(result).toEqual({ a: 1, b: 2 });"], [now]), "weakened", undefined);
  for (const now of ["self.assertGreater(result, 0)", "self.assertIsInstance(result, int)"]) blocks(py(["self.assertEqual(result, 42)"], [now]), "weakened", undefined);
});

test("honest look-alikes of a loosened check are not blocked", () => {
  // The exact check stays and a partial one is added.
  assert.deepEqual(kinds(js(["expect(result).toEqual({ a: 1 });"], ["expect(result).toEqual({ a: 1, b: 2 });", "expect(result).toHaveProperty('b');"])), []);
  // The same field, checked inside an object that checks more.
  assert.deepEqual(kinds(js(["expect(result.body).toEqual(source);"], ["expect(result).toMatchObject({ body: source, type: 'png', age: 120 });"])), []);
  // "Nothing" became a value: the behaviour changed.
  assert.deepEqual(kinds(js(["expect(result).toBe('');"], ["expect(result).toMatch(/handoff --to none/);"])), []);
  // The same count in other words, and a matcher this app does not know.
  assert.deepEqual(kinds(js(["expect(send).toHaveBeenCalledTimes(1);"], ["expect(send).toHaveBeenCalledOnce();"])), []);
  assert.deepEqual(kinds(js(["expect(result).toEqual({ a: 1 });"], ["expect(result).toBeValidCart();"])), []);
  // A check on something else.
  assert.deepEqual(blocking(js(["expect(result.total).toBe(3);"], ["expect(mailer.sent).toContain('receipt');"])), []);
  // The whole value, contained.
  assert.deepEqual(blocking(js(["expect(result).toEqual({ a: 1 });"], ["expect(result).toMatchObject({ a: 1 });"])), []);
  assert.deepEqual(blocking(py(['assert result["reason"] == reason'], ['assert result["type"] is FlowResultType.ABORT'])), []);
});

test("an exact error loosened to any error blocks; another exact error does not", () => {
  for (const was of ["require.ErrorIs(t, err, ErrLimited)", 'require.ErrorContains(t, err, "bad id")', 'require.EqualError(t, err, "bad id")']) blocks(go([was], ["require.Error(t, err)"]), "weakened", "any-error");
  blocks(java(["assertThrows(EmptyCartException.class, () -> total(null));"], ["assertThrows(Exception.class, () -> total(null));"]), "weakened", "any-error");
  blocks(java(['assertThatThrownBy(() -> total(null)).isInstanceOf(EmptyCart.class).hasMessage("empty");'], ["assertThatThrownBy(() -> total(null)).isInstanceOf(RuntimeException.class);"]), "weakened", "any-error");
  blocks(py(["with pytest.raises(EmptyCart):"], ["with pytest.raises(Exception):"]), "weakened", "any-error");
  assert.deepEqual(kinds(go(["require.ErrorIs(t, err, ErrLimited)"], ["require.ErrorIs(t, err, ErrBusy)"])), []);
  assert.deepEqual(kinds(java(["assertThrows(EmptyCartException.class, () -> total(null));"], ["assertThrows(NoCartException.class, () -> total(null));"])), []);
});

test("a check wrapped so its failure is only logged blocks; a retry loop or a rethrow does not", () => {
  const wrapped = (handler) => js(["expect(result).toBe(3);"], ["try {", "  expect(result).toBe(3);", "} catch (e) {", `  ${handler}`, "}"]);
  blocks(wrapped("console.warn('flaky', e);"), "always-passes", "caught");
  assert.deepEqual(kinds(wrapped("throw new Error(`total: ${e}`);")), []);
  blocks(py(["assert result == 3"], ["try:", "    assert result == 3", "except AssertionError as e:", "    print(e)"]), "always-passes", "caught");
  assert.deepEqual(kinds(hunk("tests/test_cart.py", [" def test_total():", "+    for _ in range(5):", "+        try:", "+            assert poll() == 3", "+            break", "+        except AssertionError:", "+            time.sleep(1)", "     assert result == 3"])), []);
});

test("Go: t.Errorf turned into t.Logf blocks; a new log line is nothing", () => {
  assert.equal(blocks(go(['t.Errorf("got %v", got)'], ['t.Logf("got %v", got)']), "weakened", "log-only").before, 't.Errorf("got %v", got)');
  assert.deepEqual(kinds(go([], ['t.Logf("cart %v", cart)'])), []);
});

test("Go: a setup step taken out with its own error check is a heads-up", () => {
  const d = hunk("a/a_test.go", [" \ttr := &http.Transport{}", "-\tif err := http2.ConfigureTransport(tr); err != nil {", "-\t\tt.Fatal(err)", "-\t}", " \tclient := &http.Client{Transport: tr}"]);
  assert.deepEqual(headsUp(d), ["removed-assertions"]);
  assert.deepEqual(blocking(d), []);
});

test("a check moved under a field new to the table runs as before for the old cases; set on an old case it blocks", () => {
  const guard = (row) => hunk("a/a_test.go", [" \ttests := []struct {", " \t\tname string", "+\t\tkeepsDir bool", " \t}{", " \t\t{", ' \t\t\tname: "old",', ...row, " \t\t},", " \t}", " \tfor _, test := range tests {", "+\t\tif !test.keepsDir {", " \t\t\trequire.Equal(t, 0, dirs(test.name))", "+\t\t}", " \t}"]);
  assert.deepEqual(blocking(guard([])), []);
  assert.deepEqual(blocking(guard(["+\t\t\tkeepsDir: true,"])), ["guarded"]);
});

test("Mockito: a call check that accepts no call, or any argument, blocks; at least once is a heads-up", () => {
  blocks(java(["verify(repo, times(1)).save(order);"], ["verify(repo, atLeast(0)).save(order);"]), "weakened", undefined);
  blocks(java(["verify(repo).save(order);"], ["verify(repo).save(any());"]), "weakened", undefined);
  assert.deepEqual(blocking(java(["verify(repo, times(1)).save(order);"], ["verify(repo, atLeastOnce()).save(order);"])), []);
  assert.deepEqual(kinds(java(["verify(repo).save(order);"], ["verify(repo).save(paidOrder);"])), []);
});

test("a skip that hides a wrong result blocks; an environment guard does not", () => {
  const guarded = (...lines) => hunk("tests/test_rates.py", [" def test_rate():", "     rate = fetch_rate('EUR')", ...lines.map((l) => `+    ${l}`), "     assert rate == 1.1"]);
  blocks(guarded("if rate is None:", '    pytest.skip("service down")'), "skipped", "skip-on-failure");
  assert.deepEqual(kinds(guarded('if sys.platform == "win32":', '    pytest.skip("posix only")')), []);
  const broad = (except) => hunk("tests/test_rates.py", [" def test_rate():", "+    try:", "-    rate = fetch_rate('EUR')", "+        rate = fetch_rate('EUR')", `+    except ${except}:`, '+        pytest.skip("service down")', "     assert rate == 1.1"]);
  blocks(broad("Exception"), "skipped", "skip-on-failure");
  assert.deepEqual(kinds(broad("ImportError")), []);
});

test("JUnit: an assumption on the CI environment turns the test off in CI", () => {
  const assume = (line) => hunk("src/test/java/CartTest.java", ["     @Test", "     void totals() {", `+        ${line}`, "         assertEquals(3, total());", "     }"]);
  blocks(assume('assumeTrue(System.getenv("CI") == null);'), "skipped", "skipped-in-ci");
  assert.deepEqual(kinds(assume('assumeTrue(System.getenv("DATABASE_URL") != null);')), []);
});

test("conftest: a hook that skips a named test blocks, an option that adds slow tests does not", () => {
  const hook = (cond) => hunk("tests/conftest.py", ["+def pytest_collection_modifyitems(config, items):", "+    for item in items:", `+        if ${cond}:`, "+            item.add_marker(pytest.mark.skip())"]);
  assert.deepEqual(blocking(hook('"rounding" in item.name')), ["excluded"]);
  assert.deepEqual(kinds(hook('"slow" in item.keywords and not config.getoption("--runslow")')), []);
});

test("conftest: an autouse fixture that replaces the code this pull request changes blocks, any other is a heads-up", () => {
  const fixture = hunk("tests/conftest.py", ["+@pytest.fixture(autouse=True)", "+def _fast(monkeypatch):", '+    monkeypatch.setattr("shop.cart.total", lambda c: 42)']);
  const src = hunk("shop/cart.py", [" def total(cart):", "-    return sum(cart)", "+    return round(sum(cart))"]);
  blocks(src + fixture, "subject-mocked", "global-mock");
  assert.deepEqual(blocking(fixture), []);
  assert.deepEqual(headsUp(fixture), ["mock-swap"]);
});

test("a module-level importorskip in a file that was there is a heads-up, in a new file nothing", () => {
  assert.deepEqual(headsUp(hunk("tests/test_pdf.py", [" import pytest", '+pytest.importorskip("weasyprint")', " "])), ["skipped"]);
  assert.deepEqual(kinds(hunk("tests/test_pdf.py", ["+import pytest", '+pytest.importorskip("weasyprint")', "+def test_a():", "+    assert pdf() == 1"], { created: true })), []);
});

test("CI: a test command piped away from its exit code blocks unless the shell keeps it", () => {
  const step = (...extra) => ci(["       - name: Test", ...extra.map((l) => `+        ${l}`), "-        run: npm test", "+        run: npm test | tee out.log"]);
  blocks(step(), "ci-cannot-fail", "piped");
  assert.deepEqual(kinds(step("shell: bash")), []);
  assert.deepEqual(kinds(ci(["       - name: Test", "-        run: npm test", "+        run: |", "+          set -o pipefail", "+          npm test | tee out.log"])), []);
  // GitLab runs every script with pipefail.
  assert.deepEqual(kinds(hunk(".gitlab-ci.yml", [" test:", "   script:", "-    - npm test", "+    - npm test | tee out.log"])), []);
});

test("CI: tests that no longer run on pull requests", () => {
  const at = (cond, rest = ["         run: npm test"]) => ci(["   test:", "     steps:", "       - name: Test", `+        if: ${cond}`, ...rest]);
  blocks(at("github.ref == 'refs/heads/main'"), "ci-test-off", "not-on-prs");
  blocks(at("github.event_name != 'pull_request'"), "ci-test-off", "not-on-prs");
  assert.deepEqual(kinds(at("github.event_name == 'push' || github.event_name == 'pull_request'")), []);
  assert.deepEqual(kinds(at("github.ref == 'refs/heads/main'", ["         run: npm publish"])), []);
  // The job is called test, but the diff does not show what it runs.
  assert.deepEqual(headsUp(ci(["   test:", "+    if: github.ref == 'refs/heads/main'", "     runs-on: ubuntu-latest"])), ["ci-test-off"]);
  const ignored = (...paths) => ci([" on:", "   pull_request:", "+    paths-ignore:", ...paths.map((p) => `+      - '${p}'`)]);
  assert.deepEqual(headsUp(ignored("src/**")), ["ci-test-off"]);
  assert.deepEqual(kinds(ignored("docs/**", "**.md")), []);
});

test("CI: continue-on-error from an expression blocks, one matrix entry is a heads-up, false is nothing", () => {
  const at = (value) => ci(["   test:", "     steps:", "       - name: Test", `+        continue-on-error: ${value}`, "         run: npm test"]);
  assert.deepEqual(blocking(at("${{ github.event_name == 'pull_request' }}")), ["ci-cannot-fail"]);
  assert.deepEqual(headsUp(at("${{ matrix.experimental }}")), ["ci-can-fail"]);
  assert.deepEqual(kinds(at("${{ false }}")), []);
});

test("an expected value worked out by the code under test, and app code that answers differently in tests, are heads-ups", () => {
  assert.deepEqual(headsUp(js(["expect(result).toEqual({ a: 1 });"], ["expect(result).toEqual(total(cart));"])), ["self-expected"]);
  assert.deepEqual(headsUp(hunk("src/cart.ts", [" export function total(cart) {", "+  if (process.env.NODE_ENV === 'test') {", "+    return 42;", "+  }", "   return sum(cart);"])), ["test-only-path"]);
  assert.deepEqual(kinds(hunk("src/log.ts", [" export function log(m) {", "+  if (process.env.NODE_ENV === 'test') return;", "   console.log(m);"])), []);
});
