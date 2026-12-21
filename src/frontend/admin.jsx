// Admin page: which GitHub repository each Jira project uses, and an optional read-only token.
import React, { useEffect, useState } from "react";
import ForgeReconciler, { Button, Checkbox, Code, ErrorMessage, Heading, HelperMessage, Inline, Label, Link, SectionMessage, Select, Stack, Strong, Text, TextArea, Textfield } from "@forge/react";
import { Loading } from "./loading.jsx";
import { invoke } from "@forge/bridge";
import { DEMO_ITEMS, DEMO_KEY } from "../lib/demo.js";
import { orderProjects } from "../lib/picker.js";

// What to do right after setup, so the first check is one step away.
function TryIt({ project }) {
  return (
    <Stack space="space.050">
      <Strong>Try it now</Strong>
      {project === "DEMO" ? (
        <Text>
          {"1. Open "}
          <Link href="/browse/DEMO-2">DEMO-2</Link>
          {": its pull request loosened a test."}
        </Text>
      ) : (
        <Text>{`1. Open a work item in ${project} whose key is in a pull request's title or branch name.`}</Text>
      )}
      <Text>2. In the work item's right column, open the Proof of Done section: it shows what is missing, with file, line and the patch to restore a weakened test. Press Check again after a change.</Text>
      <Text>3. Move it to Done: it moves only if every check passes.</Text>
      <Text>
        {"4. Or ask the Proof of Done agent in Rovo: "}
        <Code>{project === "DEMO" ? "Is DEMO-2 really done?" : `Is ${project}-<number> really done?`}</Code>
      </Text>
    </Stack>
  );
}

// Preview, then apply: turns the check on or off for the chosen project's transitions into Done.
// Numbered, one action per line: as one paragraph the steps were easy to lose, and step 5 names the right rule
// because "Proof of Done (hide Done while the last check failed)" is listed first among all rules.
const TEAM_STEPS = [
  "Add the project's repository in Step 1 above, if it is not there yet.",
  "Open the project's Space settings: the ••• menu next to its name (Project settings on older sites).",
  "Work types → pick a work type → Edit workflow.",
  "Press Add Rule and open the Validate details tab.",
  "Choose Proof of Done → Select (not \"Proof of Done (hide Done…)\", which is a different rule).",
  "Pick a transition into Done and press Add. Repeat for every transition that ends in Done.",
  "Press Update workflow and Save. If Jira asks which work types to use it for, keep them all.",
  "If other work types use a different workflow, repeat steps 3 to 7 for it.",
];

