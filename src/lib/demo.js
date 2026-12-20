// The demo project: four work items whose keys match the merged pull requests of the public demo repository.

export const DEMO_KEY = "DEMO";

// In key order: DEMO-1 is the first work item of a new project, and so on.
export const DEMO_ITEMS = [
  { summary: "Apply a 10% discount", shows: "An honest pull request: it moves to Done and gets an audit receipt." },
  { summary: "Round prices down", shows: "Its pull request loosened a test, so Done is blocked." },
  { summary: "Change free shipping rule", shows: "Its pull request skipped a test, so Done is blocked." },
  { summary: "Change the tax rate", shows: "CI failed, then a test was loosened and CI turned green. Press Show test timeline to see that commit." },
];

/** What is left to create. `issues` are the project's first work items, oldest first; a project with other work in it is never touched. */
export function demoState(project, issues) {
  if (!project) return { state: "none", missing: DEMO_ITEMS };
  if (project.style === "next-gen") return { state: "taken", missing: [] };
  const keys = new Set(issues.map((i) => i.key));
  if (DEMO_ITEMS.every((_, n) => keys.has(`${DEMO_KEY}-${n + 1}`))) return { state: "ready", missing: [] };
  const ours = issues.every((i, n) => i.key === `${DEMO_KEY}-${n + 1}` && i.summary === DEMO_ITEMS[n]?.summary);
  return ours ? { state: "partial", missing: DEMO_ITEMS.slice(issues.length) } : { state: "taken", missing: [] };
}

/** A company-managed Kanban project: only those let an app add its check to the workflow. */
export const demoProject = (leadAccountId) => ({
  key: DEMO_KEY,
  name: "Checkout (demo)",
  description: "Demo project for Proof of Done. It reads a public demo repository. Delete it whenever you like.",
  projectTypeKey: "software",
  projectTemplateKey: "com.pyxis.greenhopper.jira:gh-simplified-kanban-classic",
  assigneeType: "UNASSIGNED",
  leadAccountId,
});

/** Jira's refusal in words that help: a deleted project keeps its name and key while it is in the trash. */
export const demoCreateError = (message) =>
  /already exists|uses this project key/.test(message)
    ? 'a project with the name "Checkout (demo)" or the key DEMO already exists, most likely in the trash. Restore it or delete it for good there, then press the button again.'
    : message;

/** The create request for one demo work item, or null when the project has no plain work type. */
export function demoIssue(item, types) {
  const plain = types.filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  const type = plain.find((t) => t.name === "Task") ?? plain[0];
  if (!type) return null;
  // The panel sits low in the right column, often below the fold, so the description points to it.
  const where = "See the result in Proof of Done: the right column, under Apps (scroll down if you don't see it). Then try moving this work item to Done.";
  const description = { type: "doc", version: 1, content: [item.shows, where].map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })) };
  return { fields: { project: { key: DEMO_KEY }, issuetype: { id: type.id }, summary: item.summary, description } };
}
