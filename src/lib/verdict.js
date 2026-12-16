// Decides whether a Jira work item may move to Done, from the pull requests linked to it.
// A PR counts only when it is merged, its checks ran and passed, code changes come with test changes,
// and no test was weakened, skipped or deleted to get there.
import { findTampering, isTestFile, DESCRIBE, isHeadsUp } from "./tamper.js";
import { addsExactAssertion } from "./ai.js";

const NON_CODE = /\.(md|mdx|txt|rst|png|jpe?g|gif|svg|lock|css|scss|sass|less)$|(^|\/)(docs?|\.github|\.vscode)\/|(^|\/)\.(editorconfig|gitignore|gitattributes)$|(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|LICENSE)$/i;
// Recorded expected output (Jest/Vitest .snap files): part of the tests, not code that needs a test.
const SNAPSHOT = /\.snap$|(^|\/)__snapshots__\//;
const isTestSide = (f) => isTestFile(f) || SNAPSHOT.test(f);
const RUNNING = new Set(["queued", "in_progress", "pending", "waiting", "requested"]);
const MAX_FINDINGS = 4;

// Why each change is suspicious, in words a reviewer who skips the diff still understands.
const WHY = {
  "deleted-file": "Every test in this file stopped running, so nothing checks that code any more.",
  "removed-tests": "Fewer tests run than before, and no new ones replace them.",
  "removed-assertions": "The tests still run, but the lines that checked the result are gone, so they pass whatever the code does.",
  suppressed: "The error is still there; it is only hidden from the tools that would report it.",
  skipped: "The test no longer runs (or only a few tests run), so a failure cannot turn CI red.",
  "always-passes": "This line passes whatever the code does, so it proves nothing.",
  guarded: "The check is still in the file, but now it only runs when the new condition is true, so a wrong result can go green.",
  weakened: "The old line checked one exact value. The new one passes for almost any value, so a wrong result would still go green.",
  threshold: "Less of the code has to be tested before CI goes green.",
  timeout: "A slow or hanging test now gets far more time before it fails.",
  retry: "A test that fails now and then is run again until it passes once.",
  swallowed: "The error is caught and ignored, so the caller never learns something went wrong.",
  "ci-cannot-fail": "The tests still run, but a failure no longer turns CI red, so a green check proves nothing.",
  excluded: "Those tests are still in the repository, but the runner no longer picks them up, so they cannot fail.",
  "threshold-removed": "CI no longer checks how much of the code the tests reach, so untested code can go green.",
  "commented-out": "The check is still in the file, but as a comment it never runs, so a wrong result can go green.",
  "early-return": "The checks are still in the test, but it stops before it reaches them, so it passes whatever the code does.",
  tolerance: "The check now accepts results far from the right value, so a wrong result can still go green.",
  "expected-failure": "The test now passes while the code is broken, and fails only once someone fixes it.",
  "ci-test-off": "The tests are still in the repository, but CI no longer runs them, so a green check says nothing about them.",
  "cases-removed": "The test still runs, but on fewer inputs, so the cases that were taken out can break without CI noticing.",
  "subject-mocked": "The code under test is replaced by a mock that returns the expected value, so the test passes whatever the real code does.",
  "fewer-runs": "The test still passes, but it now tries so few inputs that a failing case is unlikely to come up.",
};

