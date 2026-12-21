import { test } from "node:test";
import assert from "node:assert/strict";
import { flagText } from "../src/lib/flag.js";
import { verdict } from "../src/lib/verdict.js";

const tamper = { kind: "tampering", text: "PR #2: changes that can make checks pass without fixing anything: test/cart.test.js:19 replaces an exact assertion with a weaker one (assert.ok(roundPrice(10.456));)." };

test("the refused-move flag names the first reason and fits Jira's small flag", () => {
  const t = flagText({ done: false, skipLabel: "no-code", problems: [tamper], message: "Not done yet:\n• long\nFix these, then try again." });
  assert.match(t, /^Not done yet: PR #2: test\/cart\.test\.js:19 replaces an exact assertion/);
  assert.match(t, /open the work item, Proof of Done under Apps/);
  assert.doesNotMatch(t, /Fix these/);
  assert.doesNotMatch(t, /…|without fixing anything/, "the real DEMO-2 reason is shown whole, without the long lead-in");
  assert.match(t, /assert\.ok\(roundPrice\(10\.456\)\);\)/);
  assert.ok(t.length <= 240, `${t.length} characters`);
});

test("more reasons are counted, not listed", () => {
  const t = flagText({ done: false, problems: [tamper, { kind: "ci", text: "PR #3: CI failed." }, { kind: "ci", text: "PR #4: CI failed." }], message: "" });
  assert.match(t, /\(\+2 more\)/);
  assert.doesNotMatch(t, /PR #3/);
});

test("no pull request keeps the no-code hint, the way out for work without code", () => {
  const t = flagText({ done: false, skipLabel: "no-code", problems: [{ kind: "no-pr", text: "No pull request mentions this work item. Put the key in the PR title or branch name." }], message: "" });
  assert.match(t, /No pull request mentions this work item/);
  assert.match(t, /Add the label "no-code"/);
  assert.ok(t.length <= 240, `${t.length} characters`);
});

test("a very long reason is shortened, and a check that could not run keeps its own message", () => {
  const long = flagText({ done: false, problems: [{ kind: "tampering", text: "PR #9: " + "x".repeat(400) }], message: "" });
  assert.ok(long.length <= 240, `${long.length} characters`);
  assert.equal(flagText({ done: false, problems: [], message: "Could not check github.com, so Done is blocked for now: timeout" }), "Could not check github.com, so Done is blocked for now: timeout");
});

test("a skipped test is quoted as the call, without the open callback", () => {
  const path = "test/cart.test.js";
  const diff = `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n-test("free shipping from 100", () => {\n+test.skip("free shipping from 100", () => {\n`;
  const v = verdict([{ number: 3, url: "u", merged: true, files: [path], diff, checks: [{ name: "test", status: "completed", conclusion: "success" }] }]);
  const t = flagText(v);
  assert.match(t, /test\.skip\("free shipping from 100"\)/);
  assert.doesNotMatch(t, /=>|\{/);
});

test("with the key, the flag names the work item, since a board flag does not say which card it is about", () => {
  const t = flagText({ done: false, problems: [{ kind: "tampering", text: "PR #3: test/cart.test.js:13 turns a test off." }], message: "" }, "DEMO-3");
  assert.match(t, /^DEMO-3 is not done yet: PR #3/);
  assert.match(t, /Details: open DEMO-3, Proof of Done under Apps\.$/);
});
