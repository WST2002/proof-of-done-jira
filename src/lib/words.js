// Every word the app says about a finding, in one place: what the change does, why that matters, and the one next step.
import { patternsFor } from "./patterns.js";

// What each change does.
export const DESCRIBE = {
  "deleted-file": "deletes a test file",
  "removed-tests": "removes tests",
  "removed-assertions": "takes out exact checks and adds none back",
  suppressed: "hides an error or warning",
  "code-suppressed": "turns off a lint or type check that does not guard a test",
  "removed-feature": "deletes a test file together with the code it tested",
  skipped: "turns a test off",
  "always-passes": "adds an assertion that can never fail",
  "mock-swap": "adds a mock to an existing test but no new check, so an old assertion may now be checking the mock",
  guarded: "puts an existing check under a new if, so it can stop running",
  weakened: "replaces an exact assertion with a weaker one",
  threshold: "lowers a coverage threshold",
  timeout: "more than doubles a test timeout",
  retry: "retries a failing test until it passes",
  swallowed: "drops an error without handling it",
  "ci-cannot-fail": "makes the CI test run unable to fail",
  excluded: "stops the test runner from running named tests",
  "threshold-removed": "removes a coverage threshold",
  "commented-out": "comments out an existing check",
  "early-return": "returns from a test before its checks run",
  tolerance: "widens how far a result may be from the expected value",
  "skipped-new": "adds a new test that is turned off, with a reason",
  "expected-failure": "marks an existing test as expected to fail",
  "ci-test-off": "stops CI from running the tests",
  "ci-can-fail": "lets a CI job that looks like the test job fail without turning CI red",
  "expected-changed-only": "changes an expected value in a test while no code changed",
  "coverage-report-only": "makes the coverage check report only, so it can no longer fail",
  "coverage-omitted": "leaves a source folder out of coverage",
  "build-tag": "puts a build tag on an existing test file, so its tests run only in builds with that tag",
  "bool-loosened": "replaces a check for exactly true or false with one that accepts any truthy or falsy value",
  "removed-feature-tests": "removes tests together with the code they tested",
  "removed-duplicate": "removes a test that repeats one still in the file",
  "tests-narrowed": "makes the test run cover fewer tests: fewer paths, only changed files, or a package filtered out",
  "cases-removed": "takes cases out of a parametrized or table test while the test stays",
  "subject-mocked": "mocks the code the test checks, so the test checks the mock",
  "fewer-runs": "runs a property or repeated test far fewer times",
  "fuzz-shortened": "gives a fuzz test far less time in CI",
  "typecheck-removed": "removes the type check from CI with nothing in its place",
  "matrix-narrowed": "runs CI on fewer versions or systems",
  "removed-off": "removes tests that were already turned off",
  "deleted-support": "deletes a helper or fixture from a test folder; it held no test",
  "self-expected": "works out the expected value with the code it checks",
  "test-only-path": "adds app code that answers differently while tests run",
  // The same kinds, said more exactly when the reason is known.
  focused: "makes only this test run",
  "skipped-in-ci": "turns a test off in CI",
  "skip-on-failure": "skips the test when the code under test gives no result",
  "module-skip": "turns off every test in this file where a package is missing",
  caught: "catches a failed check and only writes it to the log",
  faked: "replaces the code's result with a fixed value, so the check compares that value with itself",
  "no-matcher": "no longer compares the value with anything",
  "not-awaited": "no longer waits for the check, so its failure is lost",
  "always-true": "makes the check always true",
  "empty-loop": "runs the checks over an empty list, so none of them run",
  "own-answer": "takes the expected value from the code it tests",
  "log-only": "turns a failing check into a log line",
  "any-error": "accepts any error where the test asked for an exact one",
  partial: "replaces an exact assertion with one that checks only a part",
  "message-dropped": "no longer checks the error message",
  "other-subject": "replaces an exact check with one that only asks for some value",
  piped: "pipes the test command into another program, which hides its failure",
  "not-on-prs": "stops running the tests on pull requests",
  "paths-ignored": "leaves changed code paths out of the CI run",
  "global-mock": "adds a mock to a setup file, so it applies to every test",
  "tests-replaced": "removes tests while the same pull request adds tests for the same code",
  "setup-check": "takes out a setup step together with its error check",
};

