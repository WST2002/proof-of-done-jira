import { test } from "node:test";
import assert from "node:assert/strict";
import { planSetup, sharedNote, changeLines, oneUpdate, ownRule } from "../src/lib/setup.js";

const VAL = { ruleKey: "forge:expression-validator", id: "ari:x/static/proof-of-done-validator" };
const COND = { ruleKey: "forge:expression-condition", id: "ari:x/static/proof-of-done-condition" };
const statuses = [
  { id: "10001", name: "Done", statusReference: "10001", statusCategory: "DONE" },
  { id: "3", name: "In Progress", statusReference: "3", statusCategory: "IN_PROGRESS" },
];
const workflow = {
  id: "wf1", name: "Software Simplified Workflow for Project SHOP", version: { versionNumber: 3, id: "v3" }, statuses: [{ statusReference: "10001" }, { statusReference: "3" }],
  transitions: [
    { id: "41", name: "Done", toStatusReference: "10001", validators: [], conditions: null, actions: [] },
    { id: "31", name: "In Progress", toStatusReference: "3", validators: [], conditions: null, actions: [] },
  ],
};

test("the plan lists every transition into a Done status and what will be added", () => {
  const plan = planSetup({ workflow, statuses, validator: VAL, condition: COND, hideDone: true });
  assert.deepEqual(plan.changes, [{ transition: "Done", to: "Done", add: ["validator", "condition"], remove: [] }]);
  assert.equal(plan.alreadyDone, false);
});

test("the update adds the validator and condition only to Done transitions and keeps the rest", () => {
  const { update } = planSetup({ workflow, statuses, validator: VAL, condition: COND, hideDone: true });
  const done = update.workflows[0].transitions.find((t) => t.id === "41");
  const other = update.workflows[0].transitions.find((t) => t.id === "31");
  assert.deepEqual(done.validators, [{ ruleKey: VAL.ruleKey, parameters: { key: VAL.id } }]);
  assert.deepEqual(done.conditions.conditions, [{ ruleKey: COND.ruleKey, parameters: { key: COND.id } }]);
  assert.deepEqual(other.validators, []);
  assert.equal(update.workflows[0].version.id, "v3");
});

test("a workflow that already has both is reported as already set up", () => {
  const set = planSetup({ workflow, statuses, validator: VAL, condition: COND, hideDone: true }).update.workflows[0];
  const plan = planSetup({ workflow: { ...workflow, transitions: set.transitions }, statuses, validator: VAL, condition: COND });
  assert.equal(plan.alreadyDone, true);
  assert.deepEqual(plan.changes, []);
});

test("without hideDone only the validator is added, and a validator-only workflow counts as set up", () => {
  const plan = planSetup({ workflow, statuses, validator: VAL, condition: COND, hideDone: false });
  assert.ok(plan.changes.length > 0);
  assert.ok(plan.changes.every((c) => c.add.length === 1 && c.add[0] === "validator"));
  const set = plan.update.workflows[0];
  assert.ok(set.transitions.every((t) => !(t.conditions?.conditions ?? []).some((c) => c.ruleKey === COND.ruleKey)));
  const again = planSetup({ workflow: { ...workflow, transitions: set.transitions }, statuses, validator: VAL, condition: COND, hideDone: false });
  assert.equal(again.alreadyDone, true);
});

const withBoth = { ...workflow, transitions: planSetup({ workflow, statuses, validator: VAL, condition: COND, hideDone: true }).update.workflows[0].transitions };
const OTHER = { ruleKey: "system:check-permission-validator", parameters: { permissionKey: "ADMINISTER_PROJECTS" } };
const OTHER_COND = { ruleKey: "system:restrict-issue-transition", parameters: { accountIds: "allow-reporter" } };

test("unticking hide Done takes only our condition out again", () => {
  const plan = planSetup({ workflow: withBoth, statuses, validator: VAL, condition: COND, hideDone: false });
  assert.deepEqual(plan.changes, [{ transition: "Done", to: "Done", add: [], remove: ["condition"] }]);
  const done = plan.update.workflows[0].transitions.find((t) => t.id === "41");
  assert.equal(done.conditions, null);
  assert.equal(done.validators.length, 1);
});

test("without a choice the plan keeps hiding Done as it is now", () => {
  assert.equal(planSetup({ workflow: withBoth, statuses, validator: VAL, condition: COND }).alreadyDone, true);
  assert.deepEqual(planSetup({ workflow, statuses, validator: VAL, condition: COND }).changes[0].add, ["validator"]);
  assert.equal(planSetup({ workflow: withBoth, statuses, validator: VAL, condition: COND }).hidesDone, true);
  assert.equal(planSetup({ workflow, statuses, validator: VAL, condition: COND }).hidesDone, false);
});

test("turning it off removes our rules and leaves every other rule in place", () => {
  const mixed = { ...withBoth, transitions: withBoth.transitions.map((t) => (t.id === "41" ? { ...t, validators: [OTHER, ...t.validators], conditions: { ...t.conditions, conditions: [OTHER_COND, ...t.conditions.conditions] } } : t)) };
  const plan = planSetup({ workflow: mixed, statuses, validator: VAL, condition: COND, on: false });
  assert.deepEqual(plan.changes, [{ transition: "Done", to: "Done", add: [], remove: ["validator", "condition"] }]);
  const done = plan.update.workflows[0].transitions.find((t) => t.id === "41");
  assert.deepEqual(done.validators, [OTHER]);
  assert.deepEqual(done.conditions.conditions, [OTHER_COND]);
  assert.equal(planSetup({ workflow, statuses, validator: VAL, condition: COND, on: false }).alreadyDone, true);
});

