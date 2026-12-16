// Admin page: which GitHub repository each Jira project uses, and an optional read-only token.
import React, { useEffect, useState } from "react";
import ForgeReconciler, { Button, Code, CodeBlock, ErrorMessage, HelperMessage, Inline, Label, SectionMessage, Spinner, Stack, Strong, Text, TextArea, Textfield } from "@forge/react";
import { invoke } from "@forge/bridge";

// What to do right after setup, so the first check is one step away.
function TryIt({ project }) {
  return (
    <Stack space="space.050">
      <Strong>Try it now</Strong>
      <Text>{`1. Open a ${project} work item whose key is in a pull request's title or branch name.`}</Text>
      <Text>2. The Proof of Done panel on the work item shows what is missing, with file, line and the patch to restore a weakened test. Press Check again after a change.</Text>
      <Text>3. Move it to Done: it moves only if every check passes.</Text>
      <Text>
        {"4. Or ask the Proof of Done agent in Rovo: "}
        <Code>{`Is ${project}-1 really done?`}</Code>
      </Text>
    </Stack>
  );
}

// GitHub before merge: a workflow in the repository asks this app about each pull request and fails when tests were weakened.
function GithubMergeCheck() {
  const [setup, setSetup] = useState(null);
  const [busy, setBusy] = useState(false);
  const show = async () => {
    setBusy(true);
    setSetup(await invoke("githubMergeCheckSetup").catch((e) => ({ ok: false, message: e.message })));
    setBusy(false);
  };
  return (
    <Stack space="space.100">
      <Strong>Block the pull request on GitHub too</Strong>
      <Text>The same rules can fail a GitHub pull request's checks before it merges, so a weakened test never reaches the main branch.</Text>
      {!setup ? (
        <Inline>
          <Button onClick={show} isDisabled={busy}>
            Show GitHub setup
          </Button>
        </Inline>
      ) : null}
      {setup && !setup.ok ? <SectionMessage appearance="error" title="Could not get the setup"><Text>{setup.message}</Text></SectionMessage> : null}
      {setup?.ok ? (
        <Stack space="space.100">
          <Text>
            {"1. In the GitHub repository, add an Actions secret named "}
            <Code>PROOF_OF_DONE_URL</Code>
            {" with this URL (keep it private):"}
          </Text>
          <CodeBlock language="text" text={setup.url} showLineNumbers={false} />
          <Text>
            {"2. Add this file as "}
            <Code>.github/workflows/proof-of-done.yml</Code>
            {":"}
          </Text>
          <CodeBlock language="yaml" text={setup.workflow} showLineNumbers={false} />
          <Text>3. In the branch protection rule for the main branch, require the check "proof-of-done". Only repositories listed above are checked.</Text>
        </Stack>
      ) : null}
    </Stack>
  );
}

// Preview, then apply: the validator and condition on the chosen project's transitions into Done.
function Setup() {
  const [projects, setProjects] = useState([]);
  const [project, setProject] = useState(null);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    invoke("projects").then((list) => setProjects(Array.isArray(list) ? list : [])).catch(() => setProjects([]));
  }, []);

  const look = async (key) => {
    setProject(key);
    setResult(null);
    setPreview(null);
    setBusy(true);
    setPreview(await invoke("previewSetup", { projectKey: key }));
    setBusy(false);
  };
  const apply = async () => {
    setBusy(true);
    setResult(await invoke("applySetup", { projectKey: project }));
    setPreview(await invoke("previewSetup", { projectKey: project }));
    setBusy(false);
  };

  const changes = preview?.plans?.flatMap((p) => p.changes.map((c) => ({ ...c, workflow: p.workflow }))) ?? [];
  return (
    <Stack space="space.150">
      <Strong>Turn it on for a project</Strong>
      <Text>Choose a project to preview the change:</Text>
      <Inline space="space.100" shouldWrap>
        {projects.map((p) => (
          <Button key={p.key} appearance={project === p.key ? "primary" : "default"} onClick={() => look(p.key)}>
            {`${p.name} (${p.key})`}
          </Button>
        ))}
      </Inline>
      {busy && !result ? <Spinner label="Reading the workflow" /> : null}
      {preview && !preview.ok ? <SectionMessage appearance="error" title="Could not read the workflow"><Text>{preview.message}</Text></SectionMessage> : null}
      {preview?.ok && preview.teamManaged ? (
        <SectionMessage appearance="information" title="Team-managed project">
          <Text>Open the project's settings, then Workflow, select the transition into Done and add the Proof of Done rule there.</Text>
        </SectionMessage>
      ) : null}
      {preview?.ok && !preview.teamManaged && changes.length ? (
        <SectionMessage appearance="information" title="Nothing changes until you press Apply">
          <Stack space="space.050">
            {changes.map((c, i) => (
              <Text key={i}>
                • {c.workflow}: the "{c.transition}" transition (to {c.to}) gets the {c.add.join(" and ")}.
              </Text>
            ))}
            <Inline space="space.100">
              <Button appearance="primary" onClick={apply} isDisabled={busy}>
                Apply
              </Button>
            </Inline>
          </Stack>
        </SectionMessage>
      ) : null}
      {preview?.ok && !preview.teamManaged && !changes.length && preview.plans.length ? (
        <SectionMessage appearance="success" title={`Proof of Done is on for ${preview.project}`}>
          <TryIt project={preview.project} />
        </SectionMessage>
      ) : null}
      {result && !result.ok ? <SectionMessage appearance="error" title="Could not update the workflow"><Text>{result.message}</Text></SectionMessage> : null}
    </Stack>
  );
}

