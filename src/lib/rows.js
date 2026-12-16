// Cases of a parametrized or table-driven test: pytest.mark.parametrize rows, it.each / test.each rows, JUnit @CsvSource rows,
// Go table entries ({"days", "1d", 24 * time.Hour},) and xUnit [InlineData] rows. A row is everything between its brackets, on one
// line or on ten, so a table reflowed by a formatter has as many cases as before. It belongs to a table when a line it sits under
// (or the test git names after @@, for Go) opens one.
import { after, before, testChanges } from "./tests.js";
import { depthOf, indentOf, inside, isComment, ownerOf, squash, topArgs } from "./text.js";

const ROW_ATTR = /^\s*\[(?:InlineData|TestCase)\s*\(|^\s*pytest\.param\s*\(/;
const ROW_LINE = /^\s*(?:[[({].*[\])}]|(["'`]).*\1)\s*,?\s*(?:\/\/.*|#.*)?$/;
const ROW_OPEN = /^\s*[[({]/;
const TABLE_OPEN = /\bparametrize\s*\(|\.each\s*\(|\.each\s*`|@(?:CsvSource|ValueSource|MethodSource)\b|\[\]struct\b|^\s*\}\s*\{\s*$|\b(?:cases|tests|testCases|tt|table|testTable|examples)\s*:?=|\bparams\s*=\s*[[(]|\bmap\[string\]struct\b/;

// Where the bracket a line opens closes again (exclusive), or -1 when it does not within the hunk.
function rowEnd(view, i) {
  let depth = 0;
  for (let j = i; j < view.length; j++) {
    depth += depthOf(view[j].text);
    if (depth <= 0) return j + 1;
  }
  return -1;
}

function inTable(view, i, hunk, path, kept) {
  let indent = indentOf(view[i].text);
  for (let k = i - 1, up = 0; k >= 0 && up < 3; k--) {
    const o = view[k];
    if (!o.text.trim() || indentOf(o.text) >= indent) continue;
    // The table and what holds it must still be there: a row under a removed table or loop went with it.
    if (kept && o.sign !== " ") return false;
    if (TABLE_OPEN.test(o.text)) return true;
    indent = indentOf(o.text);
    up++;
  }
  return path.endsWith("_test.go") && /^\s*\{/.test(view[i].text) && /\bfunc\s+Test/.test(hunk.header);
}

function rowsIn(view, hunk, path, kept) {
  const rows = [];
  for (let i = 0; i < view.length; i++) {
    const { text } = view[i];
    if (hunk.P.test.test(text) || isComment(path, text)) continue;
    const attr = ROW_ATTR.test(text);
    if (!attr && !ROW_LINE.test(text) && !ROW_OPEN.test(text)) continue;
    // parametrize( and each( take the list of cases as an argument: that bracket holds the rows, it is not one.
    if (/^\s*[[({]\s*$/.test(text) && /\b(?:parametrize|each)\s*\(\s*$/.test(ownerOf(view, i, "").text)) continue;
    const end = rowEnd(view, i);
    if (end < 0 || (!attr && !/[\])}"'`]\s*,?\s*(?:\/\/.*|#.*)?$/.test(view[end - 1].text))) continue;
    if (!attr && !inTable(view, i, hunk, path, kept)) continue;
    const lines = view.slice(i, end);
    rows.push({ lines, text: lines.map((l) => l.text.trim()).join(" "), signs: new Set(lines.map((l) => l.sign)) });
    i = end - 1;
  }
  return rows;
}

// One line that lists the cases (@ValueSource(strings = {"a", "b"}), parametrize("x", [1, 2]), it.each([1, 2])) replaced by one
// that lists only some of them.
const INLINE_TABLE = /@(?:ValueSource|CsvSource)\s*\(|\bparametrize\s*\(|\.each\s*\((?=\s*\[)/;
const listItems = (text) => {
  const m = INLINE_TABLE.exec(text);
  if (!m) return undefined;
  // parametrize(names, cases): the cases come second.
  const list = topArgs(text.slice(m.index + m[0].length))[/parametrize/.test(m[0]) ? 1 : 0] ?? "";
  const at = list.search(/[[{]/);
  const got = at >= 0 && inside(list, at);
  return got ? topArgs(got.body).map(squash).filter(Boolean) : undefined;
};
export function fewerInlineCases(text, removed) {
  const now = listItems(text);
  if (!now) return undefined;
  const key = text.slice(0, INLINE_TABLE.exec(text).index).trim();
  return removed.find((r) => {
    const was = listItems(r.text);
    return was && r.text.slice(0, INLINE_TABLE.exec(r.text).index).trim() === key && now.length < was.length && now.every((x) => was.includes(x));
  });
}

/** Rows a hunk takes out of tables that stay (`gone`, their text), rows it puts into them (`added`, a count), and the number of rows
 *  in tables the hunk adds (`fresh`): tests merged into one table test are still there as its rows. */
export function tableRows(path, hunk) {
  // The rows of a test that was taken out went with it: it is counted as a test.
  const own = new Set(testChanges(hunk).removed.flatMap((t) => t.lines));
  const was = rowsIn(before(hunk), hunk, path, true).filter((r) => !own.has(r.lines[0]));
  const now = rowsIn(after(hunk), hunk, path, false);
  const left = now.map((r) => squash(r.text).replace(/,$/, ""));
  const gone = [];
  for (const r of was) {
    const at = left.indexOf(squash(r.text).replace(/,$/, ""));
    if (at >= 0) left.splice(at, 1);
    else gone.push(r.text);
  }
  const added = now.length - (was.length - gone.length);
  const view = after(hunk);
  const inline = view.reduce((n, l, i) => {
    if (l.sign !== "+" || !INLINE_TABLE.test(l.text)) return n;
    const end = rowEnd(view, i);
    return n + (end > 0 ? listItems(view.slice(i, end).map((x) => x.text.trim()).join(" "))?.length ?? 0 : 0);
  }, 0);
  const fresh = Math.max(inline, rowsIn(view, hunk, path, false).filter((r) => r.signs.has("+")).length);
  return { gone, added, fresh };
}