test("the shared-workflow note names the other projects, and shortens a long list", () => {
  assert.equal(sharedNote([]), "");
  assert.equal(sharedNote(["PAY"]), "This workflow is also used by PAY: the change applies there too.");
  assert.equal(sharedNote(["PAY", "WEB"]), "This workflow is also used by PAY and WEB: the change applies there too.");
  assert.equal(sharedNote(["A", "B", "C", "D", "E", "F", "G"]), "This workflow is also used by A, B, C, D, E and 2 more projects: the change applies there too.");
});

test("a preview says in one line per workflow what changes, however many transitions it has", () => {
  const change = (transition, add = ["validator"], remove = []) => ({ transition, to: "Done", add, remove });
  assert.deepEqual(changeLines([change("Close"), change("Cancel"), change("Close"), change("Complete")]), ['"Close", "Cancel" and "Complete" will run the check.']);
  assert.deepEqual(changeLines([change("Done", ["validator", "condition"])]), ['"Done" will run the check.', '"Done" will be hidden while the last check failed.']);
  assert.deepEqual(changeLines([change("Done", [], ["validator", "condition"])]), ['"Done" will no longer run the check.', '"Done" will no longer be hidden after a failed check.']);
});

test("all workflows go to Jira in one update, so a refusal leaves nothing half done", () => {
  const second = { ...workflow, id: "wf2", name: "Bug workflow" };
  const plans = [workflow, second].map((w) => planSetup({ workflow: w, statuses, validator: VAL, condition: COND }));
  const update = oneUpdate(plans);
  assert.deepEqual(update.workflows.map((w) => w.id), ["wf1", "wf2"]);
  assert.equal(update.statuses.length, 2);
  assert.equal(oneUpdate([planSetup({ workflow: withBoth, statuses, validator: VAL, condition: COND })]), null);
});

test("a plan knows whether the check is on anywhere, so a half set up project can be turned off", () => {
  assert.equal(planSetup({ workflow, statuses, validator: VAL, condition: COND }).hasCheck, false);
  assert.equal(planSetup({ workflow: withBoth, statuses, validator: VAL, condition: COND }).hasCheck, true);
});

test("Declined or Cancel request ends work without finishing it, so it gets no check; turning off still cleans it", () => {
  const st = [...statuses, { id: "20", name: "Declined", statusReference: "20", statusCategory: "DONE" }, { id: "21", name: "Canceled", statusReference: "21", statusCategory: "DONE" }];
  const wf = { ...workflow, statuses: [...workflow.statuses, { statusReference: "20" }, { statusReference: "21" }], transitions: [...workflow.transitions,
    { id: "71", name: "Fail", toStatusReference: "20", validators: [], conditions: null, actions: [] },
    { id: "51", name: "Decline", toStatusReference: "20", validators: [], conditions: null, actions: [] },
    { id: "61", name: "Cancel request", toStatusReference: "21", validators: [{ ruleKey: VAL.ruleKey, parameters: { key: VAL.id } }], conditions: null, actions: [] }] };
  const on = planSetup({ workflow: wf, statuses: st, validator: VAL, condition: COND, hideDone: false });
  assert.deepEqual(on.changes.map((c) => c.transition), ["Done"]);
  const off = planSetup({ workflow: wf, statuses: st, validator: VAL, condition: COND, on: false });
  assert.deepEqual(off.changes.map((c) => c.transition), ["Cancel request"]);
});

test("picks this environment's own rule when Jira lists several environments of the app", () => {
  const rule = (env, kind) => ({ ruleType: kind === "v" ? "Validator" : "Condition", id: `ari:cloud:ecosystem::extension/app1/${env}/static/proof-of-done-${kind === "v" ? "validator" : "condition"}` });
  const rules = [rule("prod", "v"), rule("dev", "v"), rule("prod", "c"), rule("dev", "c")];
  assert.equal(ownRule(rules, "Validator", "proof-of-done-validator", "ari:cloud:ecosystem::environment/app1/dev").id, rules[1].id);
  assert.equal(ownRule(rules, "Condition", "proof-of-done-condition", "ari:cloud:ecosystem::environment/app1/prod").id, rules[2].id);
  // Only another environment's rule listed: none is taken, so a workflow never gets that environment's check.
  assert.equal(ownRule([rules[0]], "Validator", "proof-of-done-validator", "ari:cloud:ecosystem::environment/app1/dev"), undefined);
  // Rule ids that name no environment are matched by their key alone.
  const plain = { ruleType: "Validator", id: "ari:cloud:ecosystem::extension/other-format/static/proof-of-done-validator" };
  assert.equal(ownRule([plain], "Validator", "proof-of-done-validator", "ari:cloud:ecosystem::environment/app1/dev").id, plain.id);
  assert.equal(ownRule(rules, "Validator", "proof-of-done-validator", undefined).id, rules[0].id);
  assert.equal(ownRule([], "Validator", "proof-of-done-validator", "x"), undefined);
});
