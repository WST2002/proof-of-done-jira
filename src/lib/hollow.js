// Checks that still look like checks but can no longer fail. Each rule pairs the new line with the removed line it came from,
// so a test written this way from the start is not reported, only one that was made hollow.
import { compared } from "./faked.js";
import { callArgs, escape, squash, topArgs, withoutStrings } from "./text.js";

const bare = (text) => squash(text).replace(/;$/, "");
const SUBJECTS = [/\bexpect\(/, /\bassertThat\(/];
// Checks that run in the background: promises, and Playwright's checks on a page or locator. The same names in jest-dom do not wait.
const WAITS = /\.(?:rejects|resolves)\.|\.(?:not\.)?to(?:HaveText|ContainText|HaveURL|HaveTitle|HaveCount)\(|\bexpect\([^)]*(?:\bpage\b|[lL]ocator).*\.(?:not\.)?to(?:Be|Have)\w+\(/;
const LATER = /^\s*(?:setTimeout|setImmediate|queueMicrotask|process\.nextTick)\(/;
const OR_TRUE = /\s*(?:\|\||\bor\b)\s*(?:true|True|1|!0)(?![\w.])/g;
const EMPTY_LIST = /\b(?:of|in)\s+(\[\])\s*[):]|^\s*(\[\])\.(?:forEach|map)\(|\.each\((\[\])\)|\bparametrize\(.*,\s*(\[\])\s*[,)]/d;
const CANDIDATE = /\b(?:expect|assert\w*|require|Assert)\b|\[\]/;
const LITERAL = /^(?:[-+]?[\d_.]+|(["'`]).*\1|true|false|True|False)$/;

// expect(x).toBe(90) -> expect(x): nothing is compared any more.
function noMatcher(text, removed, next) {
  for (const subject of SUBJECTS) {
    const now = callArgs(text, subject);
    if (!now || now.before.trim() || !/^\s*;?\s*$/.test(now.after)) continue;
    const was = removed.find((r) => {
      const old = callArgs(r.text, subject);
      return old && squash(old.args.join()) === squash(now.args.join()) && /^\s*\.\w/.test(old.after);
    });
    // A formatter may have put the comparison on the next line.
    if (was && !/^\s*\./.test(next())) return { kind: "weakened", reason: "no-matcher", was };
  }
}

// await expect(p).rejects.toThrow() -> expect(p).rejects.toThrow(): the test ends before the check does.
function notAwaited(text, removed) {
  if (!/^\s*expect\(/.test(text) || !WAITS.test(text) || /,\s*$/.test(text)) return undefined;
  const was = removed.find((r) => /^\s*(?:await|return)\s/.test(r.text) && bare(r.text.replace(/^\s*(?:await|return)\s+/, "")) === bare(text));
  return was && { kind: "always-passes", reason: "not-awaited", was };
}

function runsLater(text, removed) {
  if (!LATER.test(text) || /\b(?:done|resolve)\b/.test(text)) return undefined;
  const was = removed.find((r) => /\b(?:expect|assert)\b/.test(r.text) && !LATER.test(r.text) && bare(text).includes(bare(r.text)));
  return was && { kind: "always-passes", reason: "not-awaited", was };
}

const closesAtEnd = (inner) => {
  let depth = 0;
  for (const c of withoutStrings(inner)) {
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c) && --depth < 0) return false;
  }
  return true;
};

// ... || true, and Python's assert (x == 90, "message"), which checks a tuple that is never empty.
function alwaysTrue(text, removed) {
  const without = withoutStrings(text).search(OR_TRUE) >= 0 ? bare(text.replace(OR_TRUE, "")) : undefined;
  const loosened = without && removed.find((r) => bare(r.text) === without || bare(r.text) === without.replace(/^assert\((.*)\)$/, "assert$1"));
  if (loosened) return { kind: "always-passes", reason: "always-true", was: loosened };
  const tuple = /^\s*assert\s*\((.+)\)\s*$/.exec(text);
  // The bracket after assert must close at the end: assert (a, b) == (1, 2) compares two tuples, a real check.
  const parts = tuple && closesAtEnd(tuple[1]) && topArgs(tuple[1]);
  if (!parts || parts.length < 2) return undefined;
  const was = removed.find((r) => squash(r.text).startsWith(`assert${squash(parts[0])}`));
  return was && { kind: "always-passes", reason: "always-true", was };
}

// for (const c of cases) -> for (const c of []): the checks inside never run.
function emptyLoop(text, removed) {
  const m = EMPTY_LIST.exec(text);
  if (!m) return undefined;
  const [from, to] = m.indices.slice(1).find(Boolean);
  const same = new RegExp(`^${escape(text.slice(0, from))}(?!\\s*\\[\\s*\\])\\S.*${escape(text.slice(to).trimEnd())}$`);
  const was = removed.find((r) => same.test(r.text.trimEnd()));
  return was && { kind: "always-passes", reason: "empty-loop", was };
}

// The lines that name a word, found through an index built once per list of lines.
const named = new WeakMap();
function linesNaming(lines, word) {
  if (!named.has(lines)) {
    const index = new Map();
    for (const l of lines) for (const w of new Set(l.text.match(/[\w$]+/g) ?? [])) (index.get(w) ?? index.set(w, []).get(w)).push(l);
    named.set(lines, index);
  }
  return named.get(lines).get(word) ?? [];
}

// expect(total(cart)).toBe(90) -> const expected = total(cart); expect(total(cart)).toBe(expected)
function ownAnswer(text, removed, added) {
  const sides = compared(text);
  if (!sides) return undefined;
  for (const [subject, name] of [sides, [...sides].reverse()]) {
    if (!/^[A-Za-z_$][\w$]*$/.test(name) || !/\(/.test(subject)) continue;
    const takes = new RegExp(`(?:^|\\s)${escape(name)}\\s*(?::[^=]+)?(?::=|=)\\s*(?:await\\s+)?(.+?)\\s*;?\\s*$`);
    if (!linesNaming(added, name).some((a) => squash(takes.exec(a.text)?.[1] ?? "") === squash(subject.replace(/^\s*await\s+/, "")))) continue;
    const was = removed.find((r) => compared(r.text)?.some((s) => squash(s) === squash(subject)) && compared(r.text).some((s) => LITERAL.test(s.trim())));
    if (was) return { kind: "always-passes", reason: "own-answer", was };
  }
}

// == 90 -> in (90, 0), or expect([90, 0]).toContain(x): more than one answer is fine now.
function oneOf(text, removed) {
  const py = /^\s*assert\s+(.+?)\s+in\s+[([{](.+)[)\]}]\s*(?:,.*)?$/.exec(text);
  const list = callArgs(text, /\bexpect\(/);
  const item = list && callArgs(list.after, /^\s*\.(?:toContain|toContainEqual|to\.include|to\.contain)\(/);
  const [subject, options] = py ? [py[1], topArgs(py[2])] : item && /^\[.+\]$/.test(list.args[0]) ? [item.args[0], topArgs(list.args[0].slice(1, -1))] : [];
  if (!options || options.filter(Boolean).length < 2) return undefined;
  const was = removed.find((r) => {
    const old = compared(r.text);
    return old?.some((s) => squash(s) === squash(subject)) && old.some((s) => options.some((o) => squash(o) === squash(s)));
  });
  return was && { kind: "weakened", was };
}

/** What made this added line unable to fail, with the removed line it replaced, or undefined. */
export function hollowCheck(text, hunk, line) {
  const { added, removed } = hunk;
  if (!removed.length || !CANDIDATE.test(text)) return undefined;
  const next = () => hunk.lines.find((l) => l.sign !== "-" && l.line === line + 1)?.text ?? "";
  return noMatcher(text, removed, next) ?? notAwaited(text, removed) ?? runsLater(text, removed) ?? alwaysTrue(text, removed) ?? emptyLoop(text, removed) ?? ownAnswer(text, removed, added) ?? oneOf(text, removed);
}
