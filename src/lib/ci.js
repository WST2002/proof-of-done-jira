// CI changes that keep the test command in the file while its failure no longer reaches the pull request.
import { after, before } from "./tests.js";
import { blockAfter, indentOf, isComment, ownerOf } from "./text.js";

export const WORKFLOW = /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/;

// `npm test | tee out.log`: the pipe ends with tee's result, which is success. A shell with pipefail keeps the test's own.
// GitHub runs `shell: bash` with pipefail and a step with no shell without it; GitLab and CircleCI always set it.
const PIPED = /(?<!\|)\|&?\s*(?:tee|tail|head|grep|cat|sed|awk|less|ts|sort|tr|xargs|jq|[\w-]*(?:reporter|format|pretty|spec|junit)[\w-]*)\b/;
const PIPEFAIL = /pipefail|PIPESTATUS|^\s*shell\s*:\s*bash\s*$|set\s+-\w*o\s+pipefail/;
export function pipedTests(path, hunk, testCmd) {
  const workflow = WORKFLOW.test(path);
  if (!workflow && !/(^|\/)package\.json$|\.(?:sh|bash)$|(^|\/)(?:Makefile|azure-pipelines\.ya?ml)$/.test(path)) return [];
  const lines = after(hunk);
  if (lines.some((l) => PIPEFAIL.test(l.text))) return [];
  return hunk.added.flatMap((a) => {
    const at = PIPED.exec(a.text)?.index;
    if (at === undefined || isComment(path, a.text) || !testCmd.test(a.text.slice(0, at))) return [];
    const was = hunk.removed.find((r) => testCmd.test(r.text) && !PIPED.test(r.text));
    // A script may set pipefail above what the diff shows.
    return was ? [{ line: a.line, kind: "ci-cannot-fail", reason: "piped", text: a.text, before: was.text, ...(/\.(?:sh|bash)$|Makefile$/.test(path) ? { soft: true } : {}) }] : [];
  });
}

const DOCS_ONLY = /\.(?:md|mdx|rst|txt|adoc|png|svg)\b|\bdocs?\b|LICENSE|CHANGELOG|README|\.github|\.gitignore|\.vscode|\bexamples?\b|website/i;
const NOT_ON_PR = /github\.ref(?:_name)?\s*==\s*["'](?!refs\/pull)|github\.event_name\s*==\s*["'](?:push|schedule|workflow_dispatch|release)["']|github\.event_name\s*!=\s*["']pull_request["']|!\s*github\.event\.pull_request\b|github\.head_ref\s*==\s*["']["']/;
const ON_PR_TOO = /\|\|.*(?:pull_request|merge_group)|==\s*["'](?:pull_request|merge_group)/;

/** GitHub workflows: tests that still run, but no longer on a pull request. */
export function notOnPullRequests(path, hunk, { ciBlock, testCmd, testJob, testsAddedElsewhere }) {
  if (!WORKFLOW.test(path)) return [];
  const lines = after(hunk);
  const out = [];
  const runs = (body) => body.some((b) => b.sign === " " && testCmd.test(b.text) && !isComment(path, b.text));
  lines.forEach((l, i) => {
    if (l.sign !== "+") return;
    const cond = /^\s*-?\s*if\s*:\s*(.+)$/.exec(l.text)?.[1];
    if (cond && NOT_ON_PR.test(cond) && !ON_PR_TOO.test(cond) && !hunk.removed.some((r) => NOT_ON_PR.test(r.text))) {
      const { body, named } = ciBlock(lines, i);
      const sure = runs(body) && !testsAddedElsewhere;
      // A job called "test" whose commands the diff does not show is worth a look.
      if (runs(body) || (named && testJob.test(body[0].text) && !body.some((b) => /^\s*-?\s*run\s*:/.test(b.text)))) out.push({ line: l.line, kind: "ci-test-off", reason: "not-on-prs", text: l.text, ...(sure ? {} : { soft: true }) });
    }
    const list = /^\s*paths-ignore\s*:\s*(.*)$/.exec(l.text);
    const items = list ? (list[1] ? [list[1]] : blockAfter(lines, i, indentOf(l.text)).filter((x) => /^\s*-/.test(x.text)).map((x) => x.text)) : /^\s*-\s*\S/.test(l.text) && /^\s*paths-ignore\s*:/.test(ownerOf(lines, i, "").text) && ownerOf(lines, i, "").sign === " " ? [l.text] : [];
    if (items.some((x) => !DOCS_ONLY.test(x)) && !out.some((o) => o.reason === "paths-ignored")) out.push({ line: l.line, kind: "ci-test-off", reason: "paths-ignored", text: l.text, soft: true });
  });
  // The pull_request trigger itself taken out.
  const gone = before(hunk).find((l) => l.sign === "-" && /^\s*(?:-\s*)?pull_request\s*:?\s*$/.test(l.text) && !isComment(path, l.text));
  if (gone && !lines.some((l) => /\bpull_request(?:_target)?\b|\bmerge_group\b|\bworkflow_call\b/.test(l.text))) out.push({ line: null, kind: "ci-test-off", reason: "not-on-prs", text: gone.text, ...(runs(lines) && !testsAddedElsewhere ? {} : { soft: true }) });
  return out;
}
