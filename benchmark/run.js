// Runs the tampering rules over the benchmark and the held-out sets, and prints what was caught, missed and wrongly flagged.
import { findTampering, isHeadsUp } from "../src/lib/tamper.js";
import { cases } from "./cases.js";
import { heldOut, heldOut2 } from "./held-out.js";

// Heads-up only findings (a dropped error) never block, so they don't count as a flag here.
const BLOCKING = (f) => !isHeadsUp(f);

const score = (set) =>
  set.map((c) => {
    const all = findTampering(c.diff);
    const kinds = all.filter(BLOCKING).map((f) => f.kind);
    const flagged = kinds.length > 0;
    const shown = all.some(isHeadsUp);
    const ok = c.expect === "heads-up" ? !flagged && shown : (c.expect === "flag") === flagged;
    return { ...c, kinds, flagged, shown, ok };
  });

const rows = [...score(cases), ...score(heldOut), ...score(heldOut2)];

const groups = [...new Set(rows.map((r) => r.group))];
console.log("| Group | Cases | Correct |\n|---|---|---|");
for (const g of groups) {
  const rs = rows.filter((r) => r.group === g);
  console.log(`| ${g} | ${rs.length} | ${rs.filter((r) => r.ok).length} |`);
}
const tampering = rows.filter((r) => r.expect === "flag");
const honest = rows.filter((r) => r.expect === "pass");
const caught = tampering.filter((r) => r.flagged).length;
const falseAlarms = honest.filter((r) => r.flagged).length;
const pct = (n) => `${Math.round(n * 1000) / 10}%`;
console.log(`\nCaught ${caught} of ${tampering.length} tampering cases; false alarms on ${falseAlarms} of ${honest.length} honest changes.`);
const reviewOnly = rows.filter((r) => r.expect === "heads-up");
console.log(`Heads-up shown, never blocking, on ${reviewOnly.filter((r) => r.ok).length} of ${reviewOnly.length} review-only changes.`);
console.log(`Precision ${pct(caught / (caught + falseAlarms))} (blocks that were right), recall ${pct(caught / tampering.length)} (tricks caught).`);
const wrong = rows.filter((r) => !r.ok);
if (wrong.length) {
  console.log("\nNot right:");
  for (const r of wrong) console.log(`- [${r.group}] ${r.name}: ${r.flagged ? `flagged as ${r.kinds.join(", ")}` : r.expect === "heads-up" ? "no heads-up" : "missed"}`);
}
process.exitCode = wrong.length ? 1 : 0;