// At a glance: what Proof of Done did in each project over the last 30 days. Details are on each project's Proof of Done page.
function Overview() {
  const [o, setO] = useState(null);
  useEffect(() => {
    invoke("overview").then(setO).catch((e) => setO({ ok: false, message: e.message }));
  }, []);
  if (!o) return <Spinner label="Counting the checks" />;
  if (!o.ok) return null;
  return (
    <Stack space="space.100">
      <Strong>At a glance (last 30 days)</Strong>
      {o.projects.length ? (
        o.projects.map((p) => (
          <Text key={p.project}>
            <Strong>{p.project}</Strong>
            {`: ${p.checked} checked · ${p.ready} ready · ${p.blocked} blocked now · ${p.caught} with tests changed to pass · ${p.overridden} overridden${p.overridden ? ` (${p.overrideRate}% of blocks)` : ""}${p.warned ? ` · ${p.warned} warn only` : ""}`}
          </Text>
        ))
      ) : (
        <Text>No work item was checked yet. Turn it on for a project below, then open a work item or move it to Done.</Text>
      )}
      <HelperMessage>Each project's sidebar has a Proof of Done page with every block, catch and override.</HelperMessage>
    </Stack>
  );
}

// Which GitHub access the checks really get, so an expired token or the 60-an-hour anonymous limit is visible before it blocks anyone.
function GithubAccess({ refresh }) {
  const [a, setA] = useState(null);
  useEffect(() => {
    invoke("githubAccess").then(setA).catch(() => setA(null));
  }, [refresh]);
  if (!a) return null;
  return a.source === "none" ? (
    <SectionMessage appearance="warning" title="GitHub: no working token">
      <Text>{`Checks read GitHub without a token, limited to ${a.limit} requests an hour. Add a read-only token above so checks keep working on busy days.`}</Text>
    </SectionMessage>
  ) : (
    <HelperMessage>{`GitHub access: ${a.source}, ${a.limit.toLocaleString("en-US")} requests an hour (${a.remaining.toLocaleString("en-US")} left now).`}</HelperMessage>
  );
}

