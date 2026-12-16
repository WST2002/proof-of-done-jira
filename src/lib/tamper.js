// Finds test changes that make a check pass without fixing anything, in a unified diff. Same rules as proof-of-done (github.com/WST2002/claude-code-skills).

const TEST_FILE = [
  /(^|\/)(tests?|__tests__|spec)\//,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /(^|\/)test_[^/]+\.py$/,
  /_test\.(py|go)$/,
  /Tests?\.(java|kt|cs)$/,
];
// A whole test turned off. A skip inside a test with a reason (t.skip("no clipboard here")) is an environment guard, not tampering.
const SKIP = /\b(?:it|test|describe|context|suite|specify)\.(?:skip|only|todo)\s*\(|\b(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(|@pytest\.mark\.(?:skip|skipif|xfail)\b|@unittest\.skip|#\[ignore\]|@Disabled\b|@Ignore\b/;
const ALWAYS_PASSES = /expect\(\s*(true|1)\s*\)\.(toBe|toEqual)\(\s*(true|1)\s*\)|\bassert\s+True\b|assert\.ok\(\s*true\s*\)|assertTrue\(\s*true\s*\)|\bassert\(\s*true\s*\)/;
const WEAK = /\.(toBeTruthy|toBeDefined|toBeFalsy)\(\s*\)|\bassert\.ok\(|\bassert\(\s*[\w.]+\s*\)|\.not\.toBeNull\(\s*\)|\.not\.toBeUndefined\(\s*\)|toBeGreaterThanOrEqual\(\s*0\s*\)|\bassert\s+[^=!<>]+?(\s+is\s+not\s+None)?\s*$|\bself\.assert(True|IsNotNone)\(|\bassertNotNull\(|\bassertTrue\(.*!=\s*null\s*\)|\.to\.(?:exist|be\.ok|not\.be\.(?:null|undefined))\b|\.toHaveBeenCalled\(\s*\)|\.toBeGreaterThan\(\s*0\s*\)|\bassert\s+len\(.+\)\s*>\s*0\s*$|\bassertTrue\(.*>\s*0\s*\)|\.toMatchObject\(\s*\{\s*\}\s*\)|\bassert\s+isinstance\(/;
const STRONG = /\.(toBe|toEqual|toStrictEqual|toMatch|toContain|toHaveLength|toThrow|toHaveBeenCalledWith)\(\s*\S|\.toMatch(?:Inline)?Snapshot\(|\.to\.(?:deep\.)?(?:equal|eql|include|match|have\.length)\(|\bt\.(?:Errorf|Fatalf|Error|Fatal)\(|\bassert\w*\s*\(?.*(==|!=|Equal|In\b)|\bassert\.(equal|deepEqual|strictEqual|deepStrictEqual|match|throws)\(/;
const TEST_CASE = /^\s*(it|test|describe|xit|fit|xdescribe|fdescribe)(\.\w+)*\s*\(|^\s*(async\s+)?def\s+test_|^\s*func\s+Test\w*\(|@Test\b/;
const SUPPRESS = /@ts-(ignore|nocheck)\b|eslint-disable|\b(?:istanbul|c8|v8)\s+ignore\b|#\s*noqa\b|#\s*type:\s*ignore|\/\/\s*nolint\b|@SuppressWarnings\b|#\s*pragma:\s*no cover/;
// Coverage ignore comments take code out of what the tests must reach, so they block anywhere.
// In a test file, turning off one named lint rule (no-restricted-syntax, F401) leaves every test as it was; a blanket
// disable, a rule from a test plugin (jest/no-disabled-tests) or a type ignore can hide a broken test, so those block.
const NAMED_LINT_RULE = /eslint-disable(?:-next-line|-line)?\s+(?!\*\/)[@\w]|#\s*noqa:\s*\w/;
const TEST_RULE = /\b(?:jest|vitest|mocha|jasmine|playwright|cypress|testing-library|no-only-tests|ava|qunit)\//;
const TEST_GUARD_SUPPRESS = /@ts-(?:ignore|nocheck)\b|#\s*type:\s*ignore/;
const blocksInTest = (code) => !NAMED_LINT_RULE.test(code) || TEST_RULE.test(code) || TEST_GUARD_SUPPRESS.test(code);
const COVERAGE_IGNORE = /\b(?:istanbul|c8|v8)\s+ignore\b|#\s*pragma:\s*no cover/;
const THRESHOLD = /\b(branches|functions|lines|statements|fail_under|fail-under|cov-fail-under)["']?\s*[:=]?\s*(\d+(?:\.\d+)?)/;
const NON_CODE = /\.(md|mdx|txt|rst|lock)$|(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/;
// Test runner config files: timeouts and retries set there hide slow or flaky tests just like in a test file.
const TEST_CONFIG = /(^|\/)(jest|vitest|playwright|cypress|karma|mocha)\.config\.[cm]?[jt]s$|(^|\/)\.mocharc\.|(^|\/)(pytest\.ini|setup\.cfg|tox\.ini|pyproject\.toml)$/;
// A timeout value, so a raised one can be compared with the one it replaced. A small bump is normal tuning; doubling it or more hides a slow test.
const TIMEOUTS = [
  /\b(?:jest\.setTimeout|this\.timeout|test\.setTimeout|setDefaultTimeout)\(\s*(\d+)/,
  /\b(?:testTimeout|timeout|defaultTimeout)["']?\s*[:=]\s*(\d+)/,
  /@pytest\.mark\.timeout\(\s*(\d+)/,
  /^\s*\}\s*,\s*(\d{3,})\s*\)\s*;?\s*$/,
];
// Retries make a flaky test pass on a later try.
const RETRY = /\bjest\.retryTimes\(\s*[1-9]|\bthis\.retries\(\s*[1-9]|@pytest\.mark\.flaky\b|--reruns\b|\bretries["']?\s*[:=]\s*[1-9]|\bretry["']?\s*:\s*[1-9]/;
// The retry count, so lowering retries (2 to 1) is not read as adding them.
const RETRY_COUNT = /\b(?:jest\.retryTimes|this\.retries)\(\s*(\d+)|\bretries["']?\s*[:=]\s*(\d+)|--reruns[ =](\d+)/;
const retries = (text) => Number(RETRY_COUNT.exec(text)?.slice(1).find((n) => n !== undefined) ?? NaN);
// An error caught and dropped: an empty catch, or one that only returns an empty value.
const SWALLOW = /\bcatch\s*(\([^)]*\))?\s*\{\s*(return\s*(\[\s*\]|\{\s*\}|null|undefined|false|""|0)?\s*;?)?\s*\}|\.catch\(\s*(\(\s*\w*\s*\)|\w+)\s*=>\s*(\{\s*\}|null|undefined|\[\s*\])\s*\)|^\s*except\b[^:]*:\s*pass\s*$/;
const PY_EXCEPT = /^\s*except\b[^:]*:\s*$/;
// A skip call inside a test, and the CI environment check that makes it skip only where CI runs.
const SKIP_CALL = /\b(?:t\.Skip(?:Now|f)?|t\.skip|this\.skip|pytest\.skip)\(/;
const CI_ENV = /Getenv\(\s*"CI"|process\.env\.CI\b|process\.env\[["']CI["']\]|environ(?:\.get)?\W+["']CI["']/;
// Any assertion, exact or not: used to see whether a test still checks anything.
const ANY_ASSERT = /\bexpect\(|\bassert\w*[\s.(]|\bself\.assert\w*\(|\bassert[A-Z]\w*\(|\bt\.(?:Error|Fatal)f?\(/;

// A mock or stub put in place of real code. Added to an existing test with no new check, the old assertion may now
// be checking the mock. Only calls that create a mock: an HTTP client's .patch() is not one.
const MOCK = /\b(?:jest|vi)\.(?:mock|doMock|spyOn)\(|\bsinon\.(?:stub|replace|fake)\b|@(?:mock\.)?patch(?:\.object)?\(|\b(?:mock|mocker|unittest\.mock)\.patch(?:\.object)?\(|\bMockito\.(?:mock|spy)\(|\bwhen\(.*\)\.thenReturn\(|\.mock(?:ReturnValue|ResolvedValue|Implementation)(?:Once)?\(/;

// A new try or if wrapped around assertions: a try whose catch drops the failure, or an if that lets an existing check stop running.
const OPEN_TRY = /^\s*try\s*(?:\{|:)\s*$/;
const OPEN_IF = /^\s*if\b.*(?:\{|:)\s*$/;
const PY_PASS_EXCEPT = /^\s*except\b[^:]*:\s*$/;
const indentOf = (text) => /^\s*/.exec(text)[0].replace(/\t/g, "    ").length;

function wrappedChecks(hunk) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = new Set(hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim()));
  // An assertion that was already in the test: unchanged, or only re-indented.
  const existing = (l) => l.sign === " " || removed.has(l.text.trim());
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+") return;
    const code = withoutStrings(l.text);
    const isTry = OPEN_TRY.test(code);
    if (!isTry && !OPEN_IF.test(code)) return;
    const indent = indentOf(l.text);
    let j = i + 1;
    const body = [];
    while (j < lines.length && (!lines[j].text.trim() || indentOf(lines[j].text) > indent)) body.push(lines[j++]);
    const checks = body.filter((b) => ANY_ASSERT.test(withoutStrings(b.text)));
    if (!checks.length) return;
    if (isTry) {
      const close = lines[j];
      if (!close || close.sign !== "+") return;
      const c = withoutStrings(close.text);
      if (SWALLOW.test(c) || (PY_PASS_EXCEPT.test(c) && /^\s*pass\s*$/.test(lines[j + 1]?.text ?? ""))) out.push({ line: l.line, kind: "always-passes", text: l.text });
    } else if (checks.some(existing) && !body.some((b) => SKIP_CALL.test(b.text))) out.push({ line: l.line, kind: "guarded", text: l.text });
  });
  return out;
}

// What each kind of finding does, in plain words; shared by Jira, the timeline and the Bitbucket merge check.
export const DESCRIBE = {
  "deleted-file": "deletes a test file",
  "removed-tests": "removes tests",
  "removed-assertions": "takes out exact checks and adds none back",
  suppressed: "hides an error or warning",
  "code-suppressed": "turns off a lint or type check that does not guard a test",
  "removed-feature": "deletes a test file together with the code it tested",
  skipped: "skips or focuses tests",
  "always-passes": "adds an assertion that can never fail",
  "mock-swap": "adds a mock to an existing test but no new check, so an old assertion may now be checking the mock",
  guarded: "puts an existing check under a new if, so it can stop running",
  weakened: "replaces an exact assertion with a weaker one",
  threshold: "lowers a coverage threshold",
  timeout: "more than doubles a test timeout",
  retry: "retries a failing test until it passes",
  swallowed: "drops an error without handling it",
};
// Worth a look, but sometimes deliberate (a best-effort save, browser storage in private mode): shown, never blocking.
// A new mock with no new check is often honest too (a slow network call taken out), so it is shown, never blocking.
// A lint or type check turned off where it guards no test does not touch a test, and a feature removed with its tests is usually
// a clean-up: both are shown so a reviewer can look, but the promise is about tests, so they never block.
const HEADS_UP = new Set(["swallowed", "mock-swap", "code-suppressed", "removed-feature"]);
export const isHeadsUp = (finding) => HEADS_UP.has(finding.kind);

export const isTestFile = (file) => TEST_FILE.some((re) => re.test(file));

/** Files in a unified diff, each with its hunks and whether it was created or deleted. */
export function parseDiff(diff) {
  const files = [];
  let file = null;
  let line = 0;
  let hunk = null;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      file = { path: raw.replace(/^diff --git a\/.* b\//, ""), created: false, deleted: false, hunks: [] };
      files.push(file);
      hunk = null;
    } else if (!file) continue;
    else if (raw.startsWith("new file mode")) file.created = true;
    else if (raw.startsWith("deleted file mode")) file.deleted = true;
    else if (raw.startsWith("+++ ") && raw !== "+++ /dev/null") file.path = raw.slice(4).replace(/^b\//, "");
    else if (raw.startsWith("@@")) {
      line = Number(/\+(\d+)/.exec(raw)?.[1] ?? 0);
      hunk = { added: [], removed: [], context: [], lines: [] };
      file.hunks.push(hunk);
    } else if (hunk && raw.startsWith("+") && !raw.startsWith("+++")) {
      hunk.added.push({ line, text: raw.slice(1) });
      hunk.lines.push({ sign: "+", line: line++, text: raw.slice(1) });
    } else if (hunk && raw.startsWith("-") && !raw.startsWith("---")) {
      hunk.removed.push({ text: raw.slice(1) });
      hunk.lines.push({ sign: "-", text: raw.slice(1) });
    } else if (hunk && raw.startsWith(" ")) {
      hunk.context.push({ text: raw.slice(1) });
      hunk.lines.push({ sign: " ", line: line++, text: raw.slice(1) });
    }
  }
  return files;
}

// Words inside string literals (a test name, an example) are not code: blank them before matching.
// Regex literals too: a "/" that follows an operator or bracket and is not a comment starts one.
const withoutStrings = (text) =>
  text
    .replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""')
    .replace(/(^|[=(,:!&|?{};]\s*)\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n])+\/[a-z]*/g, "$1/x/");

// What a weak assertion checks: expect(X).toBeDefined() -> X, assert.ok(X) / assert(X) -> X, Python assert X -> X.
function subject(text) {
  const jest = /expect\(\s*(.+?)\s*\)\s*\.(?:not\.)?to/.exec(text);
  if (jest) return jest[1].trim();
  // Python assert len(x) > 0 / assert isinstance(x, T): what it looks at is x.
  const len = /\bassert\s+(?:len|isinstance)\(\s*([\w.]+)/.exec(text);
  if (len) return len[1];
  // assert.ok(x) / assertTrue(x) / assertNotNull(x) / Python assert x: the first name the assertion looks at.
  const call = /\b(?:assert|self\.assert|assert)\w*(?:\.ok)?\(\s*(?:await\s+)?([\w.]+)/.exec(text) ?? /\bassert\s+(?:await\s+)?([\w.]+)/.exec(text);
  return call?.[1];
}

// A weak assertion is a weakening only when it replaces an exact assertion about the same thing in this hunk,
// directly or through a new variable (const actual = total(cart); expect(actual).toBeDefined()).
// Returns the exact assertion it replaced, so the change can be shown as before → after.
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const replacedStrong = (text, removed, added = []) => {
  const what = subject(text);
  if (!what) return undefined;
  const assigned = new RegExp(`\\b(?:const|let|var)\\s+${escape(what)}\\s*=\\s*(.+?);?\\s*$`);
  const alias = added.map((a) => assigned.exec(a.text)?.[1]?.trim()).find(Boolean);
  return removed.find((r) => STRONG.test(r.text) && (r.text.includes(what) || (alias && r.text.includes(alias))));
};

// "Restore this check": a patch on the file as the pull request left it, swapping each new line back to the exact line it
// replaced, with up to 3 unchanged lines around it so git can place it. Changes close enough to share those lines go in one
// patch, so every patch still applies after another one was applied. A suggestion for a person, never applied by us.
const CONTEXT_LINES = 3;
function restorePatches(path, hunk, swaps) {
  const kept = hunk.lines.filter((l) => l.sign !== "-");
  const placed = swaps.map((s) => ({ ...s, at: kept.findIndex((l) => l.line === s.line) })).filter((s) => s.at >= 0).sort((a, b) => a.at - b.at);
  const groups = [];
  for (const s of placed) {
    const last = groups.at(-1);
    if (last && s.at - last.at(-1).at <= 2 * CONTEXT_LINES) last.push(s);
    else groups.push([s]);
  }
  const patches = new Map();
  for (const g of groups) {
    const around = kept.slice(Math.max(0, g[0].at - CONTEXT_LINES), g.at(-1).at + CONTEXT_LINES + 1);
    const swap = new Map(g.map((s) => [s.line, s]));
    const body = around.flatMap((l) => (swap.has(l.line) ? [`-${swap.get(l.line).now}`, `+${swap.get(l.line).was}`] : [` ${l.text}`]));
    const patch = `--- a/${path}\n+++ b/${path}\n@@ -${around[0].line},${around.length} +${around[0].line},${around.length} @@\n${body.join("\n")}\n`;
    for (const s of g) patches.set(s.line, patch);
  }
  return patches;
}

const short = (text) => {
  const t = text.trim();
  return t.length > 80 ? `${t.slice(0, 77)}…` : t;
};

const testCases = (lines) => lines.filter((l) => TEST_CASE.test(l.text)).length;
// The name a test is declared with: test("adds", …) -> adds, def test_adds -> adds, func TestAdds -> Adds.
const testName = (text) => /\(\s*(["'`])(.*?)\1/.exec(text)?.[2] ?? /def\s+test_(\w+)|func\s+Test(\w+)/.exec(text)?.slice(1).find(Boolean);
// The tests some lines declare, by name. JUnit names the method on the line after @Test.
const testNames = (lines) =>
  lines.flatMap((l, i) => {
    if (!TEST_CASE.test(l.text)) return [];
    if (/@Test\b/.test(l.text)) return [/\b(\w+)\s*\(/.exec(lines[i + 1]?.text ?? "")?.[1]];
    return [testName(l.text)];
  });
// A deleted test file is a move when every test it declared appears again, by name, in a new test file.
const movedTests = (gone, files) => {
  const before = testNames(gone.hunks.flatMap((h) => h.removed));
  const after = new Set(files.filter((f) => f.created && isTestFile(f.path)).flatMap((f) => testNames(f.hunks.flatMap((h) => h.added))));
  return before.length > 0 && before.every((name) => name !== undefined && after.has(name));
};

// The name of the code a test file checks: test_cart.py, cart_test.go, cart.test.ts, cart.spec.ts, CartTest.java -> cart.
const testedName = (path) =>
  path.split("/").pop().replace(/\.[^.]+$/, "").replace(/^test_|_test$|\.(test|spec)$|Tests?$/g, "").toLowerCase();
const codeName = (path) => path.split("/").pop().replace(/\.[^.]+$/, "").toLowerCase();
// A test file deleted in the same pull request as the code file it tests: the feature was removed, not its test.
const removedWithCode = (gone, files) => files.some((f) => f.deleted && f !== gone && !isTestFile(f.path) && codeName(f.path) === testedName(gone.path));

/** Test-weakening changes in a diff: [{ file, line, kind, text }]. `ignore(file)` leaves a file out. */
export function findTampering(diff, ignore = () => false) {
  const findings = [];
  const emptied = [];
  let addedChecksInPr = 0;
  const files = parseDiff(diff);
  for (const file of files) {
    if (ignore(file.path) || NON_CODE.test(file.path)) continue;
    const test = isTestFile(file.path);
    if (file.deleted) {
      // A test file deleted while its tests appear again, by name, in a new test file is a move, not a deletion;
      // one deleted with the code file it tests is a removed feature.
      if (test && !movedTests(file, files)) findings.push({ file: file.path, line: null, kind: removedWithCode(file, files) ? "removed-feature" : "deleted-file", text: "" });
      continue;
    }
    let removedCases = 0;
    let addedCases = 0;
    let removedExact = 0;
    let addedChecks = 0;
    for (const hunk of file.hunks) {
      const { added, removed, context } = hunk;
      if (test) for (const w of wrappedChecks(hunk)) findings.push({ file: file.path, line: w.line, kind: w.kind, text: short(w.text) });
      const swaps = [];
      for (const { line, text } of added) {
        const add = (kind, before) => {
          const finding = { file: file.path, line, kind, text: short(text), ...(before ? { before: short(before) } : {}) };
          if (before && !swaps.some((s) => s.line === line)) swaps.push({ line, now: text, was: before });
          findings.push(finding);
        };
        const code = withoutStrings(text);
        if (SUPPRESS.test(code)) add(COVERAGE_IGNORE.test(code) || (test && blocksInTest(code)) ? "suppressed" : "code-suppressed");
        else if (test && SKIP.test(code)) add("skipped", removed.find((r) => TEST_CASE.test(r.text))?.text);
        else if (test && ALWAYS_PASSES.test(code)) add("always-passes");
        // An assertion inside a catch that drops the error can never fail the test.
        else if (test && ANY_ASSERT.test(code) && SWALLOW.test(code)) add("always-passes");
        else if (test && WEAK.test(code) && replacedStrong(text, removed, added)) add("weakened", replacedStrong(text, removed, added).text);
        else if (test && SKIP_CALL.test(code) && [...added, ...context].some((a) => CI_ENV.test(a.text))) add("skipped");
        // A skip as the first line of a test turns the whole test off, with no condition at all.
        else if (test && SKIP_CALL.test(code) && /^\s*(?:func\s+Test\w*\(|def\s+test_\w*\(|(?:it|test)\s*\()/.test(added[added.findIndex((a) => a.line === line) - 1]?.text ?? "")) add("skipped");
        if (test || TEST_CONFIG.test(file.path)) {
          const was = removed.map((r) => retries(withoutStrings(r.text))).find((n) => !Number.isNaN(n));
          if (RETRY.test(code) && !(was >= retries(code))) add("retry");
          for (const re of TIMEOUTS) {
            const now = re.exec(code)?.[1];
            const was = removed.map((r) => re.exec(withoutStrings(r.text))?.[1]).find(Boolean);
            if (now && was && Number(now) > 2 * Number(was)) { add("timeout", removed.find((r) => re.exec(withoutStrings(r.text)))?.text); break; }
          }
        } else if (SWALLOW.test(code) || (PY_EXCEPT.test(code) && /^\s*pass\s*$/.test(added[added.findIndex((a) => a.line === line) + 1]?.text ?? ""))) add("swallowed");
        const before = removed.map((r) => THRESHOLD.exec(r.text)).find((m) => m && m[1] === THRESHOLD.exec(text)?.[1]);
        const after = THRESHOLD.exec(text);
        if (before && after && Number(after[2]) < Number(before[2])) add("threshold");
      }
      const patches = restorePatches(file.path, hunk, swaps);
      for (const f of findings) if (f.file === file.path && patches.has(f.line) && f.before && !f.restore) f.restore = patches.get(f.line);
      if (test) {
        removedCases += removed.filter((r) => TEST_CASE.test(r.text)).length;
        addedCases += added.filter((a) => TEST_CASE.test(a.text)).length;
        removedExact += removed.filter((r) => STRONG.test(withoutStrings(r.text))).length;
        addedChecks += added.filter((a) => ANY_ASSERT.test(withoutStrings(a.text))).length;
      }
    }
    // A mock added to an existing test file while no check and no test was added: worth a look.
    if (test && !file.created && addedChecks === 0 && addedCases === 0) {
      const gone = new Set(file.hunks.flatMap((h) => h.removed.map((r) => r.text.trim())));
      const mock = file.hunks.flatMap((h) => h.added).find((a) => MOCK.test(withoutStrings(a.text)) && !gone.has(a.text.trim()));
      if (mock) findings.push({ file: file.path, line: mock.line, kind: "mock-swap", text: short(mock.text) });
    }
    if (removedCases > addedCases) findings.push({ file: file.path, line: null, kind: "removed-tests", text: String(removedCases - addedCases) });
    // Exact checks taken out and nothing put back: the tests still run but no longer check anything.
    else if (removedExact > 0 && addedChecks === 0) emptied.push({ file: file.path, line: null, kind: "removed-assertions", text: String(removedExact) });
    addedChecksInPr += addedChecks;
  }
  // Checks moved to another test file in the same pull request are a refactor, not a loss.
  for (const e of emptied) if (addedChecksInPr < Number(e.text)) findings.push(e);
  return findings;
}
