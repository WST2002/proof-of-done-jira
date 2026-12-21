// Work item panel: the same check the Done transition runs, shown before anyone tries to move the work item.
import React, { useEffect, useState } from "react";
import ForgeReconciler, { Box, Button, Code, CodeBlock, Inline, Link, LinkButton, Lozenge, SectionMessage, Stack, Strong, Text, TextArea, useProductContext } from "@forge/react";
import { Loading } from "./loading.jsx";
import { invoke } from "@forge/bridge";
import { applyCommand } from "../lib/apply.js";

const CHECK_STATE = (c) => (c.conclusion === "success" ? "success" : c.status !== "completed" ? "inprogress" : c.conclusion === "skipped" || c.conclusion === "neutral" ? "default" : "removed");
// With the time zone named, so the panel time is easy to match with the receipt (which is in UTC).
// Local time, plus UTC when they differ: the receipt comment is in UTC, so both can be matched at a glance.
const utc = (d) => d.toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const at = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  const local = d.toLocaleString(undefined, { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short", timeZoneName: "short" });
  return d.getTimezoneOffset() ? `${local} (${utc(d)}\u00a0UTC)` : local;
};

// The restored test may fail because of a real bug, or because the work item changed the behaviour on purpose.
const RESTORE_ADVICE = "If the restored test now fails, decide which is right. If the work item changed this behaviour on purpose, update the expected value in the test; otherwise fix the code. Never loosen or skip the check.";

// What the work item needs, in the words a person would use.
function headline(result, key) {
  if (result.failed || (!result.done && result.repo && !result.problems?.length)) return { appearance: "warning", title: "Could not check, so Done stays blocked", body: result.message };
  if (result.warned) {
    const reason = result.reason ?? result.message?.split("\n").slice(1).join(" ");
    const next = result.problems?.length || !reason ? "Fix the points below, or press Check again after a fix." : reason;
    return { appearance: "warning", title: "Would be blocked: this project is warn only", body: `Done is allowed because a Jira admin set this project to warn only. ${next} An admin can switch on blocking in Proof of Done settings.` };
  }
  if (result.overridden) return { appearance: "warning", title: "Let through by a recorded override", body: `The check found the problems below, and an admin let this work item through. Reason: ${result.overridden.reason}` };
  if (result.skipped) return { appearance: "success", title: result.inDone ? "Done: no code needed" : "No code needed", body: result.message };
  if (result.done && result.inDone) return { appearance: "success", title: "Done, and the check passes", body: "Every linked pull request is merged, its checks passed and its tests were kept honest." };
  if (result.done) return { appearance: "success", title: "Ready for Done", body: "Every linked pull request is merged, its checks passed and its tests were kept honest, so it can move to Done." };
  if (result.problems?.some((p) => p.kind === "no-pr")) return { appearance: "warning", title: "Can't move to Done yet: no pull request", body: `Put ${key} in a pull request title or branch name, for example "${key}: short description of the change". ${result.skipLabel === "" ? "Then" : `If this work needs no code, add the label ${result.skipLabel ?? "no-code"} to the work item, then`} press Check again.` };
  if (!result.repo) return { appearance: "information", title: "Not set up yet", body: result.message };
  if (result.problems?.length && result.problems.every((p) => p.kind === "no-review")) return { appearance: "warning", title: "Waiting for a review", body: "This project needs a teammate to approve a pull request that changes tests. Ask someone to read the test changes and approve it, then press Check again." };
  const tampered = result.problems?.filter((p) => p.kind === "tampering") ?? [];
  if (tampered.length) {
    const merged = result.prs?.length && result.prs.every((pr) => pr.merged);
    const where = merged ? `in a new pull request with ${key} in its title, because the old ${tampered.length > 1 ? "ones are" : "one is"} merged` : tampered.length > 1 ? "in each pull request" : "in the pull request";
    const many = tampered.flatMap((p) => p.evidence ?? []).length > 1;
    return { appearance: "error", title: "Blocked: the tests were changed to pass", body: `CI may be green, but these changes make the tests prove less than before. Next: put ${many ? "each one" : "it"} right with the ${many ? "steps or patches" : "step or patch"} below, ${where}. Then press Check again.` };
  }
  return { appearance: "warning", title: "Not done yet", body: "Next: fix the points below, then press Check again." };
}

function Evidence({ items, url, label }) {
  return (
    <Stack space="space.100">
      {items.map((e, i) => (
        <Box key={i} padding="space.100" backgroundColor="color.background.accent.red.subtlest">
          <Stack space="space.050">
            <Text>
              <Strong>{`${e.file}${e.line ? `:${e.line}` : ""}`}</Strong> {e.says}
            </Text>
            {e.before ? (
              <Text>
                Before: <Code>{e.before}</Code>
              </Text>
            ) : null}
            {e.after ? (
              <Text>
                {e.before ? "After: " : ""}
                <Code>{e.after}</Code>
              </Text>
            ) : null}
            {e.removed?.map((x, j) => (
              <Text key={j}>
                Removed: <Code>{x}</Code>
              </Text>
            ))}
            {e.more ? <Text>{`and ${e.more} more`}</Text> : null}
            {e.why ? <Text>{e.why}</Text> : null}
            {e.step ? (
              <Text>
                <Strong>Next:</Strong> {e.step}
              </Text>
            ) : null}
            {e.restore ? (
              <Stack space="space.050">
                <Text>
                  <Strong>Restore this check:</Strong>{" "}
                  {e.kind === "skipped" ? "this patch makes the test run again." : "this patch puts the exact line back."} Paste the whole block into a bash terminal (Git Bash on Windows) at the repository root.
                </Text>
                <CodeBlock language="bash" text={applyCommand(e.restore)} showLineNumbers={false} shouldWrapLongLines />
                <Text>{RESTORE_ADVICE}</Text>
              </Stack>
            ) : null}
            {e.restoredAbove ? <Text>The restore patch above puts this check back too.</Text> : null}
          </Stack>
        </Box>
      ))}
      {url ? (
        <LinkButton appearance="primary" href={url} target="_blank">
          {label}
        </LinkButton>
      ) : null}
    </Stack>
  );
}


// Shown before the first pull request is linked, so a new user knows what the box is for.
const WHY_CARD = "CI can turn green because a test was skipped, deleted or loosened. Proof of Done reads each pull request linked to this work item and keeps it out of Done until the tests still prove what they proved before.";

const CI = { passed: ["success", "CI passed"], failed: ["removed", "CI failed"], running: ["inprogress", "CI running"], none: ["default", "no CI"] };

function Timeline({ number }) {
  const [t, setT] = useState(null);
  const [open, setOpen] = useState(false);
  const load = async () => {
    setOpen(true);
    if (t) return;
    try {
      setT(await invoke("timeline", { number }));
    } catch (e) {
      setT({ ok: false, message: `Could not read the commits: ${e.message}` });
    }
  };
  if (!open) return <Inline><Button onClick={load}>Show test timeline</Button></Inline>;
  if (!t) return <Loading label="Reading each commit" />;
  if (!t.ok) return <Text>{t.message}</Text>;
  return (
    <Stack space="space.075">
      <Inline space="space.100" alignBlock="center" spread="space-between">
        <Strong>Test timeline</Strong>
        <Button appearance="subtle" onClick={() => setOpen(false)}>Hide</Button>
      </Inline>
      {t.entries.map((e) => (
        <Stack key={e.sha} space="space.050">
          <Inline space="space.075" alignBlock="center" shouldWrap>
            <Code>{e.short}</Code>
            <Text>{e.title}</Text>
            <Lozenge appearance={CI[e.ci][0]}>{CI[e.ci][1]}</Lozenge>
            {e.findings.length ? <Lozenge appearance="removed">{e.findings.map((f) => f.says).join(", ")}</Lozenge> : <Lozenge appearance="success">tests kept</Lozenge>}
          </Inline>
          {e.note ? <SectionMessage appearance="warning" title={e.note} /> : null}
        </Stack>
      ))}
    </Stack>
  );
}

// For a wrong block: a project admin lets the work item through with a reason. The app checks the permission,
// keeps the reason on the work item and drops the override as soon as a pull request gets a new commit.
function Override({ onDone }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (!open) return <Inline><Button appearance="subtle" onClick={() => setOpen(true)}>Wrong block? Override</Button></Inline>;
  const send = async () => {
    setBusy(true);
    try {
      const r = await invoke("override", { reason });
      if (r.ok) onDone(r.result);
      else setNote(r.message);
    } catch (e) {
      setNote(`The override did not go through (${e.message}).`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack space="space.075">
      <Text>Why is this work done anyway? Write at least 10 characters. The reason is posted on the work item with your name and listed on the project's Proof of Done dashboard. The work item can then move to Done; a new commit on the pull request ends the override.</Text>
      <TextArea onChange={(e) => setReason(e.target.value)} minimumRows={2} placeholder="For example: rounding change approved by finance, see FIN-12" />
      <Inline space="space.100" shouldWrap>
        <Button appearance="warning" onClick={send} isDisabled={busy || reason.trim().length < 10}>
          {busy ? "Saving…" : "Override with this reason"}
        </Button>
        <Button appearance="subtle" onClick={() => setOpen(false)}>Cancel</Button>
      </Inline>
      {note ? <Text>{note}</Text> : null}
    </Stack>
  );
}

// A block becomes the next piece of work: a task with the file, the line and the check before and after written in.
function FixTask() {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      setState(await invoke("fixTask"));
    } catch (e) {
      setState({ ok: false, message: `The task was not created (${e.message}).` });
    } finally {
      setBusy(false);
    }
  };
  if (state?.ok) {
    return (
      <Stack space="space.050">
        <Inline space="space.075" alignBlock="center">
          <Lozenge appearance="success">{state.existing ? "fix task already open" : "fix task created"}</Lozenge>
          <Link href={`/browse/${state.key}`}>{state.key}</Link>
        </Inline>
        <Text>{state.note}</Text>
      </Stack>
    );
  }
  return (
    <Stack space="space.050">
      <Inline space="space.100">
        <Button onClick={create} isDisabled={busy}>
          {busy ? "Creating…" : "Create a task to fix this"}
        </Button>
      </Inline>
      {state?.message ? <Text>{state.message}</Text> : null}
    </Stack>
  );
}

function Panel() {
  const context = useProductContext();
  const key = context?.extension?.issue?.key ?? "this work item";
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(true);
  const [rechecked, setRechecked] = useState("");

  const verdictOf = (r) => (r ? headline(r, key).title : "");
  const run = async () => {
    setBusy(true);
    const before = result;
    try {
      const next = await invoke("check");
      setResult(next);
      if (before) setRechecked(verdictOf(next) === verdictOf(before) ? `Checked again: still "${verdictOf(next)}". Only merged pull requests count, not local changes.` : `Checked again: now "${verdictOf(next)}".`);
    } catch (e) {
      setResult({ failed: true, done: false, problems: [], message: `The check did not finish (${e.message}).` });
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    run();
  }, []);

  if (busy && !result) return <Loading label="Checking the linked pull requests" />;

  const head = headline(result, key);
  const tampering = (result.problems ?? []).filter((p) => p.kind === "tampering" && p.evidence?.length);
  // A warn-only item lists every reason here, also "no pull request", since nothing else on the panel says it.
  const others = (result.problems ?? []).filter((p) => !tampering.includes(p) && (result.warned || p.kind !== "no-pr"));

  return (
    <Stack space="space.150">
      <SectionMessage appearance={head.appearance} title={head.title}>
        {head.body ? <Text>{head.body}</Text> : null}
        {!result.done && !result.warned && !result.overridden && !result.skipped ? <Text>Until this is fixed, Jira refuses a move to Done, or hides Done in the status menu.</Text> : null}
        {others.length ? (
          <Stack space="space.050">
            {others.map((p, i) => (
              <Text key={i}>• {p.text}</Text>
            ))}
          </Stack>
        ) : null}
      </SectionMessage>

      {result.problems?.some((p) => p.kind === "no-pr") || (!result.repo && !result.skipped) ? (
        <SectionMessage appearance="discovery" title="Why Proof of Done">
          <Text>{WHY_CARD}</Text>
        </SectionMessage>
      ) : null}

      {tampering.map((t, i) => (
        <Evidence key={i} items={t.evidence} url={t.url} label={tampering.length > 1 ? `Open pull request #${t.pr}` : "Open the pull request"} />
      ))}

      {!result.done && !result.failed && result.prs?.length ? <FixTask /> : null}

      {!result.done && !result.failed && result.prs?.length ? <Override onDone={(r) => { setRechecked(""); setResult(r); }} /> : null}

      {result.warnings?.length ? (
        <SectionMessage appearance="information" title="Heads-up (not blocking)">
          <Stack space="space.050">
            {result.warnings.map((w, i) => (
              <Text key={i}>• {w.text}</Text>
            ))}
          </Stack>
        </SectionMessage>
      ) : null}

      {result.prs?.map((pr) => (
        <Box key={pr.number} padding="space.100" backgroundColor="color.background.neutral.subtle">
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Link href={pr.url} openNewTab>
                PR #{pr.number}
              </Link>
              <Lozenge appearance={pr.merged ? "success" : "moved"}>{pr.merged ? "merged" : "not merged"}</Lozenge>
              <Text>{pr.files === 1 ? "1 file" : `${pr.files} files`}</Text>
              {pr.ai ? <Lozenge appearance="new">{`commits credit ${pr.ai}`}</Lozenge> : null}
            </Inline>
            <Timeline number={pr.number} />
            <Inline space="space.075" shouldWrap>
              {pr.checks.length ? pr.checks.map((c, i) => <Lozenge key={i} appearance={CHECK_STATE(c)}>{`check ${c.name}: ${c.conclusion ?? c.status}`}</Lozenge>) : <Lozenge appearance="removed">no CI checks</Lozenge>}
            </Inline>
          </Stack>
        </Box>
      ))}

      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Button appearance="primary" onClick={run} isDisabled={busy}>
          {busy ? "Checking…" : "Check again"}
        </Button>
        <Text>
          {result.checkedAt ? `Checked ${at(result.checkedAt)}` : ""}
          {result.prs?.[0]?.sha ? ` at commit ${result.prs[0].sha.slice(0, 7)}` : ""}
          {result.repo ? ` · ${result.repo}` : ""}
        </Text>
      </Inline>
      {rechecked && !busy ? <Text><Strong>{rechecked}</Strong></Text> : null}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Panel />
  </React.StrictMode>,
);
