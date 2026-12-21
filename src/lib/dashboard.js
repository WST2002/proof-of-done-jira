// The project dashboard: from the work items Jira returns (with their Proof of Done records), the numbers and
// lists a team lead needs: what is blocked now, what warn-only mode let through, which test shortcuts were caught,
// and who overrode what, and why.

// Plain names for each kind of block, for the override-rate table.
const KIND_LABEL = {
  tampering: "Tests changed to pass",
  "not-merged": "Pull request not merged",
  "check-failed": "CI check failed",
  "check-pending": "CI check still running",
  "no-checks": "No CI check ran",
  "no-test-change": "Code changed with no test change",
  "ai-no-assertion": "AI-credited work with no new exact assertion",
  "no-review": "Test changes not reviewed",
  "no-pr": "No pull request",
  "read-failed": "Pull requests could not be read",
};
const percent = (part, whole) => (whole ? Math.round((100 * part) / whole) : 0);

/**
 * issues: [{ key, summary, status, statusCategory, record }] where `record` is the saved check (see record.js),
 * possibly missing. `override` is only set by older tests; overrides now come from the saved record.
 */
// A record with no problems that did not pass was saved while the project had no repository ("not set up").
// Once a repository is set, that reason is out of date, so the work item counts as not checked yet.
const beforeSetup = (r) => !r.passed && !r.problems && !(r.kinds ?? []).length;

export function summarize(issues, { configured = false } = {}) {
  const checked = issues.filter((i) => i.record && !(configured && beforeSetup(i.record)));
  // New records say whether the override still applies (a new commit voids it); older records only had `passed`.
  const overrideOf = (i) => (i.record?.kinds ? i.record.overridden : i.record?.overridden ?? (i.override?.reason ? i.override : null));
  const blocked = checked.filter((i) => !i.record.passed && !overrideOf(i));
  const warned = checked.filter((i) => i.record.passed && i.record.warned && !overrideOf(i));
  const caught = checked.filter((i) => (i.record.kinds ?? []).includes("tampering"));
  const overrides = issues.filter((i) => overrideOf(i)).map((i) => ({ ...i, override: overrideOf(i) }));
  // How often each kind of block gets overridden: a check overridden again and again is noisy, or the team is
  // under deadline pressure. Either way a team lead should look. Only work items that hit a block count.
  const hits = checked.filter((i) => !i.record.passed || i.record.warned || overrideOf(i));
  const kinds = [...new Set(hits.flatMap((i) => i.record.kinds ?? []))];
  const overrideRates = overrides.length
    ? kinds
        .map((kind) => {
          const withKind = hits.filter((i) => (i.record.kinds ?? []).includes(kind));
          const overridden = withKind.filter((i) => overrideOf(i)).length;
          return { kind, label: KIND_LABEL[kind] ?? kind, blocks: withKind.length, overridden, rate: percent(overridden, withKind.length) };
        })
        .filter((r) => r.overridden)
        .sort((a, b) => b.overridden - a.overridden || b.rate - a.rate)
    : [];
  const row = (i) => ({ key: i.key, summary: i.summary, status: i.status, statusCategory: i.statusCategory });
  return {
    counts: {
      checked: checked.length,
      ready: checked.filter((i) => i.record.passed && !i.record.skipped && !i.record.warned && !overrideOf(i)).length,
      blocked: blocked.length,
      caught: caught.length,
      overridden: overrides.length,
      warned: warned.length,
      noCode: checked.filter((i) => i.record.skipped).length,
      unchecked: issues.length - checked.length,
    },
    blocked: blocked.map((i) => ({ ...row(i), blocker: i.record.blocker ?? "", checkedAt: i.record.checkedAt })),
    warned: warned.map((i) => ({ ...row(i), blocker: i.record.blocker ?? "", checkedAt: i.record.checkedAt })),
    caught: caught.map((i) => ({ ...row(i), caught: i.record.caught ?? [] })),
    overrides: overrides.map((i) => ({ ...row(i), reason: i.override.reason, accountId: i.override.accountId, at: i.override.at })),
    overrideRates,
  };
}

/** Per-project counts for the settings page, busiest project first. */
export function byProject(issues, configured = () => false) {
  const groups = new Map();
  for (const i of issues) {
    const project = i.key.split("-")[0];
    if (!groups.has(project)) groups.set(project, []);
    groups.get(project).push(i);
  }
  return [...groups.entries()]
    .map(([project, list]) => {
      const c = summarize(list, { configured: configured(project) }).counts;
      return { project, ...c, overrideRate: percent(c.overridden, c.blocked + c.overridden) };
    })
    .filter((p) => p.checked)
    .sort((a, b) => b.checked - a.checked || a.project.localeCompare(b.project));
}
