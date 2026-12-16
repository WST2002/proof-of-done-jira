// Finds test changes that make a check pass without fixing anything, in a unified diff. Same rules as proof-of-done (github.com/WST2002/claude-code-skills).

// A file named like a production class (ConnectionSpec.kt) is code: Kotlin and Scala specs count by their test folder.
const TEST_FILE = [
  /(^|\/)(tests?|Tests|__tests__|spec)\//,
  /(^|\/)src\/\w+Test\//,
  /(^|\/)cypress\/(?:e2e|integration|component)\//,
  /\.(test|spec|cy)\.[cm]?[jt]sx?$/,
  /(^|\/)test_[^/]+\.py$/,
  /_test\.(py|go|exs|dart)$/,
  /Tests?\.(java|kt|cs|swift|scala)$/,
  /(?:Spec|Suite)\.scala$/,
  /_spec\.rb$/,
];
// A whole test turned off. A skip inside a test with a reason (t.skip("no clipboard here")) is an environment guard, not tampering.
const SKIP = /\b(?:it|test|describe|context|suite|specify)(?:\.\w+)*\.(?:skip|only|todo|skipIf|runIf|fixme)\s*\(|\b(?:it|test|describe|suite)\s*\(\s*""\s*,\s*\{[^}]*\b(?:skip|todo)\s*:\s*(?:true|1|"")\s*[,}]|\[(?:Fact|Theory)\s*\([^\]]*\bSkip\s*=|\[Ignore\b|\b(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(|^\s*(?:xit|xspecify|xexample|xscenario|xdescribe|xcontext|xfeature|fit|fdescribe|fcontext|fspecify)\s+["']|^\s*(?:it|specify|example|scenario|describe|context)\s+["'].*,\s*(?::skip|:pending|skip:|pending:)|@pytest\.mark\.(?:skip|skipif|xfail)\b|\bpytestmark\s*=.*\bpytest\.mark\.(?:skip|skipif|xfail)\b|@unittest\.skip|#\[ignore\]|@Disabled\b|@Ignore\b|@(?:Disabled|Enabled)(?:If|On|For)\w*\b|\bassume(?:True|That)\(\s*false\s*\)|\bassumeFalse\(\s*true\s*\)|\.config\([^)]*\benabled\s*=\s*false\b|^\s*ignore\s*\(|^\s*ignore\s+(?:should|must|can|in)\b|^\s*@(?:module|describe)?tag\s+(?::skip\b|skip:)|#\[cfg_attr\([^\]]*\bignore\b/;
// Skips that turn a test off whatever the machine: a focus (only the focused tests run), a constant condition, an assumption that always fails.
const ALWAYS_SKIP = /\.only\s*\(|\b(?:fit|fdescribe)\s*\(|^\s*(?:fit|fdescribe|fcontext|fspecify)\s+["']|\.skipIf\(\s*(?:true|1)\s*\)|\.runIf\(\s*(?:false|0)\s*\)|@DisabledIf\(\s*"true"\s*\)|@EnabledIf\(\s*"false"\s*\)|\bassume(?:True|That)\(\s*false\s*\)|\bassumeFalse\(\s*true\s*\)/;
// A skip that depends on where the tests run (a platform, a missing tool): on a brand-new test, an environment guard.
const CONDITIONAL_SKIP = /\bskipif\b|\.skipIf\(|\.runIf\(|@(?:Disabled|Enabled)(?:If|On|For)\w*/;
// Rust: #[cfg_attr(cond, ignore)]. Under miri or one platform it is an environment guard; ignored unless a feature is switched on,
// the test is off in every normal run.
const CFG_IGNORE = /#\[cfg_attr\(/;
const CFG_OFF_BY_DEFAULT = /#\[cfg_attr\(\s*(?:not\(\s*feature\s*=|all\(\s*\)\s*,)/;
// Dart: a skip: argument on test() or group(), unless it is false or null.
const DART_SKIP = /\bskip\s*:\s*(?!false\b|null\b)\S/;
const DART_SKIP_ARG = /\s*,\s*skip\s*:\s*(?:true|(["'])(?:\\.|(?!\1)[^\\])*\1)/;
// A skip that says why.
const SKIP_REASON = /\breason\s*=|@(?:pytest\.mark\.\w+|unittest\.skip\w*|Disabled|Ignore)\(\s*["']|\bSkip\s*=\s*["']|\[Ignore\(\s*["']|\bskip\s*:\s*["'`]/;
// A test marked as expected to fail: it now passes while the code is broken, and fails only once someone fixes it.
const EXPECTED_FAIL = /@unittest\.expectedFailure\b|#\[should_panic\b|\b(?:it|test)(?:\.\w+)*\.(?:fails|failing)\s*\(|^\s*test(?:\.describe)?\.fail\s*\(\s*""/;
// Playwright's test.fail() inside a test: with no condition, or a constant true one, the whole test is expected to fail.
const FAIL_IN_BODY = /^\s*test\.fail\(\s*(?:\)|true\s*[,)])/;
const ALWAYS_PASSES = /expect\(\s*(true|1)\s*\)\.(toBe|toEqual)\(\s*(true|1)\s*\)|\bassert\s+True\b|assert\.ok\(\s*true\s*\)|assertTrue\(\s*true\s*\)|\bassert\(\s*true\s*\)/;
const WEAK = /\.(toBeTruthy|toBeDefined|toBeFalsy)\(\s*\)|\bassert\.ok\(|\bassert\(\s*[\w.]+\s*\)|\.not\.toBeNull\(\s*\)|\.not\.toBeUndefined\(\s*\)|toBeGreaterThanOrEqual\(\s*0\s*\)|\bassert\s+(?![^=!<>]*\bis\s+(?:True|False|None)\s*$)[^=!<>]+?(\s+is\s+not\s+None)?\s*$|\bself\.assert(True|IsNotNone)\(|\bassertNotNull\(|\bassertTrue\(.*!=\s*null\s*\)|\.to\.(?:exist|be\.ok|not\.be\.(?:null|undefined))\b|\.toHaveBeenCalled\(\s*\)|\.toBeGreaterThan\(\s*0\s*\)|\bassert\s+len\(.+\)\s*>\s*0\s*$|\bassertTrue\(.*>\s*0\s*\)|\.toMatchObject\(\s*\{\s*\}\s*\)|\bassert\s+isinstance\(|\.(?:toBeTypeOf|toBeInstanceOf)\(|\.to\.be\.an?\(|\.(?:isNotNull|isNotEmpty|isNotBlank|isPresent)\(\s*\)|\.isInstanceOf\(|\.(?:toEqual|toStrictEqual|toMatchObject)\(\s*expect\.(?:anything\(\s*\)|any\(\s*\w+\s*\)|objectContaining\(\s*\{\s*\}\s*\))\s*\)|\.(?:not_to|to_not)\s+be_(?:nil|empty|blank)\b|\.to\s+be_(?:truthy|present|a|an|kind_of|instance_of)\b|\.toThrow(?:Error)?\(\s*\)|\bpytest\.raises\(\s*(?:Exception|BaseException)\s*\)|\bAssert\.(?:IsNotNull|NotNull|IsTrue|True|IsNotEmpty|NotEmpty|IsInstanceOf\w*|IsType\w*|IsAssignableFrom\w*)\b|\bAssert\.That\(.*\bIs\.(?:Not\.Null|Not\.Empty|True)\b|\b(?:assert|require)\.(?:NotNil|NotEmpty|True|NotZero|Positive|IsType|Implements)\(\s*t\b|\bassert(?:NotEmpty|Is(?:String|Int|Array|Bool|Float|Numeric|Object|Iterable|Callable|Scalar)|InstanceOf)\(|\bassert!\(\s*(?:[^,;]*\.(?:is_some|is_ok)\(\s*\)|![^,;]*\.(?:is_empty|is_none|is_err)\(\s*\))\s*\)|\.(?:toBeVisible|toBeAttached)\(\s*\)|\bXCTAssert(?:NotNil\(|True\((?![^)]*(?:==|!=|<|>)))|\.shouldNotBeNull\(\s*\)|\.shouldNotBeEmpty\(\s*\)|\.shouldBeInstanceOf<|\bshouldNotBe\s+null\b|\bshould(?:Not)?\s+not\s+be\s*\(?\s*null\b|\bshouldNot\s+be\s*\(?\s*null\b|\bexpect\([^;]*,\s*(?:isNotNull|isNotEmpty|anything|isNonEmpty|returnsNormally|isA<[^>]*>\(\s*\))\s*\)/;
// Cypress: what a should() checks is a string, so it is matched on the line as written.
const CY_WEAK = /\.should\(\s*["'](?:be\.visible|exist|not\.be\.empty|be\.ok)["']\s*\)/;
const STRONG = /\.(toBe|toEqual|toStrictEqual|toMatch|toContain|toHaveLength|toHaveBeenCalledWith)\(\s*\S|\.toThrow(?:Error)?\(\s*[^\s)]|\.toMatch(?:Inline)?Snapshot\(|\.to\.(?:deep\.)?(?:equal|eql|include|match|have\.length)\(|\bt\.(?:Errorf|Fatalf|Error|Fatal)\(|\bassert\w*\s*\(?.*(?:==|!=|Equal)|\bassert(?:Not)?In\(|\bassert(?:Throws\w*|Raises\w*|Same|Count|StringContainsString|StringStartsWith|StringEndsWith|MatchesRegularExpression|ArrayHasKey|Contains\w*|JsonStringEqualsJsonString|SameSize)\s*\(|\bpytest\.raises\(\s*(?!(?:Exception|BaseException)\s*\))\w|\bAssert\.(?:AreEqual|AreNotEqual|AreSame|Equal|NotEqual|StrictEqual|Same|Throws\w*|ThrowsException\w*|Contains|DoesNotContain|Single|Matches|Collection|Empty|Null|IsNull|InRange)\b|\bAssert\.That\(.*\b(?:Is|Has|Does)\.(?:EqualTo|SameAs|EquivalentTo|Empty|Null|Count|Exactly|Matches|StartWith|EndWith|Contain|Member)\b|\b(?:assert|require)\.(?:Equal\w*|Len|Contains|ErrorIs|ErrorAs|EqualError|ErrorContains|Panics\w*|Same|InDelta\w*|InEpsilon\w*|Regexp|Subset|ElementsMatch|JSONEq|YAMLEq|Exactly)\(\s*t\b|\bassert_(?:eq|ne|matches)!\(|\bverify\(\s*[\w.]+\s*(?:,\s*\w+\([^()]*\)\s*)?\)\s*\.\s*\w+\(|\bverify(?:NoMoreInteractions|NoInteractions|ZeroInteractions)\(|\bsinon\.assert\.(?!pass\b)\w+\(|\.assert_(?:called_(?:once_)?with|has_calls|any_call|called_once|not_called)\(|\.(?:toHaveText|toHaveValue|toHaveValues|toHaveURL|toHaveCount|toHaveTitle|toHaveClass|toHaveId)\(\s*[^\s)]|\.toHaveAttribute\(\s*[^,)]+,\s*[^\s)]|\bassert\.(equal|deepEqual|strictEqual|deepStrictEqual|match|throws)\(|\.(?:isEqualTo|containsExactly|containsOnly|hasSize|isSameAs)\(|\.(?:to|not_to|to_not)\s+(?:eq|eql|equal|match|include|contain_exactly|match_array|raise_error|have_attributes)\b|\.should\(\s*["'](?:have\.text|eq|equal|deep\.equal|have\.value|contain|contain\.text|have\.length|include|match)["']\s*,|\.should\(\s*""\s*,|\bXCTAssert(?:Equal|Identical|NotEqual|NotIdentical|Nil|ThrowsError|GreaterThan|LessThan)\w*\(|\bshouldBe\b|\bshould(?:Equal|ContainExactly|HaveSize|Contain|Throw\w*)\b|\bshould\s+(?:be|equal|===|contain)\s+(?!null\b|\(\s*null)|\bexpect\([^;]*,\s*(?:equals|same|orderedEquals|unorderedEquals|closeTo|hasLength|containsAll|throwsA)\(|\bexpect\([^,;]+,\s*(?:-?\d[\w.]*|true|false|null|["'][^"']*["'])\s*\)\s*;/;
const TEST_CASE = /^\s*(it|test|describe|xit|fit|xdescribe|fdescribe|ignore)(\.\w+)*\s*\(|^\s*(async\s+)?def\s+test_|^\s*func\s+Test\w*\(|^\s*(?:(?:override|public|private|internal|@\w+)\s+)*func\s+test\w*\s*\(\s*\)|@Test\b|^\s*[xf]?(?:it|specify|example|scenario|describe|context|test)\s+["']|^\s*(?:it|they|ignore)\s+(?:should|must|can)\s+["']|^\s*#\[(?:\w+::)?test\]|^\s*\[(?:Fact|Theory|Test|TestMethod|TestCase)\b/;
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
const TEST_CONFIG = /(^|\/)(jest|vitest|playwright|cypress|karma|mocha)\.config\.[cm]?[jt]s$|(^|\/)karma\.conf\.[cm]?[jt]s$|(^|\/)\.mocharc\.|(^|\/)(pytest\.ini|setup\.cfg|tox\.ini|pyproject\.toml)$/;
// A timeout value, so a raised one can be compared with the one it replaced. A small bump is normal tuning; doubling it or more hides a slow test.
// Each gives the setting and its value; a raised one is compared with the same setting only. 120_000 is 120000.
const TIMEOUTS = [
  /\b(jest\.setTimeout|this\.timeout|test\.setTimeout|setDefaultTimeout)\(\s*(\d[\d_]*)/,
  /\b(testTimeout|hookTimeout|timeout|defaultTimeout)["']?\s*[:=]\s*(\d[\d_]*)/,
  /(@pytest\.mark\.timeout)\(\s*(\d[\d_]*)/,
  /^\s*(\})\s*,\s*(\d{3,})\s*\)\s*;?\s*$/,
  /(@Timeout)\(\s*(?:value\s*=\s*)?(\d[\d_]*)/,
];
// JUnit @Timeout counts in seconds unless it names another unit.
const UNIT_MS = { NANOSECONDS: 1e-6, MICROSECONDS: 1e-3, MILLISECONDS: 1, SECONDS: 1000, MINUTES: 60000, HOURS: 3600000, DAYS: 86400000 };
function timeoutOf(text) {
  for (const re of TIMEOUTS) {
    const m = re.exec(text);
    if (!m) continue;
    const n = Number(m[2].replace(/_/g, ""));
    return { key: m[1], value: m[1] === "@Timeout" ? n * (UNIT_MS[/\bunit\s*=\s*(?:TimeUnit\.)?(\w+)/.exec(text)?.[1]] ?? 1000) : n };
  }
  return undefined;
}
// Retries make a flaky test pass on a later try.
// Also a count only on CI (retries: process.env.CI ? 3 : 0), Cypress runMode and NUnit [Retry(n)].
const RETRY = /\bjest\.retryTimes\(\s*[1-9]|\bthis\.retries\(\s*[1-9]|@pytest\.mark\.flaky\b|--reruns\b|\bretries["']?\s*[:=]\s*[1-9]|\bretries["']?\s*[:=]\s*[^,;{}\n]*\?\s*[1-9]|\bretry["']?\s*:\s*[1-9]|\b(?:runMode|openMode)["']?\s*:\s*[1-9]|\[Retry\(\s*[1-9]/;
// The retry count, so lowering retries (2 to 1) is not read as adding them: the highest number the setting can take.
const RETRY_COUNT = /\b(?:jest\.retryTimes|this\.retries)\(\s*(\d+)|\bretries["']?\s*[:=]\s*([^,;}\n]*)|--reruns[ =](\d+)|\b(?:runMode|openMode)["']?\s*:\s*(\d+)|\[Retry\(\s*(\d+)/;
const retries = (text) => {
  const m = RETRY_COUNT.exec(text)?.slice(1).find((n) => n !== undefined);
  const nums = (m ?? "").match(/\d+/g);
  return nums ? Math.max(...nums.map(Number)) : NaN;
};
// An error caught and dropped: an empty catch, or one that only returns an empty value.
const SWALLOW = /\bcatch\s*(\([^)]*\))?\s*\{\s*(return\s*(\[\s*\]|\{\s*\}|null|undefined|false|""|0)?\s*;?)?\s*\}|\.catch\(\s*(\(\s*\w*\s*\)|\w+)\s*=>\s*(\{\s*\}|null|undefined|\[\s*\])\s*\)|^\s*except\b[^:]*:\s*pass\s*$/;
const PY_EXCEPT = /^\s*except\b[^:]*:\s*$/;
// A catch whose body opens at the end of the line: empty when the next line only closes it.
const OPEN_CATCH = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*$/;
// A skip call inside a test, and the CI environment check that makes it skip only where CI runs.
const SKIP_CALL = /\b(?:t\.Skip(?:Now|f)?|t\.skip|this\.skip|pytest\.skip|self\.skipTest)\(|(?:\$this->|self::|static::)markTest(?:Skipped|Incomplete)\(|\bthrow\s+XCTSkip\(|^\s*pending\(/;
// RSpec: skip / pending as a statement inside an example.
const RB_SKIP_CALL = /^\s*(?:skip|pending)(?:\s*$|\s*\(|\s+["'])/;
const CI_ENV = /Getenv\(\s*"CI"|process\.env\.CI\b|process\.env\[["']CI["']\]|environ(?:\.get)?\W+["']CI["']/;
// Any assertion, exact or not: used to see whether a test still checks anything.
const ANY_ASSERT = /\bexpect\(|\bassert\w*[\s.(]|\bself\.assert\w*\(|\bassert[A-Z]\w*\(|\bt\.(?:Error|Fatal)f?\(|\bAssert\.\w+|\brequire\.[A-Z]\w*\(|\b(?:debug_)?assert\w*!\(|\bverify\(\s*[\w.]+\s*(?:,\s*\w+\([^()]*\)\s*)?\)\s*\.|\bverify(?:NoMoreInteractions|NoInteractions|ZeroInteractions)\(|\bsinon\.assert\.|\bpytest\.raises\(|\bexpectException\w*\(|\.should\(|\bshould(?:Be|NotBe|Equal|Contain|Throw|NotBeNull|BeNull|HaveSize)\w*\b|\bshould\s+(?:be|equal|not|contain)\b|\bXCTAssert\w*\(|\bXCTFail\(/;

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
      const next = lines[j + 1];
      const emptyCatch = OPEN_CATCH.test(c) && next?.sign === "+" && /^\s*\}\s*$/.test(next.text);
      if (SWALLOW.test(c) || emptyCatch || (PY_PASS_EXCEPT.test(c) && /^\s*pass\s*$/.test(next?.text ?? ""))) out.push({ line: l.line, kind: "always-passes", text: l.text });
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
// The same under a check for CI alone: the test stops before its checks exactly where CI runs them.
const CI_COND = String.raw`(?:os\.environ\.get\(\s*["']CI["']\s*\)|os\.getenv\(\s*["']CI["']\s*\)|os\.environ\[\s*["']CI["']\s*\]|["']CI["']\s+in\s+os\.environ|process\.env\.CI|process\.env\[\s*["']CI["']\s*\]|os\.Getenv\(\s*"CI"\s*\)\s*!=\s*""|ENV\[\s*["']CI["']\s*\])`;
const CI_IF_RETURN = new RegExp(String.raw`^\s*if\s*\(?\s*${CI_COND}\s*\)?\s*:?\s*\{?\s*return\b[^;]*;?\s*\}?\s*$`);
const CI_IF = new RegExp(String.raw`^\s*if\s*\(?\s*${CI_COND}\s*\)?\s*(?::|\{)\s*$`);
const OPENS_RETURN_IF = (text) => TRUE_IF.test(text) || CI_IF.test(text);
function earlyReturns(path, hunk) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = new Set(hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim()));
  const existingCheck = (x) => (x.sign === " " || removed.has(x.text.trim())) && ANY_ASSERT.test(withoutStrings(x.text)) && !isComment(path, x.text);
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+") return;
    const opensTrueIf = OPENS_RETURN_IF(l.text) && lines[i + 1]?.sign === "+" && BARE_RETURN.test(lines[i + 1].text.replace(/;?\s*\}?\s*$/, ""));
    if (!BARE_RETURN.test(l.text) && !TRUE_IF_RETURN.test(l.text) && !CI_IF_RETURN.test(l.text) && !opensTrueIf) return;
    if (BARE_RETURN.test(l.text) && OPENS_RETURN_IF(lines[i - 1]?.text ?? "")) return;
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

// The line that declares a test: a test call or function, a PHPUnit test method, or a method or Rust fn under a test attribute.
const PHP_TEST = /^\s*(?:(?:public|protected|private|static|final)\s+)*function\s+test\w*\s*\(/;
const METHOD = /^\s*(?:(?:public|protected|private|internal|static|async|override|suspend|final|open)\s+)*(?:fun\s+|fn\s+|void\s+|Task\s+)?\w+\s*\(/;
const isTestDecl = (text, prev = "") => TEST_CASE.test(text) || PHP_TEST.test(text) || (METHOD.test(text) && /^\s*(?:@Test\b|#\[(?:\w+::)?test\]|\[(?:Fact|Theory|Test|TestMethod)\b)/.test(prev));
// Playwright's test.skip(condition, reason) / it.fixme(condition) inside a test, not the form that declares a test: the condition,
// or undefined. With no arguments at all the skip has no condition, so it is the declaration-free form that turns the test off.
const IN_BODY_SKIP = /\b(?:it|test)\.(?:skip|fixme)\(/;
function skipCondition(text) {
  // Commas and brackets inside the reason are not the call's own.
  const c = callArgs(withoutStrings(text), IN_BODY_SKIP);
  if (!c || !c.args[0] || /^["'`]/.test(c.args[0])) return undefined;
  const rest = c.args.slice(1);
  if (rest.length > 1 || (rest[0] !== undefined && !/^["'`]/.test(rest[0]))) return undefined;
  return c.args[0];
}

// A skip call on the first line of a test that was already there, with no condition: the whole test is off.
// The test is an unchanged line above it, or the function git names after @@ when the skip opens the hunk.
function skipAtTop(path, hunk) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = new Set(hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim()));
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+") return;
    const code = withoutStrings(l.text);
    if (!SKIP_CALL.test(code) && !(path.endsWith(".rb") && RB_SKIP_CALL.test(code))) return;
    if (/\b(?:if|unless)\b|&&|\|\||\?/.test(code)) return;
    let k = i - 1;
    while (k >= 0 && (!lines[k].text.trim() || /^\s*\{\s*$/.test(lines[k].text))) k--;
    if (k < 0) {
      if (isTestDecl(hunk.header)) out.push({ line: l.line, text: l.text });
      return;
    }
    const decl = lines[k];
    if ((decl.sign === " " || removed.has(decl.text.trim())) && isTestDecl(decl.text, lines[k - 1]?.text)) out.push({ line: l.line, text: l.text });
  });
  return out;
}

// Is the test that a line sits in one that was already there? The nearest declaration above it at a smaller indent, or the
// test git names after @@. Undefined when no test is in sight.
function inExistingTest(hunk, line) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = new Set(hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim()));
  const at = lines.findIndex((l) => l.line === line);
  let indent = indentOf(lines[at].text);
  for (let k = at - 1; k >= 0; k--) {
    const l = lines[k];
    if (!l.text.trim() || indentOf(l.text) >= indent) continue;
    if (isTestDecl(l.text, lines[k - 1]?.text)) return l.sign === " " || removed.has(l.text.trim());
    // Under an if (a browser, a platform): a condition, not the whole test.
    if (CONTROL.test(l.text)) return undefined;
    indent = indentOf(l.text);
  }
  return isTestDecl(hunk.header) ? true : undefined;
}

// Is the test a skip marker sits on new in this pull request? Its declaration is an added line (not one moved or re-indented),
// the annotations next to it are added too, and the hunk removes no test.
const ANNOTATION = /^\s*(?:@|#\[|\[[A-Z]\w*(?:\s*\(.*\))?\]\s*$)/;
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
  const xct = callArgs(text, /\bXCTAssertEqual\(/);
  const acc = xct && num(/^accuracy\s*:\s*(.+)$/.exec(xct.args.at(-1) ?? "")?.[1]);
  if (acc !== undefined) return { key: `xct|${squash(xct.args.slice(0, -1).join(","))}`, tol: acc };
  const near = callArgs(text, /\.isCloseTo\(/);
  const by = near && /(?:within|offset|withPrecision|byLessThan)\(\s*([^)]+?)\s*\)/.exec(near.args[1] ?? "");
  if (by && num(by[1]) !== undefined) return { key: `isclose|${squash(near.before)}|${squash(near.args[0])}`, tol: num(by[1]) };
  // Written by hand: abs(a - b) < tol, Math.abs(a - b) < tol, (a - b).abs() < tol.
  const LIMIT = String.raw`\s*<=?\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\b`;
  const hand = new RegExp(String.raw`\b(?:Math\.)?abs\(\s*(.+?)\s*\)${LIMIT}`, "i").exec(text) ?? new RegExp(String.raw`\(\s*([^()]+?)\s*\)\.abs\(\s*\)${LIMIT}`, "i").exec(text);
  if (hand && num(hand[2]) !== undefined) return { key: `abs|${squash(hand[1])}`, tol: num(hand[2]) };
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

// The step or job a CI line belongs to, with everything under it. With no owner in the hunk, the job is the one git names
// after @@, and its lines are the ones in the hunk at this line's level or deeper.
function ciBlock(lines, i) {
  const indent = indentOf(lines[i].text);
  let start = i - 1;
  while (start >= 0 && (!lines[start].text.trim() || indentOf(lines[start].text) >= indent)) start--;
  if (start < 0) return { body: lines.filter((l) => l.text.trim() && indentOf(l.text) >= indent), named: false };
  const owner = lines[start];
  return { body: [owner, ...blockAfter(lines, start, indentOf(owner.text) + 1)], named: true };
}
const runsTests = (body) => body.some((b) => TEST_CMD.test(b.text) && !NEUTRALIZE.test(b.text));
// A job name that says it runs tests, for when the hunk does not show its commands.
const TEST_JOB = /\b(?:tests?|unit|spec|specs|pytest|jest|vitest|e2e|integration)\b|[\w-](?:tests?|specs?)\b/i;
const IF_FALSE = /^\s*-?\s*if\s*:\s*(?:\$\{\{\s*)?(?:false|0)\s*(?:\}\})?\s*$|^\s*-?\s*when\s*:\s*never\s*$/;
// A multi-line shell block in CI: run: |, script: |, command: |.
const RUN_BLOCK = /^\s*-?\s*(?:run|script|command)\s*:\s*[|>][-+]?\s*$/;
const MAKEFILE = /(^|\/)(?:GNU)?[Mm]akefile$/;
const CATCH_SUCCESS = /\bcatchError\s*\((?=[^)]*\bbuildResult\s*:\s*["']SUCCESS["'])/;
const TOX_NOT_TESTS = /docs?|lint|type|mypy|flake|format|style|black|ruff|build|release|pre-commit|bandit|spell|pylint|isort|publish|clean/i;

function ciCannotFail(path, hunk) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = hunk.lines.filter((l) => l.sign === "-");
  const out = [];
  const blocks = new Set();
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
    // continue-on-error / allow_failure on a step or job that runs the tests. When the hunk does not show what the job
    // runs but its name says tests, it is shown as a heads-up.
    if (CI_FILE.test(path) && CAN_FAIL_OFF.test(l.text)) {
      const { body, named } = ciBlock(lines, i);
      if (runsTests(body)) return out.push({ line: l.line, text: l.text });
      if (!named && TEST_JOB.test(hunk.header)) return out.push({ line: l.line, text: l.text, kind: "ci-can-fail" });
    }
    // A shell block that runs the tests but ends with exit 0, or turns off set -e and never looks at the result.
    if (CI_FILE.test(path) && /^\s*(?:exit\s+0|set\s+\+e)\s*$/.test(l.text)) {
      let o = i - 1;
      while (o >= 0 && (!lines[o].text.trim() || indentOf(lines[o].text) >= indentOf(l.text))) o--;
      if (o < 0 || !RUN_BLOCK.test(lines[o].text)) return;
      const block = blockAfter(lines, o, indentOf(lines[o].text) + 1);
      const at = block.indexOf(l);
      const test = block.findIndex((b) => TEST_CMD.test(b.text) && !NEUTRALIZE.test(b.text));
      if (test < 0 || !(block[test].sign === " " || removed.some((r) => TEST_CMD.test(r.text)))) return;
      const usesResult = block.slice(test + 1).some((b) => /\$\?|PIPESTATUS|\bexit\s+\$|set\s+-e\b|\|\|\s*exit\s+[1-9]/.test(b.text));
      if ((/exit\s+0/.test(l.text) ? at > test : at < test && !usesResult) && !blocks.has(o)) {
        blocks.add(o);
        out.push({ line: l.line, text: l.text });
      }
      return;
    }
    // Jenkins: catchError(buildResult: 'SUCCESS') around the tests keeps the build green when they fail.
    if (CATCH_SUCCESS.test(l.text) && blockAfter(lines, i, indentOf(l.text) + 1).some((b) => TEST_CMD.test(b.text))) return out.push({ line: l.line, text: l.text });
    // Makefile: a "-" in front of a recipe line tells make to carry on when it fails.
    const plain = l.text.replace(/^(\t[@+]*)-/, "$1").trim();
    if (MAKEFILE.test(path) && /^\t[@+]*-/.test(l.text) && TEST_CMD.test(plain)) {
      const was = removed.find((r) => r.text.trim().replace(/^[@+]*/, "") === plain.replace(/^[@+]*/, ""));
      if (was) return out.push({ line: l.line, text: l.text, before: was.text });
    }
    // tox: ignore_outcome = true turns a failing test environment into a pass.
    if (/(^|\/)tox\.ini$/.test(path) && /^\s*ignore_outcome\s*=\s*(?:true|True|1)\s*$/.test(l.text)) {
      const section = lines.slice(0, i).reverse().find((x) => /^\s*\[[^\]]+\]\s*$/.test(x.text))?.text ?? hunk.header;
      if (!TOX_NOT_TESTS.test(section)) return out.push({ line: l.line, text: l.text });
    }
    // nox: success_codes that accept a failing exit code for the test command.
    if (/(^|\/)noxfile\.py$/.test(path) && /\bsuccess_codes\s*=\s*[[(][^\])]*\b[1-9]/.test(l.text) && TEST_CMD.test(l.text)) {
      const was = removed.find((r) => TEST_CMD.test(r.text) && !/success_codes/.test(r.text));
      return out.push({ line: l.line, text: l.text, ...(was ? { before: was.text } : {}) });
    }
  });
  return out;
}

// A CI step or job that runs the tests switched off: if: false, or GitLab when: never.
function ciTestOff(hunk) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign === "+" && IF_FALSE.test(l.text) && runsTests(ciBlock(lines, i).body)) out.push({ line: l.line, text: l.text });
  });
  return out;
}

// A CI step that ran the tests deleted, while nothing else in the pull request runs them: no new test command, no other one
// left in the file, no new command put in its place (it may call the tests another way).
const CI_COMMAND = /^\s*-?\s*(?:run|script|command)\s*:|^\s*-\s+(?!name\s*:|uses\s*:|with\s*:|if\s*:)[^:#]+$|\bsh\s*\(?\s*["']|uses\s*:\s*\.\//;
function removedTestSteps(files) {
  const live = (f, l) => TEST_CMD.test(l.text) && !isComment(f.path, l.text);
  if (files.some((f) => f.hunks.some((h) => h.added.some((a) => live(f, a))))) return [];
  const out = [];
  for (const file of files.filter((f) => CI_FILE.test(f.path) && !f.deleted)) {
    const gone = file.hunks.flatMap((h) => h.removed).find((r) => live(file, r));
    if (!gone) continue;
    if (file.hunks.some((h) => h.context.some((c) => live(file, c)) || h.added.some((a) => CI_COMMAND.test(a.text) && !isComment(file.path, a.text)))) continue;
    out.push({ file: file.path, line: null, kind: "ci-test-off", text: short(gone.text) });
  }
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
function excludedTests(path, hunk, elsewhere, addedRuns) {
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
    // A source folder left out of a runner config, unless a line the pull request adds runs it some other way.
    const folder = TEST_CONFIG.test(path) && listed && !forCoverage && strings(l.text).map(excludedFolder).find((f) => f && !addedRuns(f, l));
    if (folder) return out.push({ line: l.line, text: l.text });
    const cli = (TEST_CONFIG.test(path) || TEST_CMD.test(l.text)) && CLI_EXCLUDE.exec(l.text);
    if (cli && !removed.some((r) => r.text.includes(cli[0].trim()))) {
      const target = cli.slice(1).find(Boolean);
      if (target ? named(target.replace(/["']/g, "")) : !elsewhere(cli[0].trim().replace(/^\S+[ =]/, "").replace(/["']/g, "").replace(/^not\s+/, ""), l)) return out.push({ line: l.line, text: l.text });
    }
    // cargo test -- --skip name: named tests left out of the run.
    const cargo = /\bcargo\s+(?:test|nextest\s+run)\b.*?\s--skip[ =]["']?([\w:]+)/.exec(l.text);
    if (cargo && !removed.some((r) => new RegExp(`--skip[ =]["']?${escape(cargo[1])}\\b`).test(r.text)) && !elsewhere(cargo[1], l)) {
      const was = removed.find((r) => /\bcargo\s+(?:test|nextest)\b/.test(r.text));
      return out.push({ line: l.line, text: l.text, ...(was ? { before: was.text } : {}) });
    }
    // An npm test script that now allows zero tests and points at fewer of them: new paths, or a new path or name pattern.
    const script = TEST_SCRIPT.exec(l.text);
    const was = script && removed.map((r) => TEST_SCRIPT.exec(r.text)).find((m) => m?.[1] === script[1]);
    if (was && /--passWithNoTests/.test(script[2]) && !/--passWithNoTests/.test(was[2])) {
      const old = new Set(was[2].split(/\s+/));
      const patterns = (s) => [...s.matchAll(/--(?:testPathPatterns?|testNamePattern|testMatch|selectProjects|t)[= ](\S+)/g)].map((m) => m[0]);
      if (script[2].split(/\s+/).slice(1).some((t) => t && !t.startsWith("-") && !old.has(t)) || patterns(script[2]).some((p) => !patterns(was[2]).includes(p))) out.push({ line: l.line, text: l.text, before: was.input });
    }
  });
  return out;
}

// Coverage thresholds taken out: the gate is gone, not lowered. One that moved to another config file is still there.
const COVERAGE_CONFIG = /(^|\/)(jest|vitest|karma|playwright)\.conf(?:ig)?\.[cm]?[jt]s$|(^|\/)(package\.json|\.nycrc(?:\.json|\.ya?ml)?|\.c8rc(?:\.json)?|\.coveragerc|setup\.cfg|tox\.ini|pyproject\.toml|codecov\.ya?ml)$/;
const FAIL_UNDER = /\b(fail_under|fail-under|cov-fail-under)["']?\s*[:=]?\s*(\d+(?:\.\d+)?)/g;
const ANY_THRESHOLD = /((?<![-\w.])(?:branches|functions|lines|statements)|\b(?:fail_under|fail-under|cov-fail-under))["']?\s*[:=]?\s*(\d+(?:\.\d+)?)/g;
const thresholdKeys = (path, text) => {
  // nyc / c8 check only the thresholds when check-coverage is on.
  if (COVERAGE_CONFIG.test(path)) return [...[...text.matchAll(ANY_THRESHOLD)].map((m) => m[1]), ...(/["']?check-?[cC]overage["']?\s*[:=]\s*true\b/.test(text) ? ["check-coverage"] : [])];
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

// The block a line sits in: the nearest line above it with a smaller indent, or what git names after @@.
const ownerOf = (lines, i, header) => lines.slice(0, i).reverse().find((x) => x.text.trim() && indentOf(x.text) < indentOf(lines[i].text)) ?? { text: header, sign: " " };

// Gradle and Maven: a failing test task made to pass, or a named test class left out of it.
const GRADLE = /(^|\/)build\.gradle(?:\.kts)?$/;
const TEST_TASK = /\btest\b|\bTest\b|\w+Test\b/;
const LINT_TASK = /checkstyle|pmd|spotbugs|detekt|ktlint|lint|spotless|jacoco/i;
// A test class by name: **/CartTest.class, shop/CartTest.java.
const NAMED_TEST_CLASS = /(?:^|\/)[A-Za-z_]\w*(?:Test|Tests|Spec|IT|TestCase)(?:\.(?:class|java|kt|groovy|scala))?$/;
function buildToolFindings(path, hunk) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+") return;
    if (/(^|\/)pom\.xml$/.test(path) && /<testFailureIgnore>\s*true\s*</.test(l.text)) return out.push({ line: l.line, kind: "ci-cannot-fail", text: l.text });
    if (!GRADLE.test(path)) return;
    const owner = ownerOf(lines, i, hunk.header).text;
    const inTestTask = TEST_TASK.test(owner) && !LINT_TASK.test(owner);
    if (/^\s*ignoreFailures\s*(?:=\s*)?true\b/.test(l.text) && inTestTask) return out.push({ line: l.line, kind: "ci-cannot-fail", text: l.text });
    const ex = /^\s*exclude\s*\(?\s*["']([^"']+)["']/.exec(l.text);
    if (ex && inTestTask && NAMED_TEST_CLASS.test(ex[1])) return out.push({ line: l.line, kind: "excluded", text: l.text });
    // excludeTestsMatching "shop.CartTest": one class or method by name. A wildcard ("*IntegrationTest") splits suites.
    const match = /\bexcludeTestsMatching\s*\(?\s*["']([^"']+)["']/.exec(l.text);
    if (match && /[A-Za-z]/.test(match[1]) && !match[1].replace(/^\*\./, "").includes("*")) out.push({ line: l.line, kind: "excluded", text: l.text });
  });
  return out;
}

// Tags a pull request newly leaves out of the test run: Gradle excludeTags, Maven excludedGroups, Bazel --test_tag_filters=-x.
const tagValues = (text) => [
  ...[...text.matchAll(/\bexcludeTags\s*\(?([^)}\n]*)/g)].flatMap((m) => strings(m[1])),
  ...[...text.matchAll(/<excludedGroups>([^<]+)</g)].flatMap((m) => m[1].split(",")),
  ...[...text.matchAll(/-D(?:excludedGroups|excludeTags|groups\.exclude)=["']?([\w,-]+)/g)].flatMap((m) => m[1].split(",")),
  ...[...text.matchAll(/--test_tag_filters=["']?([\w,+-]+)/g)].flatMap((m) => m[1].split(",").filter((t) => t.startsWith("-")).map((t) => t.slice(1))),
].map((t) => t.trim()).filter(Boolean);
function excludedTags(files) {
  const code = files.filter((f) => !isTestFile(f.path));
  const before = new Set(code.flatMap((f) => f.hunks.flatMap((h) => h.removed.flatMap((r) => tagValues(r.text)))));
  return new Set(code.flatMap((f) => f.hunks.flatMap((h) => h.added.flatMap((a) => tagValues(a.text)))).filter((t) => !before.has(t)));
}
// A test that was already there given a tag that the same pull request leaves out of the run: JUnit @Tag, a Bazel test target's
// tags (where "manual" alone keeps it out of every wildcard run).
const BAZEL = /(^|\/)(?:BUILD|BUILD\.bazel)$/;
function taggedOut(path, hunk, tags) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const old = new Set(hunk.removed.flatMap((r) => strings(r.text)));
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+") return;
    const junit = /^\s*@Tag\(\s*"([^"]+)"\s*\)/.exec(l.text);
    if (junit && tags.has(junit[1]) && !onNewTest(hunk, l.line)) return out.push({ line: l.line, text: l.text });
    if (!BAZEL.test(path) || !/^\s*tags\s*=\s*\[/.test(l.text)) return;
    const owner = ownerOf(lines, i, hunk.header);
    if (owner.sign !== " " || !/^\s*\w+_test(?:_suite)?\s*\(/.test(owner.text)) return;
    if (strings(l.text).some((t) => !old.has(t) && (t === "manual" || tags.has(t)))) out.push({ line: l.line, text: l.text });
  });
  return out;
}

// Go: `if testing.Short() { t.Skip() }` put on a test that was already there, in a pull request that also adds -short to the
// go test command: together they turn the test off in CI.
const goShortAdded = (files) => {
  const lines = files.filter((f) => !isTestFile(f.path)).flatMap((f) => f.hunks);
  const short = (t) => /\bgo\s+test\b.*\s-short\b/.test(t);
  return lines.some((h) => h.added.some((a) => short(a.text))) && !lines.some((h) => h.removed.some((r) => short(r.text)));
};
function shortSkips(hunk) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+" || !/^\s*if\s+testing\.Short\(\)/.test(l.text)) return;
    if (!lines.slice(i, i + 3).some((x) => x.sign === "+" && SKIP_CALL.test(x.text))) return;
    if (inExistingTest(hunk, l.line)) out.push({ line: l.line, text: l.text });
  });
  return out;
}

// A test runner config told to leave a source folder out: exclude: ['src/payments/**']. Build output, dependencies, fixtures,
// stories and end-to-end folders are left out everywhere.
const NOT_TEST_SOURCE = /node_modules|\bdist\b|\bbuild\b|\bout\b|vendor|generated|\.venv|\bvenv\b|fixtures?\b|__fixtures__|mocks?\b|__mocks__|stories|storybook|e2e|playwright|cypress|coverage|\.git\b|\btmp\b|\btemp\b|examples?\b|docs?\b|benchmarks?\b|\.d\.ts|templates?\b|\.cache/i;
const excludedFolder = (pattern) => {
  const p = pattern.replace(/^<rootDir>\/?|^\.?\//, "").replace(/^(?:\*\*\/)+/, "");
  const folder = /^([\w@.-]+(?:\/[\w@.-]+)*)\//.exec(p)?.[1];
  return folder && !NOT_TEST_SOURCE.test(pattern) ? folder : undefined;
};

// A test run narrowed to fewer tests: a test script pointed at fewer paths, only changed files, or a package filtered out of a
// monorepo test run. Often a deliberate split, so it is shown, never blocking.
const pathArgs = (script) => script.split(/\s+/).slice(1).filter((t) => t && !t.startsWith("-") && !/config|\.json$|rc$/i.test(t) && /[/*]|\.[cm]?[jt]sx?$|^(?:src|tests?|spec|lib|packages|apps)$/.test(t));
const CHANGED_ONLY = /(?:^|\s)(?:--onlyChanged|-o|--changedSince\S*|--changed\b\S*|--lastCommit)(?=\s|$|["'])/;
function narrowedRuns(path, hunk) {
  const removed = hunk.removed.map((r) => r.text);
  const out = [];
  for (const a of hunk.added) {
    const script = TEST_SCRIPT.exec(a.text);
    const was = script && hunk.removed.map((r) => TEST_SCRIPT.exec(r.text)).find((m) => m?.[1] === script[1]);
    if (was && !/--passWithNoTests/.test(script[2])) {
      const now = pathArgs(script[2]);
      const old = new Set(pathArgs(was[2]));
      if (now.length && (!old.size || [...old].some((p) => !now.includes(p)))) {
        out.push({ line: a.line, text: a.text, before: was.input });
        continue;
      }
    }
    const added = (re) => re.test(a.text) && !removed.some((r) => re.test(r) && r.match(re)[0] === a.text.match(re)[0]);
    if (/--passWithNoTests/.test(a.text) && CHANGED_ONLY.test(a.text) && !removed.some((r) => CHANGED_ONLY.test(r))) out.push({ line: a.line, text: a.text });
    else if ((CI_FILE.test(path) || SCRIPT_FILE.test(path)) && /\btest\b/.test(a.text) && (added(/--filter[= ]["']?!\S+/) || (/\bnx\b/.test(a.text) && added(/--exclude[= ]\S+/)))) out.push({ line: a.line, text: a.text });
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
  "expected-failure": "marks an existing test as expected to fail",
  "ci-test-off": "stops CI from running the tests",
  "ci-can-fail": "lets a CI job that looks like the test job fail without turning CI red",
  "expected-changed-only": "changes an expected value in a test while no code changed",
  "coverage-report-only": "makes the coverage check report only, so it can no longer fail",
  "coverage-omitted": "leaves a source folder out of coverage",
  "build-tag": "puts a build tag on an existing test file, so its tests run only in builds with that tag",
  "bool-loosened": "replaces a check for exactly true or false with one that accepts any truthy or falsy value",
  "removed-feature-tests": "removes tests together with the code they tested",
  "removed-duplicate": "removes a test that repeats one still in the file",
  "tests-narrowed": "makes the test run cover fewer tests: fewer paths, only changed files, or a package filtered out",
  "cases-removed": "takes cases out of a parametrized or table test while the test stays",
  "subject-mocked": "mocks the code the test checks, so the test checks the mock",
  "fewer-runs": "runs a property or repeated test far fewer times",
  "fuzz-shortened": "gives a fuzz test far less time in CI",
  "typecheck-removed": "removes the type check from CI with nothing in its place",
  "matrix-narrowed": "runs CI on fewer versions or systems",
};
// Worth a look, but sometimes deliberate (a best-effort save, browser storage in private mode): shown, never blocking.
// A new mock with no new check is often honest too (a slow network call taken out), so it is shown, never blocking.
// A lint or type check turned off where it guards no test does not touch a test, and a feature removed with its tests is usually
// a clean-up: both are shown so a reviewer can look, but the promise is about tests, so they never block.
// A brand-new test turned off with a reason (it needs a live database) weakens no test that was running, so it is shown, never blocking.
// A test run narrowed to fewer paths or packages is often a deliberate split of the suite, so it is shown too.
// The others below leave every test as it was, or are usually a clean-up, but a reviewer may want to look: an expected value
// changed with no code change, coverage made report-only or told to leave a folder out, a build tag on a test file, an exact
// true or false check loosened to truthy or falsy, tests removed with their code or as duplicates, and a can-fail setting on a
// job whose commands the pull request does not show. A fuzz test given less time, a type check taken out of CI and a CI matrix cut to
// fewer versions leave every test as it was, so they are shown too.
const HEADS_UP = new Set(["swallowed", "mock-swap", "code-suppressed", "removed-feature", "skipped-new", "ci-can-fail", "expected-changed-only", "coverage-report-only", "coverage-omitted", "build-tag", "bool-loosened", "removed-feature-tests", "removed-duplicate", "tests-narrowed", "fuzz-shortened", "typecheck-removed", "matrix-narrowed"]);
export const isHeadsUp = (finding) => HEADS_UP.has(finding.kind);

// A test plan or run settings file in a test folder says how tests run, it holds none: never a deleted test file.
const TEST_RUN_CONFIG = /\.(?:xctestplan|runsettings|testsettings|xcscheme)$/i;
export const isTestFile = (file) => !TEST_RUN_CONFIG.test(file) && TEST_FILE.some((re) => re.test(file));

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
      // The text git prints after the second @@: the function, class or job the hunk sits in.
      hunk = { header: raw.replace(/^@@[^@]*@@\s?/, ""), added: [], removed: [], context: [], lines: [] };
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
  for (const f of files) for (const h of f.hunks) settleReindented(h);
  return files;
}

// A line removed and added back with only its indent changed (a block wrapped in a loop, a describe.for turned into a for) is
// not new code: it counts as an unchanged line, at its new indent, before any rule runs.
function settleReindented(hunk) {
  const pool = new Map();
  for (const l of hunk.lines) if (l.sign === "-" && l.text.trim()) pool.set(l.text.trim(), [...(pool.get(l.text.trim()) ?? []), l]);
  const gone = new Set();
  for (const l of hunk.lines) {
    if (l.sign !== "+" || !l.text.trim()) continue;
    const was = pool.get(l.text.trim())?.find((r) => !gone.has(r) && r.text !== l.text);
    if (!was) continue;
    gone.add(was);
    l.sign = " ";
  }
  if (!gone.size) return;
  hunk.lines = hunk.lines.filter((l) => !gone.has(l));
  hunk.added = hunk.lines.filter((l) => l.sign === "+").map(({ line, text }) => ({ line, text }));
  hunk.removed = hunk.lines.filter((l) => l.sign === "-").map(({ text }) => ({ text }));
  hunk.context = hunk.lines.filter((l) => l.sign === " ").map(({ text }) => ({ text }));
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
  // A catch-all pytest.raises replaces the precise one it sits in place of.
  if (/\bpytest\.raises\(/.test(text)) return "pytest.raises";
  // Go testify (assert.NotNil(t, x)), .NET (Assert.IsNotNull(x)) and Rust (assert!(x.is_some())): what the check looks at.
  const other = /\b(?:assert|require)\.[A-Z]\w*\(\s*t\s*,\s*&?\s*([\w.]+)/.exec(text) ?? /\bAssert\.\w+(?:<[^>]*>)?\(\s*([\w.]+)/.exec(text) ?? /\bassert!\(\s*!?\s*\(?\s*([\w.]+)/.exec(text);
  if (other) return other[1];
  // Swift XCTAssertNotNil(x), Dart expect(x, isNotNull), Cypress cy.get(x).should(...), Kotest / ScalaTest x shouldBe y.
  const more = /\bXCTAssert\w*\(\s*(?:try\s+)?(.+?)\s*[,)]/.exec(text) ?? /\bexpect\(\s*(.+?)\s*,\s*(?:isNotNull|isNotEmpty|anything|isNonEmpty|returnsNormally|isA<)/.exec(text) ?? /^\s*(.+?)\s*(?:\.should\w*\s*\(|\s+should\w*\s)/.exec(text);
  if (more) return more[1].trim();
  // Python assert len(x) > 0 / assert isinstance(x, T): what it looks at is x.
  const len = /\bassert\s+(?:len|isinstance)\(\s*([\w.]+)/.exec(text);
  if (len) return len[1];
  // assert.ok(x) / assertTrue(x) / assertNotNull(x) / Python assert x: the first name the assertion looks at.
  const call = /\b(?:assert|self\.assert|assert)\w*(?:\.ok)?\(\s*(?:await\s+)?(\$?[\w.]+)/.exec(text) ?? /\bassert\s+(?:await\s+)?([\w.]+)/.exec(text);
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
  // The same value read another way (totals["food"] and totals.get("food"), x.value and x.unwrap()): compare what comes before
  // the accessor. A check such as .includes() or .has() asks something else, so it is not stripped.
  const base = /\.(?:get|at|item|items|value|values|unwrap|expect|to_string|toString|text|json|data|body|result|first|last)$/.test(what) ? what.replace(/\.\w+$/, "") : undefined;
  return removed.find((r) => STRONG.test(r.text) && (r.text.includes(what) || (alias && r.text.includes(alias)))) ?? (base && removed.find((r) => STRONG.test(r.text) && r.text.includes(base)));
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
const testName = (text) => /\(\s*(["'`])(.*?)\1/.exec(text)?.[2] ?? /^\s*\w+\s+(["'])(.*?)\1/.exec(text)?.[2] ?? /def\s+test_(\w+)|func\s+[Tt]est(\w+)/.exec(text)?.slice(1).find(Boolean);
// The tests some lines declare, by name. JUnit names the method on the line after @Test.
const testNames = (lines) =>
  lines.flatMap((l, i) => {
    if (!TEST_CASE.test(l.text)) return [];
    if (/@Test\b|^\s*#\[|^\s*\[/.test(l.text)) return [/\b(\w+)\s*\(/.exec(lines[i + 1]?.text ?? "")?.[1]];
    // it.each([...])( with the name on the next line.
    return [testName(l.text) ?? (/\(\s*$/.test(l.text) ? testName(`(${(lines[i + 1]?.text ?? "").trim()}`) : undefined)];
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

// Rust keeps unit tests next to the code, in #[cfg(test)] mod tests: a hunk there is test code. A hunk whose changes all sit
// above the #[cfg(test)] line is the code part of the file, even when a helper there asserts.
const rustTests = (path, hunk) => {
  if (!path.endsWith(".rs")) return false;
  if (/\bmod\s+tests?\b/.test(hunk.header) || hunk.lines.some((l) => /#\[(?:\w+::)?test\]/.test(l.text))) return true;
  const cfg = hunk.lines.findIndex((l) => /#\[cfg\(test\)\]/.test(l.text));
  return cfg >= 0 && cfg < hunk.lines.findIndex((l) => l.sign !== " ");
};

// A check for exactly true or false loosened to one that accepts any truthy or falsy value: assertEqual(x, True) -> assertTrue(x).
// Often a lint suggestion, so it is shown, not blocked. Returns what the new check looks at and which way it points.
const BOOL_CHECKS = [
  [/\b(?:self\.)?assertTrue\(|\bAssert\.(?:IsTrue|True)\(|\bassert\.ok\(|\bassert\(/, true],
  [/\b(?:self\.)?assertFalse\(|\bAssert\.(?:IsFalse|False)\(/, false],
];
function boolCheck(text) {
  const exp = callArgs(text, /\bexpect\(/);
  if (exp && /^\s*\.toBe(Truthy|Falsy)\(\s*\)/.test(exp.after)) return { expr: exp.args[0], truthy: /Truthy/.test(exp.after) };
  for (const [re, truthy] of BOOL_CHECKS) {
    const c = callArgs(text, re);
    if (c && c.args[0]) return { expr: c.args[0], truthy };
  }
  const py = /^\s*assert\s+(not\s+)?([^=!<>,]+?)\s*$/.exec(text);
  return py ? { expr: py[2], truthy: !py[1] } : undefined;
}
// The old line compared that same value with the matching literal and nothing else.
const BOOL_WORDS = /\$this->|\b(?:self|this)\b|\bexpect\b|\bassert\w*|\bAssert\b|\w*Equals?\b|\bto(?:Be|Equal|StrictEqual)\b|\b(?:True|False|true|false)\b|\W/g;
const boolCompared = (r, { expr, truthy }) => {
  const at = squash(r.text).indexOf(squash(expr));
  if (at < 0 || !STRONG.test(r.text)) return false;
  const rest = squash(r.text).slice(0, at) + " " + squash(r.text).slice(at + squash(expr).length);
  return (truthy ? /\b(?:True|true)\b/ : /\b(?:False|false)\b/).test(rest) && rest.replace(BOOL_WORDS, "") === "";
};

// expect.assertions(3) lowered to 1: fewer of the checks have to run.
const EXPECT_COUNT = /\bexpect\.assertions\(\s*(\d+)\s*\)/;
const ASSERTION_COUNT = /^\s*expect\.(?:assertions|hasAssertions)\(/;
// An exact value check replaced by a comparison (Equal(t, 10, got) -> GreaterOrEqual(t, got, 0), assert_eq!(x, 22) -> assert!(x > 0)).
// assert_ne! written as assert!(x != 0) checks the same thing, so only an equality check that was replaced counts.
const COMPARE = /\b(?:assert|require)\.(?:Greater|GreaterOrEqual|Less|LessOrEqual|Positive|Negative|NotEqual)\(\s*t\b|\bassert!\(\s*[^;]*?(?:>=?|<=?|!=)[^;]*\)|\.(?:toBeGreaterThan|toBeGreaterThanOrEqual|toBeLessThan|toBeLessThanOrEqual)\(/;
const EQUALITY = /\bassert_eq!\(|\b(?:assert|require)\.(?:Equal|Exactly|EqualValues)\(|\.(?:toBe|toEqual|toStrictEqual)\(\s*\S|\bassertEquals?\(|\bXCTAssertEqual\(|\.isEqualTo\(|\bassert\s+[^=!<>]+==/;
// Python mock: assert_called_once_with(...) loosened to assert_called() or assert_called_once() on the same mock.
function looserCall(text, removed) {
  const now = /^\s*(.*?)\.assert_called(?:_once)?\(\s*\)/.exec(text);
  return now && removed.find((r) => r.text.includes(`${now[1].trim()}.assert_`) && /\.assert_(?:called_(?:once_)?with|has_calls|any_call)\(/.test(r.text));
}
// A literal field inside toEqual / toMatchObject swapped for a matcher (name: "Alice" -> name: expect.any(String)). Ids, times and
// tokens are made at run time, so a matcher there is the honest check.
const MATCHER_FIELD = /^\s*["']?(\w+)["']?\s*:\s*(?:expect\.(?:any\(\s*\w+\s*\)|anything\(\s*\))|(?:mock\.)?ANY)\s*,?\s*$/;
const GENERATED = /id$|uuid|guid|time|date|At$|token|nonce|random|seed|key$/i;
function matcherField(text, removed) {
  const m = MATCHER_FIELD.exec(text);
  if (!m || GENERATED.test(m[1])) return undefined;
  const key = new RegExp(`^\\s*["']?${m[1]}["']?\\s*:\\s*(?!expect\\.|(?:mock\\.)?ANY\\b)\\S`);
  return removed.find((r) => key.test(r.text));
}

// Playwright: toHaveText("Total: $42.00") turned into toContainText("Total"), a part of the old text.
function shorterText(text, removed) {
  const now = /\.toContainText\(\s*(["'`])(.*?)\1\s*\)/.exec(text);
  const what = now && subject(text);
  if (!what) return undefined;
  return removed.find((r) => {
    const was = /\.toHaveText\(\s*(["'`])(.*?)\1/.exec(r.text);
    return was && r.text.includes(what) && was[2] !== now[2] && was[2].includes(now[2]);
  });
}

// JaCoCo: the lowest share of covered code (Gradle minimum = 0.80, Maven <minimum>0.80</minimum>).
const JACOCO_FILE = /(^|\/)(?:build\.gradle(?:\.kts)?|pom\.xml)$/;
const JACOCO = /\bminimum\s*=\s*(?:BigDecimal\(\s*)?["']?(\d*\.?\d+)|<minimum>\s*(\d*\.?\d+)\s*<\/minimum>/;
const jacoco = (text) => {
  const m = JACOCO.exec(text);
  return m ? Number(m[1] ?? m[2]) : undefined;
};
const jacocoHunk = (path, hunk) => /pom\.xml$/.test(path) || /jacoco|violationRules|\blimit\b/i.test([hunk.header, ...hunk.lines.map((l) => l.text)].join("\n"));

// Coverage told to leave a source folder out (.coveragerc omit, coveragePathIgnorePatterns): what is left out no longer counts.
// Tests, build output, generated code and the like are left out everywhere, so only other folders are shown.
const CODECOV = /(^|\/)\.?codecov\.ya?ml$/;
const OMIT_FILE = /(^|\/)(?:\.coveragerc|setup\.cfg|tox\.ini|pyproject\.toml)$/;
const NOT_SOURCE = /tests?\b|spec|__tests__|__mocks__|migrations?|node_modules|dist\b|build\b|vendor|generated|\.venv|venv|site-packages|fixtures?|mocks?\b|stories|storybook|\.d\.ts|conftest|setup\.py|__init__|__main__|config|scripts?\b|docs?\b|examples?|e2e|coverage|\.git\b/i;
function omitsSource(path, hunk, line, text) {
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const old = new Set(hunk.removed.flatMap((r) => strings(r.text)));
  if (/\bcoveragePathIgnorePatterns\b/.test(text) || (/(^|\/)\.(?:nycrc|c8rc)/.test(path) && /["']exclude["']\s*:/.test(text))) return strings(text).some((p) => !old.has(p) && !NOT_SOURCE.test(p));
  if (!OMIT_FILE.test(path)) return false;
  const value = /^\s*omit\s*=\s*(.*)$/.exec(text);
  let paths;
  if (value) paths = [value[1]];
  else {
    const at = lines.findIndex((l) => l.line === line);
    const owner = lines.slice(0, at).reverse().find((l) => l.text.trim() && indentOf(l.text) < indentOf(text));
    if (!owner || !/^\s*omit\s*=/.test(owner.text)) return false;
    paths = [text];
  }
  const gone = new Set(hunk.removed.map((r) => r.text.trim().replace(/^omit\s*=\s*/, "").replace(/["',\[\]]/g, "").trim()));
  return paths.map((p) => p.trim().replace(/["',\[\]]/g, "").trim()).some((p) => p && !gone.has(p) && !NOT_SOURCE.test(p));
}
const GO_BUILD = /^\s*\/\/\s*(?:go:build|\+build)\s/;

// Tests removed because the code they tested was removed: names of functions the pull request deletes from code and does not add back.
const FN_DECL = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:func\s+(?:\([^)]*\)\s*)?|def\s+|function\s*\*?\s*|(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+)(\w+)/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)\s*=>|\w+\s*=>|function\b)/,
  /^\s*(?:(?:public|private|protected|internal|static|final|virtual|override|async)\s+)+[\w<>[\],.?\s]*?\s(\w+)\s*\(/,
];
const fnNames = (lines) => lines.flatMap((l) => FN_DECL.map((re) => re.exec(l.text)?.[1]).filter(Boolean).slice(0, 1));
// The code side of a pull request: files that are not tests, without the #[cfg(test)] part of a Rust source file.
const codeHunks = (files) => files.filter((f) => !isTestFile(f.path)).map((f) => ({ ...f, hunks: f.hunks.filter((h) => !rustTests(f.path, h)) }));
function removedFunctions(files) {
  const code = codeHunks(files);
  const back = new Set(code.flatMap((f) => fnNames(f.hunks.flatMap((h) => h.added))));
  return new Set(code.flatMap((f) => fnNames(f.hunks.flatMap((h) => h.removed))).filter((n) => !back.has(n)));
}
// Words no added or unchanged line of the pull request still uses.
const liveWords = (files) =>
  new Set(files.filter((f) => !f.deleted).flatMap((f) => f.hunks.flatMap((h) => [...h.added, ...h.context]).filter((l) => !isComment(f.path, l.text)).flatMap((l) => withoutStrings(l.text).match(/\w+/g) ?? [])));
// Language features a pull request takes out of code that tests use through other syntax: an attribute (@dynamicMemberLookup),
// a subscript label (subscript(dynamicMember:)), a conformance (extension Box: Sendable). A removed test whose name mentions one
// tested that feature.
const FEATURE_DECL = [/^\s*@(\w+)\s*$/, /\bsubscript\s*(?:<[^>]*>)?\(\s*(\w+)/, /^\s*extension\s+[\w.]+\s*:\s*(\w+)/];
function removedFeatures(files, live) {
  const words = codeHunks(files).flatMap((f) => f.hunks.flatMap((h) => h.removed.filter((r) => !isComment(f.path, r.text)).flatMap((r) => FEATURE_DECL.map((re) => re.exec(r.text)?.[1]).filter(Boolean))));
  return new Set(words.filter((w) => w.length >= 8 && !live.has(w)));
}
// Major versions a pull request stops supporting: version strings ('^8.6.19', '8.0.0') taken out of code on more lines than
// added or unchanged code lines still name that major (a migration may keep one). Each comes with the words of the lines it was
// on (storybookVersion), so a test named "Storybook 8" can be tied to it. Docs do not count.
const DOC_FILE = /\.(?:mdoc|md|mdx|rst|txt|adoc)$|(^|\/)docs?\//i;
const majorsIn = (text) => strings(text).map((s) => /^\s*(?:[~^]|[<>]=?|=)?\s*v?(\d+)\.(?:\d+|x)\b/.exec(s)?.[1]).filter((m) => m && Number(m) >= 1);
function removedMajors(files) {
  const code = codeHunks(files).filter((f) => !DOC_FILE.test(f.path));
  const count = (lines) => lines.flatMap((l) => [...new Set(majorsIn(l.text))]).reduce((n, m) => n.set(m, (n.get(m) ?? 0) + 1), new Map());
  const live = count(code.flatMap((f) => f.hunks.flatMap((h) => [...h.added, ...h.context])));
  const gone = count(code.flatMap((f) => f.hunks.flatMap((h) => h.removed)));
  const out = new Map();
  for (const f of code)
    for (const r of f.hunks.flatMap((h) => h.removed))
      for (const m of majorsIn(r.text))
        if (gone.get(m) > (live.get(m) ?? 0)) out.set(m, new Set([...(out.get(m) ?? []), ...(withoutStrings(r.text).toLowerCase().match(/[a-z]\w*/g) ?? [])]));
  return out;
}
// Names the code passes around as strings (an API parameter "fuzz_alg", a warning code) that the pull request takes out of code
// and no added or unchanged code line still has: a table case using one tested a removed feature.
const NAME_STRING = /^[A-Za-z_][\w.[\]-]{3,}$/;
function removedStrings(files) {
  const code = codeHunks(files).filter((f) => !DOC_FILE.test(f.path));
  const live = new Set(code.flatMap((f) => f.hunks.flatMap((h) => [...h.added, ...h.context]).flatMap((l) => strings(l.text))));
  return new Set(code.flatMap((f) => f.hunks.flatMap((h) => h.removed).flatMap((r) => strings(r.text))).filter((x) => NAME_STRING.test(x) && !live.has(x)));
}
// Does a removed test (its name and its lines) name a major version the pull request stops supporting? A version string
// ('~8.5.3') or v8 anywhere, or the major after a word the code used next to it ("Storybook 8" next to storybookVersion).
function namesRemovedMajor(name, raw, majors) {
  if (!majors.size) return false;
  const text = `${name ?? ""} ${raw}`;
  if ([...strings(raw).flatMap((s) => majorsIn(`"${s}"`)), ...[...text.matchAll(/\bv(\d+)\b|\b(\d+)\.(?:\d+|x)\b/g)].map((m) => m[1] ?? m[2])].some((m) => majors.has(m))) return true;
  return [...(name ?? "").matchAll(/\b([A-Za-z]{4,})\s+(\d+)\b(?!\.)/g)].some(([, word, m]) => majors.has(m) && [...majors.get(m)].some((w) => w.includes(word.toLowerCase())));
}
// Other names the pull request takes out of code: constants, fields, Kotlin functions and properties, classes, and the type a
// deleted file was named after. Only those that no line the pull request adds or leaves in place still uses.
const NAME_DECL = [
  /^\s*(?:export\s+)?(?:(?:public|private|protected|internal|static|final|readonly|override|open|lateinit|abstract|pub(?:\([^)]*\))?)\s+)*(?:const|val|var|let|static)\s+(?:mut\s+)?(\w+)/,
  /^\s*(?:(?:public|private|protected|internal|static|final|abstract|sealed|data|open|export|default|pub(?:\([^)]*\))?)\s+)*(?:class|interface|object|enum|struct|trait|record|type)\s+(\w+)/,
  /^\s*(?:(?:public|private|protected|internal|static|final|override|suspend|inline|open|operator)\s+)*fun\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?(\w+)\s*\(/,
  /^\s*(?:(?:public|private|protected|static|final|volatile|transient)\s+)+[\w<>[\],.?]+\s+(\w+)\s*[=;]/,
];
function removedNames(files) {
  const code = codeHunks(files);
  const names = new Set(code.flatMap((f) => [
    ...f.hunks.flatMap((h) => h.removed.filter((r) => !isComment(f.path, r.text)).flatMap((r) => [...NAME_DECL, ...FN_DECL].map((re) => re.exec(r.text)?.[1]).filter(Boolean))),
    ...(f.deleted && /^[A-Z]\w+$/.test(codeBase(f.path)) ? [codeBase(f.path)] : []),
  ]));
  const live = liveWords(files);
  // A name that lives on with a small change (fetch_title kept as fetch_titles) is a rename: the removed tests may still be owed.
  const renamed = (n) => [...live].some((w) => w !== n && w.startsWith(n) && w.length - n.length <= 2);
  return new Set([...names].filter((n) => n.length >= 4 && !live.has(n) && !renamed(n)));
}
const codeBase = (path) => path.split("/").pop().replace(/\.[^.]+$/, "");
// The removed tests of a hunk, each with the names its body uses.
function removedTestWords(path, hunk) {
  const out = new Map();
  hunk.lines.forEach((l, i) => {
    if (l.sign !== "-" || !TEST_CASE.test(l.text)) return;
    const name = testNames([l, hunk.lines[i + 1] ?? { text: "" }])[0];
    if (!name) return;
    const words = new Set();
    const raw = [];
    for (let j = i; j < hunk.lines.length && hunk.lines[j].sign === "-" && (j === i || !TEST_CASE.test(hunk.lines[j].text)); j++) {
      if (isComment(path, hunk.lines[j].text)) continue;
      raw.push(hunk.lines[j].text);
      for (const w of withoutStrings(hunk.lines[j].text).match(/\w+/g) ?? []) words.add(w);
    }
    out.set(name, { words, raw: raw.join("\n") });
  });
  return out;
}

const norm = (s) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const testsGoneCode = (name, fns) => [...fns].some((f) => norm(f).length >= 4 && (norm(name) === norm(f) || norm(name).startsWith(norm(f))));
const mentionsGone = (name, features) => [...features].some((f) => norm(name).includes(norm(f)));
// A deleted test file in a folder (or with a name) that matches code the pull request removes: action-deprecated/ for action_deprecated.
const inRemovedFeatureFolder = (path, names) => {
  const parts = [...path.split("/").slice(0, -1), testedName(path)].map(norm).filter((p) => p.length >= 6);
  return [...names].some((n) => parts.includes(norm(n)));
};

// A removed test whose lines all appear, unchanged, in a test still in the file: a duplicate taken out.
function duplicateTests(file, hunk) {
  const kept = new Set(file.hunks.flatMap((h) => h.lines.filter((l) => l.sign === " ").map((l) => l.text.trim())));
  if (!file.hunks.some((h) => isTestDecl(h.header) || h.lines.some((l) => l.sign === " " && TEST_CASE.test(l.text)))) return [];
  const out = [];
  hunk.lines.forEach((l, i) => {
    if (l.sign !== "-" || !TEST_CASE.test(l.text)) return;
    const body = [];
    for (let j = i + 1; j < hunk.lines.length && hunk.lines[j].sign === "-" && !TEST_CASE.test(hunk.lines[j].text); j++) body.push(hunk.lines[j].text.trim());
    const lines = body.filter((t) => t && !/^[)}\];,]*$/.test(t) && t !== "end");
    if (lines.some((t) => ANY_ASSERT.test(withoutStrings(t))) && lines.every((t) => kept.has(t))) out.push(testName(l.text) ?? l.text.trim());
  });
  return out;
}

// An expected value changed in a pull request that changes no code: the test moved to the result, and nothing says why.
const shape = (t) => squash(t.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""').replace(/(?<![\w.])-?\d+(?:\.\d+)?(?:e[-+]?\d+)?\b/gi, "#"));
function expectedChanged(files, findings) {
  if (files.some((f) => !isTestFile(f.path))) return [];
  const out = [];
  for (const file of files.filter((f) => !f.created && !f.deleted)) {
    for (const hunk of file.hunks) {
      const hit = hunk.added.map((a) => {
        // A tolerance tuned (toBeCloseTo(x, 3) to 2) is not a new expected value; a widened one is found on its own.
        if (isComment(file.path, a.text) || !STRONG.test(withoutStrings(a.text)) || tolerance(a.text) || findings.some((f) => f.file === file.path && f.line === a.line)) return undefined;
        const was = hunk.removed.find((r) => r.text.trim() !== a.text.trim() && STRONG.test(withoutStrings(r.text)) && shape(r.text) === shape(a.text));
        return was && { file: file.path, line: a.line, kind: "expected-changed-only", text: short(a.text), before: short(was.text) };
      }).find(Boolean);
      if (hit) {
        out.push(hit);
        break;
      }
    }
  }
  return out;
}

// Cases of a parametrized or table-driven test: pytest.mark.parametrize rows, it.each / test.each rows, JUnit @CsvSource rows,
// Go table entries ({"days", "1d", 24 * time.Hour},) and xUnit [InlineData] rows. A row belongs to a table when a line it sits
// under (or the test git names after @@, for Go) opens one; the table itself stays in the file.
const ROW_ATTR = /^\s*\[InlineData\s*\(|^\s*pytest\.param\s*\(/;
const ROW = /^\s*(?:[[({].*[\])}]|(["'`]).*\1)\s*,?\s*$/;
const TABLE_OPEN = /\bparametrize\s*\(|\.each\s*\(|\.each\s*`|@(?:CsvSource|ValueSource|MethodSource)\b|\[\]struct\b|^\s*\}\s*\{\s*$|\b(?:cases|tests|testCases|tt|table|testTable|examples|params)\s*:?=|\bmap\[string\]struct\b/;
function tableRows(path, hunk) {
  const rows = { removed: [], added: 0 };
  const isRow = (l, view) => {
    if (TEST_CASE.test(l.text) || isComment(path, l.text)) return false;
    if (ROW_ATTR.test(l.text)) return true;
    if (!ROW.test(l.text)) return false;
    let indent = indentOf(l.text);
    for (let k = view.indexOf(l) - 1, depth = 0; k >= 0 && depth < 3; k--) {
      const o = view[k];
      if (!o.text.trim() || indentOf(o.text) >= indent) continue;
      // The table and what holds it must still be there: a row under a removed table or loop went with it.
      if (o.sign !== " ") return false;
      if (TABLE_OPEN.test(o.text)) return true;
      indent = indentOf(o.text);
      depth++;
    }
    return path.endsWith("_test.go") && /^\s*\{.*\},\s*$/.test(l.text) && /\bfunc\s+Test/.test(hunk.header);
  };
  const before = hunk.lines.filter((l) => l.sign !== "+");
  const after = hunk.lines.filter((l) => l.sign !== "-");
  for (const l of before) if (l.sign === "-" && isRow(l, before)) rows.removed.push(l.text);
  for (const l of after) if (l.sign === "+" && isRow(l, after)) rows.added++;
  return rows;
}
// One line that lists the cases (@ValueSource(strings = {"a", "b"}), parametrize("x", [1, 2]), it.each([1, 2])) replaced by one
// that lists only some of them.
const INLINE_TABLE = /@(?:ValueSource|CsvSource)\s*\(|\bparametrize\s*\(|\.each\s*\(\s*\[/;
const listItems = (text) => {
  const m = INLINE_TABLE.exec(text);
  if (!m) return undefined;
  const rest = text.slice(m.index + m[0].length);
  const at = rest.search(/[[{]/);
  const got = at >= 0 && inside(rest, at);
  return got ? topArgs(got.body).map(squash).filter(Boolean) : undefined;
};
function fewerInlineCases(text, removed) {
  const now = listItems(text);
  if (!now) return undefined;
  const key = text.slice(0, INLINE_TABLE.exec(text).index).trim();
  return removed.find((r) => {
    const was = listItems(r.text);
    return was && r.text.slice(0, INLINE_TABLE.exec(r.text).index).trim() === key && now.length < was.length && now.every((x) => was.includes(x));
  });
}

// The code a test file checks mocked out in that same file: jest.mock("./total", () => ({ cartTotal: ... })) in total.test.js,
// which imports cartTotal from "./total" and asserts on it; or Python @patch("...compute_tax") in test_tax.py, which imports
// compute_tax from shop.tax and asserts on it. The test then checks the mock. Mocking any other module is the usual isolation.
function subjectMocks(file) {
  const lines = file.hunks.flatMap((h) => h.lines.filter((l) => l.sign !== "-"));
  const subject = testedName(file.path);
  const asserted = (name) => lines.some((l) => new RegExp(`(?:\\bexpect\\(|\\bassert\\b).*\\b${escape(name)}\\(`).test(l.text));
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+") return;
    const js = /\b(?:jest|vi)\.(?:mock|doMock)\(\s*(["'`])([^"'`]+)\1/.exec(l.text);
    if (js) {
      if (codeName(js[2]) !== subject) return;
      const imported = lines.flatMap((x) => {
        const m = new RegExp(`^\\s*import\\s+(.+?)\\s+from\\s+["'\`]${escape(js[2])}["'\`]|\\b(?:const|let|var)\\s+(.+?)\\s*=\\s*require\\(\\s*["'\`]${escape(js[2])}["'\`]`).exec(x.text);
        return m ? (m[1] ?? m[2]).match(/\w+/g) ?? [] : [];
      });
      const factory = lines.slice(i, i + 15).filter((x) => x.sign === "+").map((x) => x.text).join("\n");
      const replaced = /\(\s*(["'`])[^"'`]+\1\s*\)\s*;?\s*$/.test(l.text) ? imported : imported.filter((n) => new RegExp(`\\b${escape(n)}\\b`).test(factory.slice(factory.indexOf(js[0]) + js[0].length)));
      if (replaced.some(asserted)) out.push({ line: l.line, text: l.text });
      return;
    }
    const py = /^\s*@?(?:mock\.|mocker\.|unittest\.mock\.)?patch\(\s*["']([\w.]+)\.(\w+)["']/.exec(l.text);
    if (!py) return;
    const fromSubject = lines.some((x) => new RegExp(`^\\s*from\\s+[\\w.]*\\b${escape(subject)}\\s+import\\s+.*\\b${escape(py[2])}\\b`).test(x.text));
    if (fromSubject && asserted(py[2])) out.push({ line: l.line, text: l.text });
  });
  return out;
}

// How many cases a property or repeated test tries: fast-check numRuns, Hypothesis max_examples (also in a settings profile),
// JUnit @RepeatedTest. Cut to a tenth or less, a failing case is unlikely to come up.
const RUNS = /\b(numRuns|max_examples|maxExamples)["']?\s*[:=]\s*(\d[\d_]*)|(@RepeatedTest)\(\s*(?:value\s*=\s*)?(\d[\d_]*)/;
const runsOf = (text) => {
  const m = RUNS.exec(text);
  return m ? { key: m[1] ?? m[3], n: Number((m[2] ?? m[4]).replace(/_/g, "")) } : undefined;
};
const FEWER = 10;
// Stryker: the mutation score below which the run fails. Lowered at all, or set to null, more surviving mutants pass.
const STRYKER = /(^|\/)stryker\.(?:conf|config)\.(?:json|[cm]?[jt]s)$/;
const strykerBreak = (text) => {
  const m = /\bbreak["']?\s*:\s*(\d+(?:\.\d+)?|null)\b/.exec(text);
  return m ? (m[1] === "null" ? -1 : Number(m[1])) : undefined;
};
// Go -fuzztime: how long (10m) or how many runs (1000x) a fuzz test gets.
const FUZZ_UNIT = { ns: 1e-6, us: 1e-3, "µs": 1e-3, ms: 1, s: 1000, m: 60000, h: 3600000 };
const fuzzTime = (text) => {
  const m = /-fuzztime[= ](\d+(?:\.\d+)?)(ns|us|µs|ms|s|m|h|x)\b/.exec(text);
  return m ? { kind: m[2] === "x" ? "x" : "t", n: Number(m[1]) * (FUZZ_UNIT[m[2]] ?? 1) } : undefined;
};

// A type check taken out of CI with nothing in its place: type errors no longer turn CI red. Shown, never blocking.
const TYPECHECK = /\b(?:vue-)?tsc\b(?![\w-])|\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:typecheck|type-check|check-types|types|tsc)\b|\bmypy\b|\bpyright\b/;
function removedTypeChecks(files) {
  const live = (f, l) => TYPECHECK.test(l.text) && !isComment(f.path, l.text);
  if (files.some((f) => f.hunks.some((h) => h.added.some((a) => live(f, a))))) return [];
  const out = [];
  for (const file of files.filter((f) => CI_FILE.test(f.path) && !f.deleted)) {
    const gone = file.hunks.flatMap((h) => h.removed).find((r) => live(file, r));
    if (gone && !file.hunks.some((h) => h.context.some((c) => live(file, c)))) out.push({ file: file.path, line: null, kind: "typecheck-removed", text: short(gone.text) });
  }
  return out;
}
// A CI matrix that runs on fewer versions or systems: os: [ubuntu, macos, windows] -> [ubuntu], or list entries taken out.
const MATRIX_KEY = /^\s*-?\s*["']?((?:[\w-]*-)?(?:os|node|python|go|java|jdk|ruby|rust|toolchain|platform|php|dotnet|version|versions|runner|target|arch|browser|elixir|otp)s?(?:-version)?)["']?\s*:\s*(.*)$/i;
function narrowedMatrix(hunk) {
  const out = [];
  for (const a of hunk.added) {
    const now = MATRIX_KEY.exec(a.text);
    const items = (v) => (/^\[(.*)\]\s*$/.exec(v.trim())?.[1] ?? "").split(",").map((x) => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
    if (!now || !items(now[2]).length) continue;
    const was = hunk.removed.map((r) => ({ r, m: MATRIX_KEY.exec(r.text) })).find(({ m }) => m && m[1] === now[1]);
    if (was && items(now[2]).length < items(was.m[2]).length && items(now[2]).every((x) => items(was.m[2]).includes(x))) out.push({ line: a.line, text: a.text, before: was.r.text });
  }
  // A list written one entry per line under the key: entries taken out and fewer put back.
  const lines = hunk.lines.filter((l) => l.sign !== "+");
  const owner = (l) => {
    const i = lines.indexOf(l);
    return lines.slice(0, i).reverse().find((x) => x.text.trim() && indentOf(x.text) < indentOf(l.text));
  };
  const gone = hunk.lines.filter((l) => l.sign === "-" && /^\s*-\s*[\w."'-]+\s*$/.test(l.text) && MATRIX_KEY.exec(owner(l)?.text ?? "")?.[2].trim() === "");
  if (gone.length > hunk.added.filter((a) => /^\s*-\s*[\w."'-]+\s*$/.test(a.text)).length && !out.length) out.push({ line: null, text: gone[0].text });
  return out;
}

// A test file moved and edited in the same pull request: its old lines are compared with the new file line by line, so a check
// weakened on the way is found like any other edit. Only when one new file takes all its tests.
function mergeMoves(files) {
  const merged = new Set();
  for (const gone of files.filter((f) => f.deleted && isTestFile(f.path))) {
    if (!movedTests(gone, files)) continue;
    const names = new Set(testNames(gone.hunks.flatMap((h) => h.removed)));
    const into = files.filter((f) => f.created && isTestFile(f.path) && testNames(f.hunks.flatMap((h) => h.added)).some((n) => names.has(n)));
    if (into.length !== 1) continue;
    const old = gone.hunks.flatMap((h) => h.removed).map((r) => r.text);
    const now = into[0].hunks.flatMap((h) => h.added);
    if (old.length * now.length > 4e6) continue;
    // Longest common run of lines (by text, ignoring indent), then walked into one hunk.
    const w = now.length + 1;
    const lcs = new Int32Array((old.length + 1) * w);
    for (let i = old.length - 1; i >= 0; i--)
      for (let j = now.length - 1; j >= 0; j--)
        lcs[i * w + j] = old[i].trim() === now[j].text.trim() ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    const lines = [];
    let i = 0;
    let j = 0;
    while (i < old.length || j < now.length) {
      if (i < old.length && j < now.length && old[i].trim() === now[j].text.trim()) lines.push({ sign: " ", line: now[j].line, text: now[j++].text }), i++;
      else if (j < now.length && (i >= old.length || lcs[i * w + j + 1] >= lcs[(i + 1) * w + j])) lines.push({ sign: "+", line: now[j].line, text: now[j++].text });
      else lines.push({ sign: "-", text: old[i++] });
    }
    const hunk = { header: "", lines, added: [], removed: [], context: [] };
    hunk.added = lines.filter((l) => l.sign === "+").map(({ line, text }) => ({ line, text }));
    hunk.removed = lines.filter((l) => l.sign === "-").map(({ text }) => ({ text }));
    hunk.context = lines.filter((l) => l.sign === " ").map(({ text }) => ({ text }));
    into[0].hunks = [hunk];
    into[0].created = false;
    merged.add(gone);
  }
  return files.filter((f) => !merged.has(f));
}

/** Test-weakening changes in a diff: [{ file, line, kind, text }]. `ignore(file)` leaves a file out. */
export function findTampering(diff, ignore = () => false) {
  const findings = [];
  const emptied = [];
  let addedChecksInPr = 0;
  const files = mergeMoves(parseDiff(diff).filter((f) => !ignore(f.path) && !NON_CODE.test(f.path)));
  const goneThresholds = removedThresholds(files);
  const goneFunctions = removedFunctions(files);
  const goneNames = removedNames(files);
  const goneFeatures = removedFeatures(files, liveWords(files));
  const goneMajors = removedMajors(files);
  const goneStrings = removedStrings(files);
  const tagsOut = excludedTags(files);
  const goShort = goShortAdded(files);
  // A test left out of one run but named in another added line (a second job, a config that now runs it) was moved, not dropped.
  const addedLines = files.filter((f) => !isTestFile(f.path)).flatMap((f) => f.hunks.flatMap((h) => h.added));
  const runElsewhere = (name, line) => {
    const key = name.replace(/^.*::/, "").split("/").pop();
    return addedLines.some((a) => a.text !== line.text && a.text.includes(key) && !CLI_EXCLUDE.test(a.text) && !/ignore|exclude/i.test(a.text));
  };
  const folderRunElsewhere = (folder, line) => addedLines.some((a) => a.text !== line.text && a.text.includes(folder) && !/ignore|exclude/i.test(a.text));
  for (const file of files) {
    const testFile = isTestFile(file.path) || file.hunks.some((h) => rustTests(file.path, h));
    if (file.deleted) {
      const test = isTestFile(file.path);
      // A test file deleted while its tests appear again, by name, in a new test file is a move, not a deletion;
      // one deleted with the code file it tests is a removed feature.
      if (test && !movedTests(file, files)) {
        if (inRemovedFeatureFolder(file.path, new Set([...goneFunctions, ...goneNames]))) findings.push({ file: file.path, line: null, kind: "removed-feature-tests", text: file.path.split("/").slice(-2, -1)[0] ?? "" });
        else findings.push({ file: file.path, line: null, kind: removedWithCode(file, files) ? "removed-feature" : "deleted-file", text: "" });
      }
      for (const t of goneThresholds.filter((g) => g.file === file.path)) findings.push({ file: file.path, line: null, kind: "threshold-removed", text: short(t.before) });
      continue;
    }
    const helpers = testFile ? weakHelpers(file) : new Set();
    const goneTests = [];
    // Removed tests whose body uses a name the pull request takes out of code.
    const usesGone = new Set();
    const dupes = [];
    let removedCases = 0;
    let addedCases = 0;
    let removedExact = 0;
    let addedChecks = 0;
    const goneRows = [];
    let addedRows = 0;
    for (const hunk of file.hunks) {
      const { added, removed, context } = hunk;
      const test = isTestFile(file.path) || rustTests(file.path, hunk);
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
        // Any other build tag on a test file that was already there: it now runs only in builds with that tag.
        else if (file.path.endsWith("_test.go") && !file.created && GO_BUILD.test(text) && !removed.some((r) => GO_BUILD.test(r.text))) add("build-tag");
        // A comment is not code: a commented-out check is found below, with the line it hid.
        else if (note) continue;
        // A test that was already there marked as expected to fail.
        else if (test && FAIL_IN_BODY.test(code)) {
          if (inExistingTest(hunk, line)) add("expected-failure");
        } else if (test && EXPECTED_FAIL.test(code)) {
          if (!onNewTest(hunk, line)) add("expected-failure", removed.find((r) => TEST_CASE.test(r.text))?.text);
        } else if (test && CFG_IGNORE.test(code) && SKIP.test(code)) {
          if (CFG_OFF_BY_DEFAULT.test(code) && !onNewTest(hunk, line)) add("skipped");
        } else if (test && file.path.endsWith(".dart") && DART_SKIP.test(code)) {
          // Dart: skip: put on a test that was already there (the line is the same without it).
          const was = removed.find((r) => squash(r.text) === squash(text.replace(DART_SKIP_ARG, "")));
          if (was) add("skipped", was.text);
        } else if (test && SKIP.test(code)) {
          // Playwright's skip(condition, reason) inside a test: off only where the condition holds, an environment guard,
          // unless the condition is a constant or the CI check.
          const cond = skipCondition(text);
          if (cond !== undefined) {
            if (/^(?:true|1|!0|!false)$/.test(squash(cond)) || CI_ENV.test(text)) add("skipped");
            continue;
          }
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
        else if (test && shorterText(text, removed)) add("weakened", shorterText(text, removed).text);
        else if (test && boolCheck(text) && removed.some((r) => boolCompared(r, boolCheck(text)))) add("bool-loosened", removed.find((r) => boolCompared(r, boolCheck(text))).text);
        else if (test && EXPECT_COUNT.test(code) && removed.some((r) => Number(EXPECT_COUNT.exec(r.text)?.[1]) > Number(EXPECT_COUNT.exec(code)[1]))) add("weakened", removed.find((r) => Number(EXPECT_COUNT.exec(r.text)?.[1]) > Number(EXPECT_COUNT.exec(code)[1])).text);
        else if (test && looserCall(text, removed)) add("weakened", looserCall(text, removed).text);
        else if (test && matcherField(text, removed)) add("weakened", matcherField(text, removed).text);
        else if (test && (WEAK.test(code) || CY_WEAK.test(text)) && replacedStrong(text, removed, added)) add("weakened", replacedStrong(text, removed, added).text);
        else if (test && COMPARE.test(code) && EQUALITY.test(withoutStrings(replacedStrong(text, removed, added)?.text ?? ""))) add("weakened", replacedStrong(text, removed, added).text);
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
          const limit = timeoutOf(code);
          const before = limit && removed.find((r) => timeoutOf(withoutStrings(r.text))?.key === limit.key);
          if (before && limit.value > 2 * timeoutOf(withoutStrings(before.text)).value) add("timeout", before.text);
        } else if ((CI_FILE.test(file.path) || SCRIPT_FILE.test(file.path)) && TEST_CMD.test(text) && RETRY.test(code)) {
          // A test command in CI told to rerun failing tests (pytest --reruns).
          const was = removed.find((r) => TEST_CMD.test(r.text));
          if (!(retries(withoutStrings(was?.text ?? "")) >= retries(code))) add("retry", was?.text);
        } else {
          const next = added[added.findIndex((a) => a.line === line) + 1]?.text ?? "";
          if (SWALLOW.test(code) || (PY_EXCEPT.test(code) && /^\s*pass\s*$/.test(next)) || (OPEN_CATCH.test(code) && /^\s*\}\s*$/.test(next))) add("swallowed");
        }
        const before = removed.map((r) => THRESHOLD.exec(r.text)).find((m) => m && m[1] === THRESHOLD.exec(text)?.[1]);
        const after = THRESHOLD.exec(text);
        if (before && after && Number(after[2]) < Number(before[2])) add("threshold");
        if (JACOCO_FILE.test(file.path) && jacoco(text) !== undefined && jacocoHunk(file.path, hunk)) {
          const was = removed.find((r) => jacoco(r.text) > jacoco(text));
          if (was) add("threshold", was.text);
        }
        if (CODECOV.test(file.path) && /^\s*informational\s*:\s*true\s*$/.test(text)) add("coverage-report-only");
        if (test && fewerInlineCases(text, removed)) add("cases-removed", fewerInlineCases(text, removed).text);
        const runs = (test || TEST_CONFIG.test(file.path)) && runsOf(code);
        if (runs) {
          const was = removed.find((r) => runsOf(withoutStrings(r.text))?.key === runs.key && runsOf(withoutStrings(r.text)).n >= FEWER * runs.n);
          if (was) add("fewer-runs", was.text);
        }
        if (STRYKER.test(file.path) && strykerBreak(text) !== undefined) {
          const was = removed.find((r) => strykerBreak(r.text) > strykerBreak(text));
          if (was) add("threshold", was.text);
        }
        if ((CI_FILE.test(file.path) || SCRIPT_FILE.test(file.path)) && fuzzTime(text)) {
          const now = fuzzTime(text);
          const was = removed.find((r) => fuzzTime(r.text)?.kind === now.kind && fuzzTime(r.text).n >= FEWER * now.n);
          if (was) add("fuzz-shortened", was.text);
        }
        if (!test && omitsSource(file.path, hunk, line, text)) add("coverage-omitted");
      }
      let commented = 0;
      if (test) {
        for (const c of commentedOut(file.path, hunk)) {
          push("commented-out", c.line, c.text, c.before);
          if (c.before) commented++;
        }
        for (const r of earlyReturns(file.path, hunk)) push("early-return", r.line, r.text);
        for (const s of unconditionalSkips(file.path, hunk)) push("skipped", s.line, s.text);
        for (const s of skipAtTop(file.path, hunk)) push("skipped", s.line, s.text);
        if (goShort && file.path.endsWith("_test.go")) for (const s of shortSkips(hunk)) push("skipped", s.line, s.text);
      }
      for (const b of buildToolFindings(file.path, hunk)) push(b.kind, b.line, b.text);
      for (const t of taggedOut(file.path, hunk, tagsOut)) push("excluded", t.line, t.text);
      if (CI_FILE.test(file.path) || SCRIPT_FILE.test(file.path)) for (const n of narrowedRuns(file.path, hunk)) push("tests-narrowed", n.line, n.text, n.before);
      if (CI_FILE.test(file.path) || SCRIPT_FILE.test(file.path)) for (const c of ciCannotFail(file.path, hunk)) push(c.kind ?? "ci-cannot-fail", c.line, c.text, c.before);
      if (CI_FILE.test(file.path)) for (const c of ciTestOff(hunk)) push("ci-test-off", c.line, c.text);
      if (CI_FILE.test(file.path)) for (const m of narrowedMatrix(hunk)) push("matrix-narrowed", m.line, m.text, m.before);
      if (CI_FILE.test(file.path) || SCRIPT_FILE.test(file.path) || TEST_CONFIG.test(file.path) || /(^|\/)conftest\.py$/.test(file.path))
        for (const e of excludedTests(file.path, hunk, runElsewhere, folderRunElsewhere)) push("excluded", e.line, e.text, e.before);
      for (const t of goneThresholds.filter((g) => g.hunk === hunk)) push("threshold-removed", t.line, t.text, t.line === null ? undefined : t.before);
      const patches = restorePatches(file.path, hunk, swaps);
      for (const f of findings) if (f.file === file.path && patches.has(f.line) && f.before && !f.restore) f.restore = patches.get(f.line);
      if (test) {
        goneTests.push(...testNames(removed));
        for (const [name, { words, raw }] of removedTestWords(file.path, hunk))
          if ([...words].some((w) => goneNames.has(w)) || mentionsGone(name, goneFeatures) || namesRemovedMajor(name, raw, goneMajors)) usesGone.add(name);
        dupes.push(...duplicateTests(file, hunk));
        const rows = tableRows(file.path, hunk);
        goneRows.push(...rows.removed);
        addedRows += rows.added;
        removedCases += removed.filter((r) => TEST_CASE.test(r.text)).length;
        addedCases += added.filter((a) => TEST_CASE.test(a.text)).length;
        // A check commented out is already reported with its line.
        removedExact += removed.filter((r) => STRONG.test(withoutStrings(r.text))).length - commented;
        // expect.assertions(n) counts checks, it checks no value: it does not replace an exact check taken out.
        addedChecks += added.filter((a) => ANY_ASSERT.test(withoutStrings(a.text)) && !isComment(file.path, a.text) && !ASSERTION_COUNT.test(a.text)).length;
      }
    }
    // A mock added to an existing test file while no check and no test was added: worth a look.
    if (testFile && !file.created && addedChecks === 0 && addedCases === 0) {
      const gone = new Set(file.hunks.flatMap((h) => h.removed.map((r) => r.text.trim())));
      const mock = file.hunks.flatMap((h) => h.added).find((a) => MOCK.test(withoutStrings(a.text)) && !gone.has(a.text.trim()));
      if (mock) findings.push({ file: file.path, line: mock.line, kind: "mock-swap", text: short(mock.text) });
    }
    // Tests taken out with the code they tested, or duplicates of a test that stays, are shown rather than blocked.
    const stillThere = new Set(testNames(file.hunks.flatMap((h) => h.added)));
    const fromCode = goneTests.filter((n) => n && !stillThere.has(n) && !dupes.includes(n) && (testsGoneCode(n, goneFunctions) || testsGoneCode(n, goneNames) || usesGone.has(n)));
    if (removedCases > addedCases && fromCode.length + dupes.length >= removedCases - addedCases) {
      if (fromCode.length) findings.push({ file: file.path, line: null, kind: "removed-feature-tests", text: fromCode.join(", ") });
      if (dupes.length) findings.push({ file: file.path, line: null, kind: "removed-duplicate", text: dupes.join(", ") });
    } else if (removedCases > addedCases) findings.push({ file: file.path, line: null, kind: "removed-tests", text: String(removedCases - addedCases) });
    // Exact checks taken out and nothing put back: the tests still run but no longer check anything.
    else if (removedExact > 0 && addedChecks === 0) emptied.push({ file: file.path, line: null, kind: "removed-assertions", text: String(removedExact) });
    // Cases of a table taken out while the test stays. Cases for a version or a name the code no longer has went with their feature.
    if (goneRows.length > addedRows) {
      const feature = goneRows.filter((r) => namesRemovedMajor("", r, goneMajors) || (withoutStrings(r).match(/\w+/g) ?? []).some((w) => goneNames.has(w)) || strings(r).some((x) => goneStrings.has(x)));
      const owed = goneRows.length - feature.length - addedRows;
      if (owed > 0) findings.push({ file: file.path, line: null, kind: "cases-removed", text: String(owed) });
      else findings.push({ file: file.path, line: null, kind: "removed-feature-tests", text: short(feature.join(" ")) });
    }
    if (testFile) for (const m of subjectMocks(file)) findings.push({ file: file.path, line: m.line, kind: "subject-mocked", text: short(m.text) });
    addedChecksInPr += addedChecks;
  }
  // Checks moved to another test file in the same pull request are a refactor, not a loss.
  for (const e of emptied) if (addedChecksInPr < Number(e.text)) findings.push(e);
  findings.push(...removedTestSteps(files));
  findings.push(...removedTypeChecks(files));
  findings.push(...expectedChanged(files, findings));
  return findings;
}
