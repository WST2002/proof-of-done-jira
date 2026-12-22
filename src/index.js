// Forge entry points. The workflow validator, the Rovo agent action and the work item panel all share one check.
import api, { route, getAppContext } from "@forge/api";
import { kvs } from "@forge/kvs";
import resolverModule from "@forge/resolver";
import { linkedPullRequests, githubCommitHistory, pullMentions, githubAccess, githubTokenWorks, unreadableRepos } from "./lib/github.js";
import { linkedBitbucketPullRequests, bitbucketCommitHistory, bitbucketPullMentions } from "./lib/bitbucket.js";
import { buildTimeline } from "./lib/timeline.js";
import { planSetup, sharedNote, changeLines, oneUpdate, ownRule } from "./lib/setup.js";
import { DEMO_KEY, DEMO_ITEMS, demoState, demoProject, demoIssue, demoCreateError } from "./lib/demo.js";
import { verdict, evidenceSummary } from "./lib/verdict.js";
import { receipt, afterDoneNote, overrideNote } from "./lib/receipt.js";
import { flagText } from "./lib/flag.js";
import { isOutage, readFailure } from "./lib/outage.js";
import { overrideFor, checkReason } from "./lib/override.js";
import { parseWarnProjects, formatWarnProjects, applyWarnMode } from "./lib/warnmode.js";
import { parseReviewProjects, reviewRequiredFor } from "./lib/review.js";
import { afterDone, claimMove } from "./lib/trigger.js";
import { checkRecord, signRecord, verifiedRecord } from "./lib/record.js";
import { randomBytes } from "node:crypto";
import { summarize, byProject } from "./lib/dashboard.js";
import { fixTask, pickIssueType, fixTaskNote } from "./lib/fixtask.js";
import { parseRepos, formatRepos, repoFor, skipReason, noCodeSkip, checkSkipLabel, DEFAULT_SKIP_LABEL, issueKeyOf, hostOf, adminOnly, jiraAdminRefusal } from "./lib/config.js";

const CONFIG = "config";
const TOKEN = "github-token";
const BB_TOKEN = "bitbucket-token";
// Overrides live in app storage (only this app can write it), keyed by work item.
const overrideKey = (key) => `override:${key}`;
const validatedKey = (key) => `validated:${key}`;
const FIX = "proof-of-done-fix";

async function settings() {
  const saved = (await kvs.get(CONFIG)) ?? {};
  const config = saved.defaultRepo || Object.keys(saved.projects ?? {}).length ? saved : { defaultRepo: process.env.GITHUB_REPO ?? "", projects: {} };
  const token = (await kvs.getSecret(TOKEN)) || process.env.GITHUB_TOKEN;
  const skipLabel = saved.skipLabel ?? DEFAULT_SKIP_LABEL;
  const bitbucketToken = await kvs.getSecret(BB_TOKEN);
  return { config, token, bitbucketToken, skipLabel, warnProjects: saved.warnProjects ?? [], reviewProjects: saved.reviewProjects ?? [] };
}

// A Jira REST call as the app or as the person using the page; throws Jira's own message on failure.
async function jiraAs(as, path, init) {
  const res = await api[as]().requestJira(path, { headers: { Accept: "application/json", "Content-Type": "application/json" }, ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.errorMessages?.[0] ?? Object.values(body.errors ?? {})[0] ?? `Jira ${res.status}`);
  return body;
}

async function issueFields(key) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=labels,created`, { headers: { Accept: "application/json" } });
  return res.ok ? (await res.json()).fields ?? {} : {};
}

// The result is saved on the work item, so a workflow condition can hide Done while the last check failed,
// and the project dashboard can list every block, catch and override.
// The key the app signs saved records with: made once, kept in app storage, never on a work item.
const RECORD_KEY = "record-signing-key";
async function recordKey() {
  const have = await kvs.getSecret(RECORD_KEY);
  if (have) return have;
  const made = randomBytes(32).toString("hex");
  await kvs.setSecret(RECORD_KEY, made);
  return made;
}

async function remember(key, v) {
  // An outage (GitHub down, say) is not a result: keep the last real one, so the dashboard does not lose its catches.
  // A 404, a rate limit or a change too large to read is a real block and is saved.
  if (v.readFailed) return v;
  await api.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/proof-of-done`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(signRecord(checkRecord(v), await recordKey(), key)),
  }).catch(() => {});
  return v;
}

