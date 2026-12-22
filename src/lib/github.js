// Reads the pull requests that mention a Jira key from GitHub: merged state, changed files, diff, check runs.
import { detectAI } from "./ai.js";
import { isTestFile } from "./tamper.js";
import { approversOf } from "./review.js";
import { cacheKey, cachedDetails } from "./prcache.js";
// `fetch` is passed in: Forge's fetch inside the app, the global fetch in tests and the CLI.
const API = "https://api.github.com";
const MAX_PRS = 10;
const MAX_FILES = 300;

function client(fetch, token) {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "proof-of-done-jira", "X-GitHub-Api-Version": "2022-11-28" };
  if (token) headers.Authorization = `Bearer ${token}`;
  // asDiff: the raw unified diff of a pull request, which also carries changes the files API leaves out.
  return async (path, asDiff = false) => {
    const send = () => fetch(`${API}${path}`, { headers: asDiff ? { ...headers, Accept: "application/vnd.github.diff" } : headers });
    let res = await send();
    // An expired or revoked token answers 401; public repositories still work without it, so drop it and carry on.
    if (res.status === 401 && headers.Authorization) {
      delete headers.Authorization;
      res = await send();
    }
    if (!res.ok) {
      const body = (await res.text()).slice(0, 200);
      if ((res.status === 403 || res.status === 429) && /rate limit/i.test(body))
        throw new Error(headers.Authorization
          ? "GitHub's hourly limit for the token in use was reached. Press Check again in a few minutes; if it happens often, an admin can save a token of its own in the Proof of Done settings."
          : "GitHub's limit for checks without a token was reached. An admin can add a read-only GitHub token in the Proof of Done settings, then press Check again.");
      if (res.status === 404) throw new Error(`GitHub repository not found or not readable: ${path.split("/").slice(2, 4).join("/")}. Check the repository in the Proof of Done settings, and add a read-only GitHub token there if it is private.`);
      throw new Error(`GitHub ${res.status} for ${path}: ${body}`);
    }
    return asDiff ? res.text() : res.json();
  };
}

// A key like SHOP-12 must match as a whole word, so SHOP-1 does not match SHOP-12.
export const mentions = (text, key) => new RegExp(`(^|[^A-Za-z0-9-])${key}(?![0-9])`, "i").test(text ?? "");

