// Test Integrity Timeline: what each commit in a pull request did to the tests, and where CI turned green.
import { findTampering, isHeadsUp } from "./tamper.js";
import { did } from "./words.js";

/** commits: [{ sha, message, date, diff, ci: "passed" | "failed" | "running" | "none" }] oldest first. */
export function buildTimeline(commits) {
  let tampered = false;
  let greenAfterTampering = null;
  let wasRed = false;
  const entries = commits.map((c) => {
    const findings = findTampering(c.diff ?? "")
      .filter((f) => !isHeadsUp(f))
      .map((f) => ({ file: f.file, line: f.line, kind: f.kind, says: did(f), after: f.text, before: f.before }));
    if (findings.length) tampered = true;
    const entry = { sha: c.sha, short: c.sha.slice(0, 7), title: (c.message ?? "").split("\n")[0], date: c.date, ci: c.ci ?? "none", findings };
    if (tampered && !greenAfterTampering && entry.ci === "passed") {
      greenAfterTampering = entry.short;
      entry.note = wasRed ? "CI turned green here, after the tests were changed to pass." : "CI passed here, with the tests changed to pass.";
    }
    if (entry.ci === "failed") wasRed = true;
    return entry;
  });
  return { entries, greenAfterTampering };
}
