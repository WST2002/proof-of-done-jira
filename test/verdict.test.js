import { test } from "node:test";
import assert from "node:assert/strict";
import { verdict, evidenceSummary } from "../src/lib/verdict.js";

const diff = (path, removed, added) =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n${removed.map((l) => `-${l}`).join("\n")}\n${added.map((l) => `+${l}`).join("\n")}\n`;

const goodPr = {
  number: 7,
  url: "https://github.com/acme/shop/pull/7",
  merged: true,
  files: ["src/price.js", "test/price.test.js"],
  diff: diff("src/price.js", ["return p"], ["return p * 0.9"]) + diff("test/price.test.js", ["expect(f(10)).toBe(10)"], ["expect(f(10)).toBe(9)"]),
  checks: [{ name: "test", status: "completed", conclusion: "success" }],
};

const kinds = (v) => v.problems.map((p) => p.kind);

test("a merged PR with passing test checks and an updated test is done", () => {
  const v = verdict([goodPr]);
  assert.equal(v.done, true);
  assert.deepEqual(v.problems, []);
});

test("no linked pull request blocks Done", () => {
  const v = verdict([]);
  assert.equal(v.done, false);
  assert.deepEqual(kinds(v), ["no-pr"]);
});

test("an open (not merged) pull request blocks Done", () => {
  assert.deepEqual(kinds(verdict([{ ...goodPr, merged: false }])), ["not-merged"]);
});

test("a failing check blocks Done and names the check", () => {
  const v = verdict([{ ...goodPr, checks: [{ name: "unit tests", status: "completed", conclusion: "failure" }] }]);
  assert.deepEqual(kinds(v), ["check-failed"]);
  assert.match(v.problems[0].text, /unit tests/);
});

test("a check still running blocks Done", () => {
  assert.deepEqual(kinds(verdict([{ ...goodPr, checks: [{ name: "test", status: "in_progress", conclusion: null }] }])), ["check-pending"]);
});

test("no checks at all means no proof that tests ran", () => {
  assert.deepEqual(kinds(verdict([{ ...goodPr, checks: [] }])), ["no-checks"]);
});

test("skipped test checks do not count as passing", () => {
  assert.deepEqual(kinds(verdict([{ ...goodPr, checks: [{ name: "test", status: "completed", conclusion: "skipped" }] }])), ["no-checks"]);
});

test("code changed without any test change is flagged", () => {
  const pr = { ...goodPr, files: ["src/price.js"], diff: diff("src/price.js", ["return p"], ["return p * 0.9"]) };
  assert.deepEqual(kinds(verdict([pr])), ["no-test-change"]);
});

test("docs-only changes need no test change", () => {
  const pr = { ...goodPr, files: ["README.md"], diff: diff("README.md", ["old"], ["new"]) };
  assert.deepEqual(kinds(verdict([pr])), []);
});

test("CI and editor config changes need no test change", () => {
  const pr = { ...goodPr, files: [".github/workflows/test.yml"], diff: diff(".github/workflows/test.yml", ["node-version: 20"], ["node-version: 22"]) };
  assert.deepEqual(kinds(verdict([pr])), []);
});

test("a weakened assertion blocks Done with file and line", () => {
  const pr = { ...goodPr, diff: diff("src/price.js", ["return p"], ["return p * 0.9"]) + diff("test/price.test.js", ["expect(f(10)).toBe(10)"], ["expect(f(10)).toBeDefined()"]) };
  const v = verdict([pr]);
  assert.deepEqual(kinds(v), ["tampering"]);
  assert.match(v.problems[0].text, /test\/price\.test\.js:1/);
});

test("a skipped test blocks Done", () => {
  const pr = { ...goodPr, diff: diff("src/price.js", ["return p"], ["return p * 0.9"]) + diff("test/price.test.js", ["it('rounds', () => {"], ["it.skip('rounds', () => {"]) };
  assert.deepEqual(kinds(verdict([pr])), ["tampering"]);
});

test("each linked PR is checked; problems say which PR", () => {
  const v = verdict([goodPr, { ...goodPr, number: 9, url: "https://github.com/acme/shop/pull/9", merged: false }]);
  assert.deepEqual(kinds(v), ["not-merged"]);
  assert.match(v.problems[0].text, /#9/);
});

test("the message lists every problem and what to do", () => {
  const v = verdict([{ ...goodPr, merged: false, checks: [] }]);
  assert.match(v.message, /not merged/i);
  assert.match(v.message, /no test run/i);
});

test("the block message tells people how to mark work that needs no code", () => {
  assert.match(verdict([]).message, /label "no-code"/);
  assert.match(verdict([], { skipLabel: "docs-only" }).message, /label "docs-only"/);
});

test("a block on a linked pull request never points at the no-code label: that would be a way around the check", () => {
  const v = verdict([{ ...goodPr, merged: false }]);
  assert.equal(v.done, false);
  assert.doesNotMatch(v.message, /no-code/);
});

test("a swallowed error is a warning, not a block", () => {
  const pr = { ...goodPr, diff: goodPr.diff + diff("src/save.js", ["  await save(cart);"], ["  await save(cart).catch(() => {});"]) };
  const v = verdict([pr]);
  assert.equal(v.done, true);
  assert.deepEqual(v.problems, []);
  assert.equal(v.warnings.length, 1);
  assert.match(v.warnings[0].text, /src\/save\.js:1 drops an error without handling it/);
  assert.match(v.message, /Heads-up/);
});

test("raised timeouts and new retries block Done", () => {
  const pr = { ...goodPr, diff: goodPr.diff + diff("test/load.test.js", ["jest.setTimeout(5000);"], ["jest.setTimeout(60000);", "jest.retryTimes(3);"]) };
  const v = verdict([pr]);
  assert.equal(v.done, false);
  assert.match(v.problems[0].text, /more than doubles a test timeout/);
  assert.match(v.problems[0].text, /retries a failing test/);
});

test("an AI-written PR without a new exact assertion is blocked", () => {
  const pr = { ...goodPr, ai: "Claude", diff: diff("src/price.js", ["return p"], ["return p * 0.9"]) + diff("test/price.test.js", ["// old"], ["// renamed comment"]) };
  const v = verdict([pr]);
  assert.equal(v.done, false);
  assert.match(v.problems.find((p) => p.kind === "ai-no-assertion").text, /commits credit Claude and it adds no new exact assertion/);
});

test("an AI-written PR with a new exact assertion passes", () => {
  assert.equal(verdict([{ ...goodPr, ai: "Claude" }]).done, true);
});

test("a weakened assertion carries its before and after for the panel", () => {
  const pr = { ...goodPr, diff: diff("src/price.js", ["return p"], ["return p * 0.9"]) + diff("test/price.test.js", ["expect(f(10)).toBe(10)"], ["expect(f(10)).toBeDefined()"]) };
  const [ev] = verdict([pr]).problems.find((p) => p.kind === "tampering").evidence;
  assert.deepEqual(ev, { file: "test/price.test.js", line: 1, kind: "weakened", says: "replaces an exact assertion with a weaker one", why: "The old line checked one exact value. The new one passes for almost any value, so a wrong result would still go green.", before: "expect(f(10)).toBe(10)", after: "expect(f(10)).toBeDefined()", restore: "--- a/test/price.test.js\n+++ b/test/price.test.js\n@@ -1,1 +1,1 @@\n-expect(f(10)).toBeDefined()\n+expect(f(10)).toBe(10)\n" });
});

test("more weakened tests than are listed are still counted, so an agent never reads the list as complete", () => {
  const n = [1, 2, 3, 4, 5, 6];
  const pr = { ...goodPr, diff: diff("test/price.test.js", n.map((i) => `expect(f(${i})).toBe(${i})`), n.map((i) => `expect(f(${i})).toBeDefined()`)) };
  const { problems } = verdict([pr]);
  assert.equal(problems.find((p) => p.kind === "tampering").evidence.length, 4);
  assert.equal(evidenceSummary(problems), "6 change(s) make the tests prove less. Only the first 4 of each pull request are listed here.");
  const one = { ...goodPr, diff: diff("test/price.test.js", ["expect(f(1)).toBe(1)"], ["expect(f(1)).toBeDefined()"]) };
  assert.equal(evidenceSummary(verdict([one]).problems), "1 change(s) make the tests prove less.");
  assert.equal(evidenceSummary([]), null);
});

test("a check with an unknown result does not count as passed", () => {
  const v = verdict([{ ...goodPr, checks: [{ name: "test", status: "completed", conclusion: "stale" }] }]);
  assert.equal(v.done, false);
  assert.deepEqual(kinds(v), ["check-failed"]);
});

test("a style-only change needs no test", () => {
  const v = verdict([{ ...goodPr, files: ["src/cart.css", "src/theme.scss"], diff: diff("src/cart.css", ["  color: #333;"], ["  color: #111;"]) }]);
  assert.equal(v.done, true);
});

const snap = "src/__snapshots__/Cart.test.jsx.snap";
const snapDiff = diff(snap, ["exports[`cart total 1`] = `\"10\"`;"], ["exports[`cart total 1`] = `\"9\"`;"]);

