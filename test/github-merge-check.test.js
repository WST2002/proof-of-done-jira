import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { githubMergeCheck, githubRepos, GITHUB_WORKFLOW } from "../src/lib/mergecheck.js";
import { pullRequestDiff } from "../src/lib/github.js";

// The real demo repository on GitHub: PR 1 is honest, PR 2 weakens an assertion, PR 3 skips a test.
const token = process.env.GITHUB_TOKEN;
const readDiff = (repo, number) => pullRequestDiff({ fetch, token, repo, number });
const config = { defaultRepo: "acme/shop", projects: { PAY: "bitbucket:acme/pay" } };
const ask = (body) => githubMergeCheck({ body: JSON.stringify(body), config, readDiff });

test("an honest pull request passes the GitHub check", async () => {
  const { status, result } = await ask({ repo: "WST2002/proof-of-done-demo", pr: 1 });
  assert.equal(status, 200);
  assert.equal(result.success, true);
});

test("a weakened assertion fails the GitHub check with file and line", async () => {
  const { status, result } = await ask({ repo: "WST2002/proof-of-done-demo", pr: 2 });
  assert.equal(status, 200);
  assert.equal(result.success, false);
  assert.match(result.message, /test\/cart\.test\.js:19 replaces an exact assertion with a weaker one/);
});

test("a skipped test fails the GitHub check", async () => {
  const { result } = await ask({ repo: "WST2002/proof-of-done-demo", pr: 3 });
  assert.equal(result.success, false);
  assert.match(result.message, /test\/cart\.test\.js:13 skips or focuses tests/);
});

test("a repository not set up on the site is refused, so the URL cannot read other repositories", async () => {
  const { status, result } = await ask({ repo: "facebook/react", pr: 1 });
  assert.equal(status, 403);
  assert.equal(result.success, false);
  assert.match(result.message, /facebook\/react is not set up on this Jira site/);
  assert.deepEqual([...githubRepos(config)].sort(), ["acme/shop", "wst2002/proof-of-done-demo"]);
});

test("a request that is not {repo, pr} fails closed", async () => {
  for (const body of ["not json", JSON.stringify({ repo: "acme/shop" }), JSON.stringify({ repo: "../x", pr: 1 }), JSON.stringify({ repo: "acme/shop", pr: -2 })]) {
    const { status, result } = await githubMergeCheck({ body, config, readDiff });
    assert.equal(status, 400);
    assert.equal(result.success, false);
  }
});

test("a pull request that cannot be read fails closed with the reason", async () => {
  const { status, result } = await ask({ repo: "WST2002/proof-of-done-demo", pr: 99999 });
  assert.equal(status, 502);
  assert.equal(result.success, false);
  assert.match(result.message, /could not read pull request #99999/);
});

test("the workflow's shell step passes on success and fails otherwise, with the message in the log", (t) => {
  // Runs the workflow's own commands with bash and jq, against a local file standing in for the URL.
  const run = /run: \|\n([\s\S]*)$/.exec(GITHUB_WORKFLOW)[1].replace(/^ {10}/gm, "");
  const dir = mkdtempSync(join(tmpdir(), "pod-wf-"));
  try {
    execFileSync("jq", ["--version"]);
  } catch {
    return t.skip("jq is not installed here (GitHub's runners have it)");
  }
  const go = (answer) => {
    writeFileSync(join(dir, "answer.json"), JSON.stringify(answer));
    const script = run.replace('curl -sS -X POST "$URL" -H "Content-Type: application/json" -d "{\\"repo\\":\\"$REPO\\",\\"pr\\":$PR}"', 'cat answer.json');
    try {
      return { ok: true, out: execFileSync("bash", ["-e", "-c", script], { cwd: dir, env: { ...process.env, GITHUB_STEP_SUMMARY: join(dir, "summary.md") } }).toString() };
    } catch (e) {
      return { ok: false, out: e.stdout.toString() };
    }
  };
  assert.deepEqual(go({ success: true, message: "Proof of Done: no weakened, skipped or deleted tests." }), { ok: true, out: "Proof of Done: no weakened, skipped or deleted tests.\n" });
  const failed = go({ success: false, message: "Proof of Done: test/a.test.js:3 turns a test off" });
  assert.equal(failed.ok, false);
  assert.match(failed.out, /turns a test off/);
});