function prProblems(pr, warnings, { reviewRequired = false } = {}) {
  const name = `PR #${pr.number}`;
  const out = [];
  const add = (kind, text) => out.push({ kind, pr: pr.number, url: pr.url, text: `${name}: ${text}` });
  const warn = (text) => warnings.push({ kind: "warning", pr: pr.number, url: pr.url, text: `${name}: ${text}` });

  if (!pr.merged) add("not-merged", "is not merged yet.");

  const ran = pr.checks.filter((c) => c.conclusion !== "skipped" && c.conclusion !== "neutral");
  const running = ran.filter((c) => RUNNING.has(c.status));
  // Only "success" counts as passed: an unknown or new conclusion must never turn into a green light.
  const failed = ran.filter((c) => !RUNNING.has(c.status) && c.conclusion !== "success");
  if (failed.length) add("check-failed", `check ${failed.map((c) => `"${c.name}"`).join(", ")} failed.`);
  else if (running.length) add("check-pending", `check ${running.map((c) => `"${c.name}"`).join(", ")} is still running.`);
  else if (!ran.length) add("no-checks", "no test run is attached (no CI check ran).");

  const code = pr.files.filter((f) => !NON_CODE.test(f) && !isTestSide(f));
  if (code.length && !pr.files.some(isTestSide)) add("no-test-change", `changes code (${code.slice(0, 3).join(", ")}) but no test.`);
  // Work whose commits credit an AI agent must prove itself with at least one new exact assertion, not just touched test files.
  if (pr.ai && code.length && !addsExactAssertion(pr.diff ?? "")) add("ai-no-assertion", `its commits credit ${pr.ai} and it adds no new exact assertion to a test.`);

  // Approvals that could not be read count as none, so this rule fails closed. A re-recorded snapshot is a test change too.
  const tests = pr.files.filter(isTestSide);
  if (reviewRequired && tests.length && !(pr.approvedBy ?? []).length)
    add("no-review", `changes tests (${tests.slice(0, 3).join(", ")}) and nobody but its author has approved it. This project needs a review when tests change.`);

  // Snapshots re-recorded while no code changed: the expected output moved, and nothing in the code says why.
  const snaps = pr.files.filter((f) => SNAPSHOT.test(f));
  if (snaps.length && !code.length) warn(`${snaps.slice(0, 3).join(", ")} re-records the expected output but no code changed, so check the new snapshot is right.`);

  const all = findTampering(pr.diff ?? "");
  for (const f of all.filter(isHeadsUp)) warn(`${f.file}${f.line ? `:${f.line}` : ""} ${DESCRIBE[f.kind]}${f.text ? ` (${f.text})` : ""}.`);
  const findings = all.filter((x) => !isHeadsUp(x));
  if (findings.length) {
    const listed = findings.slice(0, MAX_FINDINGS).map((f) => `${f.file}${f.line ? `:${f.line}` : ""} ${DESCRIBE[f.kind]}${f.text && f.kind !== "removed-tests" && f.kind !== "removed-assertions" ? ` (${f.text})` : ""}`);
    if (findings.length > MAX_FINDINGS) listed.push(`and ${findings.length - MAX_FINDINGS} more`);
    add("tampering", `changes that can make checks pass without fixing anything: ${listed.join("; ")}.`);
    // The panel shows each change as before → after: the moment a reviewer sees why green is not proof.
    // Nearby changes share one restore patch: it is shown with the first of them, and the others point to it.
    const shown = new Set();
    out.at(-1).evidence = findings.slice(0, MAX_FINDINGS).map(({ file, line, kind, text, before, restore }) => {
      const again = restore && shown.has(restore);
      if (restore) shown.add(restore);
      return { file, line, kind, says: DESCRIBE[kind], why: WHY[kind], after: text, before, ...(again ? { restoredAbove: true } : { restore }) };
    });
  }
  return out;
}

/** prs: [{ number, url, merged, files: [path], diff, checks: [{ name, status, conclusion }] }] */
export function verdict(prs, { skipLabel = "no-code", reviewRequired = false } = {}) {
  const warnings = [];
  const problems = prs.length
    ? prs.flatMap((pr) => prProblems(pr, warnings, { reviewRequired }))
    : [{ kind: "no-pr", text: "No pull request mentions this work item. Put the key in the PR title or branch name." }];
  const heads = warnings.length ? ["Heads-up (not blocking):", ...warnings.map((w) => `• ${w.text}`)] : [];
  const message = problems.length
    ? ["Not done yet:", ...problems.map((p) => `• ${p.text}`), ...heads, `Fix these. If this work needs no code, add the label "${skipLabel}".`].join("\n")
    : ["Done: every linked PR is merged, its checks passed and its tests were kept honest.", ...heads].join("\n");
  return { done: problems.length === 0, problems, warnings, message };
}
