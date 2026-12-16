// A test that no longer looks at what the code returns: the line that called the code now holds a fixed value, and the
// check right after it compares that value with itself.
//   - const total = calculateTotal(cart);
//   + const total = 90;
//     expect(total).toBe(90);
import { callArgs, escape, indentOf, isComment, squash, topArgs, withoutStrings } from "./text.js";

const ASSIGN = /^\s*(?:(?:const|let|var|final|val|auto|mut|[A-Za-z_][\w.]*(?:<[^=]*>)?(?:\[\])?)\s+)*([A-Za-z_$][\w$]*)\s*(?::\s*[\w<>[\]., |]+?\s*)?(?::=|=(?![=>]))\s*(.+?)\s*;?\s*$/;
const SCALAR = /^(?:[-+]?\d[\d_]*(?:\.\d+)?[fFdDlL]?|(["'`])(?:\\.|(?!\1)[^\\$])*\1|true|false|True|False|null|None|nil)$/;
const CALLS = /[\w$\])]\s*\(/;
const EQUAL_MATCHER = /^\s*\.(?:toBe|toEqual|toStrictEqual|isEqualTo|(?:to|should)\.(?:equal|eql|be\.equal|deep\.equal))\(/;
const EQUAL_CALL = /\b(?:assert(?:\.\w*[eE]qual)|(?:self\.)?assertEquals?|assertSame|assert_eq!|(?:assert|require)\.(?:Equal|EqualValues)|Assert\.(?:Equal|AreEqual|Same))\(/;

const same = (a, b) => {
  const norm = (s) => squash(s).replace(/^["'`](.*)["'`]$/, '"$1"').replace(/^(True|False)$/, (w) => w.toLowerCase()).replace(/^([-+]?[\d_]+(?:\.\d+)?)[fFdDlL]?$/, (_, n) => String(Number(n.replace(/_/g, ""))));
  return norm(a) === norm(b);
};

/** The two sides of an equality check, or undefined. */
export function compared(text) {
  for (const subject of [/\bexpect\(/, /\bassertThat\(/]) {
    const a = callArgs(text, subject);
    const b = a && callArgs(a.after, EQUAL_MATCHER);
    if (b && a.args.length === 1) return [a.args[0], b.args[0]];
  }
  const call = callArgs(text, EQUAL_CALL);
  if (call) {
    const args = call.args[0] === "t" ? call.args.slice(1) : call.args;
    return args.length >= 2 ? args.slice(0, 2) : undefined;
  }
  const py = /^\s*assert\s+(.+?)\s*$/.exec(text);
  const go = /^\s*if\s+(.+?)\s*!=\s*(.+?)\s*\{\s*$/.exec(text);
  if (go) return [go[1], go[2]];
  const sides = py && topArgs(py[1])[0].split(/\s+(?:==|is)\s+/);
  return sides?.length === 2 ? sides : undefined;
}

// What `name` or `name.field` holds, when the fixed value is a scalar or a one-line object.
function held(value, name, side) {
  if (side === name) return SCALAR.test(value) ? value : undefined;
  const field = new RegExp(`^${escape(name)}(?:\\.(\\w+)|\\[["'](\\w+)["']\\])$`).exec(side);
  if (!field || !/^\{.*\}$/.test(value)) return undefined;
  const entry = topArgs(value.slice(1, -1).trim()).map((e) => /^["']?(\w+)["']?\s*:\s*(.+)$/.exec(e)).find((e) => e?.[1] === (field[1] ?? field[2]));
  return entry && SCALAR.test(entry[2]) ? entry[2] : undefined;
}

// Where an object written over several added lines ends.
function valueEnd(lines, at) {
  if (!/=\s*\{\s*$/.test(lines[at].text)) return at;
  const indent = indentOf(lines[at].text);
  for (let i = at + 1; i < lines.length && lines[i].sign === "+"; i++) if (indentOf(lines[i].text) <= indent) return /^\s*\}/.test(lines[i].text) ? i : at;
  return at;
}
const wholeValue = (lines, at) => lines.slice(at, valueEnd(lines, at) + 1).map((l, i) => (i ? l.text.trim() : l.text)).join(" ").replace(/,\s*\}/, " }");

/** The removed line that asked the code for the value, when this added line fakes it. */
export function fakedResult(path, hunk, line, text) {
  if (!hunk.removed.length || !/=/.test(text) || !ASSIGN.test(text)) return undefined;
  const at = hunk.lines.findIndex((l) => l.sign === "+" && l.line === line);
  const fixed = at >= 0 && ASSIGN.exec(wholeValue(hunk.lines, at));
  if (!fixed || !(SCALAR.test(fixed[2]) || /^\{.+\}$/.test(fixed[2]))) return undefined;
  const [, name, value] = fixed;
  const word = new RegExp(`(?<![\\w$.])${escape(name)}(?![\\w$])`);
  // The first later line of the same block that uses the name must be the check itself: a value that is passed on is test input.
  const indent = indentOf(hunk.lines[at].text);
  let check;
  for (const l of hunk.lines.slice(valueEnd(hunk.lines, at) + 1)) {
    if (l.sign === "-" || !l.text.trim() || isComment(path, l.text)) continue;
    if (indentOf(l.text) < indent) return undefined;
    if (!word.test(withoutStrings(l.text))) continue;
    check = l;
    break;
  }
  const sides = check && compared(check.text);
  if (!sides) return undefined;
  const [left, right] = sides;
  const expected = held(value, name, left) !== undefined ? right : left;
  const holds = held(value, name, expected === right ? left : right);
  if (holds === undefined || !SCALAR.test(expected.trim()) || !same(holds, expected)) return undefined;
  const gone = hunk.lines.filter((l) => l.sign === "-");
  const asked = (l) => {
    const was = ASSIGN.exec(l.text);
    return was && CALLS.test(withoutStrings(was[2])) ? was[1] : undefined;
  };
  return gone.find((l) => asked(l) === name)
    ?? gone.find((l) => asked(l) && gone.some((c) => compared(c.text)?.some((s) => new RegExp(`^${escape(asked(l))}\\b`).test(s)) && compared(c.text).some((s) => same(s, expected))))
    ?? gone.find((l) => { const c = compared(l.text); return c?.some((s) => CALLS.test(withoutStrings(s))) && c.some((s) => same(s, expected)); });
}
