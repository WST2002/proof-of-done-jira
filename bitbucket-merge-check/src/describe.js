import { isHeadsUp } from "../../src/lib/tamper.js";
import { says } from "../../src/lib/words.js";

// Turns test-tampering findings into a merge check result Bitbucket shows on the pull request.
const MAX = 4;

export function describeFindings(all) {
  const findings = all.filter((f) => !isHeadsUp(f));
  const warnings = all.filter(isHeadsUp).map((f) => `${f.file}${f.line ? `:${f.line}` : ""} ${says(f)}`);
  const heads = warnings.length ? ` Heads-up: ${warnings.join("; ")}.` : "";
  if (!findings.length) return { success: true, message: `Proof of Done: no weakened, skipped or deleted tests.${heads}` };
  const listed = findings.slice(0, MAX).map((f) => `${f.file}${f.line ? `:${f.line}` : ""} ${says(f)}`);
  if (findings.length > MAX) listed.push(`and ${findings.length - MAX} more`);
  return { success: false, message: `Proof of Done: this pull request can make checks pass without fixing anything: ${listed.join("; ")}.${heads}` };
}
