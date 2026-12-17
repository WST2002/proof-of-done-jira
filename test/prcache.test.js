// Real GitHub, no mocks: the cache is a plain in-memory store with the same get/set as Forge storage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { githubTest } from "./github-limit.js";
import { linkedPullRequests } from "../src/lib/github.js";
import { cacheKey } from "../src/lib/prcache.js";

const store = () => {
  const m = new Map();
  return { m, get: async (k) => m.get(k), set: async (k, v) => void m.set(k, structuredClone(v)) };
};
const counting = () => {
  const urls = [];
  return { urls, fetch: (url, init) => (urls.push(String(url)), fetch(url, init)) };
};
test("cache keys use only characters Forge storage allows, and change with the commit", () => {
  const k = cacheKey("github", "acme/shop", 7, "abc123");
  assert.match(k, /^[A-Za-z0-9:._#-]+$/);
  assert.notEqual(k, cacheKey("github", "acme/shop", 7, "def456"));
  assert.notEqual(k, cacheKey("bitbucket", "acme/shop", 7, "abc123"));
});

githubTest("a second check of a finished pull request reads its files, diff and commits from the cache, CI fresh, and the result is the same", async () => {
  const cache = store();
  const token = process.env.GITHUB_TOKEN;
  const first = counting();
  const a = await linkedPullRequests({ fetch: first.fetch, token, repo: "WST2002/claude-code-skills", key: "0.4.2", cache });
  assert.ok(a.some((p) => p.number === 18));
  assert.ok(cache.m.size >= 1, "nothing was cached");
  const second = counting();
  const b = await linkedPullRequests({ fetch: second.fetch, token, repo: "WST2002/claude-code-skills", key: "0.4.2", cache });
  assert.deepEqual(b, a);
  assert.ok(second.urls.length < first.urls.length, `${second.urls.length} calls, was ${first.urls.length}`);
  assert.ok(!second.urls.some((u) => /\/pulls\/18\/(files|commits)/.test(u)), second.urls.join("\n"));
  // CI can be re-run on the same commit after merge, so its result is read fresh every time, never from the cache.
  assert.ok(second.urls.some((u) => /\/check-runs/.test(u)), "CI was not read fresh");
  // Approvals are always read fresh, so an approval given after merge counts at once.
  assert.ok(second.urls.some((u) => /\/pulls\/18\/reviews/.test(u)));
});

githubTest("without a cache nothing changes", async () => {
  const prs = await linkedPullRequests({ fetch, token: process.env.GITHUB_TOKEN, repo: "WST2002/claude-code-skills", key: "0.4.2" });
  assert.ok(prs.some((p) => p.number === 18));
});

test("a CI result that changed after the pull request was kept is seen at once", async () => {
  const { cachedDetails } = await import("../src/lib/prcache.js");
  const cache = store();
  const key = cacheKey("github", "acme/shop", 7, "abc");
  let ci = [{ name: "test", status: "completed", conclusion: "success" }];
  const load = async () => ({ files: ["a.js"], diff: "d", ai: null });
  const first = await cachedDetails(cache, key, true, load, async () => ci);
  assert.equal(first.checks[0].conclusion, "success");
  ci = [{ name: "test", status: "completed", conclusion: "failure" }];
  const again = await cachedDetails(cache, key, true, async () => assert.fail("files and diff should come from the cache"), async () => ci);
  assert.equal(again.checks[0].conclusion, "failure");
});

test("an open pull request is never kept, so every read of it is fresh", async () => {
  const { cachedDetails } = await import("../src/lib/prcache.js");
  const cache = store();
  await cachedDetails(cache, cacheKey("github", "acme/shop", 8, "abc"), false, async () => ({ files: [], diff: "", ai: null }), async () => []);
  assert.equal(cache.m.size, 0);
});
