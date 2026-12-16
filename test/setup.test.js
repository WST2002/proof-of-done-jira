import { test } from "node:test";
import assert from "node:assert/strict";
import { planSetup, sharedNote } from "../src/lib/setup.js";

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
