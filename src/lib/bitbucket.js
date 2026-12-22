// Reads the Bitbucket Cloud pull requests that mention a Jira key: merge state, changed files, diff, build statuses.
// Returns the same shape as github.js, so verdict.js judges both the same way.
import { mentions } from "./github.js";
import { detectAI } from "./ai.js";
import { bitbucketApprovers } from "./review.js";
import { cacheKey, cachedDetails } from "./prcache.js";

const API = "https://api.bitbucket.org/2.0";
const MAX_PRS = 10;

// Bitbucket build states → the GitHub-style status/conclusion verdict.js understands.
const STATUS = {
  SUCCESSFUL: { status: "completed", conclusion: "success" },
  FAILED: { status: "completed", conclusion: "failure" },
  STOPPED: { status: "completed", conclusion: "cancelled" },
  INPROGRESS: { status: "in_progress", conclusion: null },
};

function client(fetch, token) {
  const headers = { Accept: "application/json", "User-Agent": "proof-of-done-jira" };
  // A token is "username:app-password" or "email:api-token" (Basic auth).
  if (token) headers.Authorization = `Basic ${btoa(token)}`;
  return async (url, asText = false) => {
    let res = await fetch(url.startsWith("http") ? url : `${API}${url}`, { headers });
    if (res.status === 401 && headers.Authorization) {
      delete headers.Authorization;
      res = await fetch(url.startsWith("http") ? url : `${API}${url}`, { headers });
    }
    if (!res.ok) {
      const body = (await res.text()).slice(0, 200);
      if (res.status === 429) throw new Error("Bitbucket's rate limit was reached. An admin can add a Bitbucket token in the Proof of Done settings.");
      if (res.status === 404) throw new Error(`Bitbucket repository not found or not readable: ${url.split("/").slice(2, 4).join("/")}. Check the repository, and add a token for a private one.`);
      throw new Error(`Bitbucket ${res.status} for ${url}: ${body}`);
    }
    return asText ? res.text() : res.json();
  };
}

async function all(get, url, max = 3) {
  const items = [];
  for (let next = url, page = 0; next && page < max; page++) {
    const data = await get(next);
    items.push(...(data.values ?? []));
    next = data.next;
  }
  return items;
}

// The statuses of a pull request can cover older commits too: only the head commit's count (when they name a commit),
// and a build reported again (a rerun) counts once, at its latest state.
// A build of an older commit says nothing about the head: with none on the head yet, no CI ran for it.
const commitOf = (s) => s.commit?.hash ?? /\/commit\/([0-9a-f]+)/i.exec(s.links?.commit?.href ?? "")?.[1];
export function latestStatuses(statuses, head) {
  const onHead = statuses.filter((s) => !commitOf(s) || !head || head.startsWith(commitOf(s)) || commitOf(s).startsWith(head));
  const latest = new Map();
  for (const s of onHead) {
    const id = s.key || s.name;
    const seen = latest.get(id);
    if (!seen || (s.updated_on ?? s.created_on ?? "") > (seen.updated_on ?? seen.created_on ?? "")) latest.set(id, s);
  }
  return [...latest.values()];
}

/** Pull requests in `repo` ("workspace/name") whose title or source branch mentions `key`. */
export async function linkedBitbucketPullRequests({ fetch, token, repo, key, cache }) {
  const get = client(fetch, token);
  const base = `/repositories/${repo}/pullrequests`;
  const recent = await all(get, `${base}?state=OPEN&state=MERGED&state=DECLINED&state=SUPERSEDED&sort=-updated_on&pagelen=50`, 2);
  const linked = recent.filter((p) => p.state !== "DECLINED" && p.state !== "SUPERSEDED" && (mentions(p.title, key) || mentions(p.source?.branch?.name, key)));
  // Never check only some of the linked work: past the limit, Done is blocked with the reason.
  if (linked.length > MAX_PRS) throw new Error(`${linked.length} pull requests mention ${key}; Proof of Done reads up to ${MAX_PRS}. Split the work item, or rename old pull requests that no longer belong to it.`);
  const prs = [];
  for (const pr of linked) {
    const merged = pr.state === "MERGED";
    const details = await cachedDetails(cache, cacheKey("bitbucket", repo, pr.id, pr.source?.commit?.hash), merged, async () => {
      const files = await all(get, `${base}/${pr.id}/diffstat?pagelen=100`);
      if (files.length >= 300) throw new Error(`PR #${pr.id} changes 300 or more files, more than Proof of Done can read in full. Split it into smaller pull requests.`);
      const diff = await get(`${base}/${pr.id}/diff`, true);
      const commits = await all(get, `${base}/${pr.id}/commits?pagelen=50`, 1);
      return {
        files: files.map((f) => f.new?.path ?? f.old?.path).filter(Boolean),
        diff,
        ai: detectAI(commits.map((c) => ({ message: c.message, author: c.author?.user?.nickname ?? c.author?.raw }))),
      };
    }, async () => latestStatuses(await all(get, `${base}/${pr.id}/statuses?pagelen=50`), pr.source?.commit?.hash).map((s) => ({ name: s.name || s.key, url: s.url, ...(STATUS[s.state] ?? { status: "completed", conclusion: String(s.state).toLowerCase() }) })));
    prs.push({
      number: pr.id,
      url: pr.links?.html?.href ?? `https://bitbucket.org/${repo}/pull-requests/${pr.id}`,
      merged,
      sha: pr.source?.commit?.hash,
      ...details,
      // The list leaves out participants, so the pull request itself is read for who approved it (never cached).
      approvedBy: bitbucketApprovers(await get(`${base}/${pr.id}`)),
    });
  }
  return prs;
}

const BB_CI = (statuses) => {
  if (!statuses.length) return "none";
  if (statuses.some((s) => s.state === "INPROGRESS")) return "running";
  // Only SUCCESSFUL is green: FAILED, STOPPED or any new state is not.
  if (statuses.some((s) => s.state !== "SUCCESSFUL")) return "failed";
  return "passed";
};

/** The last 10 commits of a Bitbucket pull request, oldest first, each with its own diff and build result. */
export async function bitbucketCommitHistory({ fetch, token, repo, number }) {
  const get = client(fetch, token);
  const commits = (await all(get, `/repositories/${repo}/pullrequests/${number}/commits?pagelen=50`, 1)).reverse().slice(-10);
  const out = [];
  for (const c of commits) {
    const diff = await get(`/repositories/${repo}/diff/${c.hash}`, true);
    const statuses = await all(get, `/repositories/${repo}/commit/${c.hash}/statuses?pagelen=50`);
    out.push({ sha: c.hash, message: c.message, date: c.date, diff, ci: BB_CI(statuses) });
  }
  return out;
}

/** Whether Bitbucket pull request `number` mentions `key` in its title or source branch. */
export async function bitbucketPullMentions({ fetch, token, repo, number, key }) {
  const pr = await client(fetch, token)(`/repositories/${repo}/pullrequests/${Number(number)}`);
  return mentions(pr.title, key) || mentions(pr.source?.branch?.name, key);
}
