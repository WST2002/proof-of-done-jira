// "Create a task to fix this": turns a block into the next piece of work, with the evidence written into it,
// so the person who picks it up knows the file, the line and what the test checked before.
import { applyCommand } from "./apply.js";

const para = (...content) => ({ type: "paragraph", content });
const txt = (text, marks) => (marks ? { type: "text", text, marks } : { type: "text", text });
const link = (text, href) => txt(text, [{ type: "link", attrs: { href } }]);
const bold = (text) => txt(text, [{ type: "strong" }]);
const code = (text) => txt(text, [{ type: "code" }]);
const item = (...content) => ({ type: "listItem", content: [para(...content)] });
const list = (items) => ({ type: "bulletList", content: items });
const diffBlock = (text) => ({ type: "codeBlock", attrs: { language: "bash" }, content: [txt(text)] });

// Before, After and the reason each on their own line, as in the panel.
const BR = { type: "hardBreak" };

/** Summary and description (Atlassian Document Format) of the fix task for blocked work item `key`. */
export function fixTask(key, v) {
  const problems = v.problems ?? [];
  const tampering = problems.filter((p) => p.kind === "tampering");
  const prs = [...new Set(problems.map((p) => p.pr).filter(Boolean))];
  const prText = prs.length ? ` (${prs.map((n) => `PR #${n}`).join(", ")})` : "";
  const summary = tampering.length ? `Restore the tests changed to pass for ${key}${prText}` : `Fix what keeps ${key} out of Done${prText}`;

  const content = [para(txt("Proof of Done blocked "), bold(key), txt(" from moving to Done. This task is the work to fix it."))];
  const others = problems.filter((p) => p.kind !== "tampering");
  if (others.length) content.push(para(bold("What is missing")), list(others.map((p) => item(txt(p.text)))));
  for (const p of tampering) {
    content.push(para(bold("Tests changed to pass"), txt(" in "), p.url ? link(`PR #${p.pr}`, p.url) : txt(`PR #${p.pr}`)));
    content.push(list((p.evidence ?? []).map((e) => item(
      bold(`${e.file}${e.line ? `:${e.line}` : ""}`),
      txt(` ${e.says}.`),
      ...(e.before ? [BR, txt("Before: "), code(e.before)] : []),
      ...(e.after ? [BR, ...(e.before ? [txt("After: ")] : []), code(e.after)] : []),
      ...(e.removed ? [txt(" Removed: "), ...e.removed.flatMap((x, i) => [...(i ? [txt(", ")] : []), code(x)]), ...(e.more ? [txt(` and ${e.more} more`)] : []), txt(".")] : []),
      ...(e.why ? [BR, txt(e.why)] : []),
      ...(e.step ? [txt(` ${e.step}`)] : []),
    ))));
    // The exact checks to put back, as a patch on the pull request's version of each file.
    const restores = (p.evidence ?? []).filter((e) => e.restore);
    if (restores.length) {
      content.push(para(bold(restores.length > 1 ? "Restore these checks" : "Restore this check"), txt(`: paste ${restores.length > 1 ? "each block" : "the block"} into a bash terminal at the repository root (Git Bash on Windows). If the restored test then fails, decide which is right: if this work item changed the behaviour on purpose, update the expected value in the test; otherwise fix the code. Never loosen or skip the check.`)));
      for (const e of restores) content.push(diffBlock(applyCommand(e.restore)));
    }
  }
  content.push(para(bold("When it is fixed: "), txt(`put ${key} and this task's key in the fix pull request's title or branch (for example "${key}: restore the test"), merge it with green CI, then press Check again on ${key}.`)));
  content.push(para(txt("Created by Proof of Done.", [{ type: "em" }])));
  return { summary: summary.length > 250 ? `${summary.slice(0, 249)}…` : summary, description: { type: "doc", version: 1, content } };
}

/** The issue type to create: a sub-task of the blocked work item when the project has one (and the work item is not
 *  a sub-task itself), else a Task (or any standard type). */
export function pickIssueType(types, { parentIsSubtask = false } = {}) {
  const usable = (types ?? []).filter((t) => !t.hierarchyLevel || t.hierarchyLevel <= 0);
  const sub = parentIsSubtask ? null : usable.find((t) => t.subtask);
  if (sub) return { id: sub.id, name: sub.name, subtask: true };
  const standard = usable.filter((t) => !t.subtask);
  const task = standard.find((t) => /^task$/i.test(t.name)) ?? standard[0];
  return task ? { id: task.id, name: task.name, subtask: false } : null;
}

/** The line under "fix task created": where the task shows on the work item, which depends on how it was made. */
export function fixTaskNote({ existing, subtask }) {
  const where = subtask === true ? "Subtasks" : subtask === false ? "Linked work items" : "";
  if (existing) return where ? `It is listed under ${where}, with the evidence and the steps to close it.` : "Open it from the link for the evidence and the steps to close it.";
  return `It has the evidence and the steps to close it. Reload the page to see it under ${where || "Subtasks or Linked work items"}.`;
}