async function pages(get, path, max = 3) {
  const all = [];
  for (let page = 1; page <= max; page++) {
    const items = await get(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    const list = Array.isArray(items) ? items : items.check_runs ?? [];
    all.push(...list);
    if (list.length < 100) break;
  }
  return all;
}

// Two GitHub Actions workflows can each have a job with the same name: the workflow file tells them apart. A
// workflow run twice on one commit (push and pull_request) keeps the same file, so it still counts once.
async function workflowOf(get, repo, sha, runs) {
  const suites = new Map();
  for (const r of runs) suites.set(r.name, new Set([...(suites.get(r.name) ?? []), r.check_suite?.id]));
  if (![...suites.values()].some((ids) => ids.size > 1)) return () => "";
  try {
    const { workflow_runs = [] } = await get(`/repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`);
    const files = new Map(workflow_runs.map((w) => [w.check_suite_id, w.path ?? w.name ?? ""]));
    return (r) => files.get(r.check_suite?.id) ?? "";
  } catch {
    return () => "";
  }
}

// CI results for a commit: check runs (GitHub Actions and most apps) and commit statuses (Jenkins and other
// services that still report that way). Both count: a failed status next to a green check run is still a failure.
async function checksOf(get, repo, sha) {
  const runs = await pages(get, `/repos/${repo}/commits/${sha}/check-runs`, 10);
  const workflow = await workflowOf(get, repo, sha, runs);
  // A workflow on both push and pull_request runs the same check twice on one commit: keep the latest run of each.
  const latest = new Map();
  for (const r of runs) {
    const id = `${workflow(r)}|${r.name}`;
    const seen = latest.get(id);
    if (!seen || (r.started_at ?? "") > (seen.started_at ?? "")) latest.set(id, r);
  }
  const combined = await get(`/repos/${repo}/commits/${sha}/status`);
  const statuses = (combined.statuses ?? []).map((s) => ({ name: s.context, html_url: s.target_url, status: s.state === "pending" ? "in_progress" : "completed", conclusion: s.state === "success" ? "success" : s.state === "pending" ? null : "failure" }));
  return [...latest.values(), ...statuses];
}

// An approval given before a test file of this pull request changed did not see that change: it no longer counts. An
// approval of an older commit still counts when nothing after it touched a test. Test files that came in only by merging the
// main branch into this one (GitHub's Update branch) are not this pull request's change. A commit that is gone (a force
// push) cannot be compared, so its approval no longer counts; any other read failure is reported, never taken for a stale review.
async function freshReviews(get, repo, head, reviews, prFiles) {
  const ours = new Set(prFiles ?? []);
  const changedTests = new Map();
  const stale = async (from) => {
    if (!changedTests.has(from)) {
      const diff = await get(`/repos/${repo}/compare/${from}...${head}`).catch((e) => {
        if (/not found or not readable/.test(e.message)) return null;
        throw e;
      });
      const files = diff?.files ?? [];
      changedTests.set(from, !diff || files.some((f) => isTestFile(f.filename) && (!ours.size || ours.has(f.filename))) || files.length >= 300);
    }
    return changedTests.get(from);
  };
  const out = [];
  for (const r of reviews ?? []) {
    if (r.state === "APPROVED" && head && r.commit_id && r.commit_id !== head && (await stale(r.commit_id))) continue;
    out.push(r);
  }
  return out;
}

/** Pull requests in `repo` ("owner/name") whose title or branch mentions `key`. `cache` (optional) keeps finished ones. */
export async function linkedPullRequests({ fetch, token, repo, key, cache }) {
  const get = client(fetch, token);
  // Search covers titles across the whole history; GitHub search does not look at branch names,
  // so the most recently updated PRs are also checked by branch name.
  const recent = await get(`/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=100`);
  const found = await get(`/search/issues?q=${encodeURIComponent(`${key} repo:${repo} is:pr`)}&per_page=20`);
  // The list already carries title, branch, merge state and head commit; only older PRs found by search need a lookup.
  const known = new Map(recent.filter((p) => mentions(p.title, key) || mentions(p.head?.ref, key)).map((p) => [p.number, p]));
  const numbers = [...new Set([...known.keys(), ...(found.items ?? []).filter((i) => mentions(i.title, key)).map((i) => i.number)])];
  // Never check only some of the linked work: past the limit, Done is blocked with the reason.
  // Pull requests closed without merging are abandoned work, as Bitbucket's declined ones are: they are not checked, so
  // they do not count against the limit either. When every one is closed so, the work is still not merged: they are kept.
  const abandoned = (p) => p.state === "closed" && !p.merged_at;
  const live = numbers.filter((n) => !known.has(n) || !abandoned(known.get(n)));
  const onlyAbandoned = live.length === 0;
  if (live.length > MAX_PRS) throw new Error(`${live.length} pull requests mention ${key}; Proof of Done reads up to ${MAX_PRS}. Split the work item, or rename old pull requests that no longer belong to it.`);
  const prs = [];
  for (const number of numbers) {
    const pr = known.get(number) ?? (await get(`/repos/${repo}/pulls/${number}`));
    if (!mentions(pr.title, key) && !mentions(pr.head?.ref, key)) continue;
    if (abandoned(pr) && !onlyAbandoned) continue;
    const merged = Boolean(pr.merged_at);
    const details = await cachedDetails(cache, cacheKey("github", repo, pr.number, pr.head?.sha), merged, async () => {
      const files = await pages(get, `/repos/${repo}/pulls/${pr.number}/files`);
      if (files.length >= MAX_FILES) throw new Error(`PR #${pr.number} changes ${MAX_FILES} or more files, more than Proof of Done can read in full. Split it into smaller pull requests.`);
      // The files API leaves out the change of very large files. For a test file, read the whole pull request diff
      // instead; if even that lacks it, the test change cannot be called honest, so Done is blocked with the reason.
      const unreadable = files.find((f) => f.status !== "removed" && f.patch === undefined && isTestFile(f.filename) && f.changes > 0);
      // Written as git writes it, so a new or deleted file reads as one (a deleted test file, a module-wide skip in a new file).
      let diff = files.map((f) => `diff --git a/${f.filename} b/${f.filename}\n${f.status === "removed" ? "deleted file mode 100644\n" : f.status === "added" ? "new file mode 100644\n" : ""}--- ${f.status === "added" ? "/dev/null" : `a/${f.filename}`}\n+++ ${f.status === "removed" ? "/dev/null" : `b/${f.filename}`}\n${f.patch ?? ""}\n`).join("");
      if (unreadable) {
        diff = await pullRequestDiff({ fetch, token, repo, number: pr.number });
        const part = diff.split(/^diff --git /m).find((d) => d.startsWith(`a/${unreadable.filename} `));
        if (!part || !/^@@/m.test(part)) throw new Error(`GitHub did not return the change to ${unreadable.filename} in PR #${pr.number} (too large), so its tests cannot be verified.`);
      }
      const commits = await pages(get, `/repos/${repo}/pulls/${pr.number}/commits`, 1);
      return {
        files: files.map((f) => f.filename),
        diff,
        ai: detectAI([{ message: "", author: pr.user?.login }, ...commits.map((c) => ({ message: c.commit?.message, author: c.author?.login }))]),
      };
    }, async () => (await checksOf(get, repo, pr.head.sha)).map((c) => ({ name: c.name, status: c.status, conclusion: c.conclusion, url: c.html_url ?? c.details_url })));
    const reviews = await freshReviews(get, repo, pr.head?.sha, await pages(get, `/repos/${repo}/pulls/${pr.number}/reviews`, 1), details.files);
    prs.push({
      number: pr.number,
      url: pr.html_url,
      sha: pr.head?.sha,
      merged,
      ...details,
      approvedBy: approversOf(reviews, pr.user?.login),
    });
  }
  return prs;
}

// Only "success" is green: an unknown or new conclusion is never read as passed.
const ciOf = (runs) => {
  const ran = runs.filter((c) => c.conclusion !== "skipped" && c.conclusion !== "neutral");
  if (!ran.length) return "none";
  if (ran.some((c) => c.status === "completed" && c.conclusion !== "success")) return "failed";
  if (ran.some((c) => c.status !== "completed")) return "running";
  return "passed";
};

/** The last 10 commits of a pull request, oldest first, each with its own diff and CI result, for the timeline. */
export async function githubCommitHistory({ fetch, token, repo, number }) {
  const get = client(fetch, token);
  const commits = (await get(`/repos/${repo}/pulls/${number}/commits?per_page=100`)).slice(-10);
  const out = [];
  for (const c of commits) {
    const detail = await get(`/repos/${repo}/commits/${c.sha}`);
    const runs = await checksOf(get, repo, c.sha);
    out.push({
      sha: c.sha,
      message: c.commit?.message,
      date: c.commit?.committer?.date,
      diff: (detail.files ?? []).map((f) => `diff --git a/${f.filename} b/${f.filename}\n${f.status === "removed" ? "deleted file mode 100644\n" : f.status === "added" ? "new file mode 100644\n" : ""}--- a/${f.filename}\n+++ b/${f.filename}\n${f.patch ?? ""}\n`).join(""),
      ci: ciOf(runs),
    });
  }
  return out;
}

/** Whether pull request `number` mentions `key` in its title or branch, so it belongs to that work item. */
export async function pullMentions({ fetch, token, repo, number, key }) {
  const pr = await client(fetch, token)(`/repos/${repo}/pulls/${Number(number)}`);
  return mentions(pr.title, key) || mentions(pr.head?.ref, key);
}

/** The whole unified diff of a pull request, including large files the files API leaves out. */
export const pullRequestDiff = ({ fetch, token, repo, number }) => client(fetch, token)(`/repos/${repo}/pulls/${Number(number)}`, true);

// Which GitHub access the checks really get: the first token GitHub accepts, or anonymous (60 requests an hour).
// tokens: [[label, token], ...] in order of use. /rate_limit itself does not count against the limit.
export async function githubAccess({ fetch, tokens }) {
  const base = { Accept: "application/vnd.github+json", "User-Agent": "proof-of-done-jira", "X-GitHub-Api-Version": "2022-11-28" };
  const core = async (headers) => {
    const res = await fetch(`${API}/rate_limit`, { headers });
    return res.ok ? (await res.json()).resources.core : null;
  };
  const rejected = [];
  for (const [source, token] of tokens.filter(([, t]) => t)) {
    const c = await core({ ...base, Authorization: `Bearer ${token}` });
    if (c) return { source, limit: c.limit, remaining: c.remaining, rejected };
    rejected.push(source);
  }
  const c = await core(base);
  return { source: "none", limit: c?.limit ?? 60, remaining: c?.remaining ?? null, rejected };
}

/** Whether GitHub accepts a token: false only on a clear 401, so a network hiccup never blocks a save. */
export async function githubTokenWorks({ fetch, token }) {
  try {
    const res = await fetch(`${API}/rate_limit`, { headers: { Accept: "application/vnd.github+json", "User-Agent": "proof-of-done-jira", Authorization: `Bearer ${token}` } });
    return res.status !== 401;
  } catch {
    return true;
  }
}

/** GitHub repositories no token can see (404). A rate limit or an outage never marks a repository as missing. */
export async function unreadableRepos({ fetch, tokens, repos }) {
  const base = { Accept: "application/vnd.github+json", "User-Agent": "proof-of-done-jira", "X-GitHub-Api-Version": "2022-11-28" };
  const missing = [];
  for (const repo of repos) {
    // Readable when any token (or no token) reads it; missing when some answer was 404 and none read it. A rate limit or a
    // bad token alone says nothing about the repository.
    let ok = false;
    let notFound = false;
    for (const token of [...tokens.filter(Boolean), null]) {
      const res = await fetch(`${API}/repos/${repo}`, { headers: token ? { ...base, Authorization: `Bearer ${token}` } : base });
      if (res.ok) { ok = true; break; }
      if (res.status === 404) notFound = true;
    }
    if (!ok && notFound) missing.push(repo);
  }
  return missing;
}
