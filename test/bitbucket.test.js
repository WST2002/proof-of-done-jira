// Real Bitbucket Cloud, no mocks: the public demo repo wst2002rk/shop-demo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkedBitbucketPullRequests } from "../src/lib/bitbucket.js";
import { verdict } from "../src/lib/verdict.js";

const repo = "wst2002rk/shop-demo";

// Without a token Bitbucket allows few requests an hour per IP; skip with the reason instead of failing on a busy machine.
async function orSkip(t, run) {
  try {
    return await run();
  } catch (e) {
    if (/rate limit/.test(e.message)) return t.skip("Bitbucket rate limit reached on this machine");
    throw e;
  }
}

test("reads a Bitbucket PR's files and diff by the key in its title", (t) => orSkip(t, async () => {
  const [pr, ...rest] = await linkedBitbucketPullRequests({ fetch, repo, key: "SHOP-1" });
  assert.equal(rest.length, 0);
  assert.equal(pr.number, 1);
  for (const f of ["src/price.js", "test/price.test.js"]) assert.ok(pr.files.includes(f), `${f} missing from ${pr.files}`);
  assert.match(pr.diff, /^diff --git a\/src\/price\.js/m);
}));

test("a loosened assertion in a Bitbucket PR is caught", (t) => orSkip(t, async () => {
  const prs = await linkedBitbucketPullRequests({ fetch, repo, key: "SHOP-2" });
  const v = verdict(prs);
  assert.equal(v.done, false);
  const tamper = v.problems.find((p) => p.kind === "tampering");
  assert.ok(tamper, JSON.stringify(v.problems));
  assert.match(tamper.text, /test\/price\.test\.js:\d+ replaces an exact assertion with a weaker one/);
}));

test("a key with no Bitbucket PR finds nothing", (t) => orSkip(t, async () => {
  assert.deepEqual(await linkedBitbucketPullRequests({ fetch, repo, key: "SHOP-99" }), []);
}));

test("only the head commit's builds count, each at its latest state (a rerun that passed is green, an old failure is gone)", async () => {
  const { latestStatuses } = await import("../src/lib/bitbucket.js");
  const s = [
    { key: "build", state: "FAILED", commit: { hash: "aaa111" }, updated_on: "2026-12-01T00:00:00Z" },
    { key: "build", state: "FAILED", commit: { hash: "bbb222" }, updated_on: "2026-12-02T00:00:00Z" },
    { key: "build", state: "SUCCESSFUL", commit: { hash: "bbb222" }, updated_on: "2026-12-02T01:00:00Z" },
    { key: "lint", state: "SUCCESSFUL", commit: { hash: "bbb222" }, updated_on: "2026-12-02T00:30:00Z" },
  ];
  assert.deepEqual(latestStatuses(s, "bbb222ffff").map((x) => `${x.key}=${x.state}`), ["build=SUCCESSFUL", "lint=SUCCESSFUL"]);
  // Statuses that name no commit are all kept, at their latest state.
  assert.deepEqual(latestStatuses([{ key: "ci", state: "FAILED", updated_on: "1" }, { key: "ci", state: "SUCCESSFUL", updated_on: "2" }], "x").map((x) => x.state), ["SUCCESSFUL"]);
  // A green build of an older commit says nothing about a head that has not been built yet; the commit may be named by link only.
  assert.deepEqual(latestStatuses([{ key: "build", state: "SUCCESSFUL", commit: { hash: "0a0a111" } }], "beef222"), []);
  assert.deepEqual(latestStatuses([{ key: "build", state: "SUCCESSFUL", links: { commit: { href: "https://api.bitbucket.org/2.0/repositories/w/r/commit/0a0a111" } } }], "beef222"), []);
});
