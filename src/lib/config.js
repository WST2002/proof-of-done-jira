// Which GitHub repository belongs to a Jira project, and the optional token. Saved per Jira site by an admin.
// Lines look like "SHOP=acme/shop"; a line without "=" is the default repository for every other project.

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const PROJECT = /^[A-Z][A-Z0-9_]+$/;

/** Parses the admin's text into { defaultRepo, projects: { KEY: "owner/name" } } and a list of problems. */
export function parseRepos(text) {
  const config = { defaultRepo: "", projects: {} };
  const problems = [];
  for (const [i, raw] of (text ?? "").split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [left, right] = line.includes("=") ? line.split("=").map((s) => s.trim()) : [null, line];
    // GitHub is the default; Bitbucket repositories are written bitbucket:workspace/repo (a bitbucket.org URL works too).
    const bitbucket = /^bitbucket:|^(https?:\/\/)?(www\.)?bitbucket\.org\//.test(right);
    const path = right.replace(/^bitbucket:/, "").replace(/^(https?:\/\/)?(www\.)?(github\.com|bitbucket\.org)\//, "").replace(/\/+$/, "").replace(/\.git$/, "");
    const repo = bitbucket ? `bitbucket:${path}` : path;
    if (!right) problems.push(`Line ${i + 1}: "${line}" needs a repository after the =, like ${left || "SHOP"}=owner/name.`);
    else if (!REPO.test(path)) problems.push(`Line ${i + 1}: "${right}" is not a repository like owner/name or bitbucket:workspace/name.`);
    else if (left === null && config.defaultRepo) problems.push(`Line ${i + 1}: "${line}" is a second repository for every project. Keep one line without =, and give other projects KEY=repository.`);
    else if (left === null) config.defaultRepo = repo;
    else if (!left) problems.push(`Line ${i + 1}: "${line}" needs a Jira project key before the =, like SHOP=${right}.`);
    else if (!PROJECT.test(left.toUpperCase())) problems.push(`Line ${i + 1}: "${left}" is not a Jira project key like SHOP.`);
    else if (config.projects[left.toUpperCase()]) problems.push(`Line ${i + 1}: project ${left.toUpperCase()} already has a repository above. Keep one line for each project.`);
    else config.projects[left.toUpperCase()] = repo;
  }
  return { config, problems };
}

/** The text an admin sees for a saved config: the default first, then one line per project. */
export function formatRepos(config) {
  return [config?.defaultRepo, ...Object.entries(config?.projects ?? {}).map(([k, v]) => `${k}=${v}`)].filter(Boolean).join("\n");
}

// A Jira project with the key DEMO works with no settings at all: it reads the public demo repository,
// whose pull requests DEMO-1 to DEMO-4 show each kind of result. An admin can still point DEMO elsewhere.
export const DEMO_REPO = "WST2002/proof-of-done-demo";

/** The repository for a work item key like SHOP-12. */
export function repoFor(config, issueKey) {
  const project = String(issueKey).split("-")[0].toUpperCase();
  return config?.projects?.[project] || (project === "DEMO" ? DEMO_REPO : "") || config?.defaultRepo || "";
}

// Work that needs no code (design, research, a meeting) carries this label and skips the check.
export const DEFAULT_SKIP_LABEL = "no-code";

/** Why a work item skips the check, or null. Labels compare without case. */
export function skipReason(labels, skipLabel) {
  if (!skipLabel) return null;
  return (labels ?? []).some((l) => l.toLowerCase() === skipLabel.toLowerCase()) ? `Skipped: this work item is labelled ${skipLabel}, so it needs no pull request.` : null;
}

/** A problem with the admin's skip label, or null. Jira labels cannot contain spaces. */
// The no-code label lets a work item through only while no pull request mentions it: work with code is always checked.
export function noCodeSkip(reason, prs) {
  return Boolean(reason) && !(prs ?? []).length;
}

export function checkSkipLabel(label) {
  return /\s/.test((label ?? "").trim()) ? `The label "${label}" has spaces; Jira labels are single words like no-code.` : null;
}

// The work item key a Rovo or MCP caller asked about, however they typed it.
export const issueKeyOf = (payload) => (payload.issueKey || payload.context?.jira?.issueKey || "").trim().toUpperCase();

// Which service a configured repository lives on, for messages people read.
export const hostOf = (repo) => (repo.startsWith("bitbucket:") ? "Bitbucket" : "GitHub");

// Settings and workflow changes run only from the admin page: Forge shows that page to Jira admins only, and the
// module key comes from Forge's signed context, so the issue panel cannot call these resolvers.
export const ADMIN_MODULE = "proof-of-done-admin";
export const adminOnly = (context) => (context?.moduleKey === ADMIN_MODULE || context?.extension?.type === "jira:adminPage" ? null : "This can be changed only from the Proof of Done settings page (Jira admins).");

/** Refusal unless Jira's own permission check (asked as the person) says they are a Jira admin. Fails closed. */
export const jiraAdminRefusal = (perms) => (perms?.permissions?.ADMINISTER?.havePermission ? null : "Only a Jira admin can change Proof of Done settings.");
