// Warn only: a team can start with Proof of Done reporting instead of blocking. In a warn-only project a failed
// check still lets the work item reach Done, and the receipt, panel and dashboard say what would have blocked it.
// An admin switches a project to blocking by taking it off the list, once the team trusts the catches.

const PROJECT = /^[A-Z][A-Z0-9_]+$/;

/** Reads an admin's list of project keys ("SHOP, WEB"); `setting` names it in problems. */
export function parseProjectList(text, setting) {
  const projects = [];
  const problems = [];
  for (const word of (text ?? "").split(/[\s,]+/).filter(Boolean)) {
    const key = word.toUpperCase();
    if (!PROJECT.test(key)) problems.push(`${setting}: "${word}" is not a Jira project key like SHOP.`);
    else if (!projects.includes(key)) projects.push(key);
  }
  return { projects, problems };
}

/** Reads the admin's warn-only list ("SHOP, WEB") into project keys and a list of problems. */
export const parseWarnProjects = (text) => parseProjectList(text, "Warn only");

/** Whether work item `key` (SHOP-12) belongs to one of `projects`, by whole project key. */
export const inProjects = (key, projects) => (projects ?? []).includes(String(key).split("-")[0].toUpperCase());

/** The text an admin sees for the saved list. */
export const formatWarnProjects = (projects) => (projects ?? []).join(", ");

/** The check result `v` for work item `key`, let through with the reasons kept when its project is warn only. */
export function applyWarnMode(v, key, warnProjects) {
  if (v.done || !inProjects(key, warnProjects)) return v;
  const project = String(key).split("-")[0].toUpperCase();
  // "Not done yet" next to "moved to Done" read as a contradiction, so the reasons get their own heading. A check
  // that could not read the host says only that, never "Done is blocked", since Done is allowed here.
  const reason = v.message
    .replace(/^Not done yet:/, "Why it would be blocked:")
    .replace(/, so Done stays blocked until it is back: press Check again in a minute\./, ". Press Check again in a minute.")
    .replace(/, so Done is blocked for now:/, ":")
    // The work item is already let through, so there is nothing to "try again": say what the next check needs.
    .replace(/Fix these, then try again\.$/, "Fix these so the next check passes.")
    .replace(/Link a pull request, then try again\.$/, "Link a pull request so the next check can read it.");
  return {
    ...v,
    done: true,
    warned: true,
    reason,
    message: `Warn only: Proof of Done would block this, but project ${project} is set to warn only, so Done is allowed.\n${reason}`,
  };
}
