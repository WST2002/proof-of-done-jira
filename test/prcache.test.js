// Real GitHub, no mocks: the cache is a plain in-memory store with the same get/set as Forge storage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkedPullRequests } from "../src/lib/github.js";
import { cacheKey, cacheable } from "../src/lib/prcache.js";

const store = () => {
  const m = new Map();
  return { m, get: async (k) => m.get(k), set: async (k, v) => void m.set(k, structuredClone(v)) };
};
const counting = () => {
  const urls = [];
  return { urls, fetch: (url, init) => (urls.push(String(url)), fetch(url, init)) };
};
const passed = [{ name: "test", status: "completed", conclusion: "success" }];

test("only a merged pull request whose CI finished and passed is kept", () => {
  assert.equal(cacheable({ merged: true, checks: passed }), true);
  assert.equal(cacheable({ merged: true, checks: [...passed, { name: "lint", status: "completed", conclusion: "skipped" }] }), true);
  assert.equal(cacheable({ merged: false, checks: passed }), false);
  assert.equal(cacheable({ merged: true, checks: [] }), false);
  assert.equal(cacheable({ merged: true, checks: [{ name: "test", status: "completed", conclusion: "failure" }] }), false);
  assert.equal(cacheable({ merged: true, checks: [{ name: "test", status: "in_progress", conclusion: null }] }), false);
});

test("cache keys use only characters Forge storage allows, and change with the commit", () => {
  const k = cacheKey("github", "acme/shop", 7, "abc123");
  assert.match(k, /^[A-Za-z0-9:._#-]+$/);
  assert.notEqual(k, cacheKey("github", "acme/shop", 7, "def456"));
  assert.notEqual(k, cacheKey("bitbucket", "acme/shop", 7, "abc123"));
});

test("a second check of a finished pull request reads its files, diff, CI and commits from the cache, and the result is the same", async () => {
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
  assert.ok(!second.urls.some((u) => /\/pulls\/18\/(files|commits)|\/check-runs/.test(u)), second.urls.join("\n"));
  // Approvals are always read fresh, so an approval given after merge counts at once.
  assert.ok(second.urls.some((u) => /\/pulls\/18\/reviews/.test(u)));
});

test("without a cache nothing changes", async () => {
  const prs = await linkedPullRequests({ fetch, token: process.env.GITHUB_TOKEN, repo: "WST2002/claude-code-skills", key: "0.4.2" });
  assert.ok(prs.some((p) => p.number === 18));
});