async function check(key) {
  return remember(key, { ...(await evaluate(key)), checkedAt: new Date().toISOString() });
}

// A warn-only project reaches Done even when the check fails; the result keeps every reason it would have blocked.
async function evaluate(key) {
  return applyWarnMode(await strictEvaluate(key), key, (await settings()).warnProjects);
}

async function strictEvaluate(key) {
  const { config, token, bitbucketToken, skipLabel, reviewProjects } = await settings();
  const { labels = [], created } = await issueFields(key);
  const skipped = skipReason(labels, skipLabel);
  const skip = { done: true, skipped: true, repo: "", prs: [], problems: [], message: skipped };
  const repo = repoFor(config, key);
  if (!repo && skipped) return skip;
  if (!repo) return { done: false, repo, prs: [], problems: [], message: "Proof of Done is not set up for this project yet: a Jira admin can add the GitHub or Bitbucket repository under Jira settings → Marketplace apps → Proof of Done settings." };
  try {
    const prs = repo.startsWith("bitbucket:")
      ? await linkedBitbucketPullRequests({ fetch: api.fetch, token: bitbucketToken, repo: repo.slice("bitbucket:".length), key, cache: kvs })
      : await linkedPullRequests({ fetch: api.fetch, token, repo, key, cache: kvs });
    if (noCodeSkip(skipped, prs)) return skip;
    const v = { ...verdict(prs, { skipLabel, reviewRequired: reviewRequiredFor(key, reviewProjects) }), skipLabel, repo, prs: prs.map(({ number, url, merged, checks, files, ai, sha, approvedBy }) => ({ number, url, merged, checks, files: files.length, ai, sha, approvedBy })) };
    if (v.done) return v;
    // A project admin's recorded override lets this work item through, but only for the commits it was given for.
    // Read from app storage, never from an issue property: anyone who can edit a work item can write its properties.
    const overridden = overrideFor(await kvs.get(overrideKey(key)), v.prs, created);
    return overridden ? { ...v, done: true, overridden, message: `Let through by a recorded override: it may move to Done. Reason: ${overridden.reason}` } : v;
  } catch (e) {
    return { done: false, repo, prs: [], problems: [], readFailed: isOutage(e), message: readFailure(hostOf(repo), e) };
  }
}

export async function validate({ issue }) {
  const v = await check(issue.key);
  // Marks this move as checked, so the Done trigger leaves its receipt only for moves the validator let through
  // (a panel check followed by a move through a transition without the check gets no comment).
  // A storage hiccup costs only the receipt comment, never a good move.
  if (v.done) await kvs.set(validatedKey(issue.key), { at: v.checkedAt }, { ttl: { value: 10, unit: "MINUTES" } }).catch((e) => console.error(`Could not mark ${issue.key} as checked: ${e.message}`));
  return { result: v.done, errorMessage: flagText(v, issue.key) };
}

