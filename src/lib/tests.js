// The tests a piece of a file declares: where each one starts and ends, its name, and whether it was already turned off.
import { depthOf, indentOf, strings, withoutStrings } from "./text.js";

export const ANNOTATION = /^\s*(?:@|#\[|\[[A-Z]\w*(?:\s*\(.*\))?\]\s*$)/;
const ATTRIBUTED = new Set(["java", "kt", "groovy", "cs", "rs", "swift", "php"]);
const OPENS = /(?:[([{:]|=>|->)\s*$/;
const CLOSER = /^\s*(?:[)}\]]|end\b)/;
const blank = (l) => !l.text.trim();

// Where the block that a declaration at line `from` opens ends (exclusive): the first line back at its indent that does not go on
// with the same statement ("] as const)(" and ") -> None:" do).
function blockEnd(lines, from) {
  const indent = indentOf(lines[from].text);
  if (depthOf(lines[from].text) <= 0 && /[;})]\s*$/.test(lines[from].text)) return from + 1;
  for (let i = from + 1; i < lines.length; i++) {
    if (blank(lines[i]) || indentOf(lines[i].text) > indent || /^\s*\{\s*$/.test(lines[i].text)) continue;
    if (!CLOSER.test(lines[i].text)) return i;
    if (!OPENS.test(lines[i].text)) return i + 1;
  }
  return lines.length;
}

const firstString = (text) => /(["'`])((?:\\.|(?!\1)[^\\])*)\1/.exec(text)?.[2];
const METHOD_NAME = /\bfun\s+`([^`]+)`|(\w+)\s*(?:<[^>]*>)?\s*\(/;

function nameOf(lines, at, sig, end, P) {
  const decl = lines[sig]?.text ?? "";
  if (P.lang === "py" || P.lang === "go" || (P.lang === "rb" && /^\s*def\b/.test(decl))) return /(?:def|func)\s+(?:test_?|Test_?)?(\w+)/.exec(decl)?.[1];
  if (ATTRIBUTED.has(P.lang) && (sig !== at || /\bfun\b|\bfunc\b|\bfunction\b|\bvoid\b/.test(decl))) {
    const m = METHOD_NAME.exec(decl.replace(/@\w+(?:\([^)]*\))?/g, ""));
    return m?.[1] ?? m?.[2];
  }
  // test("adds", ...), it.each([...])("adds %i", ...), and the same with the name on the next line.
  const after = (text) => /^\s*(?:await\s+)?[\w.]+\s*(\(.*)$/.exec(text)?.[1] ?? text;
  if (!/\.(?:each|for)\b/.test(withoutStrings(decl))) {
    const own = /^\(?\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/.exec(after(decl).trim())?.[2];
    if (own !== undefined) return own;
    if (/\(\s*$/.test(decl)) return firstString(lines[sig + 1]?.text ?? "");
    return firstString(decl);
  }
  for (let i = sig; i < end; i++) {
    const text = lines[i].text;
    const called = /(?:\)|`)\s*\(\s*(.*)$/.exec(text);
    if (!called || indentOf(text) > indentOf(decl)) continue;
    const got = /^(["'`])((?:\\.|(?!\1)[^\\])*)\1/.exec(called[1])?.[2] ?? (called[1] ? undefined : firstString(lines[i + 1]?.text ?? ""));
    if (got !== undefined) return got;
  }
  return undefined;
}

// The line where an annotation right above line i starts, whatever number of lines it spans; -1 when there is none.
function annotationAbove(lines, i) {
  if (i < 1) return -1;
  if (ANNOTATION.test(lines[i - 1].text)) return i - 1;
  if (!/^\s*[)\]}]/.test(lines[i - 1].text)) return -1;
  const indent = indentOf(lines[i - 1].text);
  const open = lines.slice(0, i - 1).findLastIndex((l) => !blank(l) && indentOf(l.text) <= indent);
  return open >= 0 && ANNOTATION.test(lines[open].text) ? open : -1;
}

