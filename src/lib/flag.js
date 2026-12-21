// The text in Jira's small "Transition failed" flag when a move to Done is refused. The flag shows a few lines and
// closes by itself, so it names the first reason only; the work item's Proof of Done panel has every detail.
import { TAMPER_LEAD_IN } from "./verdict.js";

const MAX_REASON = 150;
const short = (s) => {
  // The panel's lead-in is dropped, so the file, line and change itself fit.
  const t = s.replace(TAMPER_LEAD_IN, "");
  return t.length > MAX_REASON ? `${t.slice(0, MAX_REASON - 1)}…` : t;
};

/** One short flag text for a check result `v` (from check()). */
export function flagText(v, key = "") {
  const problems = v.problems ?? [];
  if (!problems.length) return v.message;
  const [first] = problems;
  const more = problems.length > 1 ? ` (+${problems.length - 1} more)` : "";
  const next = first.kind === "no-pr" && problems.length === 1 && v.skipLabel
    ? ` No code needed? Add the label "${v.skipLabel}".`
    : ` Details: open ${key || "the work item"}, Proof of Done under Apps.`;
  // The board flag does not say which card it is about, so the key leads.
  return `${key ? `${key} is not` : "Not"} done yet: ${short(first.text)}${more}${next}`;
}
