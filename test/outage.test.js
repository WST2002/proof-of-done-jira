import { test } from "node:test";
import assert from "node:assert/strict";
import { isOutage, readFailure } from "../src/lib/outage.js";

test("a GitHub outage reads as temporary, without the API path", () => {
  const t = readFailure("GitHub", new Error("GitHub 503 for /repos/WST2002/proof-of-done-demo/pulls?state=all: Service Unavailable"));
  assert.match(t, /GitHub is not answering right now \(error 503\)/);
  assert.match(t, /Check again in a minute/);
  assert.doesNotMatch(t, /\/repos\//);
});

test("a network error is an outage too, and a setup error keeps its reason", () => {
  assert.match(readFailure("Bitbucket", new Error("fetch failed")), /Bitbucket is not answering right now\./);
  assert.match(readFailure("GitHub", new Error("GitHub 404 for /repos/a/b: Not Found")), /^Could not check GitHub, so Done is blocked for now: GitHub 404/);
});

test("only a host failure counts as an outage: a 404 or a too-large change is a real block", () => {
  assert.equal(isOutage(new Error("GitHub 502 for /x: Bad Gateway")), true);
  assert.equal(isOutage(new Error("fetch failed")), true);
  assert.equal(isOutage(new Error("GitHub 404 for /repos/a/b: Not Found")), false);
  assert.equal(isOutage(new Error("PR #3 changes 300 or more files")), false);
});