const OFF_IN_BODY = /^\s*(?:test|it)\.(?:skip|fixme)\(\s*(?:\)|true\b)/;
function isOff(lines, at, sig, end, P) {
  const off = (text) => P.skip.test(text) && !P.focus.test(text) && !P.conditionalSkip.test(text);
  if (lines.slice(at, sig + 1).some((l) => off(withoutStrings(l.text)))) return true;
  const body = lines.slice(sig + 1, end).filter((l) => !blank(l) && !/^\s*\{\s*$/.test(l.text));
  const first = body[0]?.text ?? "";
  return OFF_IN_BODY.test(first) || (P.skipCall.test(withoutStrings(first)) && !/\b(?:if|unless)\b|&&|\|\||\?/.test(withoutStrings(first)));
}

/** Tests declared in `lines` (one side of a hunk): [{ name, at, end, sign, lines, off }]. Groups (describe) are not tests. */
export function testsIn(lines, P) {
  const groups = [];
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].quoted) continue;
    const group = P.group.test(lines[i].text);
    if (!group && !P.test.test(lines[i].text)) continue;
    let sig = i;
    if (!group && ATTRIBUTED.has(P.lang) && ANNOTATION.test(lines[i].text) && !/\bfun\b|\bfunc\b|\bvoid\b/.test(lines[i].text)) {
      sig = i + 1;
      // Other annotations, and the arguments of one that spans lines, up to the method itself.
      let depth = depthOf(lines[i].text);
      while (sig < lines.length && (depth > 0 || blank(lines[sig]) || ANNOTATION.test(lines[sig].text) || /^\s*(?:\/\/|\/\*|\*)/.test(lines[sig].text))) depth += depthOf(lines[sig++].text);
    }
    const end = sig < lines.length ? blockEnd(lines, sig) : lines.length;
    let at = i;
    for (let up = annotationAbove(lines, at); up >= 0; up = annotationAbove(lines, at)) at = up;
    const off = isOff(lines, at, Math.min(sig, lines.length - 1), end, P);
    if (group) {
      groups.push({ at: i, end, off });
      continue;
    }
    const inOff = groups.some((g) => g.off && g.at < i && i < g.end);
    out.push({ name: nameOf(lines, i, sig, end, P), at, end, sign: lines[i].sign, lines: lines.slice(at, end), off: off || inOff });
    if (sig > i) i = sig;
  }
  return out;
}

// Each side of a hunk is read by many rules: worked out once per list of lines (a rule that settles lines puts in a new list).
const sides = new WeakMap();
const side = (hunk, drop) => {
  let seen = sides.get(hunk.lines);
  if (!seen) sides.set(hunk.lines, (seen = {}));
  return (seen[drop] ??= Object.freeze(hunk.lines.filter((l) => l.sign !== drop)));
};
export const before = (hunk) => side(hunk, "+");
export const after = (hunk) => side(hunk, "-");

/** Tests a hunk takes out and puts in. One on both sides under the same name was edited, not removed. */
export function testChanges(hunk) {
  const was = testsIn(before(hunk), hunk.P);
  const now = testsIn(after(hunk), hunk.P);
  const count = (ts) => ts.reduce((m, t) => m.set(t.name, (m.get(t.name) ?? 0) + 1), new Map());
  const only = (ts, others) => {
    const left = count(others);
    return ts.filter((t) => {
      if (t.name === undefined) return t.sign !== " ";
      const n = left.get(t.name) ?? 0;
      if (n) left.set(t.name, n - 1);
      return !n;
    });
  };
  return { removed: only(was, now), added: only(now, was) };
}

// The test a line belongs to: a test opened just below it (a decorator, @Disabled) or the one it sits in. Undefined at file level.
const TEST_NAME = /\b(?:def|func|fn|function)\s+(\w+)|\b(?:it|test|It|Specify|Entry|specify|scenario)(?:\.\w+)*\s*\(\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)/;
export function testNameNear(view, i, P) {
  const nameOf = (k) => {
    const m = TEST_NAME.exec(view[k].text);
    return m ? m.slice(1).find((x) => x !== undefined) : strings(view[k + 1]?.text ?? "")[0];
  };
  if (i < 0) return undefined;
  if (P.test.test(view[i].text)) return nameOf(i);
  // A decorator or annotation (@pytest.mark.skip, #[ignore]) belongs to the test right below it, at its own indent; a line inside
  // a test body sits deeper than the next test's opener and belongs to the test above.
  for (let k = i + 1; k < Math.min(view.length, i + 5); k++) if (P.test.test(view[k].text) && indentOf(view[k].text) >= indentOf(view[i].text)) return nameOf(k);
  for (let k = i - 1; k >= Math.max(0, i - 60); k--) if (P.test.test(view[k].text) && indentOf(view[k].text) < indentOf(view[i].text)) return nameOf(k);
  return undefined;
}
