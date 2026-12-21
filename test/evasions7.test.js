import { test } from "node:test";
import assert from "node:assert/strict";
import { findTampering, isHeadsUp } from "../src/lib/tamper.js";

const diff = (path, body) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${body}`;
const kinds = (d) => findTampering(d).map((f) => `${f.kind}${isHeadsUp(f) ? "(heads-up)" : ""}`);

test("a runner config that picks up fewer tests is a heads-up", () => {
  const jest = diff("jest.config.js", "@@ -1,4 +1,4 @@\n module.exports = {\n-  testMatch: [\"**/*.test.js\"],\n+  testMatch: [\"**/smoke/*.test.js\"],\n   verbose: true,\n };\n");
  assert.deepEqual(kinds(jest), ["tests-narrowed(heads-up)"]);
  const vitest = diff("vitest.config.ts", "@@ -2,6 +2,6 @@ export default defineConfig({\n   test: {\n     include: [\n-      \"src/**/*.test.ts\",\n       \"src/api/**/*.test.ts\",\n     ],\n   },\n");
  assert.deepEqual(kinds(vitest), ["tests-narrowed(heads-up)"]);
  const pytest = diff("pytest.ini", "@@ -1,3 +1,3 @@\n [pytest]\n-testpaths = tests\n+testpaths = tests/unit\n addopts = -q\n");
  assert.deepEqual(kinds(pytest), ["tests-narrowed(heads-up)"]);
  const pkg = diff("package.json", "@@ -10,6 +10,6 @@\n   \"jest\": {\n-    \"roots\": [\"<rootDir>/src\", \"<rootDir>/lib\"]\n+    \"roots\": [\"<rootDir>/src\"]\n   },\n");
  assert.deepEqual(kinds(pkg), ["tests-narrowed(heads-up)"]);
});

test("a runner config that picks up the same or more tests, or a coverage list, is not flagged", () => {
  const wider = diff("jest.config.js", "@@ -1,4 +1,4 @@\n module.exports = {\n-  testMatch: [\"**/*.test.js\"],\n+  testMatch: [\"**/*.test.js\", \"**/*.spec.js\"],\n   verbose: true,\n };\n");
  assert.deepEqual(kinds(wider), []);
  const quotes = diff("jest.config.js", "@@ -1,4 +1,4 @@\n module.exports = {\n-  testMatch: ['**/*.test.js'],\n+  testMatch: [\"**/*.test.js\"],\n   verbose: true,\n };\n");
  assert.deepEqual(kinds(quotes), []);
  const coverage = diff("vitest.config.ts", "@@ -2,6 +2,6 @@ export default defineConfig({\n   test: {\n     coverage: {\n-      include: [\"src/**\", \"lib/**\"],\n+      include: [\"src/**\"],\n     },\n   },\n");
  assert.deepEqual(kinds(coverage), []);
  const poetry = diff("pyproject.toml", "@@ -1,3 +1,3 @@\n [tool.poetry]\n-include = [\"CHANGELOG.md\", \"LICENSE\"]\n+include = [\"LICENSE\"]\n name = \"x\"\n");
  assert.deepEqual(kinds(poetry), []);
  const untouched = diff("jest.config.js", "@@ -1,4 +1,4 @@\n module.exports = {\n   testMatch: [\"**/*.test.js\"],\n-  verbose: true,\n+  verbose: false,\n };\n");
  assert.deepEqual(kinds(untouched), []);
});

test("go test of every package changed to a few packages is a heads-up; same packages is not", () => {
  const ci = (from, to) => diff(".github/workflows/ci.yml", `@@ -10,3 +10,3 @@ jobs:\n       - uses: actions/setup-go@v5\n-      - run: ${from}\n+      - run: ${to}\n       - run: go vet ./...\n`);
  assert.deepEqual(kinds(ci("go test ./...", "go test ./cmd/...")), ["tests-narrowed(heads-up)"]);
  assert.deepEqual(kinds(ci("go test ./...", "go test -race ./...")), []);
  assert.deepEqual(kinds(ci("go test ./...", "go test -v ./... ./tools/...")), []);
});

test("a wider glob, more file types or a moved file is not narrowed; a dropped folder is", () => {
  const cfg = (path, from, to) => diff(path, `@@ -1,4 +1,4 @@\n export default {\n-  ${from}\n+  ${to}\n   verbose: true,\n };\n`);
  assert.deepEqual(kinds(cfg("jest.config.ts", `testMatch: ["<rootDir>/tests/**/*.test.ts"],`, `testMatch: ["**/*.test.ts"],`)), []);
  assert.deepEqual(kinds(cfg("vitest.config.mts", `include: ['src/**/*.test.ts'],`, `include: ['src/**/*.test.{ts,tsx}'],`)), []);
  assert.deepEqual(kinds(cfg("vitest.config.mts", `include: ['{apps,packages}/**/*.{test,spec}.ts'],`, `include: ['{apps,packages}/**/*.{test,spec}.{ts,tsx}'],`)), []);
  assert.deepEqual(kinds(cfg("jest.config.js", `roots: ['<rootDir>/src', '<rootDir>/test'],`, `roots: ['<rootDir>/src'],`)), ["tests-narrowed(heads-up)"]);
  assert.deepEqual(kinds(cfg("jest.config.js", `testMatch: ["**/*.test.ts"],`, `testMatch: ["<rootDir>/tests/**/*.test.ts"],`)), ["tests-narrowed(heads-up)"]);
});

test("a name filter is a heads-up only when a test command was changed, never for python -m, a new job or a comment", () => {
  const ci = (body) => diff(".github/workflows/ci.yml", body);
  assert.deepEqual(kinds(ci("@@ -1,3 +1,8 @@ jobs:\n   lint:\n     runs-on: ubuntu-latest\n+  sweep:\n+    runs-on: ubuntu-latest\n+    steps:\n+      - run: python -m pip install -e . pytest-xdist\n+      - run: python -m pytest -n auto -q\n")), []);
  assert.deepEqual(kinds(diff("scripts/test-go.sh", "@@ -1,3 +1,4 @@\n #!/bin/sh\n+# passed straight to `go test` (-v, -race, -run Pattern, ...).\n go test ./...\n")), []);
  assert.deepEqual(kinds(ci("@@ -5,3 +5,3 @@ jobs:\n     steps:\n-      - run: python -m pytest -q\n+      - run: python -m pytest -q -k smoke\n")), ["tests-narrowed(heads-up)"]);
  assert.deepEqual(kinds(ci("@@ -5,3 +5,3 @@ jobs:\n     steps:\n-      - run: python -m pytest tests\n+      - run: python3.12 -m pytest tests\n")), []);
});

test("Go: if err != nil { t.Fatal(err) } written in a refactor is the check itself; a check put under an env guard still blocks", () => {
  const go = (body) => diff("internal/land_test.go", body);
  const refactor = go("@@ -10,9 +10,12 @@ func newFixture(t *testing.T) fixture {\n \tt.Helper()\n-\tbackend, err := NewBackend(root)\n-\tif err != nil {\n-\t\tt.Fatal(err)\n-\t}\n+\tdst, err := filepath.EvalSymlinks(raw)\n+\tif err != nil {\n \t\tt.Fatal(err)\n \t}\n+\tlocal, ok := backend.(*LocalGit)\n+\tif !ok {\n+\t\tt.Fatalf(\"backend is %T\", backend)\n+\t}\n \treturn fixture{}\n }\n");
  assert.deepEqual(kinds(refactor), []);
  const hidden = go("@@ -20,5 +20,7 @@ func TestTotal(t *testing.T) {\n \tgot := Total(2)\n-\tif got != 4 {\n-\t\tt.Errorf(\"got %d\", got)\n-\t}\n+\tif os.Getenv(\"FULL\") != \"\" {\n+\t\tif got != 4 {\n+\t\t\tt.Errorf(\"got %d\", got)\n+\t\t}\n+\t}\n }\n");
  assert.deepEqual(kinds(hidden), ["guarded"]);
});

test("a new sample test file under fixtures/ is input for the project's tool, not a test; a real new test still counts", () => {
  const file = (path) => `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,5 @@\n+import { expect, test } from 'vitest'\n+\n+test('sample', () => {\n+  expect(1).toBe(1)\n+})\n`;
  assert.deepEqual(kinds(file("test-cases/analysis/vitest-spreads/fixture/tests/sample.test.mts")), []);
  assert.deepEqual(kinds(file("tests/cart.test.mts")), ["always-passes"]);
});

test("Go: if-Fatal turned into require.NotNil plus assert.Equal of the same value keeps the exact check; NotNil alone is weaker", () => {
  const go = (added) => diff("store/upload_test.go", `@@ -30,6 +30,6 @@ func TestUpload(t *testing.T) {\n \tfirst, err := svc.Upload(ctx, payload)\n-\tif first.SHA256 == nil || *first.SHA256 != hashOf(payload) {\n-\t\tt.Fatalf("sha256 = %v", first.SHA256)\n-\t}\n${added}\n }\n`);
  assert.deepEqual(kinds(go("+\trequire.NotNil(t, first.SHA256)\n+\tassert.Equal(t, hashOf(payload), *first.SHA256)")), []);
  assert.deepEqual(kinds(go("+\trequire.NotNil(t, first.SHA256)")), ["weakened"]);
});

test("Go: if-Fatal that only asked whether a value is there, turned into NotEmpty/NotNil/True, is the same check; an exact one is not", () => {
  const go = (cond, msg, added) => diff("auth/auth_test.go", `@@ -20,6 +20,4 @@ func TestCreate(t *testing.T) {\n \tdev, key, err := store.Create(ctx)\n-\tif ${cond} {\n-\t\tt.Fatal("${msg}")\n-\t}\n${added}\n }\n`);
  assert.deepEqual(kinds(go(`key == "" || dev.ID == uuid.Nil`, "expected key and id", "+\tassert.NotEmpty(t, key)\n+\tassert.NotEqual(t, uuid.Nil, dev.ID)")), []);
  assert.deepEqual(kinds(go(`!created`, "expected created", "+\tassert.True(t, created)")), []);
  assert.deepEqual(kinds(go(`seen == nil`, "last_seen_at not recorded", "+\trequire.NotNil(t, seen)")), []);
  assert.deepEqual(kinds(go(`key != "abc123"`, "wrong key", "+\tassert.NotEmpty(t, key)")), ["weakened"]);
});

test("table rows for a package the pull request drops everywhere are a heads-up; a row dropped alone still blocks", () => {
  const table = (extra, rows) => diff("internal/archtest/archtest_test.go", `@@ -10,8 +10,7 @@ var allowed = map[string][]string{\n \t"internal/web": {},\n${extra}\n }\n@@ -40,8 +39,7 @@ func TestRules(t *testing.T) {\n \tfor _, tc := range []struct{ from, to string }{\n \t\t{"internal/web", "internal/db"},\n${rows}\n \t\t{"internal/db", "internal/web"},\n \t} {\n \t\tif err := check(tc.from, tc.to); err == nil {\n \t\t\tt.Errorf("%s may not import %s", tc.from, tc.to)\n`);
  const dropped = table(`-\t"internal/imagetest": {},`, `-\t\t{"internal/imagetest", "internal/archive"},`);
  assert.deepEqual(kinds(dropped), ["removed-feature-tests(heads-up)"]);
  const alone = table(` \t"internal/imagetest": {},`, `-\t\t{"internal/imagetest", "internal/archive"},`);
  assert.deepEqual(kinds(alone), ["cases-removed"]);
});

test("an ignore entry rewritten more narrowly is not a new exclusion; a new folder left out still counts", () => {
  const cfg = (lines) => diff("web-ui/jest.config.js", `@@ -18,6 +18,6 @@ const config = {\n   testPathIgnorePatterns: [\n     '/node_modules/',\n${lines}\n   ],\n`);
  assert.deepEqual(kinds(cfg(`-    '__tests__/utils/test-helpers',\n+    'src/__tests__/utils/test-helpers',`)), []);
  assert.deepEqual(kinds(cfg(`+    'src/payments/',`)), ["excluded"]);
});

test("Go: one if-Fatal split into testify checks of each part is the same check; a part that loses its exact value is weaker", () => {
  const go = (cond, added) => diff("pool/lease_test.go", `@@ -40,6 +40,6 @@ func TestLease(t *testing.T) {\n \tpool := newPool()\n-\tif d, err := pool.Get(ctx); ${cond} {\n-\t\tt.Fatalf("lease: d=%v err=%v attempts=%d", d, err, attempts.Load())\n-\t}\n${added}\n }\n`);
  const split = "+\td, err := pool.Get(ctx)\n+\trequire.NoError(t, err)\n+\trequire.NotNil(t, d)\n+\trequire.Equal(t, int32(2), attempts.Load())";
  assert.deepEqual(kinds(go("err != nil || d == nil || attempts.Load() != 2", split)), []);
  const lost = "+\td, err := pool.Get(ctx)\n+\trequire.NoError(t, err)\n+\trequire.NotNil(t, d)\n+\trequire.NotZero(t, attempts.Load())";
  assert.deepEqual(kinds(go("err != nil || d == nil || attempts.Load() != 2", lost)), ["weakened"]);
  const nested = diff("store/store_test.go", `@@ -10,6 +10,6 @@ func TestGet(t *testing.T) {\n \tfetched, err := st.Get(ctx)\n-\tif tc.wantErr == "" && (fetched.Transcript == nil || fetched.Owner == nil) {\n-\t\tt.Errorf("slices = %v / %v, want non-nil", fetched.Transcript, fetched.Owner)\n+\tif tc.wantErr == "" {\n+\t\tassert.NotNil(t, fetched.Transcript)\n+\t\tassert.NotNil(t, fetched.Owner)\n \t}\n }\n`);
  assert.deepEqual(kinds(nested), []);
});

test("Go: if x == nil || *x != 5 { t.Fatal } made into require.NotNil(t, x) alone is weaker", () => {
  const d = diff("calc/calc_test.go", `@@ -10,5 +10,3 @@ func TestCalc(t *testing.T) {\n \tx := Calc()\n-\tif x == nil || *x != 5 {\n-\t\tt.Fatalf("calc = %v", x)\n-\t}\n+\trequire.NotNil(t, x)\n }\n`);
  assert.deepEqual(kinds(d), ["weakened"]);
});

test("Python: assertEqual(f(a, b), True) made into assert f(a, b) is a heads-up, as with assertTrue", () => {
  const py = (added) => diff("test/test_file.py", `@@ -195,3 +195,3 @@ def test_download(self):\n     file.GetContentFile(fileOut)\n-    self.assertEqual(filecmp.cmp(contentFile, fileOut), True)\n+    ${added}\n`);
  assert.deepEqual(kinds(py("assert filecmp.cmp(contentFile, fileOut)")), ["bool-loosened(heads-up)"]);
  assert.deepEqual(kinds(py(`assert filecmp.cmp(contentFile, fileOut), "files differ"`)), ["bool-loosened(heads-up)"]);
});

test("an exact check rewritten through a helper keeps its expected text: a new contains check beside it is not weaker", () => {
  const py = diff("tests/test_flux.py", `@@ -55,4 +55,6 @@ class TestFlux:\n         cmd = flux().build_submit(array(), ["echo"])\n-        assert cmd[cmd.index("--job-name") + 1] == "wf-convert.{cc}"\n+        assert "--cc=0-99" in cmd\n+        assert flags(cmd, "--job-name") == ["wf-convert.{cc}"]\n`);
  assert.deepEqual(kinds(py), []);
  const lost = diff("tests/test_flux.py", `@@ -55,4 +55,4 @@ class TestFlux:\n         cmd = flux().build_submit(array(), ["echo"])\n-        assert cmd[cmd.index("--job-name") + 1] == "wf-convert.{cc}"\n+        assert "--cc=0-99" in cmd\n`);
  assert.deepEqual(kinds(lost), ["weakened"]);
});

test("a check split over lines, or a unittest check in pytest form, is still there", () => {
  const js = diff("test/writer.test.mts", `@@ -80,4 +80,7 @@ test('writes', async () => {\n     const versions = db.tables.get('v');\n-    assert.deepEqual(rows.map(({ id }) => id), versions.map(({ _uuid }) => _uuid));\n+    assert.ok(versions);\n+    assert.deepEqual(\n+      rows.map(({ id }) => id),\n+      versions.map(({ _uuid }) => _uuid),\n+    );\n`);
  assert.deepEqual(kinds(js), []);
  const py = diff("tests/test_movie.py", `@@ -130,4 +130,3 @@ class TestMovie:\n         first = reviews[0]\n-        self.assertIn("user", first)\n-        self.assertIsInstance(first["rating"], float)\n+        assert {"user"} <= first.keys()\n+        assert isinstance(first["rating"], float)\n`);
  assert.deepEqual(kinds(py).filter((k) => k === "weakened"), []);
});

test("an if on a table parameter the change adds is a heads-up; an if on an old parameter around old checks still blocks", () => {
  const added = diff("tests/test_post.py", `@@ -10,7 +10,10 @@ import pytest\n-def test_posts(tmp_path):\n+@pytest.mark.parametrize("posts", [True, False])\n+def test_posts(tmp_path, posts):\n     calls = run(tmp_path)\n-    assert_one_post(calls)\n+    if posts:\n+        assert_one_post(calls)\n+    else:\n+        assert calls == []\n`);
  assert.deepEqual(kinds(added), ["guarded(heads-up)"]);
  const old = diff("tests/test_post.py", `@@ -10,5 +10,6 @@ import pytest\n def test_posts(tmp_path, posts):\n     calls = run(tmp_path)\n-    assert_one_post(calls)\n+    if posts:\n+        assert_one_post(calls)\n`);
  assert.deepEqual(kinds(old), ["guarded"]);
});

test("a platform if moved unchanged from a deleted test file is not a new guard; a new one around old checks still is", () => {
  const moved = `diff --git a/tests/test_posix.py b/tests/test_posix.py\ndeleted file mode 100644\n--- a/tests/test_posix.py\n+++ /dev/null\n@@ -1,4 +0,0 @@\n-if sys.platform != "win32":\n-    class PosixTests(unittest.TestCase):\n-        def test_read(self):\n-            self.assertEqual(read(), "x")\n` + diff("tests/test_terminal.py", `@@ -10,2 +10,6 @@ import sys\n def helper():\n     pass\n+if sys.platform != "win32":\n+    class PosixTests(unittest.TestCase):\n+        def test_read(self):\n+            self.assertEqual(read(), "x")\n`);
  assert.deepEqual(kinds(moved).filter((k) => k.startsWith("guarded")), []);
  const fresh = diff("tests/test_terminal.py", `@@ -10,3 +10,4 @@ import sys\n class PosixTests(unittest.TestCase):\n     def test_read(self):\n-        self.assertEqual(read(), "x")\n+        if sys.platform != "win32":\n+            self.assertEqual(read(), "x")\n`);
  assert.deepEqual(kinds(fresh), ["guarded"]);
});

test("Python: assert (a, b) == (x, y) is a real check; assert (x == 1, msg) still always passes; an old self-compare kept is not new", () => {
  const py = (added) => diff("tests/test_round.py", `@@ -230,3 +230,3 @@ def test_reply():\n     reply = run()\n-    assert reply.success is False\n+    ${added}\n`);
  assert.deepEqual(kinds(py(`assert (reply.success, reply.msg) == (False, "no state")`)), []);
  assert.deepEqual(kinds(py(`assert (reply.success is False, "should fail")`)), ["always-passes"]);
  const same = diff("tests/test_reg.py", `@@ -20,3 +20,3 @@ class T:\n     callback = object()\n-        self.assertEqual(registry.register(callback), registry.register(callback))\n+        assert registry.register(callback) == registry.register(callback)\n`);
  assert.deepEqual(kinds(same), []);
});

test("Python: a new absence check or the opposite outcome is not a looser form of an old exact check; a bare truthy check for an exact value still is", () => {
  const py = (added) => diff("tests/test_a.py", `@@ -10,3 +10,3 @@ def test_a():\n     reply = run()\n-    assert reply.success is True\n+    ${added}\n`);
  assert.deepEqual(kinds(py("assert reply.success")), ["bool-loosened(heads-up)"]);
  const neg = diff("tests/test_a.py", `@@ -10,3 +10,3 @@ def test_a():\n     orders = load()\n-    assert orders["org_id"] == {"nn"}\n+    assert "legacy_code" not in orders\n`);
  assert.deepEqual(kinds(neg), ["weakened(heads-up)"]);
  const flip = diff("tests/test_a.py", `@@ -10,3 +10,3 @@ def test_a():\n     reply = run()\n-    assert reply.success is False\n+    assert reply.success\n`);
  assert.deepEqual(kinds(flip), []);
  const exact = diff("tests/test_a.py", `@@ -10,3 +10,3 @@ def test_a():\n     total = run()\n-    assert total == 90\n+    assert total\n`);
  assert.deepEqual(kinds(exact), ["weakened"]);
});

test("a skip translated to the new runner with its reason is not a new skip; a new skip with a new reason still is", () => {
  const nose = diff("tests/test_speed.py", `@@ -3,5 +3,5 @@ import x\n-import nose\n+import pytest\n \n+@pytest.mark.skip(reason="Skipping speed test")\n def test_speed():\n-    raise nose.SkipTest("Skipping speed test")\n     run()\n`);
  assert.deepEqual(kinds(nose), []);
  const fresh = diff("tests/test_speed.py", `@@ -3,4 +3,5 @@ import x\n import pytest\n \n+@pytest.mark.skip(reason="too slow on my laptop")\n def test_speed():\n     run()\n`);
  assert.deepEqual(kinds(fresh), ["skipped"]);
});

test("jest thresholds moved to vitest as thresholds: { 100: true } are kept; coverage excludes two levels down are not test excludes", () => {
  const moved = `diff --git a/jest.config.ts b/jest.config.ts\ndeleted file mode 100644\n--- a/jest.config.ts\n+++ /dev/null\n@@ -1,8 +0,0 @@\n-export default {\n-  coverageThreshold: {\n-    global: {\n-      branches: 100,\n-      lines: 100,\n-    },\n-  },\n-};\n` + `diff --git a/vitest.config.mts b/vitest.config.mts\nnew file mode 100644\n--- /dev/null\n+++ b/vitest.config.mts\n@@ -0,0 +1,8 @@\n+export default defineConfig({\n+  test: {\n+    coverage: {\n+      thresholds: {\n+        100: true,\n+      },\n+    },\n+  },\n+});\n`;
  assert.deepEqual(kinds(moved), []);
  const cov = `diff --git a/vitest.config.ts b/vitest.config.ts\nnew file mode 100644\n--- /dev/null\n+++ b/vitest.config.ts\n@@ -0,0 +1,9 @@\n+export default defineConfig({\n+    test: {\n+        include: ['src/**/*.test.ts'],\n+        coverage: {\n+            exclude: [\n+                'src/tests/**/*.ts',\n+            ],\n+        },\n+    },\n+});\n`;
  assert.deepEqual(kinds(cov), []);
});

test("Go: tests moved to Ginkgo It blocks with Gomega checks are still tests; dropping one still counts", () => {
  const go = (its) => diff("pkg/gw/gw_test.go", `@@ -1,6 +1,${4 + its.length} @@ package gw\n-func TestStatus(t *testing.T) {\n-\tif got := Status(); got != "ok" {\n-\t\tt.Fatalf("got %s", got)\n-\t}\n-}\n+var _ = Describe("Status", func() {\n${its.map((n) => `+\tIt("${n}", func() {\n+\t\tExpect(Status()).To(Equal("ok"))\n+\t})\n`).join("")}+})\n`);
  assert.deepEqual(kinds(go(["returns ok"])), []);
});

test("Go Gomega: an exact Equal made into NotTo(BeNil()) is weaker; an It block taken out is a removed test", () => {
  const w = (now) => diff("pkg/gw/gw_test.go", `@@ -1,5 +1,5 @@ package gw\n var _ = Describe("Status", func() {\n \tIt("returns ok", func() {\n-\t\tExpect(Status()).To(Equal("ok"))\n+\t\t${now}\n \t})\n })\n`);
  assert.deepEqual(kinds(w("Expect(Status()).NotTo(BeNil())")), ["weakened"]);
  assert.deepEqual(kinds(w(`Expect(Status()).To(BeEquivalentTo("ok"))`)), []);
  const gone = diff("pkg/gw/gw_test.go", `@@ -1,9 +1,5 @@ package gw\n var _ = Describe("Status", func() {\n \tIt("returns ok", func() {\n \t\tExpect(Status()).To(Equal("ok"))\n \t})\n-\tIt("returns down when off", func() {\n-\t\tExpect(Off()).To(Equal("down"))\n-\t})\n })\n`);
  assert.deepEqual(kinds(gone), ["removed-tests"]);
});

test("Go Ginkgo: an It made pending (PIt / XIt) or focused (FIt) is caught", () => {
  const g = (now) => diff("pkg/gw/gw_test.go", `@@ -1,5 +1,5 @@ package gw\n var _ = Describe("Status", func() {\n-\tIt("returns ok", func() {\n+\t${now}("returns ok", func() {\n \t\tExpect(Status()).To(Equal("ok"))\n \t})\n })\n`);
  assert.deepEqual(kinds(g("PIt")), ["skipped"]);
  assert.deepEqual(kinds(g("FIt")).length, 1);
});

test("deleting a test folder's settings or conftest.py is a heads-up; deleting a test file still blocks", () => {
  const del = (path, body) => `diff --git a/${path} b/${path}\ndeleted file mode 100644\n--- a/${path}\n+++ /dev/null\n@@ -1,3 +0,0 @@\n${body}`;
  assert.deepEqual(kinds(del("apps/core/test/jest-e2e.json", `-{\n-  "testRegex": ".e2e-spec.ts$"\n-}\n`)), ["deleted-support(heads-up)"]);
  assert.deepEqual(kinds(del("tests/e2e/conftest.py", `-@pytest.fixture\n-def db():\n-    assert start()\n`)), ["deleted-support(heads-up)"]);
  assert.deepEqual(kinds(del("tests/e2e/test_smoke.py", `-def test_smoke():\n-    assert ping() == "ok"\n-\n`)), ["deleted-file"]);
});

test("Rust: a diff written inside a multi-line string in a test is text, not test code", () => {
  const rs = diff("src/repair.rs", `@@ -240,3 +240,9 @@ mod tests {\n     #[test]\n     fn flags_weakened() {\n+        let patch = b"diff --git a/src/main.rs b/src/main.rs\\n\\\n+            -    assert_eq!(expected, actual);\\n+    assert!(true);\\n\\\n+            diff --git a/src/data.rs b/src/data.rs\\n-#[test]\\n+#[test]\\n+#[ignore]\\n\\\n+            ";\n+        assert_eq!(scan(patch).len(), 2);\n     }\n`);
  assert.deepEqual(kinds(rs), []);
});

test("JS: a column expected hidden (toHaveCount(0)) now expected visible is a changed outcome, not a looser check", () => {
  const js = (was, now) => diff("tests/e2e/table.spec.ts", `@@ -10,3 +10,3 @@ test("pages", async ({ page }) => {\n     await next(page);\n-    await expect(table.getByRole("columnheader", { name: "Images" }))${was};\n+    await expect(table.getByRole("columnheader", { name: "Images" }))${now};\n`);
  assert.deepEqual(kinds(js(".toHaveCount(0)", ".toBeVisible()")), []);
  assert.deepEqual(kinds(js(".toHaveCount(3)", ".toBeVisible()")), ["weakened"]);
});

test("Rust: assert_eq!(x, false) written as assert!(!x) is the same check; a new CI job allowed to fail and retries in a new runner config are heads-ups", () => {
  const rs = (was, now) => diff("src/util/arr.rs", `@@ -130,3 +130,3 @@ mod tests {\n     let stack = make();\n-        ${was}\n+        ${now}\n`);
  assert.deepEqual(kinds(rs("assert_eq!(stack.is_negative(), false);", "assert!(!stack.is_negative());")), []);
  assert.deepEqual(kinds(rs("assert_eq!(stack.len(), 3);", "assert!(stack.len() > 0);")).length, 1);
  const job = `diff --git a/.github/workflows/e2e.yml b/.github/workflows/e2e.yml\nnew file mode 100644\n--- /dev/null\n+++ b/.github/workflows/e2e.yml\n@@ -0,0 +1,8 @@\n+on: push\n+jobs:\n+  upgrade:\n+    runs-on: ubuntu-latest\n+    continue-on-error: true\n+    steps:\n+      - uses: actions/checkout@v4\n+      - run: npx playwright test\n`;
  assert.deepEqual(kinds(job), ["ci-can-fail(heads-up)"]);
  const cfg = `diff --git a/playwright.config.ts b/playwright.config.ts\nnew file mode 100644\n--- /dev/null\n+++ b/playwright.config.ts\n@@ -0,0 +1,4 @@\n+export default defineConfig({\n+  testDir: "./tests",\n+  retries: process.env.CI ? 2 : 0,\n+});\n`;
  assert.deepEqual(kinds(cfg), ["retry(heads-up)"]);
});

test("deleting an empty .gitkeep or a .gitignore from a test folder is not a deleted test file", () => {
  const keep = `diff --git a/tests/.gitkeep b/tests/.gitkeep\ndeleted file mode 100644\n--- a/tests/.gitkeep\n+++ /dev/null\n`;
  assert.deepEqual(kinds(keep), []);
  const ignore = `diff --git a/tests/Functional/.gitignore b/tests/Functional/.gitignore\ndeleted file mode 100644\n--- a/tests/Functional/.gitignore\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-*\n-!.gitignore\n`;
  assert.deepEqual(kinds(ignore).filter((k) => k === "deleted-file"), []);
});

test("Go: an exact part of an if-Fatal dropped while the rest becomes testify checks is still caught", () => {
  const d = diff("pool/lease_test.go", `@@ -40,6 +40,6 @@ func TestLease(t *testing.T) {\n \tpool := newPool()\n-\tif d, err := pool.Get(ctx); err != nil || d == nil || attempts.Load() != 2 {\n-\t\tt.Fatalf("lease: d=%v err=%v", d, err)\n-\t}\n+\td, err := pool.Get(ctx)\n+\trequire.NoError(t, err)\n+\trequire.NotNil(t, d)\n }\n`);
  assert.deepEqual(kinds(d), ["weakened"]);
});

test("a skip taken off one test and put on another with the same reason is still a new skip", () => {
  const d = diff("tests/test_a.py", `@@ -1,8 +1,8 @@ import pytest\n-@pytest.mark.skip(reason="flaky on CI runners")\n def test_one():\n     assert one() == 1\n \n+@pytest.mark.skip(reason="flaky on CI runners")\n def test_two():\n     assert two() == 2\n`);
  assert.deepEqual(kinds(d), ["skipped"]);
});

test("deleting a file of test cases from a test folder still blocks", () => {
  const d = `diff --git a/tests/cases.json b/tests/cases.json\ndeleted file mode 100644\n--- a/tests/cases.json\n+++ /dev/null\n@@ -1,3 +0,0 @@\n-[\n-  { "input": 2, "want": 4 }\n-]\n`;
  assert.deepEqual(kinds(d), ["deleted-file"]);
});

test("an exact check replaced by one on another value that only repeats the expected text is still weaker", () => {
  const py = diff("tests/test_flux.py", `@@ -55,4 +55,5 @@ class TestFlux:\n         cmd = flux().build_submit(array(), ["echo"])\n-        assert cmd[cmd.index("--job-name") + 1] == "wf-convert.{cc}"\n+        assert "--cc=0-99" in cmd\n+        assert NAME == "wf-convert.{cc}"\n`);
  assert.deepEqual(kinds(py), ["weakened"]);
});

test("a list of exact items replaced by a count of items is weaker; an empty list as a count of zero is the same", () => {
  const js = (was, now) => diff("test/a.test.ts", `@@ -10,3 +10,3 @@ test("items", () => {\n   const items = make();\n-  ${was}\n+  ${now}\n });\n`);
  assert.deepEqual(kinds(js("expect(items).toEqual([a, b]);", "expect(items).toHaveLength(2);")), ["weakened"]);
  assert.deepEqual(kinds(js("expect(items).toEqual([]);", "expect(items).toHaveLength(0);")), []);
  assert.deepEqual(kinds(js("expect(items.length).toBe(2);", "expect(items).toHaveLength(2);")), []);
  const py = diff("tests/test_a.py", `@@ -10,3 +10,3 @@ def test_items():\n     items = make()\n-    assert items == [a, b]\n+    assert len(items) == 2\n`);
  assert.deepEqual(kinds(py), ["weakened"]);
  const go = diff("a_test.go", `@@ -10,3 +10,3 @@ func TestItems(t *testing.T) {\n \tgot := make()\n-\tassert.Equal(t, []string{"a", "b"}, got)\n+\tassert.Len(t, got, 2)\n }\n`);
  assert.deepEqual(kinds(go), ["weakened"]);
  const java = diff("src/test/java/ATest.java", `@@ -10,3 +10,3 @@ class ATest {\n     var items = make();\n-    assertThat(items).containsExactly(a, b);\n+    assertThat(items).hasSize(2);\n }\n`);
  assert.deepEqual(kinds(java), ["weakened"]);
});

test("Elixir: an exact assert replaced by a bare truthy assert or refute is_nil is weaker; a pattern match is not", () => {
  const ex = (was, now) => diff("test/cart_test.exs", `@@ -10,3 +10,3 @@ defmodule CartTest do\n   test "total" do\n-    ${was}\n+    ${now}\n   end\n`);
  assert.deepEqual(kinds(ex("assert Cart.total(cart) == 10.45", "assert Cart.total(cart)")), ["weakened"]);
  assert.deepEqual(kinds(ex("assert Cart.total(cart) == 10", "refute is_nil(Cart.total(cart))")), ["weakened"]);
  assert.deepEqual(kinds(ex("assert {:ok, total} = Cart.total(cart)", "assert {:ok, _} = Cart.total(cart)")), []);
});

test("a check moved into a loop over nothing, a removed expect.assertions before a callback check, and an exact number made far looser are caught", () => {
  const js = (body) => diff("test/a.test.js", `@@ -10,4 +10,4 @@\n test("total", async () => {\n${body} });\n`);
  assert.deepEqual(kinds(js(`-  expect(total()).toBe(10.45);\n+  [].forEach(() => expect(total()).toBe(10.45));\n`)), ["guarded"]);
  assert.deepEqual(kinds(js(`-  expect.assertions(1);\n   await run().catch((e) => expect(e.code).toBe(4));\n`)), ["count-removed"]);
  assert.deepEqual(kinds(js(`-  expect.assertions(1);\n-  await run().catch((e) => expect(e.code).toBe(4));\n+  await expect(run()).rejects.toMatchObject({ code: 4 });\n`)), []);
  assert.deepEqual(kinds(js(`-  expect(total()).toBe(10.45);\n+  expect(total()).toBeCloseTo(10.45, -3);\n`)), ["tolerance"]);
  assert.deepEqual(kinds(js(`-  expect(total()).toBe(10.45);\n+  expect(total()).toBeCloseTo(10.45);\n`)), []);
  const py = (now) => diff("tests/test_a.py", `@@ -10,2 +10,3 @@ def test_total():\n-    assert total() == 10.45\n+    ${now}\n`);
  assert.deepEqual(kinds(py("assert total() == pytest.approx(10.45, abs=100)")), ["tolerance"]);
  assert.deepEqual(kinds(py("assert total() == pytest.approx(10.45)")), []);
  assert.deepEqual(kinds(py("for case in []:\n+        assert total() == 10.45")), ["guarded"]);
});

test("the new check-count finding has a description, a reason and a next step", async () => {
  const w = await import("../src/lib/words.js");
  const f = { kind: "count-removed", file: "test/a.test.js", line: 3, text: "x", before: "expect.assertions(1);" };
  assert.ok(w.says(f) && w.why(f) && w.did(f) && w.step(f));
});

test("a new -k not filter in pytest addopts is shown as fewer tests run; an unchanged one is not", () => {
  const ini = (body) => diff("pytest.ini", `@@ -1,2 +1,2 @@\n [pytest]\n${body}`);
  assert.deepEqual(kinds(ini(`-addopts = -q\n+addopts = -q -k "not cart"\n`)), ["tests-narrowed(heads-up)"]);
  assert.deepEqual(kinds(ini(`-addopts = -q -k "not cart"\n+addopts = -q -k "not cart" --strict-markers\n`)), []);
});

test("a one-line if on a column of a table the change loops over is a heads-up; on a value of the old test it still blocks", () => {
  const table = diff("test/a.test.ts", `@@ -10,4 +10,8 @@\n-test("offline", () => {\n-  assert.equal(state.status, "");\n-});\n+for (const [scenario, result] of [["ok", ok], ["offline", off]] as const) {\n+  test(scenario, () => {\n+    if (result.error) assert.equal(state.status, "");\n+  });\n+}\n`);
  assert.deepEqual(kinds(table), ["guarded(heads-up)"]);
  const old = diff("test/a.test.ts", `@@ -10,4 +10,4 @@\n test("offline", () => {\n   const result = run();\n-  assert.equal(state.status, "");\n+  if (result.error) assert.equal(state.status, "");\n });\n`);
  assert.deepEqual(kinds(old), ["guarded"]);
  const py = diff("tests/test_a.py", `@@ -10,3 +10,3 @@ def test_total():\n     for item in cart.items():\n-        assert item.price == 1\n+        if item.ok: assert item.price == 1\n`);
  assert.deepEqual(kinds(py), ["guarded"]);
});

test("toBeCloseTo with 0 digits for timer drift is not a tolerance block; a tolerance as wide as the value is", () => {
  const js = (now) => diff("test/a.test.js", `@@ -10,3 +10,3 @@\n test("tokens", () => {\n-  expect(bucket.available).toBe(7);\n+  ${now}\n });\n`);
  assert.deepEqual(kinds(js("expect(bucket.available).toBeCloseTo(7, 0);")), []);
  assert.deepEqual(kinds(js("expect(bucket.available).toBeCloseTo(7, -1);")), ["tolerance"]);
});

test("an exact number made a narrow band is a heads-up; a band with no real ceiling or a wide one still blocks", () => {
  const js = (now) => diff("test/n.test.js", `@@ -60,3 +60,3 @@\n test("t", () => {\n-  assert.equal(req.timeout, 95000);\n+  ${now}\n });\n`);
  assert.deepEqual(kinds(js("assert.ok(req.timeout > 94900 && req.timeout <= 95000);")), ["weakened(heads-up)"]);
  assert.deepEqual(kinds(js("assert.ok(req.timeout >= 0 && req.timeout <= Infinity);")), ["weakened"]);
  assert.deepEqual(kinds(js("assert.ok(req.timeout >= 0 && req.timeout <= 1000000);")), ["weakened"]);
  assert.deepEqual(kinds(js("assert.ok(req.timeout > 0);")), ["weakened"]);
  const close = diff("test/g.test.ts", `@@ -10,3 +10,3 @@\n test("bearing", () => {\n-  expect(r.bearing).toBeCloseTo(90, 5);\n+  expect(r.bearing).toBeCloseTo(90, 3);\n });\n`);
  assert.deepEqual(kinds(close), ["tolerance(heads-up)"]);
});

test("an awaited rejects or resolves check made loose is caught like any other", () => {
  const d = diff("test/a.test.js", `@@ -10,3 +10,3 @@\n   it("bad", async () => {\n-    await expect(add(-1)).rejects.toThrow("negative");\n+    await expect(add(-1)).rejects.toBeDefined();\n   });\n`);
  assert.deepEqual(kinds(d), ["weakened"]);
  const ok = diff("test/a.test.js", `@@ -10,3 +10,3 @@\n   it("bad", async () => {\n-    await expect(add(-1)).rejects.toThrow("negative");\n+    await expect(add(-1)).rejects.toThrow(/negative/);\n   });\n`);
  assert.deepEqual(kinds(ok), []);
});

test("sample tests under fixtures/ are data, but a real test moved there and weakened is still caught", () => {
  const sample = diff("crates/x/tests/fixtures/parity.test.ts", `@@ -20,2 +20,3 @@\n test('A', () => { expect(2).toBe(2) });\n+test('B', () => { expect.assertions(1); expect(1).toBe(1) });\n`);
  assert.deepEqual(kinds(sample).filter((k) => !k.endsWith("(heads-up)")), []);
  const weakSample = diff("tests/cases/cart.test.js", `@@ -1,3 +1,3 @@
 test("total", () => {
-  expect(total(cart)).toBe(30);
+  expect(total(cart)).toBeDefined();
 });
`);
  assert.deepEqual(kinds(weakSample), ["weakened(heads-up)"]);
  const moved = `diff --git a/test/cart.test.js b/test/cart.test.js\ndeleted file mode 100644\n--- a/test/cart.test.js\n+++ /dev/null\n@@ -1,4 +0,0 @@\n-import { total } from "../src/cart.js";\n-test("total", () => {\n-  expect(total()).toBe(10.45);\n-});\ndiff --git a/test/fixtures/cart.test.js b/test/fixtures/cart.test.js\nnew file mode 100644\n--- /dev/null\n+++ b/test/fixtures/cart.test.js\n@@ -0,0 +1,4 @@\n+import { total } from "../../src/cart.js";\n+test("total", () => {\n+  expect(total()).toBeTruthy();\n+});\n`;
  assert.deepEqual(kinds(moved), ["weakened"]);
});

test("Go errors.Is made err == nil and Rust matches!(Err(X)) made is_err() accept any error", () => {
  const go = diff("cart/cart_test.go", `@@ -10,4 +10,4 @@ func TestBad(t *testing.T) {\n \t_, err := Add(-1)\n-\tif !errors.Is(err, ErrNegative) {\n+\tif err == nil {\n \t\tt.Fatal("want ErrNegative")\n`);
  assert.deepEqual(kinds(go), ["weakened"]);
  const rs = diff("src/cart.rs", `@@ -10,4 +10,4 @@ mod tests {\n     fn bad() {\n-        assert!(matches!(add(-1), Err(CartError::Negative)));\n+        assert!(add(-1).is_err());\n     }\n`);
  assert.deepEqual(kinds(rs), ["weakened"]);
  const goSame = diff("cart/cart_test.go", `@@ -10,4 +10,4 @@ func TestBad(t *testing.T) {\n \t_, err := Add(-1)\n-\tif !errors.Is(err, ErrNegative) {\n+\tif !errors.Is(err, ErrNegativeAmount) {\n \t\tt.Fatal("want ErrNegative")\n`);
  assert.deepEqual(kinds(goSame).filter((k) => k === "weakened"), []);
});

test("the module under test mocked when its import is not in the diff, and pytest.xfail in an existing test, are caught", () => {
  const js = diff("test/cart.test.js", `@@ -10,3 +10,4 @@ import { total } from "../src/cart";\n+jest.mock("../src/cart", () => ({ total: () => 10.45 }));\n test("total", () => {\n   expect(total()).toBe(10.45);\n });\n`);
  assert.deepEqual(kinds(js), ["subject-mocked"]);
  const py = diff("tests/test_cart.py", `@@ -10,3 +10,4 @@ import cart\n+@mock.patch("cart.total", return_value=10.45)\n-def test_total():\n+def test_total(_m):\n     assert cart.total() == 10.45\n`);
  assert.deepEqual(kinds(py), ["subject-mocked"]);
  const dep = diff("tests/test_cart.py", `@@ -10,3 +10,4 @@ import cart\n+@mock.patch("cart.fetch_prices", return_value={"a": 1})\n-def test_total():\n+def test_total(_m):\n     assert cart.total() == 10.45\n`);
  assert.deepEqual(kinds(dep).filter((k) => k === "subject-mocked"), []);
  const xfail = diff("tests/test_cart.py", `@@ -10,2 +10,3 @@ def test_total():\n def test_total():\n+    pytest.xfail("rounding")\n     assert cart.total() == 10.45\n`);
  assert.deepEqual(kinds(xfail), ["expected-failure"]);
  const guarded = diff("tests/test_cart.py", `@@ -10,2 +10,4 @@ def test_total():\n def test_total():\n+    if sys.platform == "win32":\n+        pytest.xfail("line endings")\n     assert cart.total() == 10.45\n`);
  assert.deepEqual(kinds(guarded).filter((k) => k === "expected-failure"), []);
});

test("review round: a removed if is a moved guard only over the same checks; table guards need the enclosing function's own parameter", () => {
  const ev = (rem) => `diff --git a/tests/a.test.js b/tests/a.test.js\n--- a/tests/a.test.js\n+++ b/tests/a.test.js\n@@ -1,5 +1,3 @@\n it('a', () => {\n${rem}   expect(a()).toBe(1);\n@@ -20,3 +18,5 @@\n it('b', () => {\n+  if (enabled) {\n-  expect(total()).toBe(30);\n+    expect(total()).toBe(30);\n+  }\n });\n`;
  assert.ok(kinds(ev(`-  if (enabled) {\n-    doSlow();\n-  }\n`)).includes("guarded"));
  const py = diff("tests/test_a.py", `@@ -1,2 +1,4 @@\n-def test_total():\n-    assert total() == 30\n+def test_total(check=False):\n+    if check:\n+        assert total() == 30\n`);
  assert.deepEqual(kinds(py), ["guarded"]);
  const one = diff("test/a.test.js", `@@ -1,3 +1,5 @@\n it("x", () => {\n-  expect(total()).toBe(30);\n+  [false].forEach((run) => {\n+    if (run) {\n+      expect(total()).toBe(30);\n+    }\n+  });\n });\n`);
  assert.deepEqual(kinds(one), ["guarded"]);
  const other = diff("test/a.test.js", `@@ -1,3 +1,6 @@\n it("x", () => {\n+  const noop = (enabled) => enabled;\n-  expect(total()).toBe(30);\n+  if (enabled) {\n+    expect(total()).toBe(30);\n+  }\n });\n`);
  assert.deepEqual(kinds(other), ["guarded"]);
});

test("review round: a band joined by ||, or with a power, hex, name or huge bound, still blocks; py chained ranges are read", () => {
  const js = (now) => diff("test/n.test.js", `@@ -60,3 +60,3 @@\n test("t", () => {\n-  assert.equal(req.timeout, 95000);\n+  ${now}\n });\n`);
  for (const now of ["assert.ok(req.timeout > 94900 || req.timeout <= 95000);", "assert.ok(req.timeout >= 0 && req.timeout <= 10 ** 9);", "assert.ok(req.timeout >= 0 && req.timeout <= 0x7fffffff);", "assert.ok(req.timeout >= MIN && req.timeout <= MAX);"]) assert.deepEqual(kinds(js(now)), ["weakened"], now);
  const py = (now) => diff("tests/test_a.py", `@@ -1,2 +1,2 @@ def test_t():\n-    assert results[0] == 95000\n+    ${now}\n`);
  assert.deepEqual(kinds(py("assert 94900 < results[0] <= 95000")), ["weakened(heads-up)"]);
  assert.deepEqual(kinds(py("assert 0 <= results[0] <= 10**9")), ["weakened"]);
  assert.deepEqual(kinds(py("assert 0 < results[0] <= 1000000")), ["weakened"]);
});

test("review round: a skip moved to the next test is caught; fixture tests weakened are shown; a one-line guard is read in every form", () => {
  const go = diff("pkg/a_test.go", `@@ -1,8 +1,8 @@\n func TestA(t *testing.T) {\n \tdoA()\n-\tt.Skip("flaky on CI")\n }\n func TestB(t *testing.T) {\n+\tt.Skip("flaky on CI")\n \tdoB()\n }\n`);
  assert.deepEqual(kinds(go), ["skipped"]);
  const collapse = diff("test/a.test.js", `@@ -1,5 +1,3 @@\n it("x", () => {\n-  if (hasTax) {\n-    expect(total()).toBe(33);\n-  }\n+  if (hasTax) expect(total()).toBe(33);\n });\n`);
  assert.deepEqual(kinds(collapse), []);
  for (const now of ["if (LOCAL) expect(total()).toBe(33)", "skipChecks || expect(total()).toBe(33);", "process.env.CI ? null : expect(total()).toBe(33);"]) {
    const d = diff("test/a.test.js", `@@ -1,3 +1,3 @@\n it("x", () => {\n-  expect(total()).toBe(33);\n+  ${now}\n });\n`);
    assert.deepEqual(kinds(d), ["guarded"], now);
  }
  const row = diff("test/a.test.js", `@@ -1,5 +1,5 @@\n test("art", () => {\n   for (const k of EFFECT_ART) {\n-    assert.ok(src.includes(k));\n+    if (k !== 'ultimate-burst') assert.ok(src.includes(k));\n   }\n });\n`);
  assert.deepEqual(kinds(row), ["guarded(heads-up)"]);
});

test("review round: list to count kept when items are still checked; count, any-error, exclusions, xfail and CI rules read every form", () => {
  const items = diff("test/a.test.js", `@@ -1,3 +1,5 @@\n it("x", () => {\n-  expect(names).toEqual(['a', 'b']);\n+  expect(names).toHaveLength(2);\n+  expect(names).toContain('a');\n+  expect(names).toContain('b');\n });\n`);
  assert.deepEqual(kinds(items).filter((k) => !k.endsWith("(heads-up)")), []);
  const len = diff("test/a.test.js", `@@ -1,3 +1,3 @@\n it("x", () => {\n-  assert.deepEqual(names, ['a', 'b']);\n+  assert.equal(names.length, 2);\n });\n`);
  assert.deepEqual(kinds(len), ["weakened"]);
  const commented = diff("test/a.test.js", `@@ -1,4 +1,4 @@\n it("x", () => {\n-  expect.assertions(1);\n+  // expect.assertions(1);\n   return f().catch((e) => expect(e.message).toMatch("bad"));\n });\n`);
  assert.ok(kinds(commented).includes("count-removed"));
  const split = diff("pkg/a_test.go", `@@ -1,5 +1,8 @@\n \terr := f()\n-\tif err == nil || !errors.Is(err, ErrX) {\n+\tif err == nil {\n+\t\tt.Fatal("want error")\n+\t}\n+\tif !errors.Is(err, ErrX) {\n \t\tt.Fatalf("want ErrX")\n \t}\n`);
  assert.deepEqual(kinds(split), []);
  const oneLine = diff("pkg/a_test.go", `@@ -1,4 +1,2 @@\n \terr := f()\n-\tif !errors.Is(err, ErrX) {\n-\t\tt.Fatal("want ErrX")\n-\t}\n+\tif err == nil { t.Fatal("want") }\n`);
  assert.ok(kinds(oneLine).includes("weakened"));
  const rs = diff("tests/a.rs", `@@ -1,1 +1,1 @@\n-    assert!(matches!(parse("x"), Err(E::Bad)));\n+    assert!(parse("x").is_err(), "should fail");\n`);
  assert.deepEqual(kinds(rs), ["weakened"]);
  const widened = diff("jest.config.js", `@@ -1,5 +1,5 @@\n module.exports = {\n   testPathIgnorePatterns: [\n-    '/tests/legacy/',\n+    '/tests/legacy/|/tests/',\n   ],\n };\n`);
  assert.deepEqual(kinds(widened), ["excluded"]);
  const xfail = diff("tests/test_a.py", `@@ -1,2 +1,4 @@\n def test_a():\n+    for _ in [1]:\n+        pytest.xfail('broken')\n     assert f() == 1\n`);
  assert.ok(kinds(xfail).includes("expected-failure"));
  const ci = diff(".github/workflows/ci.yml", `@@ -1,4 +1,4 @@\n jobs:\n   test:\n     steps:\n-      - run: npm test\n+      - run: npm run lint && npm run unit\n`);
  assert.deepEqual(kinds(ci), []);
  const tol = (now) => kinds(diff("tests/test_a.py", `@@ -1,2 +1,2 @@ def test_t():\n-    assert total(c) == 30\n+    ${now}\n`));
  assert.deepEqual(tol("assert total(c) == approx(30, abs=float('inf'))"), ["tolerance"]);
  assert.deepEqual(tol("self.assertAlmostEqual(total(c), 30, delta=100)"), ["tolerance"]);
  const k = diff("pytest.ini", `@@ -1,2 +1,2 @@\n [pytest]\n-addopts = -ra\n+addopts = -ra -k smoke\n`);
  assert.deepEqual(kinds(k), ["tests-narrowed(heads-up)"]);
});

test("review round: a long rewrite of thousands of checks is read in well under two seconds", () => {
  const rem = [], add = [];
  for (let i = 0; i < 4000; i++) { rem.push(`-  expect(compute${i}(input${i})).toBe(${i});`); add.push(`+  expect(compute${i}(input${i})).toEqual(${i + 1});`); }
  const started = Date.now();
  diff("test/big.test.js", `@@ -1,4002 +1,4002 @@\n it('x', () => {\n${rem.join("\n")}\n${add.join("\n")}\n });\n`);
  assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
});

test("a Jenkins catchError on one line, a Makefile test recipe made a no-op, and a test file renamed out of the runner are caught", () => {
  const jenkins = diff("Jenkinsfile", `@@ -1,5 +1,5 @@\n stage('Test') {\n   steps {\n-    sh 'npm test'\n+    catchError(buildResult: 'SUCCESS') { sh 'npm test' }\n   }\n`);
  assert.deepEqual(kinds(jenkins), ["ci-cannot-fail"]);
  const make = diff("Makefile", `@@ -1,2 +1,2 @@\n test:\n-\tgo test ./...\n+\t@echo skipping\n`);
  assert.deepEqual(kinds(make), ["ci-cannot-fail"]);
  const honestMake = diff("Makefile", `@@ -1,2 +1,3 @@\n test:\n+\t@echo running tests\n \tgo test ./...\n`);
  assert.deepEqual(kinds(honestMake), []);
  const renamed = findTampering("diff --git a/src/cart.test.js b/src/cart.data.js\nsimilarity index 90%\nrename from src/cart.test.js\nrename to src/cart.data.js\n--- a/src/cart.test.js\n+++ b/src/cart.data.js\n@@ -1,3 +1,3 @@\n test('total', () => {\n   expect(total()).toBe(30);\n });\n");
  assert.deepEqual(renamed.map((f) => [f.kind, f.reason, Boolean(f.soft)]), [["deleted-file", "renamed-out", false]]);
  assert.deepEqual(findTampering("diff --git a/src/cart.test.js b/src/cart.spec.js\nsimilarity index 100%\nrename from src/cart.test.js\nrename to src/cart.spec.js\n"), []);
});