// When a work item moves to Done, leave the evidence behind "done" as a comment, so it stays with the work item.
export async function onIssueUpdated(event) {
  const key = event?.issue?.key;
  const items = event?.changelog?.items ?? [];
  const moved = items.find((i) => i.field === "status");
  // Adding or removing the "no code needed" label on a work item that was checked before: check again, so a hidden
  // Done comes back without a click. Other label edits (or bulk edits) never call GitHub.
  const labels = items.find((i) => i.field === "labels");
  if (key && !moved && labels) {
    const { skipLabel } = await settings();
    // Labels compare without case, as the check itself does.
    const has = (s) => Boolean(skipLabel) && ` ${s ?? ""} `.toLowerCase().includes(` ${skipLabel.toLowerCase()} `);
    if (has(labels.fromString) === has(labels.toString)) return;
    const saved = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/proof-of-done`, { headers: { Accept: "application/json" } });
    if (!saved.ok) return;
    try {
      await check(key);
    } catch (e) {
      console.error(`Re-check of ${key} after a label change failed: ${e.message}`);
    }
    return;
  }
  if (!key || !moved) return;
  const toDone = event.issue.fields?.status?.statusCategory?.key === "done" || /^done$/i.test(moved.toString ?? "");
  if (!toDone) return;
  // Only a move the Done check let through gets a comment: a project with the check off, or a transition without it, gets none.
  const validated = await kvs.get(validatedKey(key));
  if (!validated) return;
  // One claim per checked move: the same event delivered twice posts once, a second real move a minute later still posts.
  if (!(await claimMove(kvs, `${key}:${validated.at ?? ""}`))) return;
  await kvs.delete(validatedKey(key));
  const v = await check(key);
  const action = afterDone(v);
  if (!action) return;
  // One receipt per checked state: a repeated event for the same commits does not post it twice.
  const stamp = `receipt:${v.done}:${(v.prs ?? []).map((p) => p.sha).join(",")}`;
  const seen = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/proof-of-done-receipt`, { headers: { Accept: "application/json" } });
  if (seen.ok && (await seen.json()).value?.stamp === stamp) return;
  await api.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/proof-of-done-receipt`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stamp }) });
  // If the work changed between the move and this check, say so on the work item instead of staying silent.
  const body = action === "receipt" ? receipt(v) : afterDoneNote(v);
  await api.asApp().requestJira(route`/rest/api/3/issue/${key}/comment`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ body }),
  });
}

// Rovo and MCP callers see only work items their own Jira permissions allow, and a typo gets a clear answer.
// Also gives the work item's current Jira status, so an answer never mixes up "the check passes" with "it is in Done".
async function seen(key) {
  if (!key) return { missing: "Tell me which work item to check, for example SHOP-12." };
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=status`, { headers: { Accept: "application/json" } });
  if (!res.ok) return { missing: { issueKey: key, found: false, message: `${key} was not found, or you do not have permission to see it.` } };
  return { jiraStatus: (await res.json()).fields?.status?.name };
}

export async function checkDone(payload) {
  const key = issueKeyOf(payload);
  const { missing, jiraStatus } = await seen(key);
  if (missing) return missing;
  // A read-only (GET) action: it checks but saves nothing on the work item.
  const v = await evaluate(key);
  return { issueKey: key, jiraStatus, done: v.done, message: v.message, problems: v.problems, pullRequests: v.prs };
}

// Rovo / MCP: the changes that make the tests prove less, as before → after.
export async function getTestEvidence(payload) {
  const key = issueKeyOf(payload);
  const { missing, jiraStatus } = await seen(key);
  if (missing) return missing;
  const v = await evaluate(key);
  const evidence = (v.problems ?? []).flatMap((p) => (p.evidence ?? []).map((e) => ({ pr: p.pr, ...e })));
  return { issueKey: key, jiraStatus, done: v.done, summary: evidenceSummary(v.problems ?? []) ?? v.message, evidence, headsUp: (v.warnings ?? []).map((w) => w.text) };
}

// Rovo / MCP: commit by commit, and where CI turned green after the tests were changed.
export async function getTestTimeline(payload) {
  const key = issueKeyOf(payload);
  const { missing } = await seen(key);
  if (missing) return missing;
  const { config, token, bitbucketToken } = await settings();
  const repo = repoFor(config, key);
  if (!repo) return { issueKey: key, message: "Proof of Done is not set up for this project yet." };
  try {
    return { issueKey: key, ...(await timelinesFor(repo, key, token, bitbucketToken)) };
  } catch (e) {
    return { issueKey: key, available: false, message: `Could not read ${hostOf(repo)}: ${e.message}` };
  }
}

async function timelinesFor(repo, key, token, bitbucketToken) {
  const prs = repo.startsWith("bitbucket:")
    ? await linkedBitbucketPullRequests({ fetch: api.fetch, token: bitbucketToken, repo: repo.slice("bitbucket:".length), key, cache: kvs })
    : await linkedPullRequests({ fetch: api.fetch, token, repo, key, cache: kvs });
  if (!prs.length) return { message: "No pull request mentions this work item yet." };
  const timelines = [];
  for (const pr of prs) {
    const commits = repo.startsWith("bitbucket:")
      ? await bitbucketCommitHistory({ fetch: api.fetch, token: bitbucketToken, repo: repo.slice("bitbucket:".length), number: pr.number })
      : await githubCommitHistory({ fetch: api.fetch, token, repo, number: pr.number });
    const t = buildTimeline(commits);
    timelines.push({ pr: pr.number, url: pr.url, greenAfterTestChange: t.greenAfterTampering, commits: t.entries.map((e) => ({ commit: e.short, title: e.title, ci: e.ci, testChanges: e.findings.map((f) => `${f.file}${f.line ? `:${f.line}` : ""} ${f.says}`), note: e.note })) });
  }
  return { timelines };
}

