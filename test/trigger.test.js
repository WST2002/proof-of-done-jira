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

// Same rules as Forge storage for this call: FAIL_IF_EXISTS refuses a live key; the TTL is kept with the value.
const storage = () => {
  const m = new Map();
  return {
    m,
    get: async (k) => m.get(k)?.value,
    set: async (k, value, opts) => {
      if (opts?.keyPolicy === "FAIL_IF_EXISTS" && m.has(k)) throw Object.assign(new Error("Key already exists"), { code: "KEY_ALREADY_EXISTS" });
      m.set(k, { value, ttl: opts?.ttl });
    },
  };
};

test("two events for the same move to Done: only the first may comment", async () => {
  const { claimMove } = await import("../src/lib/trigger.js");
  const store = storage();
  const [a, b] = await Promise.all([claimMove(store, "DEMO-3"), claimMove(store, "DEMO-3")]);
  assert.deepEqual([a, b].sort(), [false, true]);
  assert.deepEqual(store.m.get("move:DEMO-3").ttl, { value: 60, unit: "SECONDS" });
  assert.equal(await claimMove(store, "DEMO-4"), true, "another work item is not held back");
});

test("a storage failure is not mistaken for a second event", async () => {
  const { claimMove } = await import("../src/lib/trigger.js");
  const broken = { get: async () => undefined, set: async () => { throw new Error("storage down"); } };
  await assert.rejects(claimMove(broken, "DEMO-1"), /storage down/);
});
