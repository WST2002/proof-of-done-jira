import { createHmac, timingSafeEqual } from "node:crypto";
// What each check leaves on the work item (issue property "proof-of-done"). The Done condition reads `passed`;
// the project dashboard reads the rest, so a team lead sees every block, catch and override in one place.
const MAX_CAUGHT = 4;
const short = (s, n = 160) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s ?? "");

/** The record saved for a check result `v` (from evaluate()). */
export function checkRecord(v, at = new Date()) {
  const problems = v.problems ?? [];
  const caught = problems
    .filter((p) => p.kind === "tampering")
    .flatMap((p) => (p.evidence ?? []).map((e) => ({ pr: p.pr, url: p.url, file: e.file, line: e.line ?? null, says: e.says })))
    .slice(0, MAX_CAUGHT);
  return {
    passed: Boolean(v.done),
    problems: problems.length,
    checkedAt: at.toISOString(),
    // A check that could not read the repository (rate limit, not found, too large) is a real block: it gets a kind
    // of its own, so the dashboard does not take it for a work item saved before the project was set up.
    kinds: problems.length ? [...new Set(problems.map((p) => p.kind))] : !v.done && v.repo ? ["read-failed"] : [],
    blocker: v.done && !v.warned ? "" : short(problems[0]?.text || (v.warned ? v.reason ?? v.message?.split("\n")[1] : v.message?.split("\n")[0]), 260),
    caught,
    overridden: v.overridden ? { accountId: v.overridden.accountId, reason: short(v.overridden.reason, 200), at: v.overridden.at } : null,
    skipped: Boolean(v.skipped),
    warned: Boolean(v.warned),
  };
}

// The record is saved on the work item, where anyone who can edit it could also write it. The app signs what it saves,
// and the dashboard trusts only a record whose signature matches, so a hand-written "passed" is never shown as ready.
const canonical = (x) => (Array.isArray(x) ? `[${x.map(canonical).join(",")}]` : x && typeof x === "object" ? `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canonical(x[k])}`).join(",")}}` : JSON.stringify(x ?? null));
// The work item key is signed too, so a record cannot be copied from one work item to another.
const signature = (record, secret, key) => createHmac("sha256", secret).update(`${key}\n${canonical(record)}`).digest("hex");

/** `record` with its signature, for saving on work item `key`. */
export function signRecord(record, secret, key) {
  return { ...record, sig: signature(record, secret, key) };
}

/** The saved record without its signature, or null when it was not written by the app (or was changed since). */
export function verifiedRecord(saved, secret, key) {
  if (!saved || typeof saved !== "object" || typeof saved.sig !== "string") return null;
  const { sig, ...record } = saved;
  const want = Buffer.from(signature(record, secret, key), "hex");
  const got = Buffer.from(sig, "hex");
  return got.length === want.length && timingSafeEqual(got, want) ? record : null;
}
