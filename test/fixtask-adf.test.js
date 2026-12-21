// Jira refuses a description with an empty text node, so a fix task must never contain one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixTask } from "../src/lib/fixtask.js";
import { NOT_FINISHED } from "../src/lib/setup.js";

const emptyText = (node) => (node?.type === "text" && !node.text) || (node?.content ?? []).some(emptyText);

test("a fix task for a newly skipped test (an After line with no Before) has no empty text", () => {
  const v = { problems: [{ kind: "tampering", pr: 3, url: "https://github.com/a/b/pull/3", evidence: [
    { file: "test/cart.test.js", line: 13, says: "turns a test off", after: 'test.skip("free shipping from 100")' },
    { file: "test/cart.test.js", line: 19, says: "replaces an exact assertion with a weaker one", before: "assert.equal(x, 1)", after: "assert.ok(x)", why: "It no longer checks the value." },
    { file: "test/old.test.js", says: "deletes tests", removed: ["a", "b"], more: 2 },
  ] }] };
  const task = fixTask("DEMO-3", v);
  assert.equal(emptyText(task.description ?? task.fields?.description ?? task), false);
});

test("transitions that end work without finishing it are skipped; real Done transitions are not", () => {
  for (const name of ["Decline", "Cancelled", "Rejected", "Won't do", "Duplicate", "Abandon", "Obsolete", "Fail", "Failed"]) assert.ok(NOT_FINISHED.test(name), name);
  for (const name of ["Done", "Resolved", "Closed", "Fixed", "Complete", "Released", "Mark as Done", "Done (rejection handled)", "Done, cancel timer feature", "Wonton shipped"]) {
    assert.ok(!NOT_FINISHED.test(name), name);
  }
});

test("a network failure while checking a new token never blocks saving the settings", async () => {
  const { githubTokenWorks } = await import("../src/lib/github.js");
  const offline = async () => { throw new Error("fetch failed"); };
  assert.equal(await githubTokenWorks({ fetch: offline, token: "ghp_x" }), true);
});
