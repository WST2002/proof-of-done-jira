import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRecord, signRecord, verifiedRecord } from "../src/lib/record.js";

const secret = "test-secret";
const blocked = checkRecord({ done: false, repo: "acme/shop", problems: [{ kind: "tampering", text: "PR #2: test/cart.test.js:19 weakens a check", evidence: [] }] }, new Date("2026-12-22T10:00:00Z"));

test("a record the app saved is trusted, whatever order Jira returns its keys in", () => {
  const saved = signRecord(blocked, secret);
  const reordered = Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(saved))).reverse());
  assert.deepEqual(verifiedRecord(reordered, secret), blocked);
});

test("a record changed or written by hand is not trusted", () => {
  const saved = signRecord(blocked, secret);
  assert.equal(verifiedRecord({ ...saved, passed: true, blocker: "" }, secret), null);
  assert.equal(verifiedRecord({ passed: true, problems: 0, checkedAt: "2000-01-01T00:00:00.000Z", kinds: [], blocker: "", caught: [], overridden: null, skipped: false, warned: false }, secret), null);
  assert.equal(verifiedRecord({ ...blocked, sig: "zz" }, secret), null);
  assert.equal(verifiedRecord(signRecord(blocked, "other-secret"), secret), null);
  assert.equal(verifiedRecord(null, secret), null);
});
