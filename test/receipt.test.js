import { test } from "node:test";
import assert from "node:assert/strict";
import { receipt, afterDoneNote, overrideNote } from "../src/lib/receipt.js";
import { applyWarnMode } from "../src/lib/warnmode.js";

const text = (doc) => JSON.stringify(doc);

test("a receipt lists each merged PR, its checks and the honesty result", () => {
  const doc = receipt({
    done: true, warnings: [], repo: "acme/shop",
    prs: [{ number: 12, url: "https://github.com/acme/shop/pull/12", merged: true, files: 4, ai: null, sha: "1e281e9f0c2b7d4a", checks: [{ name: "test", status: "completed", conclusion: "success", url: "https://github.com/acme/shop/actions/runs/42/job/7" }] }],
  }, new Date("2026-11-11T17:00:00Z"));
  assert.equal(doc.type, "doc");
  const t = text(doc);
  assert.match(t, /Proof of Done audit receipt/);
  assert.match(t, /PR #12/);
  assert.match(t, /https:\/\/github.com\/acme\/shop\/pull\/12/);
  assert.match(t, /test: passed/);
  assert.match(t, /No test was weakened, skipped or deleted/);
  assert.match(t, /11 Nov 2026/);
  assert.match(t, /commit 1e281e9/);
  assert.match(t, /actions\/runs\/42/);
  assert.match(t, /rules v\d/);
});

test("a no-code receipt says why no PR was needed", () => {
  const t = text(receipt({ done: true, skipped: true, message: "Skipped: this work item is labelled no-code, so it needs no pull request.", prs: [], warnings: [] }, new Date("2026-11-11T17:00:00Z")));
  assert.match(t, /labelled no-code/);
  assert.match(t, /\(no code\)/);
  assert.doesNotMatch(t, /✅/);
});

test("AI-written PRs and heads-up warnings are on the receipt", () => {
  const t = text(receipt({ done: true, warnings: [{ text: "PR #3: src/a.js:9 drops an error without handling it." }], prs: [{ number: 3, url: "u", merged: true, files: 2, ai: "Claude", checks: [] }] }, new Date()));
  assert.match(t, /commits credit Claude/);
  assert.match(t, /drops an error/);
});

test("when the check fails right after the move to Done, the work item says so instead of staying silent", () => {
  const t = text(afterDoneNote({ done: false, message: "Not done yet:\n• PR #4: is not merged yet." }, new Date("2026-11-12T06:00:00Z")));
  assert.match(t, /moved to Done on 12 Nov 2026/);
  assert.match(t, /no receipt/i);
  assert.match(t, /PR #4: is not merged yet/);
});

test("an overridden work item's receipt names who overrode it and why", () => {
  const t = text(receipt({ done: true, overridden: { accountId: "u1", reason: "Rounding change approved by finance" }, prs: [{ number: 2, url: "https://x/2", sha: "aaa1111", files: 1, checks: [] }], warnings: [] }, new Date("2026-11-12T06:00:00Z")));
  assert.match(t, /override/i);
  assert.match(t, /Rounding change approved by finance/);
  assert.match(t, /"type":"mention","attrs":\{"id":"u1"\}/);
  assert.doesNotMatch(t, /No test was weakened/);
});

test("an override is posted on the work item with who, why and the commits it covers", () => {
  const t = text(overrideNote({ accountId: "u1", reason: "Rounding change approved by finance", shas: ["aaa1111bbb"] }, { message: "Not done yet:\n• PR #2: weakened" }));
  assert.match(t, /"type":"mention","attrs":\{"id":"u1"\}/);
  assert.match(t, /Rounding change approved by finance/);
  assert.match(t, /aaa1111/);
  assert.match(t, /PR #2: weakened/);
});

test("an override note leaves out the fix-and-retry line, since the admin let the work through", () => {
  const t = text(overrideNote({ accountId: "u1", reason: "Rounding change approved by finance", shas: ["aaa1111bbb"] }, { message: "Not done yet:\n• PR #2: weakened\nFix these, then try again." }));
  assert.match(t, /PR #2: weakened/);
  assert.doesNotMatch(t, /try again/);
});

test("a warn-mode receipt says Done was allowed and lists what would have blocked it", () => {
  const t = text(receipt({ done: true, warned: true, message: "Warn only: Proof of Done would block this.\nNot done yet:\n• PR #2: test/cart.test.js:19 loosens a check", prs: [{ number: 2, url: "https://x/2", sha: "aaa1111", files: 2, checks: [] }], warnings: [] }, new Date("2026-11-12T06:00:00Z")));
  assert.match(t, /warn only/i);
  assert.match(t, /test\/cart\.test\.js:19 loosens a check/);
  assert.doesNotMatch(t, /No test was weakened/);
  assert.doesNotMatch(t, /✅/);
});

test("a warn-only receipt with no pull request keeps the reason and has no empty list, which Jira would refuse", () => {
  const doc = receipt({ done: true, warned: true, prs: [], warnings: [], message: "Warn only: Proof of Done would block this, but project PLAT is set to warn only, so Done is allowed.\nNot done yet:\n• No pull request mentions this work item. Put the key in the PR title or branch name." }, new Date("2026-12-19T09:00:00Z"));
  const lists = (n) => (n.type === "bulletList" ? [n] : []).concat(...(n.content ?? []).map(lists));
  assert.ok(lists(doc).every((l) => l.content.length > 0));
  const t = text(doc);
  assert.match(t, /warn-only mode/);
  assert.match(t, /No pull request mentions this work item/);
});

test("a warn-only receipt does not say 'Not done yet' right under 'moved to Done'", () => {
  const v = applyWarnMode({ done: false, prs: [], warnings: [], problems: [{ kind: "no-pr", text: "No pull request mentions PLAT-7." }], message: "Not done yet:\n• No pull request mentions PLAT-7." }, "PLAT-7", ["PLAT"]);
  const t = JSON.stringify(receipt(v));
  assert.doesNotMatch(t, /Not done yet/);
  assert.match(t, /Why it would be blocked:/);
});