// @forge/resolver is CommonJS; in an ES module its class arrives as .default.
const Resolver = resolverModule.default ?? resolverModule;
const resolver = new Resolver();

// Settings and workflow changes: refused unless the call comes from the admin page.
const admin = (fn) => async (req) => {
  const refused = adminOnly(req.context);
  if (refused) return { ok: false, message: refused };
  // Also ask Jira, as the person, whether they are a Jira admin: the page they came from is not enough on its own.
  const perm = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, { headers: { Accept: "application/json" } });
  const notAdmin = jiraAdminRefusal(perm.ok ? await perm.json() : null);
  return notAdmin ? { ok: false, message: notAdmin } : fn(req);
};

// The panel also says when the work item is already Done, so a passed check there does not read "can move to Done".
resolver.define("check", async ({ context }) => {
  const key = context.extension.issue.key;
  const [v, status] = await Promise.all([check(key), jiraAs("asApp", route`/rest/api/3/issue/${key}?fields=status`).then((r) => r.fields?.status?.statusCategory?.key).catch(() => "")]);
  return { ...v, inDone: status === "done" };
});

// A project admin lets a blocked work item through, with a reason that is saved and posted on the work item.
resolver.define("override", async ({ payload, context }) => {
  const key = context.extension.issue.key;
  const bad = checkReason(payload.reason);
  if (bad) return { ok: false, message: bad };
  const project = key.split("-")[0];
  // A project admin, or a Jira admin (who can administer every project but often holds no project role).
  const perm = await api.asUser().requestJira(route`/rest/api/3/mypermissions?projectKey=${project}&permissions=ADMINISTER_PROJECTS,ADMINISTER`, { headers: { Accept: "application/json" } });
  const granted = perm.ok ? (await perm.json()).permissions ?? {} : {};
  if (!granted.ADMINISTER_PROJECTS?.havePermission && !granted.ADMINISTER?.havePermission) return { ok: false, message: `Only a Jira admin or an admin of project ${project} can override Proof of Done.` };
  const v = await evaluate(key);
  if (v.done) return { ok: false, message: "Nothing to override: the check passes." };
  // No pull request read: either none is linked, or the host could not be read (then its own reason is the answer).
  if (!v.prs.length) return { ok: false, message: v.problems?.some((p) => p.kind === "no-pr") ? "Nothing to override: no pull request is linked. Use the no-code label for work without code." : `Nothing to override yet: ${v.message}` };
  const saved = { accountId: context.accountId, at: new Date().toISOString(), reason: String(payload.reason).trim(), shas: v.prs.map((p) => p.sha) };
  await kvs.set(overrideKey(key), saved);
  await api.asApp().requestJira(route`/rest/api/3/issue/${key}/comment`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ body: overrideNote(saved, v) }),
  });
  return { ok: true, result: await check(key) };
});

