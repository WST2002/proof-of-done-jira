// Before merge: the same test-tampering rules as the Jira check, as a pass or fail answer for a pull request.
// The Bitbucket merge check app and the GitHub Action (through the Jira app's web trigger) both answer with this.
import { DESCRIBE as SAYS, findTampering, isHeadsUp } from "./tamper.js";
import { DEMO_REPO } from "./config.js";

const MAX = 4;
const REPO = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

export function describeFindings(all) {
  const findings = all.filter((f) => !isHeadsUp(f));
  const warnings = all.filter(isHeadsUp).map((f) => `${f.file}${f.line ? `:${f.line}` : ""} ${SAYS[f.kind]}`);
  const heads = warnings.length ? ` Heads-up: ${warnings.join("; ")}.` : "";
  if (!findings.length) return { success: true, message: `Proof of Done: no weakened, skipped or deleted tests.${heads}` };
  const listed = findings.slice(0, MAX).map((f) => `${f.file}${f.line ? `:${f.line}` : ""} ${SAYS[f.kind]}`);
  if (findings.length > MAX) listed.push(`and ${findings.length - MAX} more`);
  return { success: false, message: `Proof of Done: this pull request can make checks pass without fixing anything: ${listed.join("; ")}.${heads}` };
}

// Only repositories set up on this Jira site (and the public demo) are read, so the URL cannot be used to read others with the saved token.
export const githubRepos = (config) =>
  new Set([config?.defaultRepo, ...Object.values(config?.projects ?? {}), DEMO_REPO].filter((r) => r && !r.startsWith("bitbucket:")).map((r) => r.toLowerCase()));

const answer = (status, message) => ({ status, result: { success: false, message: `Proof of Done: ${message}` } });

/** A GitHub Action posts {"repo":"owner/name","pr":12}; the answer fails closed on anything it cannot check. */
export async function githubMergeCheck({ body, config, readDiff }) {
  let request;
  try {
    request = JSON.parse(body || "{}");
  } catch {
    return answer(400, 'send JSON like {"repo":"owner/name","pr":12}.');
  }
  const repo = String(request?.repo ?? "");
  const number = Number(request?.pr);
  if (!REPO.test(repo) || !Number.isInteger(number) || number < 1) return answer(400, 'send JSON like {"repo":"owner/name","pr":12}.');
  if (!githubRepos(config).has(repo.toLowerCase())) return answer(403, `${repo} is not set up on this Jira site. Add it under Repositories in the Proof of Done settings.`);
  try {
    return { status: 200, result: describeFindings(findTampering(await readDiff(repo, number))) };
  } catch (e) {
    return answer(502, `could not read pull request #${number} of ${repo}: ${e.message}`);
  }
}

// The workflow a team adds to its repository; PROOF_OF_DONE_URL is the web trigger URL from the settings page.
export const GITHUB_WORKFLOW = `name: Proof of Done
on:
  pull_request:
    types: [opened, synchronize, reopened]
jobs:
  proof-of-done:
    runs-on: ubuntu-latest
    steps:
      - name: Tests were not weakened
        env:
          URL: \${{ secrets.PROOF_OF_DONE_URL }}
          REPO: \${{ github.repository }}
          PR: \${{ github.event.pull_request.number }}
        run: |
          answer=$(curl -sS -X POST "$URL" -H "Content-Type: application/json" -d "{\\"repo\\":\\"$REPO\\",\\"pr\\":$PR}")
          echo "$answer" | jq -r '.message' | tee -a "$GITHUB_STEP_SUMMARY"
          echo "$answer" | jq -e '.success == true' > /dev/null
`;
