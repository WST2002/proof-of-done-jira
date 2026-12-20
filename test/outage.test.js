import { test } from "node:test";
import assert from "node:assert/strict";
import { readFailure } from "../src/lib/outage.js";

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
