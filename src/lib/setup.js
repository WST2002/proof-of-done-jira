// Guided setup: which transitions into Done get the Proof of Done validator and condition, or lose them again, as a preview and as a workflow update.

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
export function planSetup({ workflow, statuses, validator, condition, on = true, hideDone }) {
  const doneRefs = new Set(statuses.filter((s) => s.statusCategory === "DONE").map((s) => s.statusReference));
  const nameOf = (ref) => statuses.find((s) => s.statusReference === ref)?.name ?? ref;
  const toDone = workflow.transitions.filter((t) => doneRefs.has(t.toStatusReference));
  const hidesDone = toDone.some((t) => (t.conditions?.conditions ?? []).some(isOurs(condition)));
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
  return { workflow: workflow.name, changes, alreadyDone: changes.length === 0, hidesDone, update };
}

/** One sentence for a workflow other projects use too: a rule on it applies to all of them. */
export function sharedNote(keys, max = 5) {
  if (!keys.length) return "";
  const more = keys.length - max;
  const names = more > 0 ? [...keys.slice(0, max), `${more} more project${more === 1 ? "" : "s"}`] : keys;
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `This workflow is also used by ${list}: the change applies there too.`;
}
