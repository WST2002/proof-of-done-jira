import { test } from "node:test";
import assert from "node:assert/strict";
import { afterDone } from "../src/lib/trigger.js";

test("a passing check leaves an audit receipt", () => {
  assert.equal(afterDone({ done: true, repo: "acme/shop" }), "receipt");
});

test("a project Proof of Done is not set up for gets no comment when its work moves to Done", () => {
  assert.equal(afterDone({ done: false, repo: "", message: "Proof of Done is not set up for this project yet" }), null);
});

test("a checked project whose work no longer passes gets the warning note", () => {
  assert.equal(afterDone({ done: false, repo: "acme/shop" }), "note");
});

test("a move to Done gets a receipt only when the Done check ran for it (projects with the check off get nothing)", async () => {
  const { checkRanForMove } = await import("../src/lib/trigger.js");
  const now = Date.parse("2026-12-21T12:00:00Z");
  assert.equal(checkRanForMove({ checkedAt: "2026-12-21T11:59:55Z" }, now), true);
  assert.equal(checkRanForMove({ checkedAt: "2026-12-21T10:00:00Z" }, now), false);
  assert.equal(checkRanForMove(null, now), false);
  assert.equal(checkRanForMove({}, now), false);
});