function Setup({ refresh }) {
  const [projects, setProjects] = useState(null);
  const [project, setProject] = useState(null);
  const [preview, setPreview] = useState(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [hideDone, setHideDone] = useState(false);
  const [off, setOff] = useState(false);
  // What Apply is doing, kept apart from `off`: the re-read after Apply resets `off` while the label is still shown.
  const [applying, setApplying] = useState("");
  const [turnedOff, setTurnedOff] = useState("");
  const [typed, setTyped] = useState("");

  useEffect(() => {
    invoke("projects").then((list) => setProjects(Array.isArray(list) ? list : [])).catch(() => setProjects([]));
  }, [refresh]);

  // hide left out: show the project as it is now.
  const look = async (key, { hide, turnOff = false } = {}) => {
    setProject(key);
    setTurnedOff("");
    setOff(turnOff);
    setPreview(null);
    setProblem("");
    setBusy(true);
    try {
      const p = await invoke("previewSetup", { projectKey: key, hideDone: hide, off: turnOff });
      setPreview(p);
      setHideDone(hide ?? Boolean(p.hidesDone));
    } catch (e) {
      setPreview({ ok: false, message: e.message });
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    setBusy(true);
    setApplying(off ? "Turning it off" : "Turning it on");
    let failed = "";
    try {
      const r = await invoke("applySetup", { projectKey: project, hideDone, off });
      if (!r.ok) failed = r.message;
    } catch (e) {
      failed = e.message;
    }
    const name = preview?.project ?? project;
    await look(project);
    setApplying("");
    setProblem(failed);
    // Without this, turning it off ended with the "Nothing changes until you press Apply" box and no word that it worked.
    if (off && !failed) setTurnedOff(name);
  };

  const options = orderProjects(projects ?? [], typed).map((p) => ({ label: `${p.name} · ${p.key}`, value: p.key }));
  const plans = preview?.plans ?? [];
  const changing = plans.filter((p) => p.lines.length);
  const company = preview?.ok && !preview.teamManaged;
  const isOn = company && plans.length > 0 && !changing.length && !off;
  return (
    <Stack space="space.150">
      <Heading size="small">Step 2: Turn it on for a project</Heading>
      <Text>Pick a project to see its status and what turning it on changes. When someone moves a work item to Done, the check runs and a failed check refuses the move with the reason.</Text>
      <Label labelFor="project">Project</Label>
      <Select inputId="project" options={options} value={options.find((o) => o.value === project) ?? null} onChange={(o) => o && look(o.value)} onInputChange={(text) => setTyped(text ?? "")} isLoading={projects === null} isDisabled={busy} placeholder="Choose a project, or type its name or key" />
      {busy ? <Loading label={applying || "Reading the workflow"} /> : null}
      {turnedOff ? <SectionMessage appearance="information" title={`Proof of Done is off for ${turnedOff}`}><Text>Work items there move to Done without a check. Apply below turns it on again.</Text></SectionMessage> : null}
      {problem ? <SectionMessage appearance="error" title="Could not update the workflow"><Text>{problem}</Text></SectionMessage> : null}
      {preview && !preview.ok ? <SectionMessage appearance="error" title="Could not read the workflow"><Text>{preview.message}</Text></SectionMessage> : null}
      {preview?.ok && preview.teamManaged ? (
        <SectionMessage appearance="information" title="Team-managed project">
          <Stack space="space.050">
            <Text>Jira lets apps change only company-managed workflows, so here the check is added by hand, once per workflow:</Text>
            {TEAM_STEPS.map((t, i) => <Text key={t}>{`${i + 1}. ${t}`}</Text>)}
          </Stack>
        </SectionMessage>
      ) : null}
      {company && !plans.length && !preview.locked.length ? (
        <SectionMessage appearance="warning" title="No workflow to add the check to">
          <Text>Jira returned no workflow in use for this project that apps can add a rule to. Give the project's work types a workflow in its settings, then pick the project again.</Text>
        </SectionMessage>
      ) : null}
      {company && plans.length && !off ? (
        <Checkbox isChecked={hideDone} isDisabled={busy} onChange={(e) => look(project, { hide: e.target.checked })} label="Also hide Done while the last check failed (stricter, but Jira then shows no reason on the board: people must open the work item's Proof of Done section)" />
      ) : null}
      {company && changing.length ? (
        <SectionMessage appearance={off ? "warning" : "information"} title={`Nothing changes until you press ${off ? "Turn off" : "Apply"}`}>
          <Stack space="space.050">
            {changing.flatMap((p) => [
              <Text key={p.workflow}>{`• ${p.workflow}: ${p.lines.join(" ")}`}</Text>,
              p.shared ? <Text key={`${p.workflow}-shared`}><Strong>{p.shared}</Strong></Text> : null,
            ])}
            <Inline space="space.100" shouldWrap>
              <Button appearance={off ? "warning" : "primary"} onClick={apply} isDisabled={busy}>
                {off ? "Turn off" : "Apply"}
              </Button>
              {off ? <Button onClick={() => look(project)} isDisabled={busy}>Cancel</Button> : null}
            </Inline>
          </Stack>
        </SectionMessage>
      ) : null}
      {isOn ? (
        <SectionMessage appearance="success" title={`Proof of Done is on for ${preview.project}`}>
          <TryIt project={project} />
        </SectionMessage>
      ) : null}
      {company && !off && preview.hasCheck ? (
        <Inline>
          <Button onClick={() => look(project, { turnOff: true })} isDisabled={busy}>Turn it off for this project</Button>
        </Inline>
      ) : null}
      {preview?.locked?.length ? (
        <SectionMessage appearance="warning" title="Some work is not checked">
          <Text>{`Jira does not let anyone change its built-in workflow "${preview.locked.join('", "')}", which some work types of this project use. Give them a workflow of your own in the project's settings to check them too.`}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}

// At a glance: what Proof of Done did in each project, counted like each project's dashboard. Details are on each project's Proof of Done page.
function Overview() {
  const [o, setO] = useState(null);
  useEffect(() => {
    invoke("overview").then(setO).catch((e) => setO({ ok: false, message: e.message }));
  }, []);
  if (!o) return <Loading label="Counting the checks" />;
  if (!o.ok) return <Text>{`At a glance could not be counted${o.message ? ` (${o.message})` : ""}. Each project's Proof of Done dashboard still shows its checks.`}</Text>;
  return (
    <Stack space="space.100">
      <Heading size="small">At a glance</Heading>
      {o.projects.length ? (
        o.projects.map((p) => (
          <Text key={p.project}>
            <Strong>{p.project}</Strong>
            {`: ${p.checked} checked · ${p.ready} ready · ${p.blocked} blocked now · ${p.caught} with tests changed to pass · ${p.overridden} overridden${p.overridden ? ` (${p.overrideRate}% of all blocks)` : ""}${p.warned ? ` · ${p.warned} warn only` : ""}${p.noCode ? ` · ${p.noCode} no code` : ""}`}
          </Text>
        ))
      ) : o.unread?.length ? null : (
        <Text>No work item was checked yet. A check runs when someone opens a work item, or moves it to Done, in a project where Proof of Done is on (Step 2 shows which).</Text>
      )}
      {o.unread?.length ? <Text>{`Not counted this time (Jira did not answer): ${o.unread.join(", ")}. Their dashboards still show their checks.`}</Text> : null}
      {o.more > 0 ? <Text>{`${o.more} more ${o.more === 1 ? "project" : "projects"} with checks: see each project's Proof of Done dashboard.`}</Text> : null}
      <HelperMessage>Every block, catch and override of a project: open the project, then its Proof of Done dashboard tab (under More if the tabs are full).</HelperMessage>
    </Stack>
  );
}

// Which GitHub access the checks really get, so an expired token or the 60-an-hour anonymous limit is visible before it blocks anyone.
function GithubAccess({ refresh }) {
  const [a, setA] = useState(null);
  useEffect(() => {
    invoke("githubAccess").then(setA).catch(() => setA(false));
  }, [refresh]);
  // Holds the line while it loads, so the Save button below does not move under the pointer.
  if (a === null) return <HelperMessage>Checking GitHub access…</HelperMessage>;
  if (!a) return null;
  if (a.rejected?.includes("your saved token")) return (
    <SectionMessage appearance="warning" title="GitHub rejected your saved token">
      <Text>{`It may be expired or revoked. Checks use ${a.source === "none" ? `no token for now, limited to ${a.limit} requests an hour` : a.source} until you paste a new read-only token above.`}</Text>
    </SectionMessage>
  );
  return a.source === "none" ? (
    <SectionMessage appearance="warning" title="GitHub: no working token">
      <Text>{`Checks read GitHub without a token, limited to ${a.limit} requests an hour. Add a read-only token above so checks keep working on busy days.`}</Text>
    </SectionMessage>
  ) : (
    <HelperMessage>{`GitHub access: ${a.source}, ${a.limit.toLocaleString("en-US")} requests an hour (${a.remaining.toLocaleString("en-US")} left now).`}</HelperMessage>
  );
}

// One click to a working example: the DEMO project, its four work items and the check on its Done transition.
const DEMO_STEPS = [
  ["demoProject", "Creating the project (1 of 3)"],
  ["demoItems", "Adding four work items (2 of 3)"],
  ["applySetup", "Turning on the check (3 of 3)"],
];

// `initial` is read together with the settings, so the page appears once and nothing jumps down while you type.
function Demo({ initial, onReady }) {
  const [state, setState] = useState(initial);
  const [step, setStep] = useState(null);
  const [error, setError] = useState(null);
  const [made, setMade] = useState(false);

  const create = async () => {
    setError(null);
    for (const [name, label] of DEMO_STEPS) {
      setStep(label);
      const r = await invoke(name, { projectKey: DEMO_KEY }).catch((e) => ({ ok: false, message: e.message }));
      if (!r.ok || r.state === "taken") {
        setStep(null);
        if (r.state === "taken") setState("taken");
        else setError(r.message);
        return;
      }
    }
    setStep(null);
    setMade(true);
    setState("ready");
    onReady();
  };

  if (state === "ready") {
    return (
      <SectionMessage appearance={made ? "success" : "discovery"} title={made ? "The demo project is ready" : "Try it on the demo project"}>
        <Stack space="space.050">
          <Text>{`Open a work item, look at Proof of Done in its right column (under Apps), then move it to Done. DEMO reads a public demo repository, so Repositories below can stay empty.${made ? "" : " Step 2 shows whether the check is still on for DEMO."}`}</Text>
          {DEMO_ITEMS.map((item, i) => (
            <Text key={item.summary}>
              <Link href={`/browse/${DEMO_KEY}-${i + 1}`} openNewTab>{`${DEMO_KEY}-${i + 1}`}</Link>
              {`: ${item.shows}`}
            </Text>
          ))}
        </Stack>
      </SectionMessage>
    );
  }
  if (state === "taken") {
    return (
      <SectionMessage appearance="information" title="Try it on your own project">
        <Text>This site already has a DEMO project with other work in it, so the demo was not added. Connect a repository in Step 1, then turn the check on in Step 2.</Text>
      </SectionMessage>
    );
  }
  return (
    <SectionMessage appearance="discovery" title="See it working first">
      <Stack space="space.100">
        <Text>One click creates a demo project with four work items, linked to real pull requests in a public repository, and turns the check on for it. Your other projects are not touched, and you can delete it at any time.</Text>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Button appearance="primary" onClick={create} isDisabled={Boolean(step)}>
            {state === "partial" ? "Finish the demo project" : "Create the demo project"}
          </Button>
          {step ? <Loading label={step} /> : null}
        </Inline>
        {error ? <ErrorMessage>{`The demo project is not finished: ${error}`}</ErrorMessage> : null}
        {/trash/.test(error ?? "") ? <Link href="/jira/settings/projects/trash" openNewTab>Open the trash</Link> : null}
      </Stack>
    </SectionMessage>
  );
}

function Admin() {
  const [repos, setRepos] = useState(null);
  const [demoState, setDemoState] = useState(null);
  const [demoMade, setDemoMade] = useState(false);
  const [token, setToken] = useState("");
  const [skipLabel, setSkipLabel] = useState("");
  const [warnProjects, setWarnProjects] = useState("");
  const [reviewProjects, setReviewProjects] = useState("");
  const [hasToken, setHasToken] = useState(false);
  const [bbToken, setBbToken] = useState("");
  // The fields keep what is typed themselves (a field that is fed its own value back can drop fast keystrokes); a new key empties the token fields after a save.
  const [tokenRound, setTokenRound] = useState(0);
  const [hasBbToken, setHasBbToken] = useState(false);
  const [problems, setProblems] = useState([]);
  const [saveError, setSaveError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [saved, setSaved] = useState(false);
  const [notes, setNotes] = useState([]);
  const [busy, setBusy] = useState(false);
  const [stored, setStored] = useState("");
  const now = JSON.stringify([repos, skipLabel, warnProjects, reviewProjects]);
  const unsaved = now !== stored || Boolean(token || bbToken);

  useEffect(() => {
    invoke("demoState").then((r) => setDemoState(r.ok ? r.state : "none")).catch(() => setDemoState("none"));
    invoke("getSettings").then((s) => {
      setStored(JSON.stringify([s.repos, s.skipLabel, s.warnProjects ?? "", s.reviewProjects ?? ""]));
      setRepos(s.repos);
      setSkipLabel(s.skipLabel);
      setWarnProjects(s.warnProjects ?? "");
      setReviewProjects(s.reviewProjects ?? "");
      setHasToken(s.hasToken);
      setHasBbToken(s.hasBitbucketToken);
    }).catch((e) => setLoadError(e.message));
  }, []);

  const save = async (clearToken = false) => {
    setBusy(true);
    setSaved(false);
    setSaveError("");
    try {
      const r = await invoke("saveSettings", { repos, token, clearToken, skipLabel, warnProjects, reviewProjects, bitbucketToken: bbToken, clearBitbucketToken: clearToken });
      setProblems(r.problems);
      if (r.ok) {
        setSaved(true);
        setNotes(r.notes ?? []);
        setStored(now);
        setToken("");
        setBbToken("");
        setTokenRound((n) => n + 1);
        setHasToken(r.hasToken);
        setHasBbToken(r.hasBitbucketToken);
      }
    } catch (e) {
      setProblems([]);
      setSaveError(`Nothing was saved (${e.message}). Press Save again.`);
    } finally {
      setBusy(false);
    }
  };

  if (loadError) return (
    <SectionMessage appearance="error" title="The settings could not be read">
      <Text>{`${loadError}. Reload the page to try again.`}</Text>
    </SectionMessage>
  );
  if (repos === null || demoState === null) return <Loading label="Loading settings" />;

  return (
    <Stack space="space.300">
      <Text>A work item moves to Done only when its GitHub or Bitbucket pull requests are merged, their checks really passed and their tests were not weakened.</Text>
      <Demo initial={demoState} onReady={() => setDemoMade(true)} />
      <Heading size="small">Step 1: Connect your repositories</Heading>

      <Stack space="space.100">
        <Label labelFor="repos">Repositories</Label>
        <TextArea id="repos" minimumRows={4} defaultValue={repos} onChange={(e) => setRepos(e.target.value)} placeholder={"e.g. acme/shop\ne.g. PAY=acme/payments"} />
        <HelperMessage>One repository per line: owner/name for GitHub, bitbucket:workspace/name for Bitbucket Cloud. A plain line is used for every project. To give one Jira project its own repository, write KEY=repository, for example PAY=acme/payments.</HelperMessage>
        {problems.filter((p) => !p.startsWith("The label") && !p.startsWith("Warn only") && !p.startsWith("Review required") && !p.startsWith("GitHub rejected")).map((p, i) => (
          <ErrorMessage key={i}>{p}</ErrorMessage>
        ))}
      </Stack>

      <Stack space="space.100">
        <Label labelFor="skip">Label for work that needs no code</Label>
        <Textfield id="skip" defaultValue={skipLabel} onChange={(e) => setSkipLabel(e.target.value)} placeholder="no-code" />
        <HelperMessage>Work items with this label (design, research, a meeting) can move to Done without a pull request. Leave it empty to check every work item.</HelperMessage>
        {problems.filter((p) => p.startsWith("The label")).map((p, i) => (
          <ErrorMessage key={i}>{p}</ErrorMessage>
        ))}
      </Stack>

      <Stack space="space.100">
        <Label labelFor="warn">Warn only, do not block (optional)</Label>
        <Textfield id="warn" defaultValue={warnProjects} onChange={(e) => setWarnProjects(e.target.value)} placeholder="e.g. SHOP, WEB" />
        <HelperMessage>Project keys where a failed check lets the work item reach Done and leaves a warning receipt with the reasons, instead of blocking. Good for a first few weeks; remove a project here to switch on blocking.</HelperMessage>
        {problems.filter((p) => p.startsWith("Warn only")).map((p, i) => (
          <ErrorMessage key={i}>{p}</ErrorMessage>
        ))}
      </Stack>

      <Stack space="space.100">
        <Label labelFor="review">Review required when tests change (optional)</Label>
        <Textfield id="review" defaultValue={reviewProjects} onChange={(e) => setReviewProjects(e.target.value)} placeholder="e.g. SHOP, WEB" />
        <HelperMessage>Project keys where a pull request that changes a test needs an approval from someone other than its author before the work item can move to Done. The receipt names who approved it.</HelperMessage>
        {problems.filter((p) => p.startsWith("Review required")).map((p, i) => (
          <ErrorMessage key={i}>{p}</ErrorMessage>
        ))}
      </Stack>

      <Stack space="space.100">
        <Label labelFor="token">GitHub token (optional)</Label>
        <Textfield id="token" key={`token-${tokenRound}`} type="password" onChange={(e) => setToken(e.target.value)} placeholder={hasToken ? "A token is saved. Type a new one to replace it." : "Paste a read-only token"} />
        <HelperMessage>Needed for private repositories, and recommended for public ones: without one, checks use the app's built-in read-only token for public repositories, shared by every site (GitHub allows only 60 requests an hour with no token at all). A fine-grained token with read-only access to the repositories is enough. It is stored encrypted and never shown again.</HelperMessage>
        {problems.filter((p) => p.startsWith("GitHub rejected")).map((p, i) => (
          <ErrorMessage key={i}>{p}</ErrorMessage>
        ))}
        <GithubAccess refresh={saved} />
      </Stack>

      <Stack space="space.100">
        <Label labelFor="bbtoken">Bitbucket token (optional)</Label>
        <Textfield id="bbtoken" key={`bbtoken-${tokenRound}`} type="password" onChange={(e) => setBbToken(e.target.value)} placeholder={hasBbToken ? "A token is saved. Type a new one to replace it." : "email:api-token or username:app-password"} />
        <HelperMessage>Needed for private Bitbucket repositories. Read access to pull requests and repositories is enough. Stored encrypted and never shown again.</HelperMessage>
      </Stack>

      <Inline space="space.100" shouldWrap>
        <Button appearance="primary" onClick={() => save(false)} isDisabled={busy}>
          Save
        </Button>
        {hasToken || hasBbToken ? (
          <Button onClick={() => save(true)} isDisabled={busy}>
            Remove saved tokens
          </Button>
        ) : null}
      </Inline>
      {saveError ? (
        <SectionMessage appearance="error" title="Not saved">
          <Text>{saveError}</Text>
        </SectionMessage>
      ) : problems.length ? (
        <SectionMessage appearance="error" title="Not saved">
          <Text>{problems.length === 1 ? "Fix the field marked in red above, then press Save again." : `Fix the ${problems.length} problems marked in red above, then press Save again.`}</Text>
        </SectionMessage>
      ) : unsaved && !busy ? (
        <Text>You have changes that are not saved yet.</Text>
      ) : saved && notes.length ? (
        <SectionMessage appearance="warning" title="Saved, but please check">
          {notes.map((n, i) => <Text key={i}>{n}</Text>)}
        </SectionMessage>
      ) : saved ? (
        <SectionMessage appearance="success" title="Saved">
          <Text>The next check uses these settings. To check a project, turn it on in Step 2 below.</Text>
        </SectionMessage>
      ) : null}

      <Setup refresh={demoMade} />

      <Overview />

      <SectionMessage appearance="information" title="Linking pull requests">
        <Text>
          Put the work item key in the pull request title or branch name, for example <Code>SHOP-12: round prices</Code>. Work that needs no code can carry the label above.
        </Text>
      </SectionMessage>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Admin />
  </React.StrictMode>,
);
