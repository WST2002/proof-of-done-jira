// Warn only: a team can start with Proof of Done reporting instead of blocking. In a warn-only project a failed
// check still lets the work item reach Done, and the receipt, panel and dashboard say what would have blocked it.
// An admin switches a project to blocking by taking it off the list, once the team trusts the catches.

const PROJECT = /^[A-Z][A-Z0-9_]+$/;

/** Reads the admin's list ("SHOP, WEB") into project keys and a list of problems. */
export function parseWarnProjects(text) {
  const projects = [];
  const problems = [];
  for (const word of (text ?? "").split(/[\s,]+/).filter(Boolean)) {
    const key = word.toUpperCase();
    if (!PROJECT.test(key)) problems.push(`Warn only: "${word}" is not a Jira project key like SHOP.`);
    else if (!projects.includes(key)) projects.push(key);
  }
  return { projects, problems };
}

/** The text an admin sees for the saved list. */
export const formatWarnProjects = (projects) => (projects ?? []).join(", ");

/** The check result `v` for work item `key`, let through with the reasons kept when its project is warn only. */
export function applyWarnMode(v, key, warnProjects) {
  const project = String(key).split("-")[0].toUpperCase();
  if (v.done || !(warnProjects ?? []).includes(project)) return v;
  return {
    ...v,
    done: true,
    warned: true,
    message: `Warn only: Proof of Done would block this, but project ${project} is set to warn only, so Done is allowed.\n${v.message}`,
  };
}
