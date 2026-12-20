// The text in Jira's small "Transition failed" flag when a move to Done is refused. The flag shows a few lines and
// closes by itself, so it names the first reason only; the work item's Proof of Done panel has every detail.
const MAX_REASON = 150;
const short = (s) => (s.length > MAX_REASON ? `${s.slice(0, MAX_REASON - 1)}…` : s);

/** One short flag text for a check result `v` (from check()). */
export function flagText(v) {
  const problems = v.problems ?? [];
  if (!problems.length) return v.message;
  const [first] = problems;
  const more = problems.length > 1 ? ` (+${problems.length - 1} more)` : "";
  const next = first.kind === "no-pr" && problems.length === 1 && v.skipLabel
    ? ` No code needed? Add the label "${v.skipLabel}".`
    : " Details: Proof of Done on the work item.";
  return `Not done yet: ${short(first.text)}${more}${next}`;
}