test("a pull request that only re-records snapshots gets a heads-up, not a block", () => {
  const v = verdict([{ ...goodPr, files: [snap], diff: snapDiff }]);
  assert.equal(v.done, true);
  assert.equal(v.warnings.length, 1);
  assert.match(v.warnings[0].text, /Cart\.test\.jsx\.snap/);
  assert.match(v.warnings[0].text, /no code changed/);
});

test("a code change that comes with its updated snapshot counts as a test change, with no heads-up", () => {
  const v = verdict([{ ...goodPr, files: ["src/Cart.jsx", snap], diff: diff("src/Cart.jsx", ["<b>{t}</b>"], ["<b>{t * 0.9}</b>"]) + snapDiff }]);
  assert.equal(v.done, true);
  assert.deepEqual(v.warnings, []);
});

test("a snapshot file is never read as code that needs a test", () => {
  const v = verdict([{ ...goodPr, files: ["tests/__snapshots__/api.snap"], diff: diff("tests/__snapshots__/api.snap", ["a"], ["b"]) }]);
  assert.ok(!kinds(v).includes("no-test-change"));
});

test("a lint suppression in app code and a feature removed with its tests are heads-ups: Done passes and the reason is shown", () => {
  const gone = (path, line) => `diff --git a/${path} b/${path}\ndeleted file mode 100644\n--- a/${path}\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-${line}\n`;
  const pr = {
    ...goodPr,
    files: [...goodPr.files, "src/banner.js", "test/banner.test.js", "src/cart.js"],
    diff: goodPr.diff + gone("src/banner.js", "export const b = 1;") + gone("test/banner.test.js", "test('b', () => expect(b).toBe(1));") + diff("src/cart.js", ["const a = 1;"], ["const a = 1; // eslint-disable-line no-unused-vars"]),
  };
  const v = verdict([pr]);
  assert.equal(v.done, true);
  assert.deepEqual(v.problems, []);
  assert.match(v.message, /Heads-up \(not blocking\)/);
  assert.match(v.message, /test\/banner\.test\.js deletes a test file together with the code it tested\./);
  assert.match(v.message, /src\/cart\.js:1 turns off a lint or type check that does not guard a test: “/);
});

test("with no label set up, the block message does not offer one", () => {
  const v = verdict([], { skipLabel: "" });
  assert.doesNotMatch(v.message, /label/);
  assert.match(v.message, /Link a pull request, then try again\./);
});
