// Tests moved in a pull request, to another file or another place in the same file: found by name across the whole pull request.
// The old and the new body are put into one hunk, line by line, so a check weakened on the way is found like any other edit.
import { after, before, testChanges, testsIn } from "./tests.js";
import { squash } from "./text.js";

const TOO_LONG = 4e6;

// Two bodies as one list of unchanged, removed and added lines (longest common run, ignoring indent).
function mergeLines(old, now) {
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
    else if (i < old.length && (j >= now.length || lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) lines.push({ sign: "-", text: old[i++] });
    else lines.push({ sign: "+", line: now[j].line, text: now[j++].text });
  }
  return lines;
}

/** Sets a hunk's lines and the three lists read from them. */
export function setLines(hunk, lines) {
  hunk.lines = lines;
  hunk.added = lines.filter((l) => l.sign === "+").map(({ line, text, quoted }) => ({ line, text, ...(quoted ? { quoted } : {}) }));
  hunk.removed = lines.filter((l) => l.sign === "-" && !l.quoted).map(({ text }) => ({ text }));
  hunk.context = lines.filter((l) => l.sign === " ").map(({ text }) => ({ text }));
  return hunk;
}

const testsOf = (file, side) => file.hunks.flatMap((h) => testsIn(side(h), h.P));

// A test file moved and edited: when one new file takes all its tests, the whole files are compared, helpers included.
function wholeFiles(files, isTest) {
  const merged = new Set();
  for (const gone of files.filter((f) => f.deleted && isTest(f))) {
    const names = new Set(testsOf(gone, before).map((t) => t.name));
    if (!names.size || names.has(undefined)) continue;
    const into = files.filter((f) => f.created && isTest(f) && testsOf(f, after).some((t) => names.has(t.name)));
    if (into.length !== 1) continue;
    const has = new Set(testsOf(into[0], after).map((t) => t.name));
    if ([...names].some((n) => !has.has(n))) continue;
    const old = gone.hunks.flatMap((h) => h.removed).map((r) => r.text);
    const now = into[0].hunks.flatMap((h) => h.added);
    if (old.length * now.length > TOO_LONG) continue;
    into[0].hunks = [setLines({ P: into[0].hunks[0].P, header: "" }, mergeLines(old, now))];
    into[0].created = false;
    merged.add(gone);
  }
  return files.filter((f) => !merged.has(f));
}

// Common names (renders, works) sit in many files: the same name is the same test only when the bodies share lines too.
const SPECIFIC = 12;
const alike = (a, b) => {
  const lines = (t) => new Set(t.lines.map((l) => squash(l.text)).filter((x) => x.length > 3));
  const [x, y] = [lines(a), lines(b)];
  return [...x].filter((l) => y.has(l)).length >= 0.3 * Math.min(x.size, y.size);
};

/** Files with every moved test settled. `isTest(file, hunk)` says whether a file, or one hunk of it, holds tests. */
export function settleMoves(all, isTest) {
  const files = wholeFiles(all, isTest);
  const gone = [];
  const fresh = new Map();
  const hadTests = new Set();
  for (const file of files)
    for (const hunk of file.hunks.filter((h) => isTest(file, h))) {
      const { removed, added } = testChanges(hunk);
      if (file.deleted && removed.length) hadTests.add(file);
      for (const test of removed) if (test.name) gone.push({ file, hunk, test });
      for (const test of added) if (test.name) fresh.set(test.name, [...(fresh.get(test.name) ?? []), { file, hunk, test }]);
    }
  for (const g of gone) {
    const options = (fresh.get(g.test.name) ?? []).filter((a) => !a.used && a.hunk !== g.hunk && (g.test.name.length >= SPECIFIC || alike(g.test, a.test)));
    const to = options.find((a) => a.file === g.file) ?? options.find((a) => alike(g.test, a.test)) ?? options[0];
    if (!to) continue;
    to.used = true;
    const old = new Set(g.test.lines.filter((l) => l.sign === "-"));
    const now = new Set(to.test.lines.filter((l) => l.sign === "+"));
    const first = to.hunk.lines.findIndex((l) => now.has(l));
    // Rewritten in another language (Java to Kotlin), the lines cannot be compared: the test is still there under its name.
    const merged = to.hunk.P === g.hunk.P && old.size * now.size <= TOO_LONG ? mergeLines([...old].map((l) => l.text), [...now]) : [...now].map((l) => ({ ...l, sign: " " }));
    setLines(to.hunk, [...to.hunk.lines.slice(0, first), ...merged, ...to.hunk.lines.slice(first).filter((l) => !now.has(l))]);
    setLines(g.hunk, g.hunk.lines.filter((l) => !old.has(l)));
  }
  // A deleted file whose tests all live on elsewhere was moved or split up, not deleted.
  return files.filter((f) => !hadTests.has(f) || testsOf(f, before).length > 0);
}
