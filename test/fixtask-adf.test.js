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

test("a repository line with an empty side says what is missing, quoting the line", async () => {
  const { parseRepos } = await import("../src/lib/config.js");
  const { problems } = parseRepos("DEMO=\n=WST2002/proof-of-done-demo");
  assert.match(problems[0], /^Line 1: "DEMO=" needs a repository after the =, like DEMO=owner\/name\.$/);
  assert.match(problems[1], /^Line 2: "=WST2002\/proof-of-done-demo" needs a Jira project key before the =, like SHOP=WST2002\/proof-of-done-demo\.$/);
});

test("a repository written as a web address without https, or with www and a trailing slash, is understood", async () => {
  const { parseRepos } = await import("../src/lib/config.js");
  const { config, problems } = parseRepos("PLAT=github.com/WST2002/proof-of-done-demo/\nSHOP=https://www.bitbucket.org/acme/shop.git");
  assert.deepEqual(problems, []);
  assert.equal(config.projects.PLAT, "WST2002/proof-of-done-demo");
  assert.equal(config.projects.SHOP, "bitbucket:acme/shop");
});

test("the note under a fix task says where it shows on the work item", async () => {
  const { fixTaskNote } = await import("../src/lib/fixtask.js");
  assert.match(fixTaskNote({ subtask: true }), /Reload the page to see it under Subtasks\.$/);
  assert.match(fixTaskNote({ subtask: false }), /Reload the page to see it under Linked work items\.$/);
  assert.equal(fixTaskNote({ existing: true, subtask: true }), "It is listed under Subtasks, with the evidence and the steps to close it.");
  assert.equal(fixTaskNote({ existing: true, subtask: false }), "It is listed under Linked work items, with the evidence and the steps to close it.");
  // A task saved by an older version does not say how it was made: no guess, no "reload".
  assert.doesNotMatch(fixTaskNote({ existing: true }), /Reload|Subtasks/);
});
