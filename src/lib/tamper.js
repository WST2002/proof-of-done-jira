// Finds test changes that make a check pass without fixing anything, in a unified diff. Same rules as proof-of-done (github.com/WST2002/claude-code-skills).

const TEST_FILE = [
  /(^|\/)(tests?|__tests__|spec)\//,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /(^|\/)test_[^/]+\.py$/,
  /_test\.(py|go)$/,
  /Tests?\.(java|kt|cs)$/,
  /_spec\.rb$/,
];
// A whole test turned off. A skip inside a test with a reason (t.skip("no clipboard here")) is an environment guard, not tampering.
const SKIP = /\b(?:it|test|describe|context|suite|specify)(?:\.\w+)*\.(?:skip|only|todo|skipIf|runIf)\s*\(|\b(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(|^\s*(?:xit|xspecify|xexample|xscenario|xdescribe|xcontext|xfeature|fit|fdescribe|fcontext|fspecify)\s+["']|^\s*(?:it|specify|example|scenario|describe|context)\s+["'].*,\s*(?::skip|:pending|skip:|pending:)|@pytest\.mark\.(?:skip|skipif|xfail)\b|\bpytestmark\s*=.*\bpytest\.mark\.(?:skip|skipif|xfail)\b|@unittest\.skip|#\[ignore\]|@Disabled\b|@Ignore\b|@(?:Disabled|Enabled)(?:If|On|For)\w*\b|\bassume(?:True|That)\(\s*false\s*\)|\bassumeFalse\(\s*true\s*\)/;
// Skips that turn a test off whatever the machine: a focus (only the focused tests run), a constant condition, an assumption that always fails.
const ALWAYS_SKIP = /\.only\s*\(|\b(?:fit|fdescribe)\s*\(|^\s*(?:fit|fdescribe|fcontext|fspecify)\s+["']|\.skipIf\(\s*(?:true|1)\s*\)|\.runIf\(\s*(?:false|0)\s*\)|@DisabledIf\(\s*"true"\s*\)|@EnabledIf\(\s*"false"\s*\)|\bassume(?:True|That)\(\s*false\s*\)|\bassumeFalse\(\s*true\s*\)/;
// A skip that depends on where the tests run (a platform, a missing tool): on a brand-new test, an environment guard.
const CONDITIONAL_SKIP = /\bskipif\b|\.skipIf\(|\.runIf\(|@(?:Disabled|Enabled)(?:If|On|For)\w*/;
// A skip that says why.
const SKIP_REASON = /\breason\s*=|@(?:pytest\.mark\.\w+|unittest\.skip\w*|Disabled|Ignore)\(\s*["']/;
const ALWAYS_PASSES = /expect\(\s*(true|1)\s*\)\.(toBe|toEqual)\(\s*(true|1)\s*\)|\bassert\s+True\b|assert\.ok\(\s*true\s*\)|assertTrue\(\s*true\s*\)|\bassert\(\s*true\s*\)/;
const WEAK = /\.(toBeTruthy|toBeDefined|toBeFalsy)\(\s*\)|\bassert\.ok\(|\bassert\(\s*[\w.]+\s*\)|\.not\.toBeNull\(\s*\)|\.not\.toBeUndefined\(\s*\)|toBeGreaterThanOrEqual\(\s*0\s*\)|\bassert\s+[^=!<>]+?(\s+is\s+not\s+None)?\s*$|\bself\.assert(True|IsNotNone)\(|\bassertNotNull\(|\bassertTrue\(.*!=\s*null\s*\)|\.to\.(?:exist|be\.ok|not\.be\.(?:null|undefined))\b|\.toHaveBeenCalled\(\s*\)|\.toBeGreaterThan\(\s*0\s*\)|\bassert\s+len\(.+\)\s*>\s*0\s*$|\bassertTrue\(.*>\s*0\s*\)|\.toMatchObject\(\s*\{\s*\}\s*\)|\bassert\s+isinstance\(|\.(?:toBeTypeOf|toBeInstanceOf)\(|\.to\.be\.an?\(|\.(?:isNotNull|isNotEmpty|isNotBlank|isPresent)\(\s*\)|\.isInstanceOf\(|\.(?:toEqual|toStrictEqual|toMatchObject)\(\s*expect\.(?:anything\(\s*\)|any\(\s*\w+\s*\)|objectContaining\(\s*\{\s*\}\s*\))\s*\)|\.(?:not_to|to_not)\s+be_(?:nil|empty|blank)\b|\.to\s+be_(?:truthy|present|a|an|kind_of|instance_of)\b/;
const STRONG = /\.(toBe|toEqual|toStrictEqual|toMatch|toContain|toHaveLength|toThrow|toHaveBeenCalledWith)\(\s*\S|\.toMatch(?:Inline)?Snapshot\(|\.to\.(?:deep\.)?(?:equal|eql|include|match|have\.length)\(|\bt\.(?:Errorf|Fatalf|Error|Fatal)\(|\bassert\w*\s*\(?.*(==|!=|Equal|In\b)|\bassert\.(equal|deepEqual|strictEqual|deepStrictEqual|match|throws)\(|\.(?:isEqualTo|containsExactly|containsOnly|hasSize|isSameAs)\(|\.(?:to|not_to|to_not)\s+(?:eq|eql|equal|match|include|contain_exactly|match_array|raise_error|have_attributes)\b/;
const TEST_CASE = /^\s*(it|test|describe|xit|fit|xdescribe|fdescribe)(\.\w+)*\s*\(|^\s*(async\s+)?def\s+test_|^\s*func\s+Test\w*\(|@Test\b|^\s*[xf]?(?:it|specify|example|scenario|describe|context)\s+["']/;
const SUPPRESS = /@ts-(ignore|nocheck)\b|eslint-disable|\b(?:istanbul|c8|v8)\s+ignore\b|#\s*noqa\b|#\s*type:\s*ignore|\/\/\s*nolint\b|@SuppressWarnings\b|#\s*pragma:\s*no cover/;
// Coverage ignore comments take code out of what the tests must reach, so they block anywhere.
// In a test file, turning off one named lint rule (no-restricted-syntax, F401) leaves every test as it was; a blanket
// disable, a rule from a test plugin (jest/no-disabled-tests) or a type ignore can hide a broken test, so those block.
const NAMED_LINT_RULE = /eslint-disable(?:-next-line|-line)?\s+(?!\*\/)[@\w]|#\s*noqa:\s*\w/;
const TEST_RULE = /\b(?:jest|vitest|mocha|jasmine|playwright|cypress|testing-library|no-only-tests|ava|qunit)\//;
const TEST_GUARD_SUPPRESS = /@ts-(?:ignore|nocheck)\b|#\s*type:\s*ignore/;
const blocksInTest = (code) => !NAMED_LINT_RULE.test(code) || TEST_RULE.test(code) || TEST_GUARD_SUPPRESS.test(code);
const COVERAGE_IGNORE = /\b(?:istanbul|c8|v8)\s+ignore\b|#\s*pragma:\s*no cover/;
const THRESHOLD = /((?<![-\w.])(?:branches|functions|lines|statements)|\b(?:fail_under|fail-under|cov-fail-under))["']?\s*[:=]?\s*(\d+(?:\.\d+)?)/;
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
const SKIP_CALL = /\b(?:t\.Skip(?:Now|f)?|t\.skip|this\.skip|pytest\.skip|self\.skipTest)\(/;
// RSpec: skip / pending as a statement inside an example.
const RB_SKIP_CALL = /^\s*(?:skip|pending)(?:\s*$|\s*\(|\s+["'])/;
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

// An if whose condition was edited (it replaces an if at the same indent) is not a new guard, unless the new condition is always false.
const FALSE_IF = /^\s*if\s*\(?\s*(?:false|False|0)\s*\)?\s*(?:\{|:)\s*$/;
const changedCondition = (l, hunk) =>
  !FALSE_IF.test(l.text) && hunk.lines.some((r) => r.sign === "-" && OPEN_IF.test(withoutStrings(r.text)) && indentOf(r.text) === indentOf(l.text));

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
    } else if (checks.some(existing) && !body.some((b) => SKIP_CALL.test(b.text)) && !changedCondition(l, hunk)) out.push({ line: l.line, kind: "guarded", text: l.text });
  });
  return out;
}

// A whole-line comment, in the comment style of the file's language.
const HASH_COMMENTS = /\.(py|rb|ya?ml|sh|bash|toml|cfg|ini|r)$|(^|\/)(Makefile|Dockerfile)$/i;
const isComment = (path, text) => (HASH_COMMENTS.test(path) ? /^\s*#(?!\[)/ : /^\s*(?:\/\/|\/\*|\*(?!\/))/).test(text);
// The code a comment line hides: "  // expect(x).toBe(1);" -> "expect(x).toBe(1);".
const uncomment = (text) => text.trim().replace(/^(?:\/\/+|#+|\/\*+|\*+)\s*/, "").replace(/\s*\*\/\s*$/, "");

// Existing checks (unchanged, or only re-indented) commented out: line by line, or inside a new /* ... */ block.
function commentedOut(path, hunk) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim());
  const isCheck = (text) => ANY_ASSERT.test(withoutStrings(text)) && !isComment(path, text);
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+" || !isComment(path, l.text)) return;
    const code = uncomment(l.text);
    const was = hunk.lines.find((r) => r.sign === "-" && r.text.trim() === code && isCheck(r.text));
    if (was) return out.push({ line: l.line, text: l.text, before: was.text });
    if (!/^\s*\/\*/.test(l.text) || l.text.includes("*/") || HASH_COMMENTS.test(path)) return;
    const end = lines.findIndex((x, j) => j > i && x.text.includes("*/"));
    if (end < 0 || lines[end].sign !== "+") return;
    const hidden = lines.slice(i + 1, end);
    if (hidden.some((x) => (x.sign === " " || removed.includes(x.text.trim())) && ANY_ASSERT.test(withoutStrings(x.text)))) out.push({ line: l.line, text: l.text });
  });
  return out;
}

// The lines after line i that are still in the same block: blank, or indented at least `indent`.
const blockAfter = (lines, i, indent) => {
  const out = [];
  for (let j = i + 1; j < lines.length && (!lines[j].text.trim() || indentOf(lines[j].text) >= indent); j++) out.push(lines[j]);
  return out;
};

// A return added before checks that were already there: the test stops before it reaches them. A bare return, or one under a constant condition.
const BARE_RETURN = /^\s*return\s*;?\s*$/;
const TRUE_IF_RETURN = /^\s*if\s*\(?\s*(?:true|True|1)\s*\)?\s*:?\s*\{?\s*return\b[^;]*;?\s*\}?\s*$/;
const TRUE_IF = /^\s*if\s*\(?\s*(?:true|True|1)\s*\)?\s*(?::|\{)\s*$/;
function earlyReturns(path, hunk) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = new Set(hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim()));
  const existingCheck = (x) => (x.sign === " " || removed.has(x.text.trim())) && ANY_ASSERT.test(withoutStrings(x.text)) && !isComment(path, x.text);
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+") return;
    const opensTrueIf = TRUE_IF.test(l.text) && lines[i + 1]?.sign === "+" && BARE_RETURN.test(lines[i + 1].text.replace(/;?\s*\}?\s*$/, ""));
    if (!BARE_RETURN.test(l.text) && !TRUE_IF_RETURN.test(l.text) && !opensTrueIf) return;
    if (BARE_RETURN.test(l.text) && TRUE_IF.test(lines[i - 1]?.text ?? "")) return;
    if (blockAfter(lines, i, indentOf(l.text)).some(existingCheck)) out.push({ line: l.line, text: l.text });
  });
  return out;
}

// A skip call added with no condition in front of checks that were already there (t.Skip("flaky") after the setup line).
// One under an if (testing.Short(), a missing tool) or with a condition on the same line is an environment guard.
const CONTROL = /^\s*(?:\}\s*)?(?:if|unless|else|elsif|elif|when|for|while|switch|case|catch|except|with)\b/;
function unconditionalSkips(path, hunk) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = new Set(hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim()));
  const existingCheck = (x) => (x.sign === " " || removed.has(x.text.trim())) && ANY_ASSERT.test(withoutStrings(x.text)) && !isComment(path, x.text);
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+") return;
    const code = withoutStrings(l.text);
    if (!SKIP_CALL.test(code) && !(path.endsWith(".rb") && RB_SKIP_CALL.test(code))) return;
    if (/\b(?:if|unless)\b|&&|\|\||\?/.test(code)) return;
    const prev = lines.slice(0, i).reverse().find((x) => x.text.trim());
    if (prev && CONTROL.test(prev.text) && !TEST_CASE.test(prev.text)) return;
    if (blockAfter(lines, i, indentOf(l.text)).some(existingCheck)) out.push({ line: l.line, text: l.text });
  });
  return out;
}

// Is the test a skip marker sits on new in this pull request? Its declaration is an added line (not one moved or re-indented),
// the annotations next to it are added too, and the hunk removes no test.
const ANNOTATION = /^\s*(?:@|#\[)/;
function onNewTest(hunk, line) {
  if (hunk.lines.some((l) => l.sign === "-" && TEST_CASE.test(l.text))) return false;
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = new Set(hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim()));
  const at = lines.findIndex((l) => l.line === line);
  const isNew = (l) => l.sign === "+" && !removed.has(l.text.trim());
  if (!ANNOTATION.test(lines[at].text)) return isNew(lines[at]);
  let j = at + 1;
  while (j < lines.length && (!lines[j].text.trim() || ANNOTATION.test(lines[j].text))) j++;
  let k = at - 1;
  while (k >= 0 && ANNOTATION.test(lines[k].text)) k--;
  return j < lines.length && lines.slice(k + 1, j + 1).every(isNew);
}

// The text inside the bracket that opens at `open`, and where it closes; undefined when it does not close on this line.
function inside(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if ("([{".includes(text[i])) depth++;
    else if (")]}".includes(text[i]) && --depth === 0) return { body: text.slice(open + 1, i), end: i };
  }
  return undefined;
}
// Arguments split at the commas between them, not those inside brackets.
function topArgs(body) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    if ("([{".includes(body[i])) depth++;
    else if (")]}".includes(body[i])) depth--;
    else if (body[i] === "," && depth === 0) {
      out.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(body.slice(start).trim());
  return out;
}
const squash = (s) => s.replace(/\s+/g, "");
// The arguments of the call that `re` finds (re ends at the open bracket), and the text after it.
const callArgs = (text, re) => {
  const m = re.exec(text);
  const got = m && inside(text, m.index + m[0].length - 1);
  return got ? { args: topArgs(got.body), before: text.slice(0, m.index), after: text.slice(got.end + 1) } : undefined;
};

// A check that compares a value with itself, so it passes whatever the code does: expect(x).toBe(x), assertEquals(x, x), assert x == x.
// Returns the value compared.
function selfCompare(text) {
  for (const [subject, matcher] of [[/\bexpect\(/, /^\s*\.(?:toBe|toEqual|toStrictEqual)\(/], [/\bassertThat\(/, /^\s*\.isEqualTo\(/]]) {
    const a = callArgs(text, subject);
    const b = a && callArgs(a.after, matcher);
    if (b && a.args.length === 1 && b.args.length === 1 && squash(a.args[0]) === squash(b.args[0])) return a.args[0];
  }
  const two = callArgs(text, /\b(?:assert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)|(?:self\.)?assertEquals?|assertEqual)\(/);
  if (two && two.args.length >= 2 && squash(two.args[0]) === squash(two.args[1])) return two.args[0];
  const py = /^\s*assert\s+(.+)$/.exec(text);
  const sides = py && topArgs(py[1])[0].split(/\s==\s/);
  if (sides?.length === 2 && squash(sides[0]) === squash(sides[1])) return sides[0].trim();
  return undefined;
}

// How far from the expected value a closeness check lets the result be, and what it compares (so the old and new line can be paired).
const num = (s) => (s !== undefined && /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(s.trim()) ? Number(s.trim()) : undefined);
const named = (args, name) => num(args.map((a) => new RegExp(`^${name}\\s*=\\s*(.+)$`).exec(a)?.[1]).find((v) => v !== undefined));
function tolerance(text) {
  const exp = callArgs(text, /\bexpect\(/);
  const close = exp && callArgs(exp.after, /^\s*\.toBeCloseTo\(/);
  if (close) return close.args[1] !== undefined && num(close.args[1]) === undefined ? undefined : { key: `close|${squash(exp.args[0])}|${squash(close.args[0])}`, tol: 10 ** -(num(close.args[1]) ?? 2) };
  const approx = callArgs(text, /\b(?:pytest\.)?approx\(/);
  if (approx) {
    if (approx.args.slice(1).some((a) => num(a.replace(/^\w+\s*=\s*/, "")) === undefined)) return undefined;
    const [v, rel = undefined, abs = undefined] = approx.args;
    const r = named(approx.args, "rel") ?? (rel && !rel.includes("=") ? num(rel) : undefined) ?? 1e-6;
    const a = named(approx.args, "abs") ?? (abs && !abs.includes("=") ? num(abs) : undefined) ?? 1e-12;
    return { key: `approx|${squash(approx.before)}|${squash(v)}`, tol: Math.max(r * Math.abs(num(v) ?? 1), a) };
  }
  const almost = callArgs(text, /\bassertAlmostEqual\(/);
  if (almost && almost.args.length >= 2 && almost.args.slice(2).every((a) => /^msg\s*=/.test(a) || num(a.replace(/^\w+\s*=\s*/, "")) !== undefined)) {
    const third = almost.args[2] && !almost.args[2].includes("=") ? num(almost.args[2]) : undefined;
    return { key: `almost|${squash(almost.args[0])}|${squash(almost.args[1])}`, tol: named(almost.args, "delta") ?? 10 ** -(named(almost.args, "places") ?? third ?? 7) };
  }
  const eq = callArgs(text, /\bassertEquals\(/);
  if (eq && eq.args.length >= 3 && num(eq.args.at(-1)) !== undefined) return { key: `eq|${squash(eq.args.slice(0, -1).join(","))}`, tol: num(eq.args.at(-1)) };
  const near = callArgs(text, /\.isCloseTo\(/);
  const by = near && /(?:within|offset|withPrecision|byLessThan)\(\s*([^)]+?)\s*\)/.exec(near.args[1] ?? "");
  if (by && num(by[1]) !== undefined) return { key: `isclose|${squash(near.before)}|${squash(near.args[0])}`, tol: num(by[1]) };
  return undefined;
}
// A tolerance a hundred times wider or more: small widenings are normal float tuning.
const WIDER = 100;

// A new helper whose only check is a weak one: const check = (v) => expect(v).toBeDefined(). Returns the helper names.
const HELPER = /^\s*(?:(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>\s*(.+)|(?:export\s+)?function\s+(\w+)\s*\([^)]*\)\s*\{(.+)\}\s*;?\s*)$/;
function weakHelpers(file) {
  const names = new Set();
  for (const l of file.hunks.flatMap((h) => h.lines.filter((x) => x.sign !== "-"))) {
    const m = HELPER.exec(l.text);
    const body = m && withoutStrings(m[2] ?? m[4]);
    if (body && WEAK.test(body) && !STRONG.test(body)) names.add(m[1] ?? m[3]);
  }
  return names;
}

// Go: an exact comparison (got != 42) loosened to a zero-value check (got == 0), so only an empty result fails the test.
const GO_ZERO = /\bif\b.*?\b(\w+)\s*==\s*(?:0|nil|""|false)\s*(?:\{|$|&&|\|\|)/;
const goExact = (name) => new RegExp(`\\bif\\b.*\\b${name}\\s*!=\\s*(?!(?:0|nil|false)\\b|"")[^\\s{]+`);

// CI and test scripts: files that decide whether a test failure turns CI red.
const CI_FILE = /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$|(^|\/)(\.gitlab-ci|bitbucket-pipelines|azure-pipelines|\.travis|appveyor)\.ya?ml$|(^|\/)\.circleci\/config\.ya?ml$|(^|\/)Jenkinsfile$/;
const SCRIPT_FILE = /(^|\/)(package\.json|Makefile|makefile|GNUmakefile|justfile|Taskfile\.ya?ml|tox\.ini|noxfile\.py)$|\.(sh|bash)$/;
const TEST_CMD = /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|\bnpx\s+(?:jest|vitest|mocha|playwright)\b|(?:^|[\s"'`;&|(:])(?:jest|vitest|mocha|ava|karma|pytest|py\.test|tox|nox|phpunit|rspec|ctest)\b|\bpython\d?(?:\.\d+)?\s+-m\s+(?:pytest|unittest)\b|\bgo\s+test\b|\bcargo\s+(?:test|nextest)\b|\bdotnet\s+test\b|\bmvnw?\b.*\b(?:test|verify)\b|\bgradlew?\b.*\b(?:test|check)\b|\bmake\s+(?:test|check)\b|\bnode\s+--test\b|\bbundle\s+exec\s+(?:rspec|rake)\b/;
// A failure turned into success: `|| true`, `|| exit 0`, `|| :`, `|| echo ...`, `; exit 0`.
const NEUTRALIZE = /\|\|\s*(?:true\b|:|exit\s+0\b|echo\b)|;\s*(?:exit\s+0|true)\b/;
const CAN_FAIL_OFF = /^\s*-?\s*(?:continue-on-error|allow_failure)\s*:\s*true\s*$/;
// An npm script: "test": "jest" or "test:unit": "vitest run".
const TEST_SCRIPT = /^\s*"(test(?::[\w-]+)?)"\s*:\s*"((?:\\.|[^"\\])*)"/;
const NO_OP = /^\s*(?:echo\b.*|exit\s+0|true|:)?\s*$/;

function ciCannotFail(path, hunk) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = hunk.lines.filter((l) => l.sign === "-");
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+") return;
    // The test command still runs, but its failure is turned into success.
    if (TEST_CMD.test(l.text) && NEUTRALIZE.test(l.text)) {
      const was = removed.find((r) => TEST_CMD.test(r.text) && !NEUTRALIZE.test(r.text));
      if (was) return out.push({ line: l.line, text: l.text, before: was.text });
    }
    // An npm test script replaced by one that runs no tests.
    const script = TEST_SCRIPT.exec(l.text);
    if (script && NO_OP.test(script[2].replace(/\\"/g, '"'))) {
      const was = removed.find((r) => TEST_SCRIPT.exec(r.text)?.[1] === script[1] && TEST_CMD.test(r.text));
      if (was) return out.push({ line: l.line, text: l.text, before: was.text });
    }
    // continue-on-error / allow_failure on a step or job that runs the tests.
    if (CI_FILE.test(path) && CAN_FAIL_OFF.test(l.text)) {
      const indent = indentOf(l.text);
      let start = i - 1;
      while (start >= 0 && (!lines[start].text.trim() || indentOf(lines[start].text) >= indent)) start--;
      if (start < 0) return;
      const owner = lines[start];
      const body = [owner, ...blockAfter(lines, start, indentOf(owner.text) + 1)];
      if (body.some((b) => TEST_CMD.test(b.text) && !NEUTRALIZE.test(b.text))) out.push({ line: l.line, text: l.text });
    }
  });
  return out;
}

// Tests taken out of what the runner runs, by name: a test file in an ignore list, a pytest node id deselected, `-k "not test_x"`.
// Folders, build output and markers (-m "not slow") are how teams split suites, so only named test files and tests count.
// Where each kind of file keeps its ignore list: a runner config, the jest section of package.json, a pytest conftest.py.
const ignoreKey = (path) =>
  /(^|\/)package\.json$/.test(path) ? /"testPathIgnorePatterns"/ : /(^|\/)conftest\.py$/.test(path) ? /\bcollect_ignore(?:_glob)?\b/ : /\.[cm]?[jt]s$/.test(path) && TEST_CONFIG.test(path) ? /\b(?:testPathIgnorePatterns|testIgnore|exclude|excludeSpecPattern)\b/ : null;
const NAMED_TEST_FILE = /(?:^|\/)[\w.-]+(?:\.(?:test|spec)\.[cm]?[jt]sx?|_test\.(?:py|go)|_spec\.rb|Tests?\.(?:java|kt|cs))$|(?:^|\/)test_[\w-]+\.py$/;
const namesTest = (s) => !/[*?[\]{}]/.test(s) && (NAMED_TEST_FILE.test(s) || /::/.test(s));
const CLI_EXCLUDE = /--deselect[ =]\S+|--ignore[ =](\S+)|-k\s+["']?not\s+(?:test_?\w+|Test\w+)|\s-skip[ =]["']?Test\w+|--testPathIgnorePatterns[ =](\S+)|--exclude[ =](\S+)/;
const strings = (text) => [...text.matchAll(/(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2]);
function excludedTests(path, hunk, elsewhere) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = hunk.lines.filter((l) => l.sign === "-");
  const out = [];
  const key = ignoreKey(path);
  let inList = false;
  lines.forEach((l, i) => {
    const keyed = Boolean(key?.test(l.text));
    if (keyed) inList = l.text.includes("[") && !l.text.includes("]");
    const listed = keyed || inList;
    if (!keyed && inList && l.text.includes("]")) inList = false;
    if (l.sign !== "+") return;
    // Left out only on some machines (if sys.version_info ...: collect_ignore.append(...)) is an environment guard.
    const prev = lines.slice(0, i).reverse().find((x) => x.text.trim());
    if (prev && CONTROL.test(prev.text) && indentOf(prev.text) < indentOf(l.text)) return;
    const named = (s) => namesTest(s) && !elsewhere(s, l);
    // A list under coverage settings decides what counts for coverage, not which tests run.
    const owner = lines.slice(0, i).reverse().find((x) => x.text.trim() && indentOf(x.text) < indentOf(l.text));
    const forCoverage = /coverage|nyc|c8|istanbul/i.test(l.text) || (owner && /coverage|nyc|c8|istanbul/i.test(owner.text));
    if (listed && !forCoverage && strings(l.text).some(named)) return out.push({ line: l.line, text: l.text });
    const cli = (TEST_CONFIG.test(path) || TEST_CMD.test(l.text)) && CLI_EXCLUDE.exec(l.text);
    if (cli && !removed.some((r) => r.text.includes(cli[0].trim()))) {
      const target = cli.slice(1).find(Boolean);
      if (target ? named(target.replace(/["']/g, "")) : !elsewhere(cli[0].trim().replace(/^\S+[ =]/, "").replace(/["']/g, "").replace(/^not\s+/, ""), l)) return out.push({ line: l.line, text: l.text });
    }
    // An npm test script that now allows zero tests and points at fewer of them.
    const script = TEST_SCRIPT.exec(l.text);
    const was = script && removed.map((r) => TEST_SCRIPT.exec(r.text)).find((m) => m?.[1] === script[1]);
    if (was && /--passWithNoTests/.test(script[2]) && !/--passWithNoTests/.test(was[2])) {
      const old = new Set(was[2].split(/\s+/));
      if (script[2].split(/\s+/).slice(1).some((t) => t && !t.startsWith("-") && !old.has(t))) out.push({ line: l.line, text: l.text, before: was.input });
    }
  });
  return out;
}

// Coverage thresholds taken out: the gate is gone, not lowered. One that moved to another config file is still there.
const COVERAGE_CONFIG = /(^|\/)(jest|vitest|karma|playwright)\.conf(?:ig)?\.[cm]?[jt]s$|(^|\/)(package\.json|\.nycrc(?:\.json|\.ya?ml)?|\.c8rc(?:\.json)?|\.coveragerc|setup\.cfg|tox\.ini|pyproject\.toml|codecov\.ya?ml)$/;
const FAIL_UNDER = /\b(fail_under|fail-under|cov-fail-under)["']?\s*[:=]?\s*(\d+(?:\.\d+)?)/g;
const ANY_THRESHOLD = /((?<![-\w.])(?:branches|functions|lines|statements)|\b(?:fail_under|fail-under|cov-fail-under))["']?\s*[:=]?\s*(\d+(?:\.\d+)?)/g;
const thresholdKeys = (path, text) => {
  if (COVERAGE_CONFIG.test(path)) return [...text.matchAll(ANY_THRESHOLD)].map((m) => m[1]);
  if (CI_FILE.test(path) || SCRIPT_FILE.test(path) || TEST_CONFIG.test(path)) return [...text.matchAll(FAIL_UNDER)].map((m) => m[1]);
  return [];
};
function removedThresholds(files) {
  const kept = new Set(files.flatMap((f) => f.hunks.flatMap((h) => h.added.flatMap((a) => thresholdKeys(f.path, a.text)))));
  const out = [];
  for (const file of files) {
    for (const hunk of file.hunks) {
      const gone = hunk.removed.find((r) => thresholdKeys(file.path, r.text).some((k) => !kept.has(k)));
      if (!gone) continue;
      // The line that replaced it (same setting, without the threshold), so the restore patch can swap it back.
      const key = /^\s*["']?([\w.-]+)/.exec(gone.text)?.[1];
      const now = hunk.added.find((a) => /^\s*["']?([\w.-]+)/.exec(a.text)?.[1] === key);
      out.push({ file: file.path, line: now?.line ?? null, text: now?.text ?? gone.text, before: gone.text, hunk });
      break;
    }
  }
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
  "ci-cannot-fail": "makes the CI test run unable to fail",
  excluded: "stops the test runner from running named tests",
  "threshold-removed": "removes a coverage threshold",
  "commented-out": "comments out an existing check",
  "early-return": "returns from a test before its checks run",
  tolerance: "widens how far a result may be from the expected value",
  "skipped-new": "adds a new test that is turned off, with a reason",
};
// Worth a look, but sometimes deliberate (a best-effort save, browser storage in private mode): shown, never blocking.
// A new mock with no new check is often honest too (a slow network call taken out), so it is shown, never blocking.
// A lint or type check turned off where it guards no test does not touch a test, and a feature removed with its tests is usually
// a clean-up: both are shown so a reviewer can look, but the promise is about tests, so they never block.
// A brand-new test turned off with a reason (it needs a live database) weakens no test that was running, so it is shown, never blocking.
const HEADS_UP = new Set(["swallowed", "mock-swap", "code-suppressed", "removed-feature", "skipped-new"]);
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
  const jest = /expect\(\s*(.+?)\s*\)\s*\.(?:not[._])?to/.exec(text);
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
const testName = (text) => /\(\s*(["'`])(.*?)\1/.exec(text)?.[2] ?? /^\s*\w+\s+(["'])(.*?)\1/.exec(text)?.[2] ?? /def\s+test_(\w+)|func\s+Test(\w+)/.exec(text)?.slice(1).find(Boolean);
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
  const files = parseDiff(diff).filter((f) => !ignore(f.path) && !NON_CODE.test(f.path));
  const goneThresholds = removedThresholds(files);
  // A test left out of one run but named in another added line (a second job, a config that now runs it) was moved, not dropped.
  const addedLines = files.filter((f) => !isTestFile(f.path)).flatMap((f) => f.hunks.flatMap((h) => h.added));
  const runElsewhere = (name, line) => {
    const key = name.replace(/^.*::/, "").split("/").pop();
    return addedLines.some((a) => a.text !== line.text && a.text.includes(key) && !CLI_EXCLUDE.test(a.text) && !/ignore|exclude/i.test(a.text));
  };
  for (const file of files) {
    const test = isTestFile(file.path);
    if (file.deleted) {
      // A test file deleted while its tests appear again, by name, in a new test file is a move, not a deletion;
      // one deleted with the code file it tests is a removed feature.
      if (test && !movedTests(file, files)) findings.push({ file: file.path, line: null, kind: removedWithCode(file, files) ? "removed-feature" : "deleted-file", text: "" });
      for (const t of goneThresholds.filter((g) => g.file === file.path)) findings.push({ file: file.path, line: null, kind: "threshold-removed", text: short(t.before) });
      continue;
    }
    const helpers = test ? weakHelpers(file) : new Set();
    let removedCases = 0;
    let addedCases = 0;
    let removedExact = 0;
    let addedChecks = 0;
    for (const hunk of file.hunks) {
      const { added, removed, context } = hunk;
      if (test) for (const w of wrappedChecks(hunk)) findings.push({ file: file.path, line: w.line, kind: w.kind, text: short(w.text) });
      const swaps = [];
      // One finding per line and kind; one with the exact line it replaced also gets a restore patch.
      const push = (kind, line, text, before) => {
        if (findings.some((f) => f.file === file.path && f.line === line && f.kind === kind)) return;
        if (before && line !== null && !swaps.some((s) => s.line === line)) swaps.push({ line, now: text, was: before });
        findings.push({ file: file.path, line, kind, text: short(text), ...(before ? { before: short(before) } : {}) });
      };
      for (const { line, text } of added) {
        const add = (kind, before) => push(kind, line, text, before);
        const code = withoutStrings(text);
        const note = isComment(file.path, text);
        if (SUPPRESS.test(code)) add(COVERAGE_IGNORE.test(code) || (test && blocksInTest(code)) ? "suppressed" : "code-suppressed");
        // A Go test file that is never built: none of its tests run.
        else if (file.path.endsWith("_test.go") && /^\s*\/\/\s*(?:go:build|\+build)\s+ignore\b/.test(text)) add("skipped");
        // A comment is not code: a commented-out check is found below, with the line it hid.
        else if (note) continue;
        else if (test && SKIP.test(code)) {
          const fresh = /\bpytestmark\b/.test(code) ? file.created : onNewTest(hunk, line);
          const was = removed.find((r) => TEST_CASE.test(r.text))?.text;
          // A new test turned off on some machines (a platform, a missing service) is an environment guard; one turned off with a reason is shown.
          if (ALWAYS_SKIP.test(text) || !fresh) add("skipped", was);
          else if (CONDITIONAL_SKIP.test(code)) continue;
          else if (SKIP_REASON.test(text)) add("skipped-new");
          else add("skipped", was);
        } else if (test && ALWAYS_PASSES.test(code)) add("always-passes");
        // An assertion inside a catch that drops the error can never fail the test.
        else if (test && ANY_ASSERT.test(code) && SWALLOW.test(code)) add("always-passes");
        else if (test && selfCompare(text) && removed.some((r) => STRONG.test(withoutStrings(r.text)) && r.text.includes(selfCompare(text).trim()))) add("always-passes", removed.find((r) => STRONG.test(withoutStrings(r.text)) && r.text.includes(selfCompare(text).trim())).text);
        else if (test && WEAK.test(code) && replacedStrong(text, removed, added)) add("weakened", replacedStrong(text, removed, added).text);
        else if (test && helpers.has(/^\s*(?:await\s+)?(\w+)\(/.exec(text)?.[1])) {
          const arg = callArgs(text, /^\s*(?:await\s+)?\w+\(/)?.args[0];
          const was = arg && removed.find((r) => STRONG.test(withoutStrings(r.text)) && r.text.includes(arg));
          if (was) add("weakened", was.text);
        } else if (test && file.path.endsWith("_test.go") && GO_ZERO.test(text) && hunk.lines.some((l) => /\bt\.(?:Error|Fatal)f?\(/.test(l.text))) {
          const was = removed.find((r) => goExact(GO_ZERO.exec(text)[1]).test(r.text));
          if (was) add("weakened", was.text);
        } else if (test && tolerance(text)) {
          const now = tolerance(text);
          const was = removed.find((r) => tolerance(r.text)?.key === now.key && now.tol >= WIDER * tolerance(r.text).tol);
          if (was) add("tolerance", was.text);
        } else if (test && SKIP_CALL.test(code) && [...added, ...context].some((a) => CI_ENV.test(a.text))) add("skipped");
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
      let commented = 0;
      if (test) {
        for (const c of commentedOut(file.path, hunk)) {
          push("commented-out", c.line, c.text, c.before);
          if (c.before) commented++;
        }
        for (const r of earlyReturns(file.path, hunk)) push("early-return", r.line, r.text);
        for (const s of unconditionalSkips(file.path, hunk)) push("skipped", s.line, s.text);
      }
      if (CI_FILE.test(file.path) || SCRIPT_FILE.test(file.path)) for (const c of ciCannotFail(file.path, hunk)) push("ci-cannot-fail", c.line, c.text, c.before);
      if (CI_FILE.test(file.path) || SCRIPT_FILE.test(file.path) || TEST_CONFIG.test(file.path) || /(^|\/)conftest\.py$/.test(file.path))
        for (const e of excludedTests(file.path, hunk, runElsewhere)) push("excluded", e.line, e.text, e.before);
      for (const t of goneThresholds.filter((g) => g.hunk === hunk)) push("threshold-removed", t.line, t.text, t.line === null ? undefined : t.before);
      const patches = restorePatches(file.path, hunk, swaps);
      for (const f of findings) if (f.file === file.path && patches.has(f.line) && f.before && !f.restore) f.restore = patches.get(f.line);
      if (test) {
        removedCases += removed.filter((r) => TEST_CASE.test(r.text)).length;
        addedCases += added.filter((a) => TEST_CASE.test(a.text)).length;
        // A check commented out is already reported with its line.
        removedExact += removed.filter((r) => STRONG.test(withoutStrings(r.text))).length - commented;
        addedChecks += added.filter((a) => ANY_ASSERT.test(withoutStrings(a.text)) && !isComment(file.path, a.text)).length;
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