// Turns a block into the next piece of work: a task (a sub-task when the project has one) with the evidence in it.
// Created as the person who pressed the button, so Jira's own permissions apply; one task per blocked state.
resolver.define("fixTask", async ({ context }) => {
  const key = context.extension.issue.key;
  const v = await evaluate(key);
  if (v.done) return { ok: false, message: "Nothing to fix: the check passes." };
  if (!v.prs.length) return { ok: false, message: v.problems?.some((p) => p.kind === "no-pr") ? "No pull request is linked yet, so there is nothing to fix in code." : v.message };
  const shas = v.prs.map((p) => p.sha).join(",");
  const prev = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/${FIX}`, { headers: { Accept: "application/json" } });
  const last = prev.ok ? (await prev.json()).value : null;
  if (last?.shas === shas && last.key) {
    const still = await api.asUser().requestJira(route`/rest/api/3/issue/${last.key}?fields=summary`, { headers: { Accept: "application/json" } });
    if (still.ok) return { ok: true, key: last.key, existing: true, note: fixTaskNote({ existing: true, subtask: last.subtask }) };
  }
  try {
    const me = await jiraAs("asUser", route`/rest/api/3/issue/${key}?fields=issuetype,project`);
    const project = me.fields.project.key;
    const meta = await jiraAs("asUser", route`/rest/api/3/issue/createmeta/${project}/issuetypes?maxResults=50`);
    const type = pickIssueType(meta.issueTypes ?? meta.values ?? [], { parentIsSubtask: Boolean(me.fields.issuetype?.subtask) });
    if (!type) return { ok: false, message: `Project ${project} has no work type a task can be created with.` };
    const { summary, description } = fixTask(key, v);
    const fields = { project: { key: project }, issuetype: { id: type.id }, summary, description, ...(type.subtask ? { parent: { key } } : {}) };
    const created = await jiraAs("asUser", route`/rest/api/3/issue`, { method: "POST", body: JSON.stringify({ fields }) });
    // A Task (not a sub-task) is linked as blocking the work item, so both show the connection.
    if (!type.subtask) await jiraAs("asUser", route`/rest/api/3/issueLink`, { method: "POST", body: JSON.stringify({ type: { name: "Blocks" }, inwardIssue: { key }, outwardIssue: { key: created.key } }) }).catch(() => {});
    await api.asApp().requestJira(route`/rest/api/3/issue/${key}/properties/${FIX}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: created.key, shas, subtask: Boolean(type.subtask) }) });
    return { ok: true, key: created.key, subtask: type.subtask, note: fixTaskNote({ subtask: Boolean(type.subtask) }) };
  } catch (e) {
    return { ok: false, message: `The task was not created: ${e.message}` };
  }
});

// The project dashboard and the settings page read the saved check of the most recently updated work items.
// The search runs as the viewer, so nobody sees a work item Jira would hide from them.
const PROPERTIES = ["proof-of-done"];
// Reads up to `pages` pages of 100: the site-wide overview needs more than one page on a busy site,
// or the projects further down the list would show fewer checks than their own dashboard.
async function recentIssues(as, jql, pages = 1) {
  const issues = [];
  let nextPageToken;
  for (let page = 0; page < pages; page++) {
    const res = await jiraAs(as, route`/rest/api/3/search/jql`, { method: "POST", body: JSON.stringify({ jql, maxResults: 100, fields: ["summary", "status"], properties: PROPERTIES, ...(nextPageToken ? { nextPageToken } : {}) }) });
    issues.push(...(res.issues ?? []));
    nextPageToken = res.nextPageToken;
    if (!nextPageToken) break;
  }
  const secret = await recordKey();
  const rows = issues.map((i) => {
    const saved = i.properties?.["proof-of-done"] ?? null;
    return {
      key: i.key,
      summary: i.fields?.summary ?? "",
      status: i.fields?.status?.name ?? "",
      statusCategory: i.fields?.status?.statusCategory?.key ?? "",
      saved,
      record: verifiedRecord(saved, secret, i.key),
    };
  });
  // A saved record the app did not sign (written by hand, or saved before records were signed) is checked again,
  // a few per page load, so the dashboard shows only results the app itself reached.
  const unsigned = rows.filter((r) => r.saved && !r.record).slice(0, RECHECKS_PER_LOAD);
  await Promise.all(unsigned.map(async (r) => {
    try {
      const v = await check(r.key);
      if (!v.readFailed) r.record = checkRecord(v, new Date(v.checkedAt));
    } catch (e) {
      console.error(`Re-check of ${r.key} for the dashboard failed: ${e.message}`);
    }
  }));
  return rows.map(({ saved, ...r }) => r);
}
const RECHECKS_PER_LOAD = 8;

resolver.define("dashboard", async ({ context }) => {
  const project = context.extension?.project?.key;
  if (!project) return { ok: false, message: "Open this page from a Jira project." };
  try {
    // By id: a key once held by a deleted or renamed project can make `project = KEY` find nothing.
    const id = context.extension?.project?.id;
    const issues = await recentIssues("asUser", `project = ${id ? Number(id) : `"${project}"`} ORDER BY updated DESC`);
    const { config } = await settings();
    const repo = repoFor(config, `${project}-1`);
    return { ok: true, project, repo, shown: issues.length, ...summarize(issues, { configured: Boolean(repo) }) };
  } catch (e) {
    return { ok: false, message: `Could not read the work items: ${e.message}` };
  }
});

