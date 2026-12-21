// Finds test changes that make a check pass without fixing anything, in a unified diff. Same rules as proof-of-done (github.com/WST2002/claude-code-skills).
import { settleMoves, setLines } from "./moves.js";
import { notOnPullRequests, pipedTests } from "./ci.js";
import { CI_ENV, conftestFindings, guardFindings, inLoop, isSetupFile, onlyLogs, testOnlyPaths } from "./guards.js";
import { fakedResult } from "./faked.js";
import { hollowCheck } from "./hollow.js";
import { fewerInlineCases, tableRows } from "./rows.js";
import { bounded, weakerChecks } from "./strength.js";
import { stubbedSubjects } from "./stubbed.js";
import { ANNOTATION, after, before, testChanges, testNameNear } from "./tests.js";
import { langOf, patternsFor } from "./patterns.js";
import { HASH_COMMENTS, blockAfter, callArgs, depthOf, escape, indentOf, isComment, ownerOf, quotedLines, short, squash, strings, topArgs, withoutStrings } from "./text.js";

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
// Rust: #[cfg_attr(cond, ignore)]. Under miri or one platform it is an environment guard; ignored unless a feature is switched on,
// the test is off in every normal run.
const CFG_IGNORE = /#\[cfg_attr\(/;
const CFG_OFF_BY_DEFAULT = /#\[cfg_attr\(\s*(?:not\(\s*feature\s*=|all\(\s*\)\s*,)/;
// Dart: a skip: argument on test() or group(), unless it is false or null.
const DART_SKIP = /\bskip\s*:\s*(?!false\b|null\b)\S/;
const DART_SKIP_ARG = /\s*,\s*skip\s*:\s*(?:true|(["'])(?:\\.|(?!\1)[^\\])*\1)/;
// Cypress: what a should() checks is a string, so it is matched on the line as written.
const CY_WEAK = /\.should\(\s*["'](?:be\.visible|exist|not\.be\.empty|be\.ok)["']\s*\)/;
const TEST_RULE = /\b(?:jest|vitest|mocha|jasmine|playwright|cypress|no-only-tests|ava|qunit)\/|\btesting-library\/await-|\bJUnit\w*/;
const TEST_GUARD_SUPPRESS = /@ts-(?:ignore|nocheck)\b|#\s*type:\s*ignore(?!\[)/;
const blocksInTest = (P, code) => !P.namedSuppress.test(code) || TEST_RULE.test(code) || TEST_GUARD_SUPPRESS.test(code);
// Java, Kotlin and C# warnings about generics, old APIs and names nobody uses.
const COMPILER_NOISE = /@Suppress(?:Warnings)?\(\s*\{?\s*(?:(?:value|names)\s*=\s*)?["'](?:unchecked|rawtypes|deprecation|removal|serial|unused|resource|cast|UNCHECKED_CAST|DEPRECATION|UNUSED\w*|USELESS\w*)["']|#pragma\s+warning\s+disable\s+(?:CS|IDE|xUnit|SA|NU)?\d/;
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
// A retry setting of the test framework: anywhere in its config, but in a test file only where a test is declared.
function retryAdded(path, hunk, line, code) {
  if (TEST_CONFIG.test(path)) return RETRY.test(code);
  if (hunk.P.retry.test(code)) return true;
  if (hunk.P.lang !== "js" || !/^\s*retr(?:y|ies)\s*:\s*[1-9]/.test(code)) return false;
  const lines = after(hunk);
  return hunk.P.decl.test(ownerOf(lines, lines.findIndex((l) => l.line === line), "").text);
}
// timeout: 30000 in a test file can be the value the test is about (a client's own timeout), so it counts for sure only where a
// test is declared or waits.
const ownsTimeout = (path, P, text, key) => TEST_CONFIG.test(path) || !/^(?:timeout|defaultTimeout)$/.test(key) || P.decl.test(text) || /\b(?:waitFor\w*|expect|toPass|poll|until|eventually)\b/.test(text);
// Is this line right under a check for the CI environment (or on the same line)?
const underCiCheck = (hunk, line) => {
  const lines = after(hunk);
  const at = lines.findIndex((l) => l.line === line);
  return CI_ENV.test(lines[at].text) || CI_ENV.test(ownerOf(lines, at, "").text) || CI_ENV.test(lines[at - 1]?.text ?? "");
};
// An error caught and dropped: an empty catch, or one that only returns an empty value.
const SWALLOW = /\bcatch\s*(\([^)]*\))?\s*\{\s*(return\s*(\[\s*\]|\{\s*\}|null|undefined|false|""|0)?\s*;?)?\s*\}|\.catch\(\s*(\(\s*\w*\s*\)|\w+)\s*=>\s*(\{\s*\}|null|undefined|\[\s*\])\s*\)|^\s*except\b[^:]*:\s*pass\s*$/;
const PY_EXCEPT = /^\s*except\b[^:]*:\s*$/;
const dropsError = (code, next) => SWALLOW.test(code) || (PY_EXCEPT.test(code) && /^\s*pass\s*$/.test(next)) || (OPEN_CATCH.test(code) && /^\s*\}\s*$/.test(next));
// A catch whose body opens at the end of the line: empty when the next line only closes it.
const OPEN_CATCH = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*$/;

// A new try or if wrapped around assertions: a try whose catch drops the failure, or an if that lets an existing check stop running.
const OPEN_TRY = /^\s*try\s*(?:\{|:)\s*$/;
const OPEN_IF = /^\s*if\b.*(?:\{|:)\s*$/;
const PY_PASS_EXCEPT = /^\s*except\b[^:]*:\s*$/;

// An if whose condition was edited (it replaces an if at the same indent) is not a new guard, unless the new condition is always false.
const FALSE_IF = /^\s*if\s*\(?\s*(?:false|False|0)\s*\)?\s*(?:\{|:)\s*$/;
const changedCondition = (l, hunk) =>
  !FALSE_IF.test(l.text) && hunk.lines.some((r) => r.sign === "-" && OPEN_IF.test(withoutStrings(r.text)) && indentOf(r.text) === indentOf(l.text));

// if !tt.wantDir: a field the same change adds to the table, set only in cases it adds, so the cases that were there run the check
// as before.
function newTableField(file, field) {
  const own = new RegExp(String.raw`^\s*${escape(field)}\s*(?::|\s\w)`);
  const set = new RegExp(String.raw`,?\s*\b${escape(field)}\s*:[^,}]*`);
  const onOldCase = (h, l, i) => {
    if (!set.test(l.text)) return false;
    if (own.test(l.text)) return [h.lines[i - 1], h.lines[i + 1]].some((x) => x?.sign === " " && /^\s*\w+\s*:/.test(x.text));
    return h.removed.some((r) => squash(r.text) === squash(l.text.replace(set, "")));
  };
  return file.hunks.some((h) => h.added.some((a) => own.test(a.text))) && !file.hunks.some((h) => h.lines.some((l, i) => l.sign === "+" && onOldCase(h, l, i)));
}

// The same guard written on one line: if (!process.env.CI) expect(x).toBe(9);  LOCAL && expect(...);  if not CI: assert ...
// An existing check now runs only when a condition holds. And an if that reports a failure (Go: if got != 9 { t.Fatal })
// given an extra "only when not on CI" condition.
const guardChecks = new WeakMap();
// The condition of a guard however it is written: if (a) {, if a:, a &&.
const condOf = (squashed) => squashed.replace(/[{:]$/, "").replace(/&&$/, "").replace(/^if/, "").replace(/^\((.*)\)$/, "$1");
const TAIL = 12;
function oneLineGuard(l, hunk, P) {
  const now = squash(l.text);
  if (!P.check.test(withoutStrings(l.text))) {
    if (!OPEN_IF.test(withoutStrings(l.text)) || !CI_ENV.test(l.text)) return null;
    const was = hunk.removed.find((r) => OPEN_IF.test(withoutStrings(r.text)) && !CI_ENV.test(r.text) && indentOf(r.text) === indentOf(l.text));
    if (!was) return null;
    const cond = (t) => squash(t).replace(/^if/, "").replace(/[{:]$/, "");
    const before = cond(was.text).split(";").pop();
    return cond(l.text).includes("&&") && cond(l.text).endsWith(before) ? { line: l.line, kind: "guarded", text: l.text } : null;
  }
  // The removed checks, by their last characters: a line that ends with one is looked up, not compared with every one.
  // Compared without a closing semicolon: "if (x) check()" guards the same check as "check();".
  const bareEnd = (t) => t.replace(/;+$/, "");
  if (!guardChecks.has(hunk)) {
    const index = new Map();
    const conds = new Set();
    for (const r of hunk.removed) {
      const old = bareEnd(squash(r.text));
      if (old && P.check.test(withoutStrings(r.text))) (index.get(old.slice(-TAIL)) ?? index.set(old.slice(-TAIL), []).get(old.slice(-TAIL))).push(old);
      // if (hasTax) { ... } taken out: the same condition written on one line was there before.
      else if (/^if|&&$/.test(old)) conds.add(condOf(old));
    }
    guardChecks.set(hunk, { index, conds });
  }
  const { index, conds } = guardChecks.get(hunk);
  const plain = bareEnd(now);
  const tails = [...new Set(Array.from({ length: TAIL }, (_, k) => plain.slice(-(k + 1))))];
  for (const old of tails.flatMap((t) => index.get(t) ?? [])) {
    if (old === plain || !plain.endsWith(old)) continue;
    const guard = plain.slice(0, -old.length);
    if (!/^if\b|^if[(!]|&&$|\|\|$|^if.*:$/.test(guard)) continue;
    if (!/\|\|$/.test(guard) && conds.has(condOf(guard))) return null;
    return { line: l.line, kind: "guarded", text: l.text, ...(excludesRow(hunk, l, guard) ? { soft: true } : {}) };
  }
  // cond ? check() : null: the check runs on one branch only.
  const NOTHING = "(?:null|undefined|void0|0|false|\\(\\)=>\\{\\}|\\{\\})";
  const branch = new RegExp(`^[^?]+\\?(.+?):${NOTHING}$`).exec(plain)?.[1] ?? new RegExp(`^[^?]+\\?${NOTHING}:(.+)$`).exec(plain)?.[1];
  if (branch && (index.get(branch.slice(-TAIL)) ?? []).includes(branch)) return { line: l.line, kind: "guarded", text: l.text };
  return null;
}

// if (k !== "ultimate-burst") check(k): one named row of the table the test loops over is left out, as when a row is taken
// out of the table. Worth a look, not a block.
function excludesRow(hunk, l, guard) {
  const name = /^if\(?(\w+)(?:!==?|notin)["'`[(]/.exec(guard)?.[1] ?? /^if(\w+)notin[[(]/.exec(guard)?.[1];
  if (!name) return false;
  const view = after(hunk);
  const at = view.indexOf(l);
  let indent = indentOf(l.text);
  for (let k = at - 1; k >= Math.max(0, at - 60) && indent > 0; k--) {
    const t = view[k].text;
    if (!t.trim() || indentOf(t) >= indent) continue;
    indent = indentOf(t);
    if (new RegExp(`\\bfor\\s*\\(?\\s*(?:(?:const|let|var)\\s+)?${name}\\s+(?:of|in)\\b|\\.forEach\\(\\s*\\(?\\s*${name}\\b`).test(withoutStrings(t))) return true;
  }
  return false;
}

// An if on a parameter the change itself adds to (or moves with) the function around it (a table column such as checkScrollY in it.each, a
// pytest.param argument, a macro's $encoding): each row picks its branch. Worth a look, not a block.
const KEYWORDS = new Set(["if", "not", "and", "or", "is", "in", "None", "True", "False", "null", "undefined", "true", "false", "let", "const", "await", "typeof", "Some", "nil"]);
// A literal list right on the line that loops over it ([false].forEach(...), of [[false]]): with one row, or rows all
// alike, every run takes the same branch, so it is no table.
function oneRowTable(text) {
  const code = withoutStrings(text);
  const at = code.search(/\bof\s*\[|\[[^\]]*\]\s*\.\s*(?:forEach|map|flatMap)\s*\(|\bin\s*[[(]/);
  if (at < 0) return false;
  const open = code.indexOf(code.slice(at).match(/[[(]/)[0], at);
  let depth = 0;
  for (let k = open; k < code.length; k++) {
    if ("([{".includes(code[k])) depth++;
    else if (")]}".includes(code[k]) && --depth === 0) {
      const rows = topArgs(text.slice(open + 1, k)).map((r) => squash(r)).filter(Boolean);
      return new Set(rows).size <= 1;
    }
  }
  return false;
}
function paramGuard(lines, i, moved, file) {
  const names = (withoutStrings(lines[i].text).replace(/^\s*(?:\}\s*else\s+)?if\b/, "").match(/[A-Za-z_$][\w$]*/g) ?? []).filter((n) => !KEYWORDS.has(n));
  if (!names.length) return false;
  const head = names[0];
  const before = lines.slice(Math.max(0, i - 60), i);
  // Added lines, and lines the change only moved (re-indented): the function around the if is new here.
  // A function that already branched on this parameter before the change (a test double answering each call by its method)
  // counts as well: the if is how it always told its calls apart.
  const branched = [...moved].some((r) => new RegExp(`^(?:if|elif|else if)\\b\\s*\\(?\\s*!?\\s*${escape(head)}\\b`).test(r));
  const fresh = (l) => l.sign === "+" || moved.has(l.text.trim()) || branched;
  // Only the functions and loops the if sits in: a parameter of some other function nearby picks nothing here.
  const around = [];
  for (let k = before.length - 1, at = indentOf(lines[i].text); k >= 0 && at > 0; k--) {
    // "] as const) {" closes a table written over many lines: the for that opened it is further up.
    if (/^[\])}]/.test(before[k].text.trim())) {
      let depth = 0;
      for (; k >= 0; k--) if ((depth += depthOf(before[k].text)) >= 0 && /[[({]/.test(before[k].text)) break;
      if (k < 0) break;
    }
    if (before[k].text.trim() && indentOf(before[k].text) < at) { around.push(before[k]); at = indentOf(before[k].text); }
  }
  const openers = around.filter((l) => fresh(l) && !oneRowTable(l.text)).map((l) => withoutStrings(l.text)).join("\n");
  const params = new Set();
  // def f(a, b: int = 1) / (a, b) => / ({ a, b }) => / |a, b| / macro_rules $a:expr: parameters of the function around the if.
  // A test function's parameter with a default value is never handed another one by the runner.
  for (const m of openers.matchAll(/\bdef\s+(\w+)\s*\(([^)]*)\)/g)) for (const p of m[2].matchAll(/(?:^|,)\s*\*{0,2}([A-Za-z_]\w*)\s*(?::[^,=]*)?(=)?/g)) if (!(p[2] && /^test/.test(m[1]))) params.add(p[1]);
  for (const m of openers.matchAll(/\(\s*\{?([^()]*?)\}?\s*\)\s*(?::\s*[^=]+)?=>/g)) for (const p of m[1].matchAll(/([A-Za-z_$][\w$]*)\s*(?=[,:=]|$)/g)) params.add(p[1]);
  for (const m of before.filter(fresh).map((l) => withoutStrings(l.text)).join("\n").matchAll(/\$([A-Za-z_]\w*)\s*:\s*\w+/g)) params.add(m[1]);
  // A table looped over in a new for: for (const [name, input, want] of [...]), for name, want in CASES:, for _, tc := range tests.
  for (const m of openers.matchAll(/\bfor\s*\(\s*(?:const|let|var)\s+[[{]([^\]}]*)[\]}]\s+of\b/g)) for (const p of m[1].matchAll(/([A-Za-z_$][\w$]*)\s*(?=[,:=]|$)/g)) params.add(p[1]);
  for (const m of openers.matchAll(/\bfor\s*\(?\s*([\w\s,()]+?)\s+in\s+[A-Z_][A-Z0-9_]*\b|\bfor\s+(?:\w+\s*,\s*)?(\w+)\s*:=\s*range\s+\w*(?:[Tt]ests|[Cc]ases|[Tt]able)\w*/g)) for (const p of (m[1] ?? m[2]).matchAll(/[A-Za-z_]\w*/g)) params.add(p[0]);
  // let expected = $encoding.map(...): a name made from a parameter is the parameter's row too.
  for (const m of before.filter(fresh).map((l) => withoutStrings(l.text)).join("\n").matchAll(/\b(?:let|const|var)\s+(?:mut\s+)?([A-Za-z_]\w*)\s*(?::[^=]+)?=\s*([^;\n]*)/g)) if (/\$[A-Za-z_]/.test(m[2]) || [...params].some((p) => new RegExp(`\\b${p}\\b`).test(m[2]))) params.add(m[1]);
  // @pytest.mark.parametrize("kind, expected", ...) added anywhere in the file names the column too.
  const table = new RegExp(`\\bparametrize\\(\\s*(?:argnames\\s*=\\s*)?[([]?\\s*["'][^"']*\\b${escape(head)}\\b`).test(file.hunks.flatMap((h) => h.added).map((a) => a.text).join("\n"));
  return params.has(head) || table;
}

const FAIL_CALL = /\b(?:t|b|tb|s|suite)\.(?:Fatal|Fatalf|Error|Errorf|Fail|FailNow)\b|(?<![\w.])fail\s*\(|\bpytest\.fail\b|\b(?:Assert|assert|require)\.Fail(?:Now|f)?\b|\bthrow\b|\bpanic\(|\bself\.fail\(/;
function wrappedChecks(file, hunk, removedGuards = new Map()) {
  const { path } = file;
  const { P } = hunk;
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = new Set(hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim()));
  // An assertion that was already in the test: unchanged, or only re-indented.
  const existing = (l) => l.sign === " " || removed.has(l.text.trim());
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+") return;
    const code = withoutStrings(l.text);
    const one = oneLineGuard(l, hunk, P);
    // if (row.error) check(...) on a column of a table the change loops over: each row picks its branch.
    if (one) return void out.push(!CI_ENV.test(l.text) && paramGuard(lines, i, removed, file) ? { ...one, soft: true } : one);
    const isTry = OPEN_TRY.test(code);
    if (!isTry && !OPEN_IF.test(code)) return;
    const indent = indentOf(l.text);
    let j = i + 1;
    const body = [];
    while (j < lines.length && (!lines[j].text.trim() || indentOf(lines[j].text) > indent)) body.push(lines[j++]);
    const checks = body.filter((b) => P.check.test(withoutStrings(b.text)));
    if (!checks.length) return;
    // The same if, taken out elsewhere with these same checks under it: moved, not added.
    const was = removedGuards.get(squash(l.text));
    if (!isTry && was && checks.every((c) => was.has(squash(c.text)))) return;
    // An if whose own body only fails the test (if err != nil { t.Fatal(err) }, if (!ok) fail()) is the check itself, not a
    // check put behind a condition. A failure call deeper down, inside another if, still counts as guarded.
    const direct = body.filter((b) => b.text.trim()).map((b) => indentOf(b.text)).reduce((a, b) => Math.min(a, b), Infinity);
    if (!isTry && checks.every((c) => FAIL_CALL.test(withoutStrings(c.text)) && indentOf(c.text) === direct)) return;
    if (isTry) {
      const close = lines[j];
      if (!close || close.sign !== "+") return;
      const c = withoutStrings(close.text);
      const next = lines[j + 1];
      const emptyCatch = OPEN_CATCH.test(c) && next?.sign === "+" && /^\s*\}\s*$/.test(next.text);
      if (SWALLOW.test(c) || emptyCatch || (PY_PASS_EXCEPT.test(c) && /^\s*pass\s*$/.test(next?.text ?? ""))) out.push({ line: l.line, kind: "always-passes", text: l.text });
      // The failure is only written to the log. A try in a loop is how a test waits for a result, so it does not count.
      else if (checks.some(existing) && !inLoop(hunk, lines, i) && onlyLogs(path, lines, j, P.lang)) out.push({ line: l.line, kind: "always-passes", reason: "caught", text: l.text });
    } else if (checks.some(existing) && !body.some((b) => P.skipCall.test(b.text)) && !changedCondition(l, hunk)) {
      const field = /\b(?:tt?|tc|test|testCase|c|case|row)\.(\w+)/.exec(code)?.[1];
      const soft = (field && newTableField(file, field)) || paramGuard(lines, i, removed, file);
      out.push({ line: l.line, kind: "guarded", text: l.text, ...(soft ? { soft: true } : {}) });
    }
  });
  return out;
}

// The code a comment line hides: "  // expect(x).toBe(1);" -> "expect(x).toBe(1);".
const uncomment = (text) => text.trim().replace(/^(?:\/\/+|#+|\/\*+|\*+)\s*/, "").replace(/\s*\*\/\s*$/, "");

// Existing checks (unchanged, or only re-indented) commented out: line by line, or inside a new /* ... */ block.
function commentedOut(path, hunk) {
  const { P } = hunk;
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim());
  const isCheck = (text) => P.check.test(withoutStrings(text)) && !isComment(path, text);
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
    if (hidden.some((x) => (x.sign === " " || removed.includes(x.text.trim())) && P.check.test(withoutStrings(x.text)))) out.push({ line: l.line, text: l.text });
  });
  return out;
}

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
  const { P } = hunk;
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = new Set(hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim()));
  const existingCheck = (x) => (x.sign === " " || removed.has(x.text.trim())) && P.check.test(withoutStrings(x.text)) && !isComment(path, x.text);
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
  const { P } = hunk;
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = new Set(hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim()));
  const existingCheck = (x) => (x.sign === " " || removed.has(x.text.trim())) && P.check.test(withoutStrings(x.text)) && !isComment(path, x.text);
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+") return;
    const code = withoutStrings(l.text);
    if (!P.skipCall.test(code)) return;
    if (/\b(?:if|unless)\b|&&|\|\||\?/.test(code)) return;
    const prev = lines.slice(0, i).reverse().find((x) => x.text.trim());
    if (prev && CONTROL.test(prev.text) && !P.decl.test(prev.text)) return;
    if (blockAfter(lines, i, indentOf(l.text)).some(existingCheck)) out.push({ line: l.line, text: l.text });
  });
  return out;
}

// The line that declares a test: a test call or function, a PHPUnit test method, or a method or Rust fn under a test attribute.
const METHOD = /^\s*(?:(?:public|protected|private|internal|static|async|override|suspend|final|open)\s+)*(?:fun\s+|fn\s+|void\s+|Task\s+)?\w+\s*\(/;
const TEST_ATTRIBUTE = /^\s*(?:@(?:Test|ParameterizedTest|RepeatedTest)\b|#\[(?:\w+::)?test\]|\[(?:\w*Fact|\w*Theory|Test|TestMethod)\b)/;
const isTestDecl = (P, text, prev = "") => P.decl.test(text) || (METHOD.test(text) && TEST_ATTRIBUTE.test(prev));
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
  const { P } = hunk;
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = new Set(hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim()));
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+") return;
    const code = withoutStrings(l.text);
    if (!P.skipCall.test(code)) return;
    if (/\b(?:if|unless)\b|&&|\|\||\?/.test(code)) return;
    let k = i - 1;
    while (k >= 0 && (!lines[k].text.trim() || /^\s*\{\s*$/.test(lines[k].text))) k--;
    if (k < 0) {
      if (isTestDecl(P, hunk.header)) out.push({ line: l.line, text: l.text });
      return;
    }
    const decl = lines[k];
    if ((decl.sign === " " || removed.has(decl.text.trim())) && isTestDecl(P, decl.text, lines[k - 1]?.text)) out.push({ line: l.line, text: l.text });
  });
  return out;
}

// Is the test that a line sits in one that was already there? The nearest declaration above it at a smaller indent, or the
// test git names after @@. Undefined when no test is in sight.
const REAL_CONDITION = /^\s*(?:\}\s*)?(?:if|elif|else|elsif|unless|when|switch|case|catch|except)\b/;
const CONSTANT_CONDITION = /^\s*(?:\}\s*)?(?:el)?if\s*\(?\s*(?:True|true|1|!0|not\s+False)\s*\)?\s*[:{]/;
function inExistingTest(hunk, line) {
  const { P } = hunk;
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const removed = new Set(hunk.lines.filter((l) => l.sign === "-").map((l) => l.text.trim()));
  const at = lines.findIndex((l) => l.line === line);
  let indent = indentOf(lines[at].text);
  for (let k = at - 1; k >= 0; k--) {
    const l = lines[k];
    if (!l.text.trim() || indentOf(l.text) >= indent) continue;
    if (isTestDecl(P, l.text, lines[k - 1]?.text)) return l.sign === " " || removed.has(l.text.trim());
    // Under an if (a browser, a platform): a condition, not the whole test. A loop, a with or an if on a constant runs it always.
    if (REAL_CONDITION.test(l.text) && !CONSTANT_CONDITION.test(l.text)) return undefined;
    indent = indentOf(l.text);
  }
  return isTestDecl(P, hunk.header) ? true : undefined;
}

// Is the test a skip marker sits on new in this pull request? Its declaration is an added line (not one moved or re-indented),
// the annotations next to it are added too, and the hunk removes no test.
function onNewTest(hunk, line) {
  const { P } = hunk;
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  // A hunk that also removes a test: this one is new only if its name is not one that went (a test rewritten under a new
  // name inside a new describe, say). The name may sit on the next line: it.runIf(cond)(\n  "name", ...).
  if (hunk.lines.some((l) => l.sign === "-" && P.decl.test(l.text))) {
    const at = lines.findIndex((l) => l.line === line);
    const here = lines[at];
    if (!here || here.sign !== "+" || ANNOTATION.test(here.text) || !P.decl.test(here.text)) return false;
    const title = strings(here.text)[0] ?? (/\(\s*$/.test(here.text) ? strings(lines[at + 1]?.text ?? "")[0] : undefined);
    return Boolean(title?.trim()) && !hunk.removed.some((r) => r.text.includes(title));
  }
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
// The number among a check's two values (assertAlmostEqual(x, 30, delta=100) -> 30).
const literalOf = (args) => args.find((a) => num(a) !== undefined);
function tolerance(text) {
  const exp = callArgs(text, /\bexpect\(/);
  const close = exp && callArgs(exp.after, /^\s*\.toBeCloseTo\(/);
  if (close) return close.args[1] !== undefined && num(close.args[1]) === undefined ? undefined : { key: `close|${squash(exp.args[0])}|${squash(close.args[0])}`, tol: 10 ** -(num(close.args[1]) ?? 2), value: close.args[0] };
  const approx = callArgs(text, /\b(?:pytest\.)?approx\(/);
  if (approx) {
    // abs=float("inf"), rel=math.inf: any value passes.
    if (approx.args.slice(1).some((a) => /\binf\b|Infinity|float\(\s*["']inf/i.test(a))) return { key: `approx|${squash(approx.before)}|${squash(approx.args[0])}`, tol: Infinity, value: approx.args[0] };
    if (approx.args.slice(1).some((a) => num(a.replace(/^\w+\s*=\s*/, "")) === undefined)) return undefined;
    const [v, rel = undefined, abs = undefined] = approx.args;
    const r = named(approx.args, "rel") ?? (rel && !rel.includes("=") ? num(rel) : undefined) ?? 1e-6;
    const a = named(approx.args, "abs") ?? (abs && !abs.includes("=") ? num(abs) : undefined) ?? 1e-12;
    return { key: `approx|${squash(approx.before)}|${squash(v)}`, tol: Math.max(r * Math.abs(num(v) ?? 1), a), value: v };
  }
  const almost = callArgs(text, /\bassertAlmostEqual\(/);
  if (almost && almost.args.length >= 2 && almost.args.slice(2).every((a) => /^msg\s*=/.test(a) || num(a.replace(/^\w+\s*=\s*/, "")) !== undefined)) {
    const third = almost.args[2] && !almost.args[2].includes("=") ? num(almost.args[2]) : undefined;
    return { key: `almost|${squash(almost.args[0])}|${squash(almost.args[1])}`, tol: named(almost.args, "delta") ?? 10 ** -(named(almost.args, "places") ?? third ?? 7), value: literalOf(almost.args.slice(0, 2)) };
  }
  const eq = callArgs(text, /\bassertEquals\(/);
  if (eq && eq.args.length >= 3 && num(eq.args.at(-1)) !== undefined) return { key: `eq|${squash(eq.args.slice(0, -1).join(","))}`, tol: num(eq.args.at(-1)), value: literalOf(eq.args.slice(0, -1)) };
  const xct = callArgs(text, /\bXCTAssertEqual\(/);
  const acc = xct && num(/^accuracy\s*:\s*(.+)$/.exec(xct.args.at(-1) ?? "")?.[1]);
  if (acc !== undefined) return { key: `xct|${squash(xct.args.slice(0, -1).join(","))}`, tol: acc, value: literalOf(xct.args.slice(0, -1)) };
  const near = callArgs(text, /\.isCloseTo\(/);
  const by = near && /(?:within|offset|withPrecision|byLessThan)\(\s*([^)]+?)\s*\)/.exec(near.args[1] ?? "");
  if (by && num(by[1]) !== undefined) return { key: `isclose|${squash(near.before)}|${squash(near.args[0])}`, tol: num(by[1]), value: near.args[0] };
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
  const P = patternsFor(file.path);
  const names = new Set();
  for (const l of file.hunks.flatMap((h) => h.lines.filter((x) => x.sign !== "-"))) {
    const m = HELPER.exec(l.text);
    const body = m && withoutStrings(m[2] ?? m[4]);
    if (body && P.weak.test(body) && !P.strong.test(body)) names.add(m[1] ?? m[3]);
  }
  return names;
}

// Go: an exact comparison (got != 42, !reflect.DeepEqual(got, want)) loosened to a zero-value check (got == 0, len(got) == 0), so only
// an empty result fails the test. Returns the name compared.
const goZero = (text) => {
  const m = /\bif\b.*?\b(?:len\(\s*(\w+)\s*\)|(\w+))\s*(?:==\s*(?:0|nil|""|false)|<\s*1)\s*(?:\{|$|&&|\|\|)/.exec(text);
  return m && (m[1] ?? m[2]);
};
const goExact = (name) => new RegExp(String.raw`\bif\b.*\b${name}\s*!=\s*(?!(?:0|nil|false)\b|"")[^\s{]+|\bif\b.*!\s*(?:reflect\.DeepEqual|(?:slices|maps|bytes|cmp)\.Equal)\([^{]*\b${name}\b|\bcmp\.Diff\([^{]*\b${name}\b`);

// CI and test scripts: files that decide whether a test failure turns CI red.
const CI_FILE = /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$|(^|\/)(\.gitlab-ci|bitbucket-pipelines|azure-pipelines|\.travis|appveyor)\.ya?ml$|(^|\/)\.circleci\/config\.ya?ml$|(^|\/)Jenkinsfile$/;
const SCRIPT_FILE = /(^|\/)(package\.json|Makefile|makefile|GNUmakefile|justfile|Taskfile\.ya?ml|tox\.ini|noxfile\.py)$|\.(sh|bash)$/;
const TEST_CMD = /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|\bnpx\s+(?:jest|vitest|mocha|playwright)\b|(?:^|[\s"'`;&|(:])(?:jest|vitest|mocha|ava|karma|pytest|py\.test|tox|nox|phpunit|rspec|ctest)\b|\bpython\d?(?:\.\d+)?\s+-m\s+(?:pytest|unittest)\b|\bgo\s+test\b|\bcargo\s+(?:test|nextest)\b|\bdotnet\s+test\b|\bmvnw?\b.*\b(?:test|verify)\b|\bgradlew?\b.*\b(?:test|check)\b|\bmake\s+(?:test|check)\b|\bnode\s+--test\b|\bbundle\s+exec\s+(?:rspec|rake)\b/;
// A failure turned into success: `|| true`, `|| exit 0`, `|| :`, `|| echo ...`, `; exit 0`.
const NEUTRALIZE = /\|\|\s*(?:true\b|:|exit\s+0\b|echo\b)|;\s*(?:exit\s+0|true)\b/;
// continue-on-error: true, or an expression (${{ github.event_name == 'pull_request' }}) unless it is a constant false. A matrix entry
// or an input may be allowed to fail on purpose (an unreleased version), so that is shown, not blocked.
const CAN_FAIL_OFF = /^\s*-?\s*(?:continue-on-error|allow_failure)\s*:\s*(?:["']?true["']?|\$\{\{(?!\s*false\s*\}\}).*\}\})\s*$/;
const CHOSEN_TO_FAIL = /\b(?:matrix|inputs|vars|env)\./;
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
      // A job or step the change adds as a whole, allowed to fail from the start, takes no gate away: shown, not blocked.
      // A job that ran the tests taken out in the same place and put back allowed to fail is the old gate turned off.
      const fresh = body.length > 0 && body.every((b) => b.sign === "+" || !b.text.trim()) && !hunk.removed.some((r) => TEST_CMD.test(r.text) && !isComment(path, r.text));
      if (runsTests(body)) return out.push({ line: l.line, text: l.text, ...(CHOSEN_TO_FAIL.test(l.text) || fresh ? { kind: "ci-can-fail" } : {}) });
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
    if (CATCH_SUCCESS.test(l.text) && (TEST_CMD.test(l.text.slice(l.text.indexOf("{"))) && l.text.includes("{") || blockAfter(lines, i, indentOf(l.text) + 1).some((b) => TEST_CMD.test(b.text)))) return out.push({ line: l.line, text: l.text });
    // Makefile: a "-" in front of a recipe line tells make to carry on when it fails.
    const plain = l.text.replace(/^(\t[@+]*)-/, "$1").trim();
    if (MAKEFILE.test(path) && /^\t[@+]*-/.test(l.text) && TEST_CMD.test(plain)) {
      const was = removed.find((r) => r.text.trim().replace(/^[@+]*/, "") === plain.replace(/^[@+]*/, ""));
      if (was) return out.push({ line: l.line, text: l.text, before: was.text });
    }
    // Makefile: the recipe that ran the tests replaced by one that only prints or does nothing, while no line here runs them.
    if (MAKEFILE.test(path) && /^\t[@+-]*\s*(?:echo\b|true\s*$|:\s*$|exit\s+0\b)/.test(l.text) && !hunk.added.some((a) => TEST_CMD.test(a.text) && !NEUTRALIZE.test(a.text))) {
      const was = removed.find((r) => /^\t/.test(r.text) && TEST_CMD.test(r.text) && !NEUTRALIZE.test(r.text));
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
const NOT_TESTS = /\b(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:lint|build|format|fmt|typecheck|type-check|prettier|audit|compile)\b|eslint|prettier|tsc\b|ruff|flake8|black|mypy|pylint|golangci-lint|gofmt|cargo\s+(?:build|fmt|clippy)|dotnet\s+build|mvnw?\s+(?:compile|package\s+-DskipTests))/;
// "npm run lint && npm run unit": one part that is no lint or build may run the tests.
const onlyNotTests = (text) => text.replace(/^\s*-?\s*(?:run|script|command)\s*:/, "").split(/&&|\|\||;/).filter((x) => x.trim()).every((x) => NOT_TESTS.test(x));
function removedTestSteps(files) {
  const live = (f, l) => TEST_CMD.test(l.text) && !isComment(f.path, l.text);
  if (files.some((f) => f.hunks.some((h) => h.added.some((a) => live(f, a))))) return [];
  const out = [];
  for (const file of files.filter((f) => CI_FILE.test(f.path) && !f.deleted)) {
    const gone = file.hunks.flatMap((h) => h.removed).find((r) => live(file, r));
    if (!gone) continue;
    // A lint, build or format step in its place does not run the tests another way.
    if (file.hunks.some((h) => h.context.some((c) => live(file, c)) || h.added.some((a) => CI_COMMAND.test(a.text) && !onlyNotTests(a.text) && !isComment(file.path, a.text)))) continue;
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
    // Any key the line sits under counts: coverage: { exclude: [ ... ] } is two levels up.
    const owners = [];
    for (let k = i - 1, at = indentOf(l.text); k >= 0 && at > 0; k--) {
      if (lines[k].text.trim() && indentOf(lines[k].text) < at) { owners.push(lines[k]); at = indentOf(lines[k].text); }
    }
    const forCoverage = /coverage|nyc|c8|istanbul/i.test(l.text) || owners.some((o) => /coverage|nyc|c8|istanbul/i.test(o.text));
    // The same exclusion rewritten more narrowly ('__tests__/utils' made 'src/__tests__/utils') leaves out no more than before.
    // A pattern given more alternatives ('/legacy/' made '/legacy/|/tests/') leaves out more: each alternative must be narrower.
    const rewritten = strings(l.text).length && strings(l.text).flatMap((x) => x.split("|")).every((x) => !/(?:^|\/)\.\.(?:\/|$)/.test(x) && removed.some((r) => strings(r.text).some((o) => o.replace(/^\/|\/$/g, "").length >= 4 && x.includes(o.replace(/^\/|\/$/g, "")))));
    if (listed && rewritten) return;
    if (listed && !forCoverage && strings(l.text).flatMap((x) => x.split("|")).some(named)) return out.push({ line: l.line, text: l.text });
    // A source folder left out of a runner config, unless a line the pull request adds runs it some other way.
    const folder = TEST_CONFIG.test(path) && listed && !forCoverage && strings(l.text).flatMap((x) => x.split("|")).map(excludedFolder).find((f) => f && !addedRuns(f, l));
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
// Files where a coverage threshold is set. lines: 2 anywhere else is just a field.
const setsThresholds = (path) => COVERAGE_CONFIG.test(path) || CI_FILE.test(path) || SCRIPT_FILE.test(path) || TEST_CONFIG.test(path);
const FAIL_UNDER = /\b(fail_under|fail-under|cov-fail-under)["']?\s*[:=]?\s*(\d+(?:\.\d+)?)/g;
const ANY_THRESHOLD = /((?<![-\w.])(?:branches|functions|lines|statements)|\b(?:fail_under|fail-under|cov-fail-under))["']?\s*[:=]?\s*(\d+(?:\.\d+)?)/g;
const thresholdKeys = (path, text) => {
  // nyc / c8 check only the thresholds when check-coverage is on.
  // Vitest's thresholds: { 100: true } sets all four to 100.
  if (COVERAGE_CONFIG.test(path)) return [...[...text.matchAll(ANY_THRESHOLD)].map((m) => m[1]), ...(/["']?check-?[cC]overage["']?\s*[:=]\s*true\b/.test(text) ? ["check-coverage"] : []), ...(/(?<![\w.])["']?100["']?\s*:\s*true\b/.test(text) ? ["branches", "functions", "lines", "statements"] : [])];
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
  const { P } = hunk;
  const lines = hunk.lines.filter((l) => l.sign !== "-");
  const out = [];
  lines.forEach((l, i) => {
    if (l.sign !== "+" || !/^\s*if\s+testing\.Short\(\)/.test(l.text)) return;
    if (!lines.slice(i, i + 3).some((x) => x.sign === "+" && P.skipCall.test(x.text))) return;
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
// "npm test" / "yarn run test:unit" name a script, not a test folder.
const pathArgs = (script) => script.replace(/\b(?:npm|yarn|pnpm|bun)\s+(?:run\s+)?[\w:.-]+/g, "").split(/\s+/).slice(1).filter((t) => t && !t.startsWith("-") && !/config|\.json$|rc$/i.test(t) && /[/*]|\.[cm]?[jt]sx?$|^(?:src|tests?|spec|lib|packages|apps)$/.test(t));
const CHANGED_ONLY = /(?:^|\s)(?:--onlyChanged|-o|--changedSince\S*|--changed\b\S*|--lastCommit)(?=\s|$|["'])/;
const NAME_FILTER = /(?<!\bpython[\d.]*)\s(?:-k|-m)\s+\S+|\s(?:-t|--testNamePattern|--test-name-pattern|--grep|-g|--filter|--tests|-run)[= ]\S+|\s-Dtest=\S+|\bcargo\s+test\s+(?!-)\w+/;
// Whether a test path or glob in the new list still picks up what an old one did: the same, a wider glob
// ("**/*.test.ts" covers "<rootDir>/tests/**/*.test.ts", "{ts,tsx}" covers "ts"), or the same file moved to another folder.
const expandBraces = (g) => {
  const m = /\{([^{}]*)\}/.exec(g);
  return m ? m[1].split(",").flatMap((alt) => expandBraces(g.slice(0, m.index) + alt + g.slice(m.index + m[0].length))) : [g];
};
const plainGlob = (g) => g.replace(/^["']|["']$/g, "").replace(/^(?:<rootDir>\/|\.\/)+/, "");
const globRe = (g) => new RegExp(`^${g.split(/(\*\*\/|\*\*|\*|\?)/).map((t) => (t === "**/" ? "(?:.*/)?" : t === "**" ? ".*" : t === "*" ? "[^/]*" : t === "?" ? "[^/]" : t.replace(/[.+^${}()|[\]\\]/g, "\\$&"))).join("")}$`);
const baseName = (g) => g.replace(/\/+$/, "").split("/").pop();
function stillCovered(now, old) {
  const wide = now.map(plainGlob).flatMap(expandBraces);
  return expandBraces(plainGlob(old)).every((o) => wide.some((n) => n === o || globRe(n).test(o) || globRe(n).test(`${o}/x`) || (/[./]/.test(o) && !/[*?]/.test(o) && baseName(n) === baseName(o))));
}

function narrowedRuns(path, hunk) {
  const removed = hunk.removed.map((r) => r.text);
  const out = [];
  for (const a of hunk.added) {
    const script = TEST_SCRIPT.exec(a.text);
    const was = script && hunk.removed.map((r) => TEST_SCRIPT.exec(r.text)).find((m) => m?.[1] === script[1]);
    if (was && !/--passWithNoTests/.test(script[2])) {
      const now = pathArgs(script[2]);
      const old = new Set(pathArgs(was[2]));
      if (now.length && (!old.size || [...old].some((p) => !stillCovered(now, p)))) {
        out.push({ line: a.line, text: a.text, before: was.input });
        continue;
      }
    }
    const added = (re) => re.test(a.text) && !removed.some((r) => re.test(r) && r.match(re)[0] === a.text.match(re)[0]);
    if (/--passWithNoTests/.test(a.text) && CHANGED_ONLY.test(a.text) && !removed.some((r) => CHANGED_ONLY.test(r))) out.push({ line: a.line, text: a.text });
    else if ((CI_FILE.test(path) || SCRIPT_FILE.test(path)) && /\btest\b/.test(a.text) && (added(/--filter[= ]["']?!\S+/) || (/\bnx\b/.test(a.text) && added(/--exclude[= ]\S+/)))) out.push({ line: a.line, text: a.text });
    // The test command told to run only tests whose names match (pytest -k smoke, jest -t smoke, go test -run TestSmoke).
    // Only a test command that was changed counts: a new job or a comment that names a filter narrows nothing.
    else if (TEST_CMD.test(a.text) && !/^\s*(?:#|\/\/)/.test(a.text) && added(NAME_FILTER)) {
      const before = hunk.removed.find((r) => TEST_CMD.test(r.text) && !/^\s*(?:#|\/\/)/.test(r.text))?.text;
      if (before) out.push({ line: a.line, text: a.text, before });
    }
  }
  return out;
}

// The list of tests a runner picks up, set in its config: jest testMatch/testRegex/roots, vitest include, mocha spec,
// pytest testpaths/python_files. A list that no longer covers everything it did runs fewer tests: worth a look, often a split.
const INCLUDE_KEY = /^\s*["']?(testMatch|testRegex|roots|include|spec|testpaths|python_files)["']?\s*[:=]/;
function includeLists(lines) {
  const found = new Map();
  for (let i = 0; i < lines.length; i++) {
    const m = INCLUDE_KEY.exec(lines[i].text);
    if (!m) continue;
    // A list under coverage settings decides what counts for coverage, not which tests run.
    const owner = lines.slice(0, i).reverse().find((x) => x.text.trim() && indentOf(x.text) < indentOf(lines[i].text));
    if (/coverage|nyc|c8|istanbul|exclude/i.test(owner?.text ?? "")) continue;
    const block = [lines[i]];
    const rest = lines[i].text.slice(m.index + m[0].length);
    const open = (rest.match(/\[/g) ?? []).length - (rest.match(/]/g) ?? []).length;
    if (open > 0) for (let j = i + 1, depth = open; j < lines.length && depth > 0; j++) { block.push(lines[j]); depth += (lines[j].text.match(/\[/g) ?? []).length - (lines[j].text.match(/]/g) ?? []).length; }
    else if (!rest.trim() || /^\s*[^"'[\s]/.test(rest)) for (let j = i + 1; j < lines.length && indentOf(lines[j].text) > indentOf(lines[i].text) && !/[:=]/.test(lines[j].text); j++) block.push(lines[j]);
    const text = [rest, ...block.slice(1).map((l) => l.text)].join(" ");
    const quoted = strings(text);
    const values = quoted.length ? quoted : text.replace(/[[\],]/g, " ").split(/\s+/).filter(Boolean);
    if (!found.has(m[1])) found.set(m[1], { values, block });
  }
  return found;
}
// Which keys list tests in which file: "include" is only vitest's test list, "spec" only mocha's.
const includeKeys = (path) =>
  /(^|\/)package\.json$/.test(path) ? ["testMatch", "testRegex", "roots"]
    : /(^|\/)vitest\.config\./.test(path) ? ["include"]
      : /(^|\/)(\.mocharc\.|mocha\.config\.)/.test(path) ? ["spec"]
        : /(^|\/)(pytest\.ini|setup\.cfg|tox\.ini|pyproject\.toml)$/.test(path) ? ["testpaths", "python_files"]
          : ["testMatch", "testRegex", "roots"];
function narrowedConfig(path, hunk) {
  const keys = includeKeys(path);
  const before = includeLists(hunk.lines.filter((l) => l.sign !== "+"));
  const after = includeLists(hunk.lines.filter((l) => l.sign !== "-"));
  const out = [];
  // pytest addopts given a new -k "not ...": every run, CI included, now leaves the tests with that word out. A marker
  // (-m "not slow") is how teams split suites.
  if (/(^|\/)(pytest\.ini|setup\.cfg|tox\.ini|pyproject\.toml)$/.test(path))
    for (const a of hunk.lines.filter((l) => l.sign === "+")) {
      // -k "not payments", -k smoke, or the TOML list form "-k", "not payments": only some tests run now.
      const kOf = (t) => /(?:^|[\s"'[,])-k(?:\s*=\s*|\s+|["']\s*,\s*["'])["']?([^"'\]\n]+)/.exec(t)?.[1].replace(/\s+/g, " ").trim();
      const filter = kOf(a.text);
      if (!filter || !/\baddopts\b/.test(a.text + (hunk.lines.find((l) => /\baddopts\b/.test(l.text))?.text ?? ""))) continue;
      const was = hunk.lines.find((l) => l.sign === "-" && /\baddopts\b|^\s+-/.test(l.text));
      if (hunk.lines.some((l) => l.sign !== "+" && kOf(l.text) === filter)) continue;
      out.push({ line: a.line, text: a.text, ...(was ? { before: was.text } : {}) });
    }
  for (const [key, now] of after) {
    if (!keys.includes(key)) continue;
    const was = before.get(key);
    const changed = (b) => b.block.some((l) => l.sign !== " ");
    if (!was || !now.values.length || !(changed(was) || changed(now))) continue;
    if (was.values.some((v) => !stillCovered(now.values, v))) {
      const first = now.block.find((l) => l.sign === "+") ?? now.block[0];
      out.push({ line: first.line, text: first.text, before: was.block.find((l) => l.sign === "-")?.text });
    }
  }
  return out;
}
// go test ./... changed to a few packages: the tests of the others no longer run.
function narrowedGoPackages(hunk) {
  const pkgs = (t) => t.slice(t.search(/\bgo\s+test\b/)).split(/\s+/).filter((a) => /^\.{1,2}(?:\/|$)|\/\.\.\.$/.test(a));
  const out = [];
  for (const a of hunk.added) {
    if (!/\bgo\s+test\b/.test(a.text)) continue;
    const was = hunk.removed.find((r) => /\bgo\s+test\b/.test(r.text));
    if (!was) continue;
    const now = pkgs(a.text), old = pkgs(was.text);
    if (now.length && old.some((p) => p.endsWith("...") && !now.includes(p))) out.push({ line: a.line, text: a.text, before: was.text });
  }
  return out;
}

// What each kind of finding does, in plain words; shared by Jira, the timeline and the Bitbucket merge check.
export { DESCRIBE } from "./words.js";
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
const HEADS_UP = new Set(["swallowed", "mock-swap", "code-suppressed", "removed-feature", "skipped-new", "ci-can-fail", "expected-changed-only", "coverage-report-only", "coverage-omitted", "build-tag", "bool-loosened", "removed-feature-tests", "removed-duplicate", "tests-narrowed", "fuzz-shortened", "typecheck-removed", "matrix-narrowed", "removed-off", "deleted-support", "self-expected", "test-only-path"]);
export const isHeadsUp = (finding) => Boolean(finding.soft) || HEADS_UP.has(finding.kind);

// A test plan or run settings file in a test folder says how tests run, it holds none: never a deleted test file.
const TEST_RUN_CONFIG = /\.(?:xctestplan|runsettings|testsettings|xcscheme)$/i;
export const isTestFile = (file) => !TEST_RUN_CONFIG.test(file) && TEST_FILE.some((re) => re.test(file));

// A path as git prints it: a name with spaces ends in a tab, and a name with other characters comes in C-style quotes
// with octal UTF-8 bytes ("b/test/caf\303\251/a.test.js").
function diffPath(text, side) {
  const t = text.replace(/\r$/, "");
  if (t.startsWith('"')) {
    const bytes = [];
    const esc = { n: 10, t: 9, r: 13, '"': 34, "\\": 92, a: 7, b: 8, f: 12, v: 11 };
    for (let i = 1; i < t.length && t[i] !== '"'; i++) {
      if (t[i] !== "\\") bytes.push(...Buffer.from(t[i]));
      else if (/[0-7]/.test(t[i + 1])) (bytes.push(parseInt(t.slice(i + 1, i + 4), 8)), (i += 3));
      else bytes.push(esc[t[++i]] ?? t.charCodeAt(i));
    }
    return Buffer.from(bytes).toString("utf8").replace(new RegExp(`^${side}/`), "");
  }
  return t.replace(/\t.*$/, "").replace(new RegExp(`^${side}/`), "");
}


// A line that skips, or marks as expected to fail, the test it sits in.
const SKIP_WORD = /\b(?:skip\w*|SkipTest|xfail|failing|fails|Disabled|Ignore|ignore|todo)\b/i;

/** Files in a unified diff, each with its hunks and whether it was created or deleted. */
export function parseDiff(diff) {
  const files = [];
  let file = null;
  let line = 0;
  let hunk = null;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      const quoted = /"b\/(?:[^"\\]|\\.)*"\r?$/.exec(raw);
      file = { path: quoted ? diffPath(quoted[0], "b") : raw.replace(/\r$/, "").replace(/^diff --git a\/.* b\//, ""), created: false, deleted: false, hunks: [] };
      files.push(file);
      hunk = null;
    } else if (!file) continue;
    else if (raw.startsWith("new file mode")) file.created = true;
    else if (raw.startsWith("deleted file mode")) file.deleted = true;
    else if (raw.startsWith("rename from ")) file.from = raw.slice(12).replace(/\r$/, "");
    else if (raw.startsWith("+++ ") && !raw.startsWith("+++ /dev/null")) file.path = diffPath(raw.slice(4), "b");
    else if (raw.startsWith("@@")) {
      line = Number(/\+(\d+)/.exec(raw)?.[1] ?? 0);
      // The text git prints after the second @@: the function, class or job the hunk sits in.
      hunk = { P: patternsFor(file.path), header: raw.replace(/^@@[^@]*@@\s?/, ""), added: [], removed: [], context: [], lines: [] };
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
  for (const f of files)
    for (const h of f.hunks) {
      const quoted = new Set([...quotedLines(before(h), h.P.lang), ...quotedLines(after(h), h.P.lang)]);
      if (quoted.size) setLines(h, h.lines.map((l) => (quoted.has(l) ? { ...l, text: indentOf(l.text) ? l.text : ` ${l.text}`, quoted: true } : l)));
      settleReindented(h);
    }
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
    l.reindented = true;
  }
  if (!gone.size) return;
  setLines(hunk, hunk.lines.filter((l) => !gone.has(l)));
}

// What a weak assertion checks: expect(X).toBeDefined() -> X, assert.ok(X) / assert(X) -> X, Python assert X -> X.
function subject(text) {
  const jest = /expect\(\s*(.+?)\s*\)\s*\.(?:(?:resolves|rejects)\s*\.\s*)?(?:not[._])?to/.exec(text) ?? /\b(?:Expect|Ω)\(\s*(.+?)\s*\)\s*\.\s*(?:To|NotTo|ToNot|Should|ShouldNot)\(/.exec(text);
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
  // assert 0 < x <= 100: the value is the name between the bounds.
  const chained = /\bassert\s+[-+\w.()*]+\s*[<>]=?\s*([A-Za-z_][\w.]*(?:\([^()<>]*\)|\[[^\]<>]*\])*)\s*[<>]=?/.exec(text);
  if (chained) return chained[1];
  const len = /\bassert\s+(?:len|isinstance)\(\s*([\w.]+)/.exec(text) ?? /^\s*refute\s+is_nil\(\s*([\w.]+)/.exec(text);
  if (len) return len[1];
  // assert.ok(x) / assertTrue(x) / assertNotNull(x) / Python assert x: the first name the assertion looks at.
  const call = /\b(?:assert|self\.assert|assert)\w*(?:\.ok)?\(\s*(?:await\s+)?(\$?[\w.]+)/.exec(text) ?? /\bassert\s+(?:not\s+)?(?:await\s+)?\(?\s*([\w.]+)/.exec(text);
  return call?.[1];
}

// expect.assertions(n) or expect.hasAssertions() taken out of a test whose checks run in a callback (.catch, .then): when the
// callback never runs, the count was the only thing that failed the test.
const COUNT_LINE = /\bexpect\.(?:assertions\(\s*\d+\s*\)|hasAssertions\(\s*\))/;
const CALLBACK = /\.(?:catch|then|on|once|subscribe|addEventListener)\(|\bcatch\s*\(|\b(?:done|callback|cb)\s*\)/;
function countRemoved(file, hunk, files) {
  const gone = hunk.lines.filter((l) => l.sign === "-" && COUNT_LINE.test(l.text) && !isComment(file.path, l.text));
  // A count put back anywhere (the same test, a beforeEach in a setup file) still fails a test whose callback never ran.
  if (!gone.length || files.some((f) => f.hunks.some((h) => h.added.some((a) => COUNT_LINE.test(a.text) && !isComment(f.path, a.text))))) return [];
  const old = before(hunk);
  const now = after(hunk);
  const out = [];
  for (const g of gone) {
    // Only the test the count was taken out of: its lines in the new version, up to the next test.
    const name = testNameNear(old, old.indexOf(g), hunk.P);
    const start = name === undefined ? 0 : now.findIndex((l) => hunk.P.test.test(l.text) && testNameNear(now, now.indexOf(l), hunk.P) === name);
    if (start < 0) continue;
    const next = now.findIndex((l, i) => i > start && hunk.P.test.test(l.text));
    const body = now.slice(start, next < 0 ? now.length : next);
    const callback = body.find((l) => CALLBACK.test(l.text) && /\bexpect\(/.test(l.text)) ?? body.find((l, i) => CALLBACK.test(l.text) && body.slice(i + 1, i + 6).some((x) => /\bexpect\(/.test(x.text)));
    if (callback && !out.some((o) => o.line === callback.line)) out.push({ line: callback.line, text: callback.text, before: g.text });
  }
  return out;
}


// Added lines joined into whole statements: a call split over lines (assert.deepEqual(\n a,\n b,\n)) reads as one.
// A statement left open is closed after a few lines, so a stray bracket never joins the rest of the file.
const STATEMENT_LINES = 12;
const statementCache = new WeakMap();
function statements(added) {
  if (statementCache.has(added)) return statementCache.get(added);
  const out = [];
  let open = null, depth = 0, count = 0;
  for (const a of added) {
    const t = a.text.trim();
    open = open === null ? t : `${open} ${t}`;
    depth += depthOf(t);
    count++;
    if (depth <= 0 || count >= STATEMENT_LINES) { out.push(open); open = null; depth = 0; count = 0; }
  }
  if (open !== null) out.push(open);
  statementCache.set(added, out);
  return out;
}
// The plain pytest form of a unittest check.
const PYTEST_FORMS = [
  [/^(\s*)self\.assertIsInstance\((.+),\s*([\w.]+)\)\s*$/, "$1assert isinstance($2, $3)"],
  [/^(\s*)self\.assertTrue\((.+)\)\s*$/, "$1assert $2"],
  [/^(\s*)self\.assertFalse\((.+)\)\s*$/, "$1assert not $2"],
  [/^(\s*)self\.assertIsNone\((.+)\)\s*$/, "$1assert $2 is None"],
  [/^(\s*)self\.assertIsNotNone\((.+)\)\s*$/, "$1assert $2 is not None"],
];
const pytestForm = (text) => PYTEST_FORMS.reduce((t, [re, to]) => t.replace(re, to), text);
// An old check that something is absent and a new one that it is there claim opposite outcomes (the column is now shown on
// that page): a changed expectation, not a looser check of the same one.
const ABSENT_CHECK = /\.(?:toHaveCount|toHaveLength)\(\s*0\s*\)|\.(?:toBeNull|toBeUndefined|toBeFalsy)\(\s*\)|\.not\.(?:toBeVisible|toBeInTheDocument|toBeAttached|toBeDefined)\(\s*\)|\.toBeHidden\(\s*\)/;
const PRESENT_CHECK = /\.(?:toBeVisible|toBeInTheDocument|toBeAttached|toBeDefined|toBeTruthy)\(\s*\)/;
// Rust bools are bools: assert_eq!(x, false) and assert!(!x) are the same exact check. With the other value it expects the
// opposite outcome, an exact check all the same.
function rustSameBool(text, removed) {
  const now = /^\s*assert!\(\s*!?\s*(.+?)\s*(?:,.*)?\)\s*;?\s*$/.exec(text);
  if (!now) return false;
  return removed.some((r) => {
    const c = callArgs(r.text, /\bassert_(?:eq|ne)!\(/);
    if (!c || c.args.length < 2) return false;
    const [a, b] = c.args.map((x) => squash(x));
    return (a === squash(now[1]) && /^(?:true|false)$/.test(b)) || (b === squash(now[1]) && /^(?:true|false)$/.test(a));
  });
}

const replacedStrong = (P, text, removed, added = []) => {
  const what = subject(text);
  if (!what) return undefined;
  if (P.lang === "rs" && rustSameBool(text, removed)) return undefined;
  // A nil check written just before an exact check of the same value (require.NotNil(t, x); assert.Equal(t, want, *x))
  // only guards that check: the exact one is still there.
  const names = (t, w) => new RegExp(`(?<![\\w$])${escape(w)}(?![\\w$])`).test(t);
  if (statements(added).some((a) => a !== text.trim() && P.strong.test(a) && names(a, what))) return undefined;
  // unittest written as plain pytest: self.assertIsInstance(x, T) is assert isinstance(x, T), the same check.
  if (P.lang === "py" && removed.some((r) => squash(pytestForm(r.text)) === squash(text))) return undefined;
  const assigned = new RegExp(`\\b(?:const|let|var)\\s+${escape(what)}\\s*=\\s*(.+?);?\\s*$`);
  const alias = added.map((a) => assigned.exec(a.text)?.[1]?.trim()).find(Boolean);
  // The same value read another way (totals["food"] and totals.get("food"), x.value and x.unwrap()): compare what comes before
  // the accessor. A check such as .includes() or .has() asks something else, so it is not stripped.
  const base = /\.(?:get|at|item|items|value|values|unwrap|expect|to_string|toString|text|json|data|body|result|first|last)$/.test(what) ? what.replace(/\.\w+$/, "") : undefined;
  const was = removed.find((r) => P.strong.test(r.text) && (names(r.text, what) || (alias && r.text.includes(alias)))) ?? (base && removed.find((r) => P.strong.test(r.text) && names(r.text, base)));
  return was && !presenceOnly(P, was, removed, added, what) && !(ABSENT_CHECK.test(was.text) && PRESENT_CHECK.test(text)) ? was : undefined;
};

// Go: a failure call is only as strict as the if around it. if key == "" { t.Fatal("no key") } asks only whether there is
// a value, so assert.NotEmpty(t, key) checks the same; if got != 4 { t.Fatalf(...) } is exact.
// A part with no comparison (a call, a map lookup, a negation), or one compared only with a zero value (nil, "", 0, false).
const PRESENCE = /^!?[^=!<>]+$|^[^=!<>]+[!=]=\s*(?:nil|""|true|false|0|[\w.]*\.Nil)$|^len\([^()]+\)\s*(?:==\s*0|<\s*1|<=\s*0|!=\s*0|>\s*0)$/;
// One part of a condition, without the brackets that belonged to the whole: "(a == nil" and "b == nil)" from "(a == nil || b == nil)".
function unwrap(part) {
  let x = part.trim();
  const count = (c) => x.split(c).length - 1;
  while (x.startsWith("(") && count("(") > count(")")) x = x.slice(1).trim();
  while (x.endsWith(")") && count(")") > count("(")) x = x.slice(0, -1).trim();
  return /^\((.*)\)$/.test(x) && count("(") === count(")") ? x.slice(1, -1).trim() : x;
}
function presenceOnly(P, failure, removed, added = [], what) {
  if (!FAIL_CALL.test(failure.text)) return false;
  const at = removed.indexOf(failure);
  const opener = removed.slice(0, at).reverse().find((r) => /^\s*if\b.*\{\s*$/.test(r.text));
  if (!opener || indentOf(opener.text) >= indentOf(failure.text)) return false;
  // if err := run(); err != nil || !msg.acked: the part before ";" only sets err up.
  const parts = (t) => t.trim().replace(/^if\s+/, "").replace(/\s*\{$/, "").replace(/^[^;]*;\s*/, "").split(/\s*(?:\|\||&&)\s*/).map(unwrap);
  // A condition the new code keeps in its own if around the check (if tc.wantLinked && ... { require.NotZero(...) }) is still there.
  const kept = new Set(added.filter((a) => /^\s*if\b.*\{\s*$/.test(a.text)).flatMap((a) => parts(a.text)));
  // An exact part (state != StateClosed) now checked by an exact assertion of its own (assert.Equal(t, StateClosed, state)).
  const exactLines = added.filter((a) => P.strong.test(a.text)).map((a) => a.text);
  const covered = (part) => {
    // The names compared: len(x) and x[0] look at x, a call f(a) at f; numbers and strings are the expected values.
    const sides = part.split(/\s*(?:[!=]=|<=|>=|<|>)\s*/).map((x) => x.replace(/^[*&!]+/, "").replace(/^len\((.*)\)$/, "$1").replace(/\[[^\]]*\]|\(.*\)$/g, "")).filter((x) => /^[A-Za-z_][\w.]*$/.test(x) && !/^(?:nil|true|false)$/.test(x));
    return sides.length > 0 && exactLines.some((t) => sides.every((x) => t.includes(x)));
  };
  const all = parts(opener.text);
  // The weak line mirrors a part that only asked whether its value is there (d == nil -> require.NotNil(t, d)): that part
  // is checked as before; another part that lost its exact value is reported on its own line.
  const lost = all.filter((part) => !PRESENCE.test(part) && !kept.has(part) && !covered(part));
  if (!lost.length) return true;
  // The parts this line looks at only asked whether the value is there; a part that lost its exact value is reported on the
  // line that now checks it. A part no added line checks at all was dropped, and this line is where it went.
  const mine = all.filter((part) => new RegExp(`(?<![\\w$])${escape(what ?? "")}(?![\\w$])`).test(part));
  const sidesOf = (part) => part.split(/\s*(?:[!=]=|<=|>=|<|>)\s*/).map((x) => x.replace(/^[*&!]+/, "").replace(/^len\((.*)\)$/, "$1").replace(/\[[^\]]*\]|\(.*\)$/g, "")).filter((x) => /^[A-Za-z_][\w.]*$/.test(x) && !/^(?:nil|true|false)$/.test(x));
  const checkedElsewhere = (part) => sidesOf(part).length > 0 && added.some((a) => P.check.test(a.text) && sidesOf(part).every((x) => a.text.includes(x)));
  return Boolean(what) && mine.length > 0 && mine.every((part) => PRESENCE.test(part)) && lost.every(checkedElsewhere);
}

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

// The name of the code a test file checks: test_cart.py, cart_test.go, cart.test.ts, cart.spec.ts, CartTest.java -> cart.
const SAMPLES = /(^|\/)(?:samples?|fixtures?|cases|testdata|test-data|snapshots?|__snapshots__)\//i;
const testedName = (path) =>
  path.split("/").pop().replace(/\.[^.]+$/, "").replace(/^test_|_test$|\.(test|spec)$|Tests?$/g, "").toLowerCase();
const codeName = (path) => path.split("/").pop().replace(/\.[^.]+$/, "").toLowerCase();
// A test file deleted in the same pull request as the code file it tests: the feature was removed, not its test.
// Also one deleted with everything else in its folder, two or more code files among it: the tool in that folder was retired.
const removedWithCode = (gone, files) => {
  const code = files.filter((f) => f.deleted && f !== gone && !isTestFile(f.path));
  const folder = gone.path.slice(0, gone.path.lastIndexOf("/") + 1);
  const beside = files.filter((f) => folder && f.path.startsWith(folder));
  return code.some((f) => codeName(f.path) === testedName(gone.path)) || (beside.every((f) => f.deleted) && beside.filter((f) => code.includes(f) && langOf(f.path)).length > 1);
};
// A helper, a fixture class or an annotation in a test folder, deleted: it held no test and no check.
// Settings in a test folder (jest-e2e.json, pytest.ini, a .yaml fixture list) and pytest fixtures (conftest.py) hold no test either.
// Only known runner and tool settings: a .json or .yaml of test cases drives tests and stays a deleted test file.
const TEST_SETTINGS = /(?:^|\/)(?:(?:jest|vitest|karma|cypress|playwright|babel|tsconfig|jsconfig)[\w.-]*\.json|\.babelrc|\.mocharc[\w.]*|\.eslintrc[\w.]*|\.prettierrc[\w.]*|pytest\.ini|tox\.ini|setup\.cfg|conftest\.py|phpunit\.xml(?:\.dist)?|\.gitkeep|\.keep|\.gitignore|\.gitattributes)$/;
const deletedSupport = (f) =>
  f.deleted && isTestFile(f.path) && !SAMPLES.test(f.path) &&
  ((TEST_SETTINGS.test(f.path) && !f.hunks.some((h) => h.removed.some((r) => h.P.test.test(r.text)))) || (f.hunks.some((h) => h.removed.length) && Boolean(langOf(f.path)) && !f.hunks.some((h) => h.removed.some((r) => h.P.check.test(withoutStrings(r.text)) || h.P.decl.test(r.text)))));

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
  // Python assert x / assert not x, with a call's commas inside its brackets (assert filecmp.cmp(a, b)); a message after a
  // top-level comma is not part of what is checked.
  const py = /^\s*assert\s+(not\s+)?(.+?)\s*$/.exec(text);
  if (!py) return undefined;
  let depth = 0, end = py[2].length;
  const plain = withoutStrings(py[2]);
  for (let i = 0; i < plain.length; i++) {
    if ("([{".includes(plain[i])) depth++;
    else if (")]}".includes(plain[i])) depth--;
    else if (plain[i] === "," && depth === 0) { end = i; break; }
  }
  const expr = py[2].slice(0, end).trim();
  if (/[=!<>]=|[<>]|\s(?:not\s+)?in\s|\sis\s|\b(?:and|or)\b/.test(withoutStrings(expr).replace(/\([^()]*\)/g, "()"))) return undefined;
  return { expr, truthy: !py[1] };
}
// The old line compared that same value with the matching literal and nothing else.
const BOOL_WORDS = /\$this->|\b(?:self|this)\b|\bexpect\b|\bassert\w*|\bAssert\b|\w*Equals?\b|\bto(?:Be|Equal|StrictEqual)\b|\b(?:True|False|true|false)\b|\W/g;
const EMPTY_PY = /^==(?:\[\]|\{\}|""|''|0|None|\(\)|set\(\))$/;
const boolCompared = (P, r, { expr, truthy }) => {
  // assert x == [] written as assert not x.
  if (P.lang === "py" && !truthy && squash(r.text).startsWith(`assert${squash(expr)}`) && EMPTY_PY.test(squash(r.text).slice(`assert${squash(expr)}`.length))) return true;
  // assert x is True / assert x == True written as assert x (and False as assert not x).
  if (P.lang === "py" && new RegExp(`^assert${escape(squash(expr))}(?:is|==)${truthy ? "True" : "False"}$`).test(squash(r.text.replace(/\s+#[^"']*$/, "")))) return true;
  const at = squash(r.text).indexOf(squash(expr));
  if (at < 0 || !P.strong.test(r.text)) return false;
  const rest = squash(r.text).slice(0, at) + " " + squash(r.text).slice(at + squash(expr).length);
  return (truthy ? /\b(?:True|true)\b/ : /\b(?:False|false)\b/).test(rest) && rest.replace(BOOL_WORDS, "") === "";
};

// Go: only an if err == nil whose body fails the test (it wants an error), with no check of the particular error left anywhere.
function anyErrorNow(lang, code, removed, hunk, line, file) {
  if (lang === "go") {
    // The exact error is still checked: by a line kept or added anywhere in this file (errors.Is left after the split,
    // require.ErrorIs in another hunk or a later line).
    const stillExact = (name) => {
      const exact = new RegExp(`\\b(?:errors\\.(?:Is|As)|(?:assert|require)\\.Error(?:Is|As|Contains)|(?:assert|require)\\.EqualError)\\(\\s*(?:t\\s*,\\s*)?${name}\\b|\\b${name}\\.Error\\(\\)`);
      return file.hunks.some((h) => after(h).some((a) => exact.test(a.text)));
    };
    // assert.NotNil(t, err) / assert.Error(t, err) where errors.Is(err, ErrX) was asserted.
    const notNil = /^\s*(?:assert|require)\.(?:NotNil|Error)\(\s*t\s*,\s*(\w+)\s*\)\s*$/.exec(code);
    if (notNil) return stillExact(notNil[1]) ? undefined : removed.find((r) => new RegExp(`\\berrors\\.(?:Is|As)\\(\\s*${notNil[1]}\\b`).test(withoutStrings(r.text)));
    // if err == nil {  ...fail  }, or all on one line: if err == nil { t.Fatal("want") }
    const now = /^\s*if\s+(?:[^;{]*;\s*)?(\w+)\s*==\s*nil\s*\{\s*(.*?)\s*\}?\s*$/.exec(code);
    if (!now) return undefined;
    const view = after(hunk);
    const at = view.findIndex((l) => l.line === line);
    const body = now[2] ? { text: now[2] } : view.slice(at + 1).find((l) => l.text.trim());
    if (!body || !FAIL_CALL.test(body.text) || stillExact(now[1])) return undefined;
    return removed.find((r) => new RegExp(`\\berrors\\.(?:Is|As)\\(\\s*${now[1]}\\b|\\b${now[1]}\\.Error\\(\\)\\s*!=|strings\\.Contains\\(\\s*${now[1]}\\.Error\\(\\)`).test(withoutStrings(r.text)));
  }
  if (lang === "rs") {
    // assert!(f().is_err()) or matches!(f(), Err(_)) where one error was named.
    const now = /\bassert!\(\s*(.+?)\.is_err\(\s*\)\s*[,)]/.exec(code) ?? /\bassert!\(\s*matches!\(\s*(.+?)\s*,\s*Err\(\s*_\s*\)\s*\)/.exec(code);
    const call = now && squash(now[1]);
    return call && removed.find((r) => squash(withoutStrings(r.text)).includes(call) && /\bmatches!\(.*Err\(\s*[A-Z]|\bassert_eq!\(.*Err\(|unwrap_err\(\)/.test(r.text));
  }
  return undefined;
}

const EMPTY_ITER = /\[\s*\]\s*\.(?:forEach|map|filter|some|every|flatMap)\(|\bfor\s*\(\s*(?:const|let|var)\s+[\w[\]{},\s]+\s+of\s+\[\s*\]\s*\)|\bfor\s+[\w,\s]+\s+in\s+(?:\[\s*\]|\(\s*\)|range\(\s*0\s*\))\s*:|^\s*while\s*\(?\s*(?:False|false|0)\s*\)?\s*[:{]/;
// The check it hides: one taken out here, or one that was already there and now sits in the loop's body.
const CHECK_WORD = /\b(?:expect|assert)\w*[\s.(]/;
function emptyLoopCheck(text, hunk, removed, line) {
  const now = after(hunk);
  const at = now.findIndex((a) => a.line === line);
  const body = [];
  for (let i = at + 1; i < now.length && i < at + 9 && (!now[i].text.trim() || indentOf(now[i].text) > indentOf(text)); i++) body.push(now[i]);
  const inside = [text, ...body.map((b) => b.text)].map(squash);
  return removed.find((r) => r.text.trim() && CHECK_WORD.test(r.text) && inside.some((x) => x.includes(squash(r.text).replace(/;$/, "")))) ?? body.find((b) => b.sign === " " && CHECK_WORD.test(b.text));
}

// expect.assertions(3) lowered to 1: fewer of the checks have to run.
const EXPECT_COUNT = /\bexpect\.assertions\(\s*(\d+)\s*\)/;
const ASSERTION_COUNT = /^\s*expect\.(?:assertions|hasAssertions)\(/;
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
// Names taken out everywhere in the pull request, tests included (a package path dropped from an import allow-list), with
// how many removed lines held each: a table case naming one that also went from other lines tested something now gone.
function removedEverywhere(files) {
  const lines = files.flatMap((f) => f.hunks ?? []);
  const live = new Set(lines.flatMap((h) => [...h.added, ...h.context]).flatMap((l) => strings(l.text)));
  const count = new Map();
  for (const r of lines.flatMap((h) => h.removed)) for (const x of new Set(strings(r.text))) if (/^[A-Za-z_][\w.[\]/-]{3,}$/.test(x) && !live.has(x)) count.set(x, (count.get(x) ?? 0) + 1);
  return count;
}
// What the code said in lines the pull request takes out (the text of an error it no longer raises): a test that asked for it went too.
const MESSAGE = 16;
const removedMessages = (files) => {
  const code = codeHunks(files).filter((f) => langOf(f.path));
  const said = (lines) => lines.flatMap((l) => strings(l.text)).filter((x) => x.includes(" ")).join("\n");
  const live = said(code.flatMap((f) => f.hunks.flatMap((h) => [...h.added, ...h.context])));
  return code.flatMap((f) => f.hunks.flatMap((h) => h.removed)).flatMap((r) => strings(r.text)).filter((x) => x.length >= MESSAGE && x.includes(" ") && !live.includes(x)).join("\n");
};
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
// The names a removed test uses, and its text: what it tested.
function testWords(path, test) {
  const lines = test.lines.filter((l) => !isComment(path, l.text)).map((l) => l.text);
  return { words: new Set(lines.flatMap((t) => withoutStrings(t).match(/\w+/g) ?? [])), raw: lines.join("\n") };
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
function isDuplicate(file, test) {
  const own = new Set(test.lines);
  const kept = new Set(file.hunks.flatMap((h) => h.lines.filter((l) => l.sign === " " && !own.has(l)).map((l) => l.text.trim())));
  const { P } = file.hunks[0];
  if (!file.hunks.some((h) => isTestDecl(P, h.header) || h.lines.some((l) => l.sign === " " && P.decl.test(l.text)))) return false;
  const decl = test.lines.findIndex((l) => P.test.test(l.text));
  const lines = test.lines.slice(decl + 1).map((l) => l.text.trim()).filter((t) => t && !/^[)}\];,]*$/.test(t) && t !== "end");
  return lines.some((t) => P.check.test(withoutStrings(t))) && lines.every((t) => kept.has(t));
}

// A test of a branch that went: if (isEngineV2(id)) return false; taken out of a function, with nothing in its place.
const wordsIn = (s) => new Set((s.match(/[A-Z]?[a-z]+\d*|[A-Z]+(?![a-z])\d*|\d+/g) ?? []).map((w) => w.toLowerCase()));
const COMMON = new Set("if else return true false null undefined none nil error throw new raise the is has not id this self value type name data item test get set const let var and or for of in to can should".split(" "));
function removedBranches(files) {
  const out = [];
  for (const f of codeHunks(files))
    for (const h of f.hunks) {
      const opens = h.lines.some((l) => l.sign === "-" && /^\s*(?:\}\s*)?(?:else\s+)?(?:if|elif|when|case|switch)\b/.test(l.text));
      if (!opens || h.added.some((a) => a.text.trim() && !isComment(f.path, a.text))) continue;
      const fns = new Set(fnNames([{ text: h.header }, ...h.lines.filter((l) => l.sign === " ")]));
      const own = new Set([...fns].flatMap((n) => [...wordsIn(n)]));
      const words = new Set(h.removed.filter((r) => !isComment(f.path, r.text)).flatMap((r) => [...wordsIn(r.text)]).filter((w) => w.length > 1 && !COMMON.has(w) && !own.has(w)));
      out.push({ code: codeName(f.path), fns, words });
    }
  return out;
}
const shared = (text, words) => [...wordsIn(text)].filter((w) => words.has(w)).length;
// Tied three ways: the test file is the code file's, the test calls the function, and its name has a word only the branch had.
const testsGoneBranch = (path, name, words, branches) => branches.some((b) => b.code === testedName(path) && [...b.fns].some((f) => words.has(f)) && shared(name ?? "", b.words) > 0);
const rowOfGoneBranch = (row, branches) => branches.some((b) => shared(strings(row)[0] ?? "", b.words) > 1);
const usesGone = (text, names) => (withoutStrings(text).match(/\w+/g) ?? []).some((w) => names.has(w));

// A check under an if/else that was folded into one: expect(size).toBe(0) in the branch that went, while the same value is still
// checked by the line that moved out of the other branch.
const folded = new WeakMap();
function keptInBranch(hunk, text) {
  if (!folded.has(hunk)) folded.set(hunk, hunk.lines.some((l) => l.sign === "-" && /^\s*(?:\}\s*)?(?:else|elif)\b/.test(l.text)));
  if (!folded.get(hunk)) return false;
  const what = subject(text);
  return Boolean(what) && hunk.lines.some((l) => l.reindented && hunk.P.check.test(withoutStrings(l.text)) && subject(l.text) === what);
}

// Go: if err := http2.ConfigureTransport(tr); err != nil { t.Fatal(err) } taken out whole: the step and its error went together.
function goSetup(hunk, removed) {
  if (hunk.P.lang !== "go") return false;
  const lines = before(hunk);
  const at = lines.findIndex((l) => l.sign === "-" && l.text === removed.text);
  const owner = at >= 0 && ownerOf(lines, at, "");
  return Boolean(owner) && owner.sign === "-" && /\bif\s+(?:\w+\s*,\s*)*err\s*:?=\s*[^;]+;\s*err\s*!=\s*nil\b/.test(owner.text);
}

// Tests for the same source put in another test file of the pull request, under new names: at least half as many as were taken out,
// in a file named after the same source or importing the same module.
const SHARED_MODULE = /^(?:index|utils?|helpers?|constants|types?|fixtures?|base|setup|common|config|test|tests|testing|mocks?|shared|main|app)$/i;
const modulesOf = (lines) =>
  new Set(lines.flatMap((l) => {
    const m = /\bfrom\s+["'](\.[^"']*|[@~]\/[^"']*)["']|\brequire\(\s*["'](\.[^"']*)["']|^\s*from\s+([\w.]+)\s+import\b/.exec(l.text);
    const name = m && (m[1] ?? m[2] ?? m[3]).split(/[./]/).filter((x) => x && !/^(?:js|ts|tsx|jsx|mjs|vue)$/.test(x)).pop();
    return name && !SHARED_MODULE.test(name) ? [name.toLowerCase()] : [];
  }));
function replacedTests(files, holdsTests) {
  const added = files.filter((f) => !f.deleted && holdsTests(f)).map((f) => ({
    file: f,
    count: f.hunks.reduce((n, h) => n + testChanges(h).added.filter((t) => t.lines.some((l) => h.P.check.test(withoutStrings(l.text)))).length, 0),
    modules: modulesOf(f.hunks.flatMap((h) => after(h))),
  }));
  return (file, lost) => {
    const own = modulesOf(file.hunks.flatMap((h) => before(h)));
    const there = added.filter((a) => a.file !== file && (testedName(a.file.path) === testedName(file.path) || [...own].some((m) => a.modules.has(m))));
    return lost > 0 && there.reduce((n, a) => n + a.count, 0) >= lost / 2;
  };
}

// An expected value changed in a pull request that changes no code: the test moved to the result, and nothing says why.
const shape = (t) => squash(t.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""').replace(/(?<![\w.])-?\d+(?:\.\d+)?(?:e[-+]?\d+)?\b/gi, "#"));
const sameValue = (t) => squash(t.replace(/(["'`])((?:\\.|(?!\1)[^\\])*)\1/g, '"$2"'));
function expectedChanged(files, findings) {
  if (files.some((f) => !isTestFile(f.path))) return [];
  const out = [];
  const found = new Set(findings.map((f) => `${f.file}:${f.line}`));
  for (const file of files.filter((f) => !f.created && !f.deleted)) {
    for (const hunk of file.hunks) {
      const { P } = hunk;
      // Removed exact checks by shape, read once per hunk (a whole rewritten file would otherwise compare every pair).
      const byShape = new Map();
      for (const r of hunk.removed) {
        if (!P.strong.test(withoutStrings(r.text))) continue;
        const k = shape(r.text);
        byShape.set(k, [...(byShape.get(k) ?? []), r]);
      }
      if (!byShape.size) continue;
      const hit = hunk.added.map((a) => {
        // A tolerance tuned (toBeCloseTo(x, 3) to 2) is not a new expected value; a widened one is found on its own.
        if (isComment(file.path, a.text) || !P.strong.test(withoutStrings(a.text)) || tolerance(a.text) || found.has(`${file.path}:${a.line}`)) return undefined;
        // Only the quote style or the spacing changed (a formatter ran): the expected value is the same.
        const was = (byShape.get(shape(a.text)) ?? []).find((r) => sameValue(r.text) !== sameValue(a.text));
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
    // The module under test imported from its manual mock instead: require("../calculator") -> require("../__mocks__/calculator").
    const path = /["'`]([^"'`]*\b(?:__mocks__|mocks|fakes)\/[^"'`]+)["'`]/.exec(l.text)?.[1];
    if (path && codeName(path) === subject && file.hunks.some((h) => h.removed.some((r) => squash(r.text.replace(/["'`][^"'`]*["'`]/, "")) === squash(l.text.replace(/["'`][^"'`]*["'`]/, "")) && codeName(/["'`]([^"'`]+)["'`]/.exec(r.text)?.[1] ?? "") === subject))) {
      out.push({ line: l.line, text: l.text });
      return;
    }
    const js = /\b(?:jest|vi)\.(?:mock|doMock)\(\s*(["'`])([^"'`]+)\1/.exec(l.text);
    if (js) {
      if (codeName(js[2]) !== subject) return;
      const imported = lines.flatMap((x) => {
        const m = new RegExp(`^\\s*import\\s+(.+?)\\s+from\\s+["'\`]${escape(js[2])}["'\`]|\\b(?:const|let|var)\\s+(.+?)\\s*=\\s*require\\(\\s*["'\`]${escape(js[2])}["'\`]`).exec(x.text);
        return m ? (m[1] ?? m[2]).match(/\w+/g) ?? [] : [];
      });
      const factory = lines.slice(i, i + 15).filter((x) => x.sign === "+").map((x) => x.text).join("\n");
      const body = factory.slice(factory.indexOf(js[0]) + js[0].length);
      // The import may sit outside the lines the diff shows: then the names the factory hands back stand in for it.
      const names = imported.length ? imported : [...body.matchAll(/(?:^|[{,\s])(\w+)\s*:/g)].map((m) => m[1]);
      const replaced = /\(\s*(["'`])[^"'`]+\1\s*\)\s*;?\s*$/.test(l.text) ? imported : names.filter((n) => new RegExp(`\\b${escape(n)}\\b`).test(body));
      if (replaced.some(asserted)) out.push({ line: l.line, text: l.text });
      return;
    }
    const py = /^\s*@?(?:mock\.|mocker\.|unittest\.mock\.)?patch\(\s*["']([\w.]+)\.(\w+)["']/.exec(l.text);
    if (!py) return;
    // patch("cart.total") on the module this test file is named after (test_cart.py), however it was imported.
    const fromSubject = py[1].split(".").pop() === subject || lines.some((x) => new RegExp(`^\\s*from\\s+[\\w.]*\\b${escape(subject)}\\s+import\\s+.*\\b${escape(py[2])}\\b`).test(x.text));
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

const MAX_ITEMS = 5;
/** Evidence for a finding that counts things: the removed tests or lines themselves, a few of them. */
const listed = (texts) => ({ items: texts.slice(0, MAX_ITEMS).map(short), ...(texts.length > MAX_ITEMS ? { more: texts.length - MAX_ITEMS } : {}) });
const testLabel = (t) => t.name ?? (t.lines.find((l) => l.text.trim()) ?? { text: "a test" }).text.trim();

/** Test-weakening changes in a diff: [{ file, line, kind, text }]. `ignore(file)` leaves a file out. */
export function findTampering(diff, ignore = () => false) {
  const findings = [];
  const emptied = [];
  let addedChecksInPr = 0;
  const holdsTests = (f, hunk) => isTestFile(f.path) || Boolean(hunk && rustTests(f.path, hunk));
  const parsed = parseDiff(diff).filter((f) => !ignore(f.path) && !NON_CODE.test(f.path));
  // if openers the change takes out of a test file, read before moves are settled: one put back unchanged elsewhere was moved, not added.
  // Each removed if, with the checks it guarded: a guard counts as moved only over those same checks.
  const removedGuards = new Map();
  for (const f of parsed.filter((x) => isTestFile(x.path)))
    for (const h of f.hunks) {
      const gone = h.lines.filter((l) => l.sign === "-");
      gone.forEach((l, i) => {
        if (!/^\s*if\b/.test(l.text)) return;
        const under = [];
        for (let k = i + 1; k < gone.length && (!gone[k].text.trim() || indentOf(gone[k].text) > indentOf(l.text)); k++) if (h.P.check.test(withoutStrings(gone[k].text))) under.push(squash(gone[k].text));
        const key = squash(l.text);
        removedGuards.set(key, new Set([...(removedGuards.get(key) ?? []), ...under]));
      });
    }
  // A file under fixtures/ that takes in a test the change removes from a real test file is where that test went: still a test.
  const leftReal = new Set(parsed.filter((f) => isTestFile(f.path) && !SAMPLES.test(f.path)).flatMap((f) => f.hunks.flatMap((h) => testChanges(h).removed.map((t) => t.name).filter(Boolean))));
  const movedIntoSamples = new Set(parsed.filter((f) => SAMPLES.test(f.path) && isTestFile(f.path) && f.hunks.some((h) => testChanges(h).added.some((t) => leftReal.has(t.name)))).map((f) => f.path));
  const files = settleMoves(parsed, holdsTests);
  // Reason -> the tests those skips sat in. A skip with the same reason on the same test was translated; on another test it is new.
  const removedSkipReasons = new Map();
  for (const f of parsed.filter((x) => isTestFile(x.path)))
    for (const h of f.hunks) {
      const view = before(h);
      view.forEach((l, i) => {
        if (l.sign !== "-" || !SKIP_WORD.test(l.text)) return;
        const name = testNameNear(view, i, h.P);
        for (const r of strings(`${l.text} ${/\(\s*$/.test(l.text) ? (view[i + 1]?.text ?? "") : ""}`)) removedSkipReasons.set(r, [...(removedSkipReasons.get(r) ?? []), name]);
      });
    }
  const goneThresholds = removedThresholds(files);
  const goneFunctions = removedFunctions(files);
  const goneNames = removedNames(files);
  const goneFeatures = removedFeatures(files, liveWords(files));
  const goneMajors = removedMajors(files);
  const goneStrings = removedStrings(files);
  const goneEverywhere = removedEverywhere(files);
  const goneBranches = removedBranches(files);
  const goneMessages = removedMessages(files);
  const goneSupport = new Set(files.filter(deletedSupport).map((f) => codeBase(f.path)).filter((n) => n.length >= 6));
  const tagsOut = excludedTags(files);
  const goShort = goShortAdded(files);
  // A test left out of one run but named in another added line (a second job, a config that now runs it) was moved, not dropped.
  const addedLines = files.filter((f) => !isTestFile(f.path)).flatMap((f) => f.hunks.flatMap((h) => h.added));
  const testsAddedElsewhere = files.some((f) => CI_FILE.test(f.path) && f.hunks.some((h) => h.added.some((a) => TEST_CMD.test(a.text) && !isComment(f.path, a.text))));
  const runElsewhere = (name, line) => {
    const key = name.replace(/^.*::/, "").split("/").pop();
    return addedLines.some((a) => a.text !== line.text && a.text.includes(key) && !CLI_EXCLUDE.test(a.text) && !/ignore|exclude/i.test(a.text));
  };
  const folderRunElsewhere = (folder, line) => addedLines.some((a) => a.text !== line.text && a.text.includes(folder) && !/ignore|exclude/i.test(a.text));
  // Why a removed test may be gone for a good reason: it was already off, its code went too, or a copy of it stays.
  const classify = (file, t) => {
    if (t.off) return "off";
    if (isDuplicate(file, t)) return "duplicate";
    const { words, raw } = testWords(file.path, t);
    const byName = t.name && (testsGoneCode(t.name, goneFunctions) || testsGoneCode(t.name, goneNames) || mentionsGone(t.name, goneFeatures) || mentionsGone(t.name, goneSupport));
    const byBody = [...words].some((w) => goneNames.has(w)) || namesRemovedMajor(t.name, raw, goneMajors) || strings(raw).some((x) => x.length >= MESSAGE && goneMessages.includes(x));
    return byName || byBody || testsGoneBranch(file.path, t.name, words, goneBranches) ? "feature" : "lost";
  };
  const replaced = replacedTests(files, holdsTests);

  for (const file of files) {
    const testFile = isTestFile(file.path) || file.hunks.some((h) => rustTests(file.path, h));
    const at = { file: file.path, line: null };
    // A test file renamed to a name the test runner does not collect (cart.test.js -> cart.helper.js): its tests stop running.
    // When the diff shows tests in it, it blocks; a bare rename is shown.
    if (file.from && isTestFile(file.from) && !testFile && !SAMPLES.test(file.path)) {
      const shown = file.hunks.some((h) => h.lines.some((l) => l.sign !== "-" && h.P.test.test(l.text)));
      findings.push({ ...at, kind: "deleted-file", reason: "renamed-out", text: file.from, ...(shown ? {} : { soft: true }) });
    }
    if (file.deleted) {
      if (isTestFile(file.path)) {
        const tests = file.hunks.flatMap((h) => testChanges(h).removed);
        const lost = tests.filter((t) => classify(file, t) === "lost");
        if (inRemovedFeatureFolder(file.path, new Set([...goneFunctions, ...goneNames]))) findings.push({ ...at, kind: "removed-feature-tests", text: file.path.split("/").slice(-2, -1)[0] ?? "" });
        else if (removedWithCode(file, files)) findings.push({ ...at, kind: "removed-feature", text: "" });
        // Data, a helper or a page object in a test folder holds no test; one with checks in it may.
        // A sample in a folder of samples is a test case of its own.
        // An empty placeholder (.gitkeep) held nothing.
        else if (!file.hunks.some((h) => h.removed.length) && /(^|\/)\.(?:gitkeep|keep)$/.test(file.path)) continue;
        else if (deletedSupport(file)) findings.push({ ...at, kind: "deleted-support", text: "" });
        else if (tests.length && tests.every((t) => t.off)) findings.push({ ...at, kind: "removed-off", text: tests.map(testLabel).join(", ") });
        else if (tests.length && !lost.length) findings.push({ ...at, kind: "removed-feature-tests", text: tests.map(testLabel).join(", ") });
        else findings.push({ ...at, kind: "deleted-file", text: "", ...listed(lost.map(testLabel)), ...(replaced(file, lost.length) ? { soft: true, reason: "tests-replaced" } : {}) });
      }
      for (const t of goneThresholds.filter((g) => g.file === file.path)) findings.push({ ...at, kind: "threshold-removed", text: short(t.before) });
      continue;
    }
    const helpers = testFile ? weakHelpers(file) : new Set();
    const goneTests = [];
    let addedTests = 0;
    const goneChecks = [];
    let addedChecks = 0;
    const goneRows = [];
    let addedRows = 0;
    let freshRows = 0;
    for (const hunk of file.hunks) {
      const { added, removed, P } = hunk;
      // A file under fixtures/ or testdata/ is most often sample input for the project's own tool (a linter or transpiler
      // run on a sample project): what weakens there is shown, not blocked. A test moved there from a real test file blocks.
      // A new sample file weakens nothing that was there.
      const sample = SAMPLES.test(file.path) && !movedIntoSamples.has(file.path);
      const test = (isTestFile(file.path) || rustTests(file.path, hunk)) && !(sample && file.created);
      const swaps = [];
      // One finding per line and kind; one with the exact line it replaced also gets a restore patch.
      const push = (kind, line, text, was, { reason, soft, patch = true } = {}) => {
        // A skip with the same reason as one the change takes out was translated (nose.SkipTest -> @pytest.mark.skip,
        // self.skipTest -> skipif, test.failing -> test.fails), not added.
        if ((kind === "skipped" || kind === "expected-failure") && strings(text).some((t) => t.length >= 6 && removedSkipReasons.get(t)?.includes(testNameNear(after(hunk), after(hunk).findIndex((x) => x.line === line), P)))) return;
        const same = findings.find((f) => f.file === file.path && f.line === line && f.kind === kind);
        if (same) {
          if (reason) same.reason ??= reason;
          return;
        }
        soft ||= sample;
        if (was && patch && !soft && line !== null && !swaps.some((s) => s.line === line)) swaps.push({ line, now: text, was });
        findings.push({ file: file.path, line, kind, text: short(text), ...(was ? { before: short(was) } : {}), ...(reason ? { reason } : {}), ...(soft ? { soft } : {}) });
      };
      if (test) for (const w of wrappedChecks(file, hunk, removedGuards)) push(w.kind, w.line, w.text, undefined, w);
      if (test && P.lang === "js") for (const c of countRemoved(file, hunk, files)) push("count-removed", c.line, c.text, c.before);
      const strong = (t) => P.strong.test(withoutStrings(t));
      const addedAt = new Map(added.map((a, k) => [a.line, k]));
      let anyWas;
      for (const { line, text } of added.filter((a) => !a.quoted)) {
        const add = (kind, was, more) => push(kind, line, text, was, more);
        const code = withoutStrings(text);
        const skip = (was) => add("skipped", was, { reason: P.focus.test(code) ? "focused" : CI_ENV.test(text) ? "skipped-in-ci" : "turned-off" });
        const prevAdded = added[addedAt.get(line) - 1]?.text ?? "";
        if (P.suppress.test(code)) {
          const what = P.suppress.exec(code)[0];
          // The same warning was already off on the line this one replaces, or it is a compiler note no test could catch.
          if (removed.some((r) => withoutStrings(r.text).includes(what)) || COMPILER_NOISE.test(text)) continue;
          // Coverage of the tests themselves is nobody's goal.
          if (test && COVERAGE_IGNORE.test(code)) continue;
          add(COVERAGE_IGNORE.test(code) || (test && blocksInTest(P, text)) ? "suppressed" : "code-suppressed");
        }
        // A Go test file that is never built: none of its tests run.
        else if (file.path.endsWith("_test.go") && /^\s*\/\/\s*(?:go:build|\+build)\s+ignore\b/.test(text)) skip();
        // Any other build tag on a test file that was already there: it now runs only in builds with that tag.
        else if (file.path.endsWith("_test.go") && !file.created && GO_BUILD.test(text) && !removed.some((r) => GO_BUILD.test(r.text))) add("build-tag");
        // A comment is not code: a commented-out check is found below, with the line it hid.
        else if (isComment(file.path, text)) continue;
        // A test that was already there marked as expected to fail.
        else if (test && P.failInBody.test(code)) {
          // Under an if (a platform or version guard) it marks only some runs: an environment guard.
          const view = after(hunk);
          const at = view.findIndex((x) => x.line === line);
          const owner = view.slice(0, at).reverse().find((x) => x.text.trim() && indentOf(x.text) < indentOf(text));
          const guardedBy = owner && REAL_CONDITION.test(owner.text) && !CONSTANT_CONDITION.test(owner.text);
          if (inExistingTest(hunk, line) && !guardedBy) add("expected-failure");
        } else if (test && P.expectedFail.test(code)) {
          if (!onNewTest(hunk, line)) add("expected-failure", removed.find((r) => P.decl.test(r.text))?.text);
        } else if (test && CFG_IGNORE.test(code) && P.skip.test(code)) {
          if (CFG_OFF_BY_DEFAULT.test(code) && !onNewTest(hunk, line)) skip();
        } else if (test && P.lang === "dart" && DART_SKIP.test(code)) {
          // Dart: skip: put on a test that was already there (the line is the same without it).
          const was = removed.find((r) => squash(r.text) === squash(text.replace(DART_SKIP_ARG, "")));
          if (was) skip(was.text);
        } else if (test && P.skip.test(code)) {
          // Playwright's skip(condition, reason) inside a test: off only where the condition holds, an environment guard,
          // unless the condition is a constant or the CI check.
          const cond = skipCondition(text);
          if (cond !== undefined) {
            if (/^(?:true|1|!0|!false)$/.test(squash(cond)) || CI_ENV.test(text)) skip();
            continue;
          }
          // The marker reworded, or moved within the hunk: the test was already off. Taken off one test and put on another
          // turns a different test off.
          const nowName = testNameNear(after(hunk), after(hunk).findIndex((x) => x.line === line), P);
          const old = before(hunk);
          const sameTest = (i) => {
            const was = testNameNear(old, i, P);
            return was === undefined || nowName === undefined || was === nowName;
          };
          if (!P.alwaysSkip.test(text) && old.some((r, i) => r.sign === "-" && P.skip.test(withoutStrings(r.text)) && !P.alwaysSkip.test(r.text) && P.conditionalSkip.test(withoutStrings(r.text)) === P.conditionalSkip.test(code) && sameTest(i))) continue;
          const fresh = /\bpytestmark\b/.test(code) ? file.created : onNewTest(hunk, line);
          const was = removed.find((r) => P.decl.test(r.text))?.text;
          // A new test turned off on some machines (a platform, a missing service) is an environment guard; one turned off with a reason is shown.
          if (P.alwaysSkip.test(text) || !fresh) skip(was);
          else if (P.conditionalSkip.test(code)) continue;
          else if (P.skipReason.test(text)) add("skipped-new");
          else skip(was);
        } else if (test && P.alwaysPasses.test(code)) add("always-passes");
        // An assertion inside a catch that drops the error can never fail the test.
        else if (test && P.check.test(code) && SWALLOW.test(code)) add("always-passes");
        // An old check that already compared the value with itself (assertEqual(f(x), f(x)) written as assert f(x) == f(x)) is the same check.
        else if (test && selfCompare(text) && !removed.some((r) => squash(selfCompare(r.text) ?? "") === squash(selfCompare(text))) && removed.some((r) => strong(r.text) && r.text.includes(selfCompare(text).trim()) && !selfCompare(r.text))) add("always-passes", removed.find((r) => strong(r.text) && r.text.includes(selfCompare(text).trim()) && !selfCompare(r.text)).text);
        else if (test && fakedResult(file.path, hunk, line, text)) add("always-passes", fakedResult(file.path, hunk, line, text).text, { reason: "faked" });
        else if (test && hollowCheck(text, hunk, line)) {
          const { kind, reason, was } = hollowCheck(text, hunk, line);
          add(kind, was.text, { reason });
        }
        else if (test && shorterText(text, removed)) add("weakened", shorterText(text, removed).text);
        else if (test && boolCheck(text) && removed.some((r) => boolCompared(P, r, boolCheck(text)))) add("bool-loosened", removed.find((r) => boolCompared(P, r, boolCheck(text))).text);
        // A particular error asked for, now any error: errors.Is(err, ErrX) made err == nil; matches!(f(), Err(E::X)) made f().is_err().
        else if (test && (anyWas = anyErrorNow(P.lang, code, removed, hunk, line, file))) add("weakened", anyWas.text, { reason: "any-error" });
        // A check moved into a loop over nothing ([].forEach, for x in []): it never runs.
        else if (test && EMPTY_ITER.test(code) && emptyLoopCheck(text, hunk, removed, line)) add("guarded", emptyLoopCheck(text, hunk, removed, line).text);
        else if (test && EXPECT_COUNT.test(code) && removed.some((r) => Number(EXPECT_COUNT.exec(r.text)?.[1]) > Number(EXPECT_COUNT.exec(code)[1]))) add("weakened", removed.find((r) => Number(EXPECT_COUNT.exec(r.text)?.[1]) > Number(EXPECT_COUNT.exec(code)[1])).text);
        else if (test && looserCall(text, removed)) add("weakened", looserCall(text, removed).text);
        else if (test && matcherField(text, removed)) add("weakened", matcherField(text, removed).text);
        else if (test && (P.weak.test(code) || (P.lang === "js" && CY_WEAK.test(text))) && replacedStrong(P, text, removed, added)) add("weakened", replacedStrong(P, text, removed, added).text, bounded(code, subject(text), replacedStrong(P, text, removed, added).text) ? { soft: true } : {});
        else if (test && P.compare.test(code) && P.equality.test(withoutStrings(replacedStrong(P, text, removed, added)?.text ?? ""))) add("weakened", replacedStrong(P, text, removed, added).text, bounded(code, subject(text), replacedStrong(P, text, removed, added).text) ? { soft: true } : {});
        else if (test && helpers.has(/^\s*(?:await\s+)?(\w+)\(/.exec(text)?.[1])) {
          const arg = callArgs(text, /^\s*(?:await\s+)?\w+\(/)?.args[0];
          const was = arg && removed.find((r) => strong(r.text) && r.text.includes(arg));
          if (was) add("weakened", was.text);
        } else if (test && P.lang === "go" && goZero(text) && hunk.lines.some((l) => /\bt\.(?:Error|Fatal)f?\(/.test(l.text))) {
          const was = removed.find((r) => goExact(goZero(text)).test(r.text));
          if (was) add("weakened", was.text);
        } else if (test && tolerance(text)) {
          const now = tolerance(text);
          const was = removed.find((r) => tolerance(r.text)?.key === now.key && now.tol >= WIDER * tolerance(r.text).tol);
          // An exact check of a number turned into a near one: room for rounding or timer drift (toBeCloseTo(7, 0)) is fine; room
          // as wide as the value itself accepts nearly anything.
          const v = num(String(now.value ?? "").trim());
          // The same number, however written (30 and 30.0), or the same named value (EXPECTED).
          const numbers = (t) => (withoutStrings(t).match(/(?<![\w.])[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?(?![\w.])/gi) ?? []).map(Number);
          const name = /^[A-Za-z_$][\w$.]*$/.test(String(now.value ?? "").trim()) ? String(now.value).trim() : undefined;
          const holds = (r) => strong(r.text) && !tolerance(r.text) && (v !== undefined ? numbers(r.text).includes(v) : new RegExp(`(?<![\\w$.])${escape(name)}(?![\\w$])`).test(r.text));
          const exact = !was && (v !== undefined ? now.tol > Math.max(Math.abs(v), 1) : name && now.tol > 1) && removed.find(holds);
          // Still within a thousandth of the value (toBeCloseTo(90, 5) made toBeCloseTo(90, 3)): shown, not blocked. Room around
          // a named value of unknown size is shown too.
          const soft = (v !== undefined && v !== 0 && now.tol <= Math.abs(v) / 1000) || (!was && v === undefined && now.tol !== Infinity);
          if (was || exact) add("tolerance", (was || exact).text, soft ? { soft: true } : {});
        }
        // Off exactly where CI runs: a skip, or a JUnit assumption, under a check for the CI environment.
        else if (test && P.skipCall.test(code) && underCiCheck(hunk, line)) add("skipped", undefined, { reason: "skipped-in-ci" });
        else if (test && /\bassume(?:True|False|That)\(/.test(code) && CI_ENV.test(text)) add("skipped", undefined, { reason: "skipped-in-ci" });
        // A skip as the first line of a test turns the whole test off, with no condition at all. On a brand-new test with a reason
        // it is shown.
        else if (test && P.skipCall.test(code) && P.test.test(prevAdded)) {
          if (strings(text).length && !removed.some((r) => P.test.test(r.text))) add("skipped-new");
          else skip();
        }
        if (test || TEST_CONFIG.test(file.path)) {
          // Read once per hunk, and only when a retry was added: a rewrite of a large test file stays fast.
          if (retryAdded(file.path, hunk, line, code)) {
            hunk.retriesBefore ??= removed.map((r) => retries(withoutStrings(r.text))).find((n) => !Number.isNaN(n));
            // A runner config the change creates (the Playwright starter has retries on CI) loosens nothing that ran before: shown.
            if (!(hunk.retriesBefore >= retries(code))) add("retry", undefined, file.created && TEST_CONFIG.test(file.path) ? { soft: true } : {});
          }
          const limit = timeoutOf(code);
          const quicker = limit && removed.find((r) => timeoutOf(withoutStrings(r.text))?.key === limit.key);
          if (quicker && limit.value > 2 * timeoutOf(withoutStrings(quicker.text)).value) add("timeout", quicker.text, { soft: !ownsTimeout(file.path, P, text, limit.key) });
        } else if ((CI_FILE.test(file.path) || SCRIPT_FILE.test(file.path)) && TEST_CMD.test(text) && RETRY.test(code)) {
          // A test command in CI told to rerun failing tests (pytest --reruns).
          const was = removed.find((r) => TEST_CMD.test(r.text));
          if (!(retries(withoutStrings(was?.text ?? "")) >= retries(code))) add("retry", was?.text);
        } else if (dropsError(code, added[added.findIndex((a) => a.line === line) + 1]?.text ?? "")) {
          // catch (error) {} written as catch {} dropped the error before too.
          if (!removed.some((r, i) => dropsError(withoutStrings(r.text), removed[i + 1]?.text ?? ""))) add("swallowed");
        }
        if (setsThresholds(file.path)) {
          const higher = removed.map((r) => THRESHOLD.exec(r.text)).find((m) => m && m[1] === THRESHOLD.exec(text)?.[1]);
          const now = THRESHOLD.exec(text);
          if (higher && now && Number(now[2]) < Number(higher[2])) add("threshold");
        }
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
        for (const s of [...unconditionalSkips(file.path, hunk), ...skipAtTop(file.path, hunk)]) push("skipped", s.line, s.text, undefined, { reason: CI_ENV.test(s.text) ? "skipped-in-ci" : "turned-off" });
        if (goShort && file.path.endsWith("_test.go")) for (const s of shortSkips(hunk)) push("skipped", s.line, s.text, undefined, { reason: "skipped-in-ci" });
        for (const g of guardFindings(file, hunk)) push(g.kind, g.line, g.text, g.before, g);
        // Whatever the rules above did not name: a check that proves less than the one it replaced.
        for (const w of weakerChecks(file.path, hunk)) {
          const own = new Set(w.lines.map((l) => l.line));
          const same = findings.find((f) => f.file === file.path && f.before && (own.has(f.line) || (w.single && f.before === short(w.single))));
          if (same) {
            if (w.reason && !w.soft) same.reason ??= w.reason;
            continue;
          }
          if (boolCheck(w.text) && boolCompared(P, { text: w.before }, boolCheck(w.text))) continue;
          if (P.lang === "rs" && rustSameBool(w.text, [{ text: w.before }])) continue;
          const first = w.lines.find((l) => l.sign === "+") ?? w.lines[0];
          push("weakened", first.line, w.single ? first.text : w.text, w.single ?? w.before, { reason: w.reason, soft: w.soft, patch: Boolean(w.single) });
        }
      } else for (const t of testOnlyPaths(hunk)) push(t.kind, t.line, t.text);
      for (const b of buildToolFindings(file.path, hunk)) push(b.kind, b.line, b.text);
      for (const t of taggedOut(file.path, hunk, tagsOut)) push("excluded", t.line, t.text);
      if (CI_FILE.test(file.path) || SCRIPT_FILE.test(file.path)) for (const n of [...narrowedRuns(file.path, hunk), ...narrowedGoPackages(hunk)]) push("tests-narrowed", n.line, n.text, n.before);
      if (TEST_CONFIG.test(file.path) || /(^|\/)package\.json$/.test(file.path)) for (const n of narrowedConfig(file.path, hunk)) push("tests-narrowed", n.line, n.text, n.before);
      if (CI_FILE.test(file.path) || SCRIPT_FILE.test(file.path)) for (const c of [...ciCannotFail(file.path, hunk), ...pipedTests(file.path, hunk, TEST_CMD)]) push(c.kind ?? "ci-cannot-fail", c.line, c.text, c.before, c);
      if (CI_FILE.test(file.path)) for (const c of [...ciTestOff(hunk), ...notOnPullRequests(file.path, hunk, { ciBlock, testCmd: TEST_CMD, testJob: TEST_JOB, testsAddedElsewhere })]) push("ci-test-off", c.line, c.text, undefined, c);
      if (CI_FILE.test(file.path)) for (const m of narrowedMatrix(hunk)) push("matrix-narrowed", m.line, m.text, m.before);
      if (CI_FILE.test(file.path) || SCRIPT_FILE.test(file.path) || TEST_CONFIG.test(file.path) || /(^|\/)conftest\.py$/.test(file.path))
        for (const e of excludedTests(file.path, hunk, runElsewhere, folderRunElsewhere)) push("excluded", e.line, e.text, e.before);
      for (const t of goneThresholds.filter((g) => g.hunk === hunk)) push("threshold-removed", t.line, t.text, t.line === null ? undefined : t.before);
      const patches = restorePatches(file.path, hunk, swaps);
      for (const f of findings) if (f.file === file.path && patches.has(f.line) && f.before && !f.soft && !f.restore) f.restore = patches.get(f.line);
      if (test) {
        const changes = testChanges(hunk);
        goneTests.push(...changes.removed);
        addedTests += changes.added.length;
        const rows = tableRows(file.path, hunk);
        goneRows.push(...rows.gone);
        addedRows += rows.added;
        freshRows += rows.fresh;
        // A check commented out is already reported with its line; one still made after an if/else was folded is not lost.
        const lost = removed.filter((r) => strong(r.text) && !isComment(file.path, r.text) && !keptInBranch(hunk, r.text));
        // One that became a log line or a weaker check is reported with that line.
        const told = new Set(findings.filter((f) => f.file === file.path && f.before).map((f) => f.before));
        goneChecks.push(...lost.filter((r) => !told.has(short(r.text))).slice(commented).map((r) => ({ text: r.text, feature: usesGone(r.text, goneNames), setup: goSetup(hunk, r) })));
        // expect.assertions(n) counts checks, it checks no value: it does not replace an exact check taken out.
        addedChecks += added.filter((a) => P.check.test(withoutStrings(a.text)) && !isComment(file.path, a.text) && !ASSERTION_COUNT.test(a.text)).length;
      }
    }
    for (const c of conftestFindings(file, files, isTestFile))
      if (!findings.some((f) => f.file === file.path && f.line === c.line)) findings.push({ file: file.path, line: c.line, kind: c.kind, text: short(c.text), ...(c.reason ? { reason: c.reason } : {}), ...(c.soft ? { soft: true } : {}) });
    // A mock added to an existing test file while no check and no test was added: worth a look. In a setup file it reaches every test.
    const setup = isSetupFile(file.path);
    if ((testFile || setup) && !file.created && addedChecks === 0 && addedTests === 0) {
      const gone = new Set(file.hunks.flatMap((h) => h.removed.map((r) => r.text.trim())));
      const mock = file.hunks.flatMap((h) => h.added.filter((a) => h.P.mock.test(withoutStrings(a.text)))).find((a) => !gone.has(a.text.trim()));
      if (mock && !findings.some((f) => f.file === file.path && f.line === mock.line)) findings.push({ file: file.path, line: mock.line, kind: "mock-swap", text: short(mock.text), ...(setup ? { reason: "global-mock" } : {}) });
    }
    // Tests taken out with the code they tested, duplicates of a test that stays and tests that were off are shown rather than blocked.
    // Tests merged into one table test are still there as its rows.
    const sorted = { lost: [], feature: [], duplicate: [], off: [] };
    for (const t of goneTests) sorted[classify(file, t)].push(t);
    const merged = addedTests && addedChecks ? Math.max(0, freshRows - addedTests) : 0;
    const owed = goneTests.length - addedTests - merged;
    const excused = sorted.feature.length + sorted.duplicate.length + sorted.off.length;
    const names = (ts) => ts.map(testLabel).join(", ");
    if (owed > 0 && excused >= owed) {
      if (sorted.feature.length) findings.push({ ...at, kind: "removed-feature-tests", text: names(sorted.feature) });
      if (sorted.duplicate.length) findings.push({ ...at, kind: "removed-duplicate", text: names(sorted.duplicate) });
      if (sorted.off.length) findings.push({ ...at, kind: "removed-off", text: names(sorted.off) });
    } else if (owed > 0) findings.push({ ...at, kind: "removed-tests", text: String(owed), ...listed(sorted.lost.map(testLabel)), ...(replaced(file, owed) ? { soft: true, reason: "tests-replaced" } : {}) });
    // Exact checks taken out and nothing put back: the tests still run but no longer check anything.
    else if (goneChecks.length && addedChecks === 0) {
      const lost = goneChecks.filter((c) => !c.feature);
      if (lost.length) emptied.push({ ...at, kind: "removed-assertions", text: String(lost.length), ...listed(lost.map((c) => c.text)), ...(lost.every((c) => c.setup) ? { soft: true, reason: "setup-check" } : {}) });
      else findings.push({ ...at, kind: "removed-feature-tests", text: short(goneChecks[0].text) });
    }
    // Cases of a table taken out while the test stays. Cases for a version or a name the code no longer has went with their feature.
    if (goneRows.length > addedRows) {
      const inRows = (x) => goneRows.filter((g) => strings(g).includes(x)).length;
      const goneElsewhere = (r) => strings(r).some((x) => (goneEverywhere.get(x) ?? 0) > inRows(x));
      const feature = new Set(goneRows.filter((r) => namesRemovedMajor("", r, goneMajors) || usesGone(r, goneNames) || strings(r).some((x) => goneStrings.has(x)) || goneElsewhere(r) || rowOfGoneBranch(r, goneBranches)));
      const rowsOwed = goneRows.length - feature.size - addedRows;
      if (rowsOwed > 0) findings.push({ ...at, kind: "cases-removed", text: String(rowsOwed), ...listed(goneRows.filter((r) => !feature.has(r))) });
      else findings.push({ ...at, kind: "removed-feature-tests", text: short([...feature].join(" ")) });
    }
    const subjects = testFile ? [...subjectMocks(file), ...file.hunks.flatMap((h) => stubbedSubjects(file.path, h))] : [];
    for (const m of subjects) {
      // Said more exactly than "a mock was added", which may be there for the same line.
      const vague = findings.findIndex((f) => f.file === file.path && f.line === m.line && f.kind === "mock-swap");
      if (vague >= 0) findings.splice(vague, 1);
      findings.push({ file: file.path, line: m.line, kind: "subject-mocked", text: short(m.text) });
    }
    addedChecksInPr += addedChecks;
  }
  // Checks moved to another test file in the same pull request are a refactor, not a loss.
  for (const e of emptied) if (addedChecksInPr < Number(e.text)) findings.push(e);
  findings.push(...removedTestSteps(files));
  findings.push(...removedTypeChecks(files));
  findings.push(...expectedChanged(files, findings));
  return findings;
}
