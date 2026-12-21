import test from "node:test";
import assert from "node:assert/strict";
import { DEMO_ITEMS, demoState, demoProject, demoIssue, demoCreateError } from "../src/lib/demo.js";

const items = (n) => DEMO_ITEMS.slice(0, n).map((i, k) => ({ key: `DEMO-${k + 1}`, summary: i.summary }));
const classic = { key: "DEMO", style: "classic" };

test("no DEMO project: everything is created", () => {
  assert.deepEqual(demoState(null, []), { state: "none", missing: DEMO_ITEMS });
});

test("a run that stopped half way continues with the missing work items only", () => {
  assert.deepEqual(demoState(classic, []), { state: "partial", missing: DEMO_ITEMS });
  assert.deepEqual(demoState(classic, items(2)), { state: "partial", missing: DEMO_ITEMS.slice(2) });
});

test("four or more work items DEMO-1 to DEMO-4: ready, whatever their names are", () => {
  assert.deepEqual(demoState(classic, items(4)), { state: "ready", missing: [] });
  assert.equal(demoState(classic, [1, 2, 3, 4, 5].map((n) => ({ key: `DEMO-${n}`, summary: "made by hand" }))).state, "ready");
});

test("a DEMO project with other people's work in it is never written to", () => {
  assert.deepEqual(demoState(classic, [{ key: "DEMO-1", summary: "Quarterly plan" }]), { state: "taken", missing: [] });
  assert.deepEqual(demoState(classic, [{ key: "DEMO-7", summary: DEMO_ITEMS[0].summary }]), { state: "taken", missing: [] });
  assert.deepEqual(demoState({ key: "DEMO", style: "next-gen" }, []), { state: "taken", missing: [] });
});

test("the project is company-managed, so the app can add its check to the workflow", () => {
  const p = demoProject("acc-1");
  assert.equal(p.key, "DEMO");
  assert.equal(p.projectTypeKey, "software");
  assert.equal(p.projectTemplateKey, "com.pyxis.greenhopper.jira:gh-simplified-kanban-classic");
  assert.equal(p.leadAccountId, "acc-1");
});

test("each work item uses a normal work type and says what it shows", () => {
  const body = demoIssue(DEMO_ITEMS[1], [{ id: "1", name: "Epic", hierarchyLevel: 1 }, { id: "2", name: "Sub-task", subtask: true, hierarchyLevel: -1 }, { id: "3", name: "Story", hierarchyLevel: 0 }, { id: "4", name: "Task", hierarchyLevel: 0 }]);
  assert.equal(body.fields.project.key, "DEMO");
  assert.equal(body.fields.issuetype.id, "4");
  assert.equal(body.fields.summary, DEMO_ITEMS[1].summary);
  assert.match(JSON.stringify(body.fields.description), /loosened/);
  assert.equal(demoIssue(DEMO_ITEMS[0], [{ id: "1", name: "Epic", hierarchyLevel: 1 }, { id: "9", name: "Aufgabe", hierarchyLevel: 0 }]).fields.issuetype.id, "9");
  assert.equal(demoIssue(DEMO_ITEMS[0], [{ id: "2", name: "Sub-task", subtask: true }]), null);
});

test("a demo project still in Jira's trash is named as the reason, instead of Jira's bare \"already exists\"", () => {
  assert.match(demoCreateError("A project with that name already exists."), /trash/);
  assert.match(demoCreateError("Project 'Checkout (demo)' uses this project key."), /trash/);
  assert.equal(demoCreateError("You cannot create projects."), "You cannot create projects.");
});

test("each demo work item says where the result is, since the right column often needs a scroll", () => {
  const text = JSON.stringify(demoIssue(DEMO_ITEMS[1], [{ id: "3", name: "Task", hierarchyLevel: 0 }]).fields.description);
  assert.match(text, /right column, under Apps/);
});
