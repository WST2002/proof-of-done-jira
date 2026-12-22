import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRecord, signRecord, verifiedRecord } from "../src/lib/record.js";

const secret = "test-secret";
const blocked = checkRecord({ done: false, repo: "acme/shop", problems: [{ kind: "tampering", text: "PR #2: test/cart.test.js:19 weakens a check", evidence: [] }] }, new Date("2026-12-22T10:00:00Z"));

test("a record the app saved is trusted, whatever order Jira returns its keys in", () => {
  const saved = signRecord(blocked, secret, "DEMO-2");
  const reordered = Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(saved))).reverse());
  assert.deepEqual(verifiedRecord(reordered, secret, "DEMO-2"), blocked);
});

test("a record changed or written by hand is not trusted", () => {
  const saved = signRecord(blocked, secret, "DEMO-2");
  assert.equal(verifiedRecord({ ...saved, passed: true, blocker: "" }, secret, "DEMO-2"), null);
  assert.equal(verifiedRecord({ passed: true, problems: 0, checkedAt: "2000-01-01T00:00:00.000Z", kinds: [], blocker: "", caught: [], overridden: null, skipped: false, warned: false }, secret, "DEMO-2"), null);
  assert.equal(verifiedRecord({ ...blocked, sig: "zz" }, secret, "DEMO-2"), null);
  assert.equal(verifiedRecord(signRecord(blocked, "other-secret", "DEMO-2"), secret, "DEMO-2"), null);
  assert.equal(verifiedRecord(null, secret, "DEMO-2"), null);
});

test("a signed record copied to another work item is not trusted", () => {
  const ready = checkRecord({ done: true, repo: "acme/shop", problems: [] }, new Date("2026-12-22T10:00:00Z"));
  assert.equal(verifiedRecord(signRecord(ready, secret, "DEMO-1"), secret, "DEMO-2"), null);
});