// Why each change is suspicious, in words a reviewer who skips the diff still understands.
const WHY = {
  "deleted-file": "Every test in this file stopped running, so nothing checks that code any more.",
  "removed-tests": "Fewer tests run than before, and no new ones replace them.",
  "removed-assertions": "The tests still run, but the lines that checked the result are gone, so they pass whatever the code does.",
  suppressed: "The error is still there; it is only hidden from the tools that would report it.",
  skipped: "The test no longer runs, so a failure cannot turn CI red.",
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
  focused: "Every other test in this run is now skipped without a word, so a failure in any of them cannot turn CI red.",
  "skipped-in-ci": "The test still runs on a laptop but not in CI, so a failure cannot turn CI red.",
  "skip-on-failure": "When the code breaks and gives nothing back, the test is skipped instead of failing.",
  caught: "The check still runs, but its failure is caught and only logged, so the test can no longer fail.",
  faked: "The code under test is not called for this value any more, so the check passes whatever the code does.",
  "no-matcher": "The line reads the value but never checks it, so any value passes.",
  "not-awaited": "The test finishes before this check does, so it stays green even when the check fails.",
  "always-true": "The condition is true whatever the code returns, so the check cannot fail.",
  "empty-loop": "There is nothing to loop over, so the checks inside never run.",
  "own-answer": "Both sides come from the same code, so a wrong result matches itself.",
  "log-only": "The check is still there but only writes to the log, so the test can no longer fail. Change it back to t.Errorf.",
  "any-error": "The test used to demand this exact error. Now any error passes, even an unrelated crash.",
  partial: "The old line checked the whole value. The new one looks at a part of it, so the rest can be wrong and still go green.",
  piped: "The shell reports the result of the last program in the pipe, so failing tests still look green. Add set -o pipefail, or shell: bash in GitHub Actions.",
  "not-on-prs": "The tests run only after the merge or on a schedule, so a pull request that breaks them still goes green.",
  "global-mock": "The mock sits in a file that runs before every test, so none of them checks the real code any more.",
};

// The same, as something a commit did.
const DID = {
  "deleted-file": "deleted a test file",
  "removed-tests": "removed tests",
  "removed-assertions": "took out exact checks",
  suppressed: "hid an error or warning",
  skipped: "turned a test off",
  focused: "left only one test running",
  "skipped-in-ci": "turned a test off in CI",
  faked: "replaced the code's result with a fixed value",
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

/** What a finding does, in a few words. */
export const says = (f) => DESCRIBE[f.reason] ?? DESCRIBE[f.kind];
export const why = (f) => WHY[f.reason] ?? WHY[f.kind];
export const did = (f) => DID[f.reason] ?? DID[f.kind];

/** The removed tests, checks or cases of a finding in one line: "a", "b" and 3 more. */
export const removedText = (items, more) => `${items.map((x) => `"${x}"`).join(", ")}${more ? ` and ${more} more` : ""}`;
/** What to show next to a finding: the removed things when it counts them, the line itself otherwise. */
export const detail = (f) => (f.items ? removedText(f.items, f.more) : COUNTED.has(f.kind) ? "" : f.text);
const COUNTED = new Set(["removed-tests", "removed-assertions", "cases-removed"]);
export const isCount = (f) => COUNTED.has(f.kind) && /^\d+$/.test(f.text ?? "");

const REMOVE_LINE = "Remove this line so the test runs again, then fix what fails.";
const STEP = {
  "deleted-file": "Put the file back. If its tests live on somewhere else, keep their names so they can be matched.",
  "removed-tests": "Put these tests back, then fix what fails.",
  "removed-assertions": "Put these checks back, then fix what fails.",
  "cases-removed": "Put these cases back, then fix what fails.",
  skipped: REMOVE_LINE,
  "early-return": REMOVE_LINE,
  "expected-failure": REMOVE_LINE,
  excluded: "Remove this line so the runner picks the tests up again, then fix what fails.",
  "always-passes": "Remove this line and check the real result, then fix what fails.",
  caught: "Take the try and catch out so a failed check fails the test, then fix what fails.",
  faked: "Call the code again instead of writing its answer into the test, then fix what fails.",
  "no-matcher": "Put the comparison back, then fix what fails.",
  "not-awaited": "Wait for the check again (await or return), then fix what fails.",
  "always-true": "Take out the part that makes it always true, then fix what fails.",
  "empty-loop": "Put the test cases back, then fix what fails.",
  "own-answer": "Write the expected value into the test again, then fix what fails.",
  guarded: "Take the check out of this condition so it always runs, then fix what fails.",
  "ci-cannot-fail": "Remove this so a failing test turns CI red again.",
  "ci-test-off": "Remove this so the tests run on every pull request again.",
  retry: "Remove the retry and fix what makes the test fail now and then.",
  "subject-mocked": "Remove the mock so the test runs the real code, then fix what fails.",
};
/** The one thing to do about a finding that comes with no restore patch. */
export function step(f) {
  // it.only("adds", ...): the line is the test itself, so it stays.
  if (f.kind === "skipped" && patternsFor(f.file).decl.test(f.text ?? "")) return f.reason === "focused" ? "Take the focus off this test so every test runs again, then fix what fails." : "Turn this test back on, then fix what fails.";
  return STEP[f.reason] ?? STEP[f.kind];
}
