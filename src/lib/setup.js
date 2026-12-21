// Guided setup: which transitions into Done get the Proof of Done validator and condition, or lose them again, as a preview and as a workflow update.

// Jira lists the rules of every installed environment of the app (a site can have production and development):
// pick this environment's own rule, so a workflow never gets another environment's check.
export function ownRule(rules, type, key, environmentAri) {
  const env = String(environmentAri ?? "").split("/").slice(-2).join("/");
  const matches = (rules ?? []).filter((r) => r.ruleType === type && r.id?.endsWith(`/static/${key}`));
  if (!env.includes("/")) return matches[0];
  const own = matches.find((r) => r.id.includes(`/${env}/static/`));
  // Rules of this app named by environment, none of them ours: another environment's check is never taken. Rules named some
  // other way are matched by their key alone.
  const app = env.split("/")[0];
  return own ?? (matches.some((r) => r.id.includes(`/${app}/`)) ? undefined : matches[0]);
}

const isOurs = (rule) => (r) => r.ruleKey === rule.ruleKey && r.parameters?.key === rule.id;
const asRule = (rule) => ({ ruleKey: rule.ruleKey, parameters: { key: rule.id } });

// Puts our rule into a rule list or takes it out; every other rule keeps its place.
function change(list, rule, wanted) {
  const now = list ?? [];
  const there = now.some(isOurs(rule));
  if (there === wanted) return { list: now, did: null };
  return wanted ? { list: [...now, asRule(rule)], did: "add" } : { list: now.filter((r) => !isOurs(rule)(r)), did: "remove" };
}

/**
 * workflow and statuses from POST /rest/api/3/workflows; validator/condition are this app's rules from /workflows/capabilities.
 * on: false takes the check off. hideDone left out keeps hiding Done as it is now.
 */
export const NOT_FINISHED = /^\W*(declin|cancel|reject|won.?t\b|duplicate|abandon|obsolete|fail)/i;

export function planSetup({ workflow, statuses, validator, condition, on = true, hideDone }) {
  const doneRefs = new Set(statuses.filter((s) => s.statusCategory === "DONE").map((s) => s.statusReference));
  const nameOf = (ref) => statuses.find((s) => s.statusReference === ref)?.name ?? ref;
  // A "done" status that ends work without finishing it (Declined, Cancelled, Won't do) needs no merged pull request.
  const notFinished = (t) => NOT_FINISHED.test(t.name) || NOT_FINISHED.test(nameOf(t.toStatusReference));
  const toDone = workflow.transitions.filter((t) => doneRefs.has(t.toStatusReference) && !(on && notFinished(t)));
  const hidesDone = toDone.some((t) => (t.conditions?.conditions ?? []).some(isOurs(condition)));
  const hasCheck = hidesDone || toDone.some((t) => (t.validators ?? []).some(isOurs(validator)));
  const hide = on && (hideDone ?? hidesDone);
  const changes = [];
  const transitions = workflow.transitions.map((t) => {
    if (!toDone.includes(t)) return t;
    const v = change(t.validators, validator, on);
    const c = change(t.conditions?.conditions, condition, hide);
    const did = (what) => [v.did === what && "validator", c.did === what && "condition"].filter(Boolean);
    if (!v.did && !c.did) return t;
    changes.push({ transition: t.name, to: nameOf(t.toStatusReference), add: did("add"), remove: did("remove") });
    const groups = t.conditions?.conditionGroups ?? [];
    const conditions = !c.did ? t.conditions : c.list.length || groups.length ? { operation: t.conditions?.operation ?? "ALL", conditionGroups: groups, conditions: c.list } : null;
    return { ...t, validators: v.list, conditions };
  });
  const update = {
    statuses: statuses.map(({ id, name, statusCategory, statusReference }) => ({ id, name, statusCategory, statusReference })),
    workflows: [{ id: workflow.id, version: workflow.version, statuses: workflow.statuses, transitions, description: workflow.description }],
  };
  return { workflow: workflow.name, changes, alreadyDone: changes.length === 0, hidesDone, hasCheck, update };
}

/** Every changed workflow in one request: Jira takes all of them or none, so a refusal never leaves a project half set up. */
export function oneUpdate(plans) {
  const changed = plans.filter((p) => !p.alreadyDone);
  return changed.length ? { statuses: changed[0].update.statuses, workflows: changed.flatMap((p) => p.update.workflows) } : null;
}

const listed = (names) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** What changes in one workflow, in words, with the transitions that change the same way on one line. */
export function changeLines(changes) {
  const line = (what, rule, words) => {
    const names = [...new Set(changes.filter((c) => c[what].includes(rule)).map((c) => `"${c.transition}"`))];
    return names.length ? `${listed(names)} ${words}.` : null;
  };
  return [
    line("add", "validator", "will run the check"),
    line("add", "condition", "will be hidden while the last check failed"),
    line("remove", "validator", "will no longer run the check"),
    line("remove", "condition", "will no longer be hidden after a failed check"),
  ].filter(Boolean);
}

/** One sentence for a workflow other projects use too: a rule on it applies to all of them. */
export function sharedNote(keys, max = 5) {
  if (!keys.length) return "";
  const more = keys.length - max;
  const names = more > 0 ? [...keys.slice(0, max), `${more} more project${more === 1 ? "" : "s"}`] : keys;
  return `This workflow is also used by ${listed(names)}: the change applies there too.`;
}
