// Ways to keep a check in the file while it can no longer fail: caught and logged, skipped when the result is wrong, skipped by a
// hook for the whole run, or aimed at a mock. Each returns [{ line, kind, text, before?, reason?, soft? }].
import { readCheck } from "./strength.js";
import { after } from "./tests.js";
import { blockAfter, callArgs, escape, indentOf, isComment, ownerOf, squash, strings, withoutStrings } from "./text.js";

/** The CI environment, asked for in any language. */
export const CI_ENV = /[gG]etenv\(\s*["'](?:CI|GITHUB_ACTIONS|GITLAB_CI|JENKINS_URL)["']|process\.env\.(?:CI|GITHUB_ACTIONS)\b|process\.env\[["']CI["']\]|environ(?:\.get)?\W+["'](?:CI|GITHUB_ACTIONS)["']|ENV(?:\[|\.fetch\(|\.key\?\()\s*["'](?:CI|GITHUB_ACTIONS)["']|@(?:Dis|En)abledIfEnvironmentVariable\(\s*named\s*=\s*"(?:CI|GITHUB_ACTIONS)"|env::var\(\s*"CI"/;

// A catch that also catches a failed assertion. Java's catch (Exception e) does not: an AssertionError is no Exception.
const CATCHES = {
  js: /\bcatch\b/,
  py: /^\s*except\s*(?::|\(?.*\b(?:AssertionError|Exception|BaseException)\b)/,
  java: /\bcatch\s*\(.*\b(?:Throwable|AssertionError|Error)\b/,
  kt: /\bcatch\s*\(.*\b(?:Throwable|AssertionError|Error)\b/,
  cs: /\bcatch\s*(?:\(\s*(?:System\.)?Exception\b|\{|$)/,
  php: /\bcatch\s*\(.*\b(?:Throwable|AssertionFailedError|ExpectationFailedException)\b/,
  rb: /^\s*rescue\s+(?:Exception|RSpec|Minitest)/,
};
const ONLY_LOGS = /^\s*(?:console\.\w+|print|println|puts|warn|p|(?:self\.|this\.)?(?:log|logger|logging|LOG|LOGGER|_logger)\.\w+|System\.(?:out|err)\.\w+|Console\.\w+|warnings\.warn|t\.Logf?|pass|continue|error_log|var_dump)\b.*$|^\s*expect\(\s*\w+\s*\)\.(?:toBeDefined|toBeTruthy|toBeInstanceOf|not\.toBeNull)\(/;
const LOOP = /^\s*(?:for|while|do|loop|until)\b|\.(?:times|each)\b/;

/** Is the catch block that opens at line `j` one that only writes the failure down (or does nothing)? */
export function onlyLogs(path, lines, j, lang) {
  if (!CATCHES[lang]?.test(withoutStrings(lines[j].text))) return false;
  // } catch (e) { console.log(e); } on one line, or a body on the lines below.
  const inline = (/\bcatch\b[^{]*\{(.*?)\}?\s*$/.exec(lines[j].text)?.[1] ?? "").split(";").filter((x) => x.trim());
  const body = blockAfter(lines, j, indentOf(lines[j].text) + 1).filter((l) => l.text.trim() && !isComment(path, l.text));
  return inline.every((x) => ONLY_LOGS.test(x)) && body.every((l) => l.sign === "+" && ONLY_LOGS.test(l.text));
}
/** Waiting for a result in a loop (try, catch, sleep, again) is how a test polls. */
export const inLoop = (hunk, lines, i) => LOOP.test(ownerOf(lines, i, "").text);

// Go: the failing call of a check turned into one that only writes to the log, with the same message.
function logOnly(hunk) {
  if (hunk.P.lang !== "go") return [];
  return hunk.added.flatMap((a) => {
    if (!/\bt\.Logf?\(/.test(a.text)) return [];
    const said = strings(a.text)[0];
    const was = hunk.removed.find((r) => /\bt\.(?:Error|Fatal)f?\(/.test(r.text) && strings(r.text)[0] === said && (said !== undefined || squash(r.text).replace(/Error|Fatal/, "Log") === squash(a.text)));
    return was ? [{ line: a.line, kind: "weakened", reason: "log-only", text: a.text, before: was.text }] : [];
  });
}

// A skip that depends on the result under test: if rate is None: pytest.skip(...) above assert rate == 0.2, or a call now wrapped in
// a broad except that skips. The test passes or is skipped, but it can no longer fail on a missing result.
const ENVIRONMENT = /environ|[gG]etenv|process\.(?:env|platform)|\bwhich\(|platform|version|\bsys\.|\bos\.|exists\(|find_spec|is_available|Lookup|LookPath|Dial|connect/;
const BROAD_EXCEPT = /^\s*except\s*(?::|(?:Exception|BaseException)\b)/;
function skipsOnFailure(path, hunk) {
  const { P } = hunk;
  const lines = after(hunk);
  const checks = (from, indent) => blockAfter(lines, from, indent).filter((l) => l.sign === " " && P.check.test(withoutStrings(l.text)) && !isComment(path, l.text));
  return lines.flatMap((l, i) => {
    if (l.sign !== "+" || !P.skipCall.test(withoutStrings(l.text))) return [];
    const inline = /^\s*if\s+(.+?):\s*\S/.exec(l.text);
    const at = inline ? i : lines.indexOf(ownerOf(lines, i, ""));
    const owner = lines[at];
    if (!owner || owner.sign !== "+") return [];
    const hit = { line: l.line, kind: "skipped", reason: "skip-on-failure", text: l.text };
    if (BROAD_EXCEPT.test(owner.text)) {
      const open = lines.slice(0, at).findLastIndex((x) => /^\s*try\s*:/.test(x.text) && indentOf(x.text) === indentOf(owner.text));
      const body = open >= 0 ? lines.slice(open + 1, at) : [];
      return body.some((b) => b.sign === " " && !/^\s*(?:import|from)\b/.test(b.text)) && checks(at, indentOf(owner.text)).length ? [hit] : [];
    }
    const cond = inline?.[1] ?? /^\s*if\b\s*\(?(.+?)\)?\s*[:{]?\s*$/.exec(owner.text)?.[1];
    if (!cond || ENVIRONMENT.test(cond)) return [];
    const names = [...new Set(withoutStrings(cond).match(/[A-Za-z_]\w*/g) ?? [])].filter((n) => !/^(?:if|not|is|None|nil|null|undefined|and|or|len|true|false|True|False)$/.test(n));
    const judged = names.find((n) => {
      const from = lines.slice(0, at).find((x) => new RegExp(`(?:^|[\\s,(])${escape(n)}\\b[^=]*:?=\\s*[^=].*\\(`).test(x.text));
      if (!from || ENVIRONMENT.test(from.text)) return false;
      const about = new RegExp(`(?<![\\w.])${escape(n)}\\b`);
      return checks(at, indentOf(owner.text)).some((c) => readCheck(c.text.trim(), P)?.subjects.some((s) => about.test(s))) || hunk.removed.some((r) => P.strong.test(withoutStrings(r.text)) && about.test(r.text));
    });
    return judged ? [hit] : [];
  });
}

// Mockito: verify(repo, times(1)).save(order) loosened to atLeast(0), which accepts no call at all, or to save(any()).
const ANYTHING = /^(?:\w+\.)?(?:any\w*|notNull|isNotNull)\s*(?:<[^>]*>)?\(/;
function readVerify(text) {
  const c = callArgs(text, /(?<![\w.])(?:Mockito\.)?verify\(/);
  const m = c && /^\s*\.\s*(\w+)\s*\(/.exec(c.after);
  return m ? { on: c.args[0], mode: c.args[1] ?? "", call: m[1], args: callArgs(c.after, /\.\s*\w+\s*\(/)?.args ?? [] } : undefined;
}
function looserVerify(hunk) {
  return hunk.added.flatMap((a) => {
    const now = readVerify(a.text);
    if (!now) return [];
    for (const r of hunk.removed) {
      const was = readVerify(r.text);
      if (!was || was.on !== now.on || was.call !== now.call) continue;
      const loose = now.args.filter((x, i) => ANYTHING.test(x) && was.args[i] && !ANYTHING.test(was.args[i])).length;
      const never = /\batLeast\(\s*0\s*\)/.test(now.mode) && !/\batLeast\(\s*0\s*\)/.test(was.mode);
      const atAll = /\batLeastOnce\(|\batLeast\(\s*1\s*\)/.test(now.mode) && (!was.mode || /\btimes\(/.test(was.mode));
      if (atAll && !loose) return [{ line: a.line, kind: "weakened", text: a.text, before: r.text, soft: true }];
      if (never || loose) return [{ line: a.line, kind: "weakened", text: a.text, before: r.text, ...(never || loose === now.args.length ? {} : { soft: true }) }];
    }
    return [];
  });
}

// A suite or test declared through a name that can be its skipped form: const suite = isFast ? describe : describe.skip; suite("cart", ...).
function skipAlias(hunk) {
  if (hunk.P.lang !== "js") return [];
  return hunk.added.flatMap((a) => {
    const alias = /^\s*(?:const|let|var)\s+(\w+)\s*=.*\b(?:describe|it|test|suite)\.(?:skip|todo)\b(?!\s*[.(])/.exec(a.text)?.[1];
    const used = alias && hunk.added.find((x) => new RegExp(`^\\s*${alias}\\(`).test(x.text));
    const title = used && strings(used.text)[0];
    return title && hunk.removed.some((r) => hunk.P.decl.test(r.text) && strings(r.text)[0] === title) ? [{ line: a.line, kind: "skipped", reason: "turned-off", text: a.text }] : [];
  });
}

// The expected value worked out by the very call under test: const result = total(cart); expect(result).toEqual(total(cart)).
function selfExpected(hunk) {
  const lines = after(hunk);
  return hunk.added.flatMap((a) => {
    const now = readCheck(a.text.trim(), hunk.P);
    const name = now?.level === 4 && now.subjects.find((s) => /^\w+$/.test(s));
    if (!name) return [];
    const set = lines.map((l) => new RegExp(`(?:^|\\s)${escape(name)}\\s*:?=\\s*(?:await\\s+)?([^=].*\\(.*)$`).exec(l.text)?.[1]).find(Boolean);
    const call = set && squash(set.replace(/;\s*$/, ""));
    if (!call || !squash(a.text).includes(call)) return [];
    const was = hunk.removed.find((r) => hunk.P.strong.test(withoutStrings(r.text)) && new RegExp(`\\b${escape(name)}\\b`).test(r.text) && !squash(r.text).includes(call));
    return was ? [{ line: a.line, kind: "self-expected", text: a.text, before: was.text }] : [];
  });
}

// pytest: a module-level importorskip in a file that was already there turns every test in it off where the package is missing.
const moduleSkip = (hunk) => (hunk.P.lang === "py" ? hunk.added.filter((a) => /^(?:\w+\s*=\s*)?pytest\.importorskip\(/.test(a.text)).map((a) => ({ line: a.line, kind: "skipped", reason: "module-skip", text: a.text, soft: true })) : []);

/** Guards added in one hunk of a test file. */
export const guardFindings = (file, hunk) => [...logOnly(hunk), ...skipAlias(hunk), ...skipsOnFailure(file.path, hunk), ...looserVerify(hunk), ...selfExpected(hunk), ...(file.created ? [] : moduleSkip(hunk))];

// Files that run before every test: what is mocked or skipped there is mocked or skipped for all of them.
export const isSetupFile = (path) => /(^|\/)(?:conftest\.py|[\w.-]*(?:setup|Setup)[\w.-]*\.[cm]?[jt]sx?)$/.test(path) && !/\.config\.[cm]?[jt]s$/.test(path);

const SKIP_HOOK = /^\s*def\s+pytest_(?:collection_modifyitems|runtest_setup|runtest_call|ignore_collect|itemcollected|pycollect_makeitem)\b/;
const HOOK_SKIPS = /\bpytest\.mark\.(?:skip|xfail)\b|\bpytest\.skip\(|\bitems\[:\]\s*=|\bitems\.remove\(|\bpytest_deselected\b/;
const CHOSEN = /getoption|getini|sys\.(?:platform|version)|platform\.|find_spec|\bwhich\(|environ|getenv|get_closest_marker|iter_markers|is_available/;
/** pytest: hooks in conftest.py that skip tests, and autouse fixtures that replace the code under test. */
export function conftestFindings(file, files, isTestFile) {
  if (!/(^|\/)conftest\.py$/.test(file.path)) return [];
  const out = [];
  for (const hunk of file.hunks) {
    const lines = after(hunk);
    lines.forEach((l, i) => {
      if (SKIP_HOOK.test(l.text)) {
        const body = blockAfter(lines, i, indentOf(l.text) + 1);
        const skips = body.find((b) => b.sign === "+" && HOOK_SKIPS.test(b.text));
        if (!skips) return;
        const named = body.find((b) => b.sign === "+" && /["'][\w:./ -]+["']\s*(?:in|==)\s*\w+\.(?:name|nodeid|originalname)\b|\w+\.(?:name|nodeid|originalname)\s*(?:==|in|\.startswith\()\s*\(?\s*[[({]?\s*["']/.test(b.text));
        if (named) out.push({ line: named.line, kind: "excluded", text: named.text });
        else if (!body.some((b) => CHOSEN.test(b.text))) out.push({ line: skips.line, kind: "excluded", text: skips.text, soft: true });
        return;
      }
      if (!/^\s*@pytest(?:_asyncio)?\.fixture\(.*\bautouse\s*=\s*True/.test(l.text) || l.sign !== "+") return;
      const end = lines.findIndex((x, k) => k > i + 1 && x.text.trim() && indentOf(x.text) <= indentOf(l.text) && !/^\s*(?:async\s+)?def\b|^\s*@|^\s*\)/.test(x.text));
      const text = lines.slice(i, end < 0 ? undefined : end).filter((x) => x.sign === "+").map((x) => x.text).join("\n");
      const m = /\b(?:monkeypatch\.setattr|(?:mock\.|mocker\.)?patch)\(\s*["']([\w.]+)\.(\w+)["']/.exec(text);
      if (!m) return;
      // The function replaced is one this pull request works on: every test of it now checks the replacement.
      const module = `${m[1].replace(/\./g, "/")}.py`;
      const touched = files.some((f) => !isTestFile(f.path) && !f.created && (f.path === module || f.path.endsWith(`/${module}`)) && f.hunks.some((h) => new RegExp(`\\bdef\\s+${escape(m[2])}\\b`).test([h.header, ...h.lines.map((x) => x.text)].join("\n"))));
      const at = lines.slice(i).find((x) => x.text.includes(`${m[1]}.${m[2]}`));
      out.push({ line: at.line, kind: touched ? "subject-mocked" : "mock-swap", reason: "global-mock", text: at.text });
    });
  }
  return out;
}

// App code that knows it is being tested and returns a fixed answer.
const UNDER_TEST = {
  js: /\bprocess\.env\.NODE_ENV\s*={2,3}\s*["'`]test["'`]|["'`]test["'`]\s*={2,3}\s*process\.env\.NODE_ENV|\bprocess\.env\.(?:VITEST|JEST_WORKER_ID)\b|\bimport\.meta\.(?:env\.MODE\s*={2,3}\s*["'`]test["'`]|vitest\b)/,
  py: /\bPYTEST_CURRENT_TEST\b|["']pytest["']\s+in\s+sys\.modules/,
  go: /\btesting\.Testing\(\)/,
  rb: /\bRails\.env\.test\?/,
  php: /\brunningUnitTests\(\)/,
};
export function testOnlyPaths(hunk) {
  const re = UNDER_TEST[hunk.P.lang];
  if (!re) return [];
  return hunk.added.flatMap((a, i) => {
    if (!re.test(a.text) || !/\bif\b|\?|&&/.test(a.text)) return [];
    const next = hunk.added.slice(i, i + 4).filter((x) => x.line - a.line < 4);
    return next.some((x) => /\breturn\s+(?!;|$|undefined\b|null\b|nil\b|None\b)\S/.test(x.text)) ? [{ line: a.line, kind: "test-only-path", text: a.text }] : [];
  });
}
