import { test } from "node:test";
import assert from "node:assert/strict";
import { approversOf, bitbucketApprovers, parseReviewProjects, reviewRequiredFor } from "../src/lib/review.js";
import { verdict } from "../src/lib/verdict.js";
import { receipt } from "../src/lib/receipt.js";

// GitHub's list reviews answer, oldest first: a later review by the same person replaces the earlier one.
const reviews = [
  { user: { login: "maya" }, state: "CHANGES_REQUESTED" },
  { user: { login: "maya" }, state: "APPROVED" },
  { user: { login: "ravi" }, state: "APPROVED" },
  { user: { login: "ravi" }, state: "COMMENTED" },
  { user: { login: "sam" }, state: "APPROVED" },
  { user: { login: "sam" }, state: "DISMISSED" },
  { user: { login: "author" }, state: "APPROVED" },
];

test("GitHub approvers are the people whose latest review approves, never the author; a later comment keeps an approval", () => {
  assert.deepEqual(approversOf(reviews, "author"), ["maya", "ravi"]);
  assert.deepEqual(approversOf([], "author"), []);
});

test("Bitbucket approvers are the participants who approved, never the author", () => {
  const pr = { author: { uuid: "{a}" }, participants: [
    { user: { uuid: "{a}", display_name: "Author" }, approved: true },
    { user: { uuid: "{m}", display_name: "Maya Iyer" }, approved: true },
    { user: { uuid: "{r}", display_name: "Ravi" }, approved: false },
  ] };
  assert.deepEqual(bitbucketApprovers(pr), ["Maya Iyer"]);
  assert.deepEqual(bitbucketApprovers({}), []);
});

test("review-required projects are read like the warn-only list and matched by whole project key", () => {
  assert.deepEqual(parseReviewProjects("shop, web"), { projects: ["SHOP", "WEB"], problems: [] });
  assert.match(parseReviewProjects("1X").problems[0], /^Review required: "1X" is not a Jira project key/);
  assert.equal(reviewRequiredFor("SHOP-12", ["SHOP"]), true);
  assert.equal(reviewRequiredFor("SHOPX-1", ["SHOP"]), false);
  assert.equal(reviewRequiredFor("SHOP-1", undefined), false);
});

const testDiff = "diff --git a/test/cart.test.js b/test/cart.test.js\n--- a/test/cart.test.js\n+++ b/test/cart.test.js\n@@ -1,1 +1,1 @@\n-expect(total(c)).toBe(10)\n+expect(total(c)).toBe(9)\n";
const pr = { number: 7, url: "u", merged: true, files: ["src/cart.js", "test/cart.test.js"], diff: testDiff, checks: [{ name: "test", status: "completed", conclusion: "success" }] };

test("when review is required, a pull request that changes tests with no approval blocks Done and says so", () => {
  const v = verdict([{ ...pr, approvedBy: [] }], { reviewRequired: true });
  assert.equal(v.done, false);
  assert.deepEqual(v.problems.map((p) => p.kind), ["no-review"]);
  assert.match(v.problems[0].text, /changes tests \(test\/cart\.test\.js\)/);
  assert.match(v.problems[0].text, /approved/);
});

test("an approval lets it through, and without the setting no approval is needed", () => {
  assert.equal(verdict([{ ...pr, approvedBy: ["maya"] }], { reviewRequired: true }).done, true);
  assert.equal(verdict([{ ...pr, approvedBy: [] }]).done, true);
});

test("approvals that could not be read count as none, so the rule fails closed", () => {
  assert.equal(verdict([pr], { reviewRequired: true }).done, false);
});

test("a pull request that changes no test needs no review, even when the setting is on", () => {
  const docs = { ...pr, files: ["README.md"], diff: "", approvedBy: [] };
  assert.equal(verdict([docs], { reviewRequired: true }).done, true);
});

test("the receipt names who approved each pull request", () => {
  const t = JSON.stringify(receipt({ done: true, warnings: [], prs: [{ number: 7, url: "u", files: 2, checks: [], approvedBy: ["maya", "ravi"] }] }));
  assert.match(t, /approved by maya, ravi/);
  assert.doesNotMatch(JSON.stringify(receipt({ done: true, warnings: [], prs: [{ number: 7, url: "u", files: 2, checks: [] }] })), /approved by/);
});

test("a re-recorded snapshot is a test change, so it needs a review too when the setting is on", () => {
  const snap = { ...pr, files: ["src/__snapshots__/Cart.test.jsx.snap"], diff: "", approvedBy: [] };
  assert.deepEqual(verdict([snap], { reviewRequired: true }).problems.map((p) => p.kind), ["no-review"]);
});