function Admin() {
  const [repos, setRepos] = useState(null);
  const [token, setToken] = useState("");
  const [skipLabel, setSkipLabel] = useState("");
  const [warnProjects, setWarnProjects] = useState("");
  const [reviewProjects, setReviewProjects] = useState("");
  const [hasToken, setHasToken] = useState(false);
  const [bbToken, setBbToken] = useState("");
  const [hasBbToken, setHasBbToken] = useState(false);
  const [problems, setProblems] = useState([]);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    invoke("getSettings").then((s) => {
      setRepos(s.repos);
      setSkipLabel(s.skipLabel);
      setWarnProjects(s.warnProjects ?? "");
      setReviewProjects(s.reviewProjects ?? "");
      setHasToken(s.hasToken);
      setHasBbToken(s.hasBitbucketToken);
    });
  }, []);

  const save = async (clearToken = false) => {
    setBusy(true);
    setSaved(false);
    const r = await invoke("saveSettings", { repos, token, clearToken, skipLabel, warnProjects, reviewProjects, bitbucketToken: bbToken, clearBitbucketToken: clearToken });
    setProblems(r.problems);
    if (r.ok) {
      setSaved(true);
      setToken("");
      setBbToken("");
      setHasToken(r.hasToken);
      setHasBbToken(r.hasBitbucketToken);
    }
    setBusy(false);
  };

  if (repos === null) return <Spinner label="Loading settings" />;

  return (
    <Stack space="space.300">
      <Text>A work item moves to Done only when its GitHub or Bitbucket pull requests are merged, their checks really passed and their tests were not weakened.</Text>

      <Stack space="space.100">
        <Label labelFor="repos">Repositories</Label>
        <TextArea id="repos" minimumRows={4} value={repos} onChange={(e) => setRepos(e.target.value)} placeholder={"acme/shop\nPAY=acme/payments"} />
        <HelperMessage>One per line. GitHub: owner/name. Bitbucket Cloud: bitbucket:workspace/name. A line on its own is used for every project; KEY=repository sets it for one Jira project.</HelperMessage>
        {problems.filter((p) => !p.startsWith("The label") && !p.startsWith("Warn only") && !p.startsWith("Review required")).map((p, i) => (
          <ErrorMessage key={i}>{p}</ErrorMessage>
        ))}
      </Stack>

      <Stack space="space.100">
        <Label labelFor="skip">Label for work that needs no code</Label>
        <Textfield id="skip" value={skipLabel} onChange={(e) => setSkipLabel(e.target.value)} placeholder="no-code" />
        <HelperMessage>Work items with this label (design, research, a meeting) can move to Done without a pull request. Leave it empty to check every work item.</HelperMessage>
        {problems.filter((p) => p.startsWith("The label")).map((p, i) => (
          <ErrorMessage key={i}>{p}</ErrorMessage>
        ))}
      </Stack>

      <Stack space="space.100">
        <Label labelFor="warn">Warn only, do not block (optional)</Label>
        <Textfield id="warn" value={warnProjects} onChange={(e) => setWarnProjects(e.target.value)} placeholder="SHOP, WEB" />
        <HelperMessage>Project keys where a failed check lets the work item reach Done and leaves a warning receipt with the reasons, instead of blocking. Good for a first few weeks; remove a project here to switch on blocking.</HelperMessage>
        {problems.filter((p) => p.startsWith("Warn only")).map((p, i) => (
          <ErrorMessage key={i}>{p}</ErrorMessage>
        ))}
      </Stack>

      <Stack space="space.100">
        <Label labelFor="review">Review required when tests change (optional)</Label>
        <Textfield id="review" value={reviewProjects} onChange={(e) => setReviewProjects(e.target.value)} placeholder="SHOP, WEB" />
        <HelperMessage>Project keys where a pull request that changes a test needs an approval from someone other than its author before the work item can move to Done. The receipt names who approved it.</HelperMessage>
        {problems.filter((p) => p.startsWith("Review required")).map((p, i) => (
          <ErrorMessage key={i}>{p}</ErrorMessage>
        ))}
      </Stack>

      <Stack space="space.100">
        <Label labelFor="token">GitHub token (optional)</Label>
        <Textfield id="token" type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={hasToken ? "A token is saved. Type a new one to replace it." : "Paste a read-only token"} />
        <HelperMessage>Needed for private repositories, and recommended for public ones: GitHub allows only 60 requests an hour without one. A fine-grained token with read-only access to the repositories is enough. It is stored encrypted and never shown again.</HelperMessage>
        <GithubAccess refresh={saved} />
      </Stack>

      <Stack space="space.100">
        <Label labelFor="bbtoken">Bitbucket token (optional)</Label>
        <Textfield id="bbtoken" type="password" value={bbToken} onChange={(e) => setBbToken(e.target.value)} placeholder={hasBbToken ? "A token is saved. Type a new one to replace it." : "email:api-token or username:app-password"} />
        <HelperMessage>Needed for private Bitbucket repositories. Read access to pull requests and repositories is enough. Stored encrypted and never shown again.</HelperMessage>
      </Stack>

      <Inline space="space.100">
        <Button appearance="primary" onClick={() => save(false)} isDisabled={busy}>
          Save
        </Button>
        {hasToken || hasBbToken ? (
          <Button onClick={() => save(true)} isDisabled={busy}>
            Remove saved tokens
          </Button>
        ) : null}
      </Inline>
      {saved ? <SectionMessage appearance="success" title="Saved" /> : null}

      <Setup />

      <GithubMergeCheck />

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