// Commit by commit: what each push did to the tests, and where CI turned green. Loaded on request (more API calls).
resolver.define("timeline", async ({ payload, context }) => {
  const { config, token, bitbucketToken } = await settings();
  const key = context.extension.issue.key;
  const repo = repoFor(config, key);
  try {
    // Only a pull request that belongs to this work item: never someone else's PR by number.
    const belongs = repo.startsWith("bitbucket:")
      ? await bitbucketPullMentions({ fetch: api.fetch, token: bitbucketToken, repo: repo.slice("bitbucket:".length), number: payload.number, key })
      : await pullMentions({ fetch: api.fetch, token, repo, number: payload.number, key });
    if (!belongs) return { ok: false, message: `Pull request #${payload.number} does not mention ${key}.` };
    const commits = repo.startsWith("bitbucket:")
      ? await bitbucketCommitHistory({ fetch: api.fetch, token: bitbucketToken, repo: repo.slice("bitbucket:".length), number: payload.number })
      : await githubCommitHistory({ fetch: api.fetch, token, repo, number: payload.number });
    return { ok: true, ...buildTimeline(commits) };
  } catch (e) {
    return { ok: false, message: e.message };
  }
});

const OVERVIEW_PROJECTS = 30;
resolver.define("overview", admin(async () => {
  try {
    // Same counting as each project's dashboard (its 100 most recently updated work items), so the two pages show the
    // same numbers. A site-wide read finds the projects with checks; each of them is then read as its dashboard reads it,
    // so a busy site does not leave a project short.
    const { config } = await settings();
    const recent = await recentIssues("asApp", "updated >= -365d ORDER BY updated DESC", 5);
    // Projects set up in the settings first, so a site with many projects never leaves out one it configured.
    const all = [...new Set([...Object.keys(config.projects ?? {}), ...recent.filter((i) => i.record).map((i) => i.key.split("-")[0])])];
    const keys = all.slice(0, OVERVIEW_PROJECTS);
    const unread = [];
    const perProject = await Promise.all(keys.map((k) => recentIssues("asApp", `project = "${k}" ORDER BY updated DESC`).catch(() => (unread.push(k), []))));
    return { ok: true, projects: byProject(perProject.flat(), (project) => Boolean(repoFor(config, `${project}-1`))), unread, more: all.length - keys.length };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}));

resolver.define("githubAccess", admin(async () =>
  githubAccess({ fetch: api.fetch, tokens: [["your saved token", await kvs.getSecret(TOKEN)], ["the app's built-in token", process.env.GITHUB_TOKEN]] })
));

resolver.define("getSettings", admin(async () => {
  const { config, skipLabel, warnProjects, reviewProjects } = await settings();
  return { repos: formatRepos(config), skipLabel, warnProjects: formatWarnProjects(warnProjects), reviewProjects: formatWarnProjects(reviewProjects), hasToken: Boolean(await kvs.getSecret(TOKEN)), hasBitbucketToken: Boolean(await kvs.getSecret(BB_TOKEN)) };
}));

resolver.define("saveSettings", admin(async ({ payload }) => {
  const { config, problems } = parseRepos(payload.repos);
  const labelProblem = checkSkipLabel(payload.skipLabel);
  if (labelProblem) problems.push(labelProblem);
  const warn = parseWarnProjects(payload.warnProjects);
  problems.push(...warn.problems);
  const review = parseReviewProjects(payload.reviewProjects);
  problems.push(...review.problems);
  if (!payload.clearToken && payload.token?.trim() && !(await githubTokenWorks({ fetch: api.fetch, token: payload.token.trim() }))) {
    problems.push("GitHub rejected this token: it may be mistyped, expired or revoked. Paste a new read-only token.");
  }
  if (problems.length) return { ok: false, problems };
  await kvs.set(CONFIG, { ...config, skipLabel: (payload.skipLabel ?? "").trim(), warnProjects: warn.projects, reviewProjects: review.projects });
  if (payload.clearToken) await kvs.deleteSecret(TOKEN);
  else if (payload.token?.trim()) await kvs.setSecret(TOKEN, payload.token.trim());
  if (payload.clearBitbucketToken) await kvs.deleteSecret(BB_TOKEN);
  else if (payload.bitbucketToken?.trim()) await kvs.setSecret(BB_TOKEN, payload.bitbucketToken.trim());
  return { ok: true, problems: [], notes: await settingsNotes(config, [...warn.projects, ...review.projects]), hasToken: Boolean(await kvs.getSecret(TOKEN)), hasBitbucketToken: Boolean(await kvs.getSecret(BB_TOKEN)) };
}));

// Saved, but worth a look: project keys this site does not have, and GitHub repositories the checks cannot read.
async function settingsNotes(config, otherKeys = []) {
  try {
    const keys = [...new Set([...Object.keys(config.projects), ...otherKeys])];
    const known = keys.length ? new Set((await listProjects()).map((p) => p.key)) : new Set();
    const repos = [...new Set([config.defaultRepo, ...Object.values(config.projects)].filter((r) => r && !r.startsWith("bitbucket:")))].slice(0, 10);
    const missing = await unreadableRepos({ fetch: api.fetch, tokens: [await kvs.getSecret(TOKEN), process.env.GITHUB_TOKEN], repos });
    return [
      ...keys.filter((k) => !known.has(k)).map((k) => `There is no project ${k} on this site. Check the key.`),
      ...missing.map((r) => `GitHub repository ${r} was not found or is not readable. Check the spelling, and add a read-only token above if it is private.`),
    ];
  } catch {
    return [];
  }
}

// --- guided setup: preview, then apply, the validator and condition on a project's transitions into Done ---------
const jira = (path, init) => jiraAs("asApp", path, init);

// Every page of a Jira list that says isLast.
async function allPages(page) {
  const values = [];
  for (;;) {
    const res = await page(values.length);
    values.push(...(res.values ?? []));
    if (res.isLast !== false || !res.values?.length) return values;
  }
}

// Ids of the projects that really use a workflow.
async function usedBy(workflowId) {
  const ids = [];
  let next = null;
  do {
    const path = next ? route`/rest/api/3/workflow/${workflowId}/projectUsages?maxResults=200&nextPageToken=${next}` : route`/rest/api/3/workflow/${workflowId}/projectUsages?maxResults=200`;
    const { projects } = await jira(path);
    ids.push(...(projects?.values ?? []).map((p) => String(p.id)));
    next = projects?.nextPageToken;
  } while (next);
  return ids;
}

const listProjects = () => allPages((startAt) => jira(route`/rest/api/3/project/search?maxResults=100&orderBy=name&startAt=${startAt}`));

async function projectPlans({ projectKey, on, hideDone }) {
  const project = await jira(route`/rest/api/3/project/${projectKey}`);
  if (project.style === "next-gen") return { project: project.name, teamManaged: true, plans: [], locked: [] };
  const schemes = await jira(route`/rest/api/3/workflowscheme/project?projectId=${project.id}`);
  const scheme = schemes.values?.[0]?.workflowScheme;
  const names = [...new Set([scheme?.defaultWorkflow, ...Object.values(scheme?.issueTypeMappings ?? {})].filter(Boolean))];
  const read = await jira(route`/rest/api/3/workflows?expand=values.transitions`, { method: "POST", body: JSON.stringify({ workflowNames: names }) });
  const found = await Promise.all((read.workflows ?? []).map(async (workflow) => {
    // A scheme's default workflow can be one that no work type of this project uses: leave it alone.
    const users = await usedBy(workflow.id);
    if (!users.includes(String(project.id))) return null;
    if (workflow.isEditable === false) return { locked: workflow.name };
    const caps = await jira(route`/rest/api/3/workflows/capabilities?workflowId=${workflow.id}`);
    const mine = (type, key) => ownRule(caps.forgeRules, type, key, getAppContext().environmentAri);
    const validator = mine("Validator", "proof-of-done-validator");
    const condition = mine("Condition", "proof-of-done-condition");
    if (!validator || !condition) return null;
    return { ...planSetup({ workflow, statuses: read.statuses, validator, condition, on, hideDone }), others: users.filter((id) => id !== String(project.id)) };
  }));
  return { project: project.name, teamManaged: false, plans: found.filter((p) => p && !p.locked), locked: found.filter((p) => p?.locked).map((p) => p.locked) };
}

// What the admin chose on the page; hideDone stays undefined until the box is ticked or unticked.
const setupChoice = ({ projectKey, off, hideDone }) => ({ projectKey, on: !off, hideDone: typeof hideDone === "boolean" ? hideDone : undefined });

resolver.define("projects", admin(async () => (await listProjects()).map((p) => ({ key: p.key, name: p.name, teamManaged: p.style === "next-gen" }))));

resolver.define("previewSetup", admin(async ({ payload }) => {
  try {
    const { project, teamManaged, plans, locked } = await projectPlans(setupChoice(payload));
    const keys = plans.some((p) => p.others.length) ? new Map((await listProjects()).map((p) => [String(p.id), p.key])) : new Map();
    const shared = (others) => sharedNote(others.map((id) => keys.get(id)).filter(Boolean));
    return {
      ok: true, project, teamManaged, locked,
      hidesDone: plans.some((p) => p.hidesDone),
      hasCheck: plans.some((p) => p.hasCheck),
      plans: plans.map(({ workflow, changes, others }) => ({ workflow, lines: changeLines(changes), shared: shared(others) })),
    };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}));

resolver.define("applySetup", admin(async ({ payload }) => {
  try {
    const { plans } = await projectPlans(setupChoice(payload));
    const update = oneUpdate(plans);
    if (update) await jira(route`/rest/api/3/workflows/update`, { method: "POST", body: JSON.stringify(update) });
    return { ok: true };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}));

// --- demo project: created as the admin who pressed the button, in steps short enough for one call each -----------
// Reads the four work items one by one: Jira's search lags a few seconds behind a create.
async function readDemo() {
  const res = await api.asUser().requestJira(route`/rest/api/3/project/${DEMO_KEY}?expand=insight`, { headers: { Accept: "application/json" } });
  if (res.status === 404) return demoState(null, []);
  const project = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(project.errorMessages?.[0] ?? `Jira ${res.status}`);
  const found = await Promise.all(DEMO_ITEMS.map(async (_, n) => {
    const item = await api.asUser().requestJira(route`/rest/api/3/issue/${`${DEMO_KEY}-${n + 1}`}?fields=summary`, { headers: { Accept: "application/json" } });
    return item.ok ? item.json() : null;
  }));
  const issues = found.filter(Boolean).map((i) => ({ key: i.key, summary: i.fields?.summary }));
  if (issues.length < DEMO_ITEMS.length && (project.insight?.totalIssueCount ?? 0) > issues.length) return { state: "taken", missing: [] };
  return demoState(project, issues);
}

const demoStep = (fn) => admin(async (req) => {
  try {
    return { ok: true, ...(await fn(req)) };
  } catch (e) {
    return { ok: false, message: demoCreateError(e.message) };
  }
});

resolver.define("demoState", demoStep(async () => ({ state: (await readDemo()).state })));

resolver.define("demoProject", demoStep(async ({ context }) => {
  const { state } = await readDemo();
  if (state === "none") await jiraAs("asUser", route`/rest/api/3/project`, { method: "POST", body: JSON.stringify(demoProject(context.accountId)) });
  return { state: state === "none" ? "partial" : state };
}));

resolver.define("demoItems", demoStep(async () => {
  const { state, missing } = await readDemo();
  if (state !== "partial") return { state };
  const meta = await jiraAs("asUser", route`/rest/api/3/issue/createmeta/${DEMO_KEY}/issuetypes?maxResults=50`);
  const types = meta.issueTypes ?? meta.values ?? [];
  // One after another: the keys DEMO-1 to DEMO-4 must come out in this order.
  for (const item of missing) {
    const body = demoIssue(item, types);
    if (!body) throw new Error("The DEMO project has no work type a work item can be created with.");
    const want = `${DEMO_KEY}-${DEMO_ITEMS.indexOf(item) + 1}`;
    const { key } = await jiraAs("asUser", route`/rest/api/3/issue`, { method: "POST", body: JSON.stringify(body) });
    if (key !== want) throw new Error(`Jira created ${key} instead of ${want}, because this DEMO project had work items before. Delete the DEMO project, empty it from the trash, and try again.`);
  }
  return { state: "ready" };
}));

export const handler = resolver.getDefinitions();
