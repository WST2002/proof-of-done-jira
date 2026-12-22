import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWarnProjects, formatWarnProjects, applyWarnMode } from "../src/lib/warnmode.js";

test("warn-only projects are read from a comma or space separated list, in capitals", () => {
  assert.deepEqual(parseWarnProjects("shop, WEB  pay\n"), { projects: ["SHOP", "WEB", "PAY"], problems: [] });
  assert.deepEqual(parseWarnProjects(""), { projects: [], problems: [] });
  assert.deepEqual(parseWarnProjects(undefined), { projects: [], problems: [] });
});

test("a warn-only entry that is not a project key is reported", () => {
  const { problems } = parseWarnProjects("SHOP, 1X, shop-12");
  assert.equal(problems.length, 2);
  assert.match(problems[0], /"1X" is not a Jira project key/);
});

test("the saved list is shown back as one line", () => {
  assert.equal(formatWarnProjects(["SHOP", "WEB"]), "SHOP, WEB");
  assert.equal(formatWarnProjects(undefined), "");
});

const blocked = { done: false, repo: "acme/shop", prs: [{ number: 7 }], problems: [{ kind: "tampering", text: "PR #7: test/cart.test.js:19 loosens a check" }], message: "PR #7: test/cart.test.js:19 loosens a check" };

test("in a warn-only project a failed check lets the work item through and says it would have blocked", () => {
  const v = applyWarnMode(blocked, "SHOP-12", ["SHOP"]);
  assert.equal(v.done, true);
  assert.equal(v.warned, true);
  assert.deepEqual(v.problems, blocked.problems);
  assert.match(v.message, /^Warn only: Proof of Done would block this/);
  assert.match(v.message, /test\/cart\.test\.js:19/);
});

test("other projects still block, and a passing check is left as it is", () => {
  assert.equal(applyWarnMode(blocked, "PAY-3", ["SHOP"]), blocked);
  assert.equal(applyWarnMode(blocked, "SHOP-12", []), blocked);
  const passed = { ...blocked, done: true, problems: [] };
  assert.equal(applyWarnMode(passed, "SHOP-12", ["SHOP"]), passed);
});

test("a project key only matches whole keys, so SHOPX is not in warn mode because of SHOP", () => {
  assert.equal(applyWarnMode(blocked, "SHOPX-1", ["SHOP"]).done, false);
});

test("a warn-only result never asks to 'try again': the work item is already let through", () => {
  const fix = applyWarnMode({ done: false, prs: [{ number: 2 }], problems: [{ kind: "tampering" }], message: "Not done yet:\n• PR #2: weakened\nFix these, then try again." }, "PLAT-2", ["PLAT"]);
  assert.doesNotMatch(fix.message, /try again/);
  assert.match(fix.reason, /Fix these so the next check passes\.$/);
  const link = applyWarnMode({ done: false, prs: [], problems: [{ kind: "no-pr" }], message: "Not done yet:\n• No pull request mentions PLAT-3.\nLink a pull request, then try again." }, "PLAT-3", ["PLAT"]);
  assert.match(link.reason, /Link a pull request so the next check can read it\.$/);
});
