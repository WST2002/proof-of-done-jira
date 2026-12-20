// Decides whether a Jira work item may move to Done, from the pull requests linked to it.
// A PR counts only when it is merged, its checks ran and passed, code changes come with test changes,
// and no test was weakened, skipped or deleted to get there.
import { findTampering, isTestFile, isHeadsUp } from "./tamper.js";
import { detail, isCount, says, step, why } from "./words.js";
import { addsExactAssertion } from "./ai.js";

// A code line goes in quotes after a colon: in brackets, a line that itself ends in "(" or ")" read as broken.
function quotedDetail(f) {
  const d = detail(f);
  if (!d) return "";
  return f.items ? ` (${d})` : `: “${callOnly(d.trim())}”`;
}

// `test.skip("name", () => {` shows as `test.skip("name")`: the open callback looked like a broken bracket.
function callOnly(line) {
  return line.replace(/,\s*(?:async\s*)?(?:\([^()]*\)|\w+)\s*=>\s*\{$|,\s*(?:async\s*)?function\s*\w*\s*\([^()]*\)\s*\{$/, ")");
}

/** How a tampering reason starts on the panel; the short flag text drops it. */
export const TAMPER_LEAD_IN = "changes that can make checks pass without fixing anything: ";

const NON_CODE = /\.(md|mdx|txt|rst|png|jpe?g|gif|svg|lock|css|scss|sass|less)$|(^|\/)(docs?|\.github|\.vscode)\/|(^|\/)\.(editorconfig|gitignore|gitattributes)$|(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|LICENSE)$/i;
// Recorded expected output (Jest/Vitest .snap files): part of the tests, not code that needs a test.
const SNAPSHOT = /\.snap$|(^|\/)__snapshots__\//;
const isTestSide = (f) => isTestFile(f) || SNAPSHOT.test(f);
const RUNNING = new Set(["queued", "in_progress", "pending", "waiting", "requested"]);
const MAX_FINDINGS = 4;

/** One sentence for an agent: how many changes make the tests prove less, and whether the list holds them all. */
export function evidenceSummary(problems) {
  const listed = problems.reduce((n, p) => n + (p.evidence?.length ?? 0), 0);
  const unlisted = problems.reduce((n, p) => n + (p.unlisted ?? 0), 0);
  if (!listed) return null;
  return `${listed + unlisted} change(s) make the tests prove less.${unlisted ? ` Only the first ${MAX_FINDINGS} of each pull request are listed here.` : ""}`;
}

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
  for (const f of all.filter(isHeadsUp)) warn(`${f.file}${f.line ? `:${f.line}` : ""} ${says(f)}${quotedDetail(f)}.`);
  const findings = all.filter((x) => !isHeadsUp(x));
  if (findings.length) {
    const listed = findings.slice(0, MAX_FINDINGS).map((f) => `${f.file}${f.line ? `:${f.line}` : ""} ${says(f)}${quotedDetail(f)}`);
    const unlisted = Math.max(0, findings.length - MAX_FINDINGS);
    if (unlisted) listed.push(`and ${unlisted} more`);
    add("tampering", `${TAMPER_LEAD_IN}${listed.join("; ")}.`);
    // The panel shows each change as before → after: the moment a reviewer sees why green is not proof.
    // Nearby changes share one restore patch: it is shown with the first of them, and the others point to it.
    const shown = new Set();
    if (unlisted) out.at(-1).unlisted = unlisted;
    out.at(-1).evidence = findings.slice(0, MAX_FINDINGS).map((f) => {
      const { file, line, kind, text, before, restore, items, more } = f;
      const again = restore && shown.has(restore);
      if (restore) shown.add(restore);
      const next = restore ? {} : { step: step(f) };
      return { file, line, kind, says: says(f), why: why(f), after: isCount(f) ? "" : text, before, ...(items?.length ? { removed: items, more } : {}), ...next, ...(again ? { restoredAbove: true } : { restore }) };
    });
  }
  return out;
}

// The last line of a block. The label is offered only when no pull request is linked, and only if the settings have one.
function nextStep(prs, skipLabel) {
  if (prs.length) return "Fix these, then try again.";
  return skipLabel ? `If this work needs no code, add the label "${skipLabel}".` : "Link a pull request, then try again.";
}

/** prs: [{ number, url, merged, files: [path], diff, checks: [{ name, status, conclusion }] }] */
export function verdict(prs, { skipLabel = "no-code", reviewRequired = false } = {}) {
  const warnings = [];
  const problems = prs.length
    ? prs.flatMap((pr) => prProblems(pr, warnings, { reviewRequired }))
    : [{ kind: "no-pr", text: "No pull request mentions this work item. Put the key in the PR title or branch name." }];
  const heads = warnings.length ? ["Heads-up (not blocking):", ...warnings.map((w) => `• ${w.text}`)] : [];
  const message = problems.length
    ? ["Not done yet:", ...problems.map((p) => `• ${p.text}`), ...heads, nextStep(prs, skipLabel)].join("\n")
    : ["Done: every linked PR is merged, its checks passed and its tests were kept honest.", ...heads].join("\n");
  return { done: problems.length === 0, problems, warnings, message };
}
