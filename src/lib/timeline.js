// Test Integrity Timeline: what each commit in a pull request did to the tests, and where CI turned green.
import { findTampering, isHeadsUp } from "./tamper.js";

const SAYS = {
  "deleted-file": "deleted a test file",
  "removed-tests": "removed tests",
  "removed-assertions": "took out exact checks",
  suppressed: "hid an error or warning",
  skipped: "skipped or focused tests",
  "always-passes": "added an assertion that can never fail",
  guarded: "put an existing check under a new if",
  weakened: "weakened an exact assertion",
  threshold: "lowered a coverage threshold",
  timeout: "raised a test timeout",
  retry: "added retries to a failing test",
  "ci-cannot-fail": "made the CI test run unable to fail",
  excluded: "stopped the runner from running named tests",
  "threshold-removed": "removed a coverage threshold",
  "commented-out": "commented out an existing check",
  "early-return": "returned from a test before its checks",
  tolerance: "widened a check's tolerance",
  "expected-failure": "marked an existing test as expected to fail",
  "ci-test-off": "stopped CI from running the tests",
  "cases-removed": "took cases out of a table test",
  "subject-mocked": "mocked the code the test checks",
  "fewer-runs": "cut how many times a test runs",
};

/** commits: [{ sha, message, date, diff, ci: "passed" | "failed" | "running" | "none" }] oldest first. */
export function buildTimeline(commits) {
  let tampered = false;
  let greenAfterTampering = null;
  let wasRed = false;
  const entries = commits.map((c) => {
    const findings = findTampering(c.diff ?? "")
      .filter((f) => !isHeadsUp(f))
      .map(({ file, line, kind, text, before }) => ({ file, line, kind, says: SAYS[kind], after: text, before }));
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
