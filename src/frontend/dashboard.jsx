// Project page: one place for a team lead to see what Proof of Done blocked, which test shortcuts it caught,
// and who overrode a block and why. It reads the result each check saved on the work item.
import React, { useEffect, useState } from "react";
import ForgeReconciler, { xcss, Box, Button, DynamicTable, Heading, Inline, Link, Lozenge, PieChart, SectionMessage, Stack, Strong, Text, User } from "@forge/react";
import { Loading } from "./loading.jsx";
import { invoke } from "@forge/bridge";

const at = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" }) : "");
// The table already says the row is blocked: drop the long lead-in so the file and line show first.
const why = (text) => (text ?? "").replace("changes that can make checks pass without fixing anything: ", "");
const keyLink = (key) => <Link href={`/browse/${key}`}>{key}</Link>;

// A white card in Jira's own style: the number, what it counts, and a small status lozenge for its meaning.
function Tile({ value, label, tag, appearance }) {
  return (
    <Box padding="space.200" backgroundColor="elevation.surface.raised" xcss={CARD}>
      <Stack space="space.075">
        <Inline>
          <Lozenge appearance={appearance}>{tag}</Lozenge>
        </Inline>
        <Heading size="xlarge">{String(value)}</Heading>
        <Text color="color.text.subtle">{label}</Text>
      </Stack>
    </Box>
  );
}

// Tiles grow to share each row evenly, so they line up on phones as well as on wide screens.
const CARD = xcss({ borderRadius: "border.radius.200", boxShadow: "elevation.shadow.raised", minWidth: "size.1000", flexGrow: "1" });
const SCROLL = xcss({ overflowX: "auto", width: "100%" });
// The catches card grows into the rest of the row, so it ends where the tiles above end.
const PANEL = xcss({ borderRadius: "border.radius.200", boxShadow: "elevation.shadow.raised", flexGrow: "1", minWidth: "size.1000" });
// The chart card takes the full width on a phone and about half the row on a wide screen.
const CHART = xcss({ borderRadius: "border.radius.200", boxShadow: "elevation.shadow.raised", width: "100%", maxWidth: "460px" });
// [key, title, width%]: the work item column is wide enough that a key like DEMO-3 stays on one line.
const head = (...cells) => ({ cells: cells.map(([key, content, width]) => ({ key, content, ...(width ? { width } : {}) })) });
// Jira's own status colours: green ready, red blocked, blue override, amber warn only, grey no code.
const COLORS = { ready: "#1F845A", blocked: "#C9372C", overridden: "#0C66E4", warned: "#B38600", noCode: "#8590A2" };

function Dashboard() {
  const [d, setD] = useState(null);
  const load = async () => {
    setD(null);
    try {
      setD(await invoke("dashboard"));
    } catch (e) {
      setD({ ok: false, message: `The dashboard did not load (${e.message}).` });
    }
  };
  useEffect(() => {
    load();
  }, []);

  if (!d) return <Loading label="Reading the checks of this project" />;
  if (!d.ok) return <SectionMessage appearance="error" title="Could not show the dashboard"><Text>{d.message}</Text></SectionMessage>;
  const c = d.counts;

  const split = [
    { result: "Ready for Done", count: c.ready, color: COLORS.ready },
    { result: "Blocked now", count: c.blocked, color: COLORS.blocked },
    { result: "Overridden", count: c.overridden, color: COLORS.overridden },
    { result: "Warn only", count: c.warned ?? 0, color: COLORS.warned },
    { result: "No code", count: c.noCode, color: COLORS.noCode },
  ].filter((r) => r.count);
  const latest = d.caught.flatMap((x) => x.caught.map((e) => ({ ...e, key: x.key }))).slice(0, 5);

  return (
    <Stack space="space.300">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text color="color.text.subtle">{`Every work item Proof of Done checked in ${d.project}. Pull requests from`}</Text>
        {d.repo ? <Lozenge>{d.repo}</Lozenge> : <Lozenge appearance="moved">no repository set</Lozenge>}
      </Inline>

      <Inline space="space.200" shouldWrap>
        <Tile value={c.checked} label="work items checked" tag="Checked" appearance="default" />
        <Tile value={c.ready} label="ready for Done" tag="Ready" appearance="success" />
        <Tile value={c.blocked} label="blocked now" tag="Blocked" appearance="removed" />
        <Tile value={c.caught} label="tests changed to pass" tag="Caught" appearance="moved" />
        <Tile value={c.overridden} label="let through with a reason" tag="Override" appearance="inprogress" />
        {c.warned ? <Tile value={c.warned} label="would be blocked, warn only" tag="Warn only" appearance="moved" /> : null}
        {c.noCode ? <Tile value={c.noCode} label="done with the no-code label" tag="No code" appearance="default" /> : null}
      </Inline>

      <Inline space="space.200" shouldWrap alignBlock="stretch">
        {split.length ? (
          <Box padding="space.200" backgroundColor="elevation.surface.raised" xcss={CHART}>
            <PieChart data={split} colorAccessor="result" valueAccessor="count" labelAccessor="result" title="Results of the last checks" height={300} showMarkLabels showBorder={false} hideMenu colorPalette={split.map((r) => ({ key: r.result, value: r.color }))} />
          </Box>
        ) : null}
        <Box padding="space.200" backgroundColor="elevation.surface.raised" xcss={PANEL}>
          <Stack space="space.150">
            <Heading size="small">Latest catches</Heading>
            {latest.length ? (
              latest.map((e, i) => (
                <Stack key={i} space="space.025">
                  <Inline space="space.075" alignBlock="center">
                    {keyLink(e.key)}
                    <Lozenge appearance="moved">{`PR #${e.pr}`}</Lozenge>
                  </Inline>
                  <Text><Strong>{`${e.file}${e.line ? `:${e.line}` : ""}`}</Strong>{` ${e.says}`}</Text>
                </Stack>
              ))
            ) : (
              <Text color="color.text.subtle">No test was weakened, skipped or deleted to get a green build.</Text>
            )}
          </Stack>
        </Box>
      </Inline>

      <Stack space="space.100">
        <Heading size="medium">Blocked now</Heading>
        <Box xcss={SCROLL}>
        <DynamicTable
          head={head(["key", "Work item", 12], ["summary", "Summary"], ["status", "Status"], ["why", "Why it is blocked"])}
          rows={d.blocked.map((b) => ({ key: b.key, cells: [{ key: "key", content: keyLink(b.key) }, { key: "summary", content: b.summary }, { key: "status", content: <Lozenge>{b.status}</Lozenge> }, { key: "why", content: why(b.blocker) || "Open the work item and press Check again to see why." }] }))}
          emptyView="Nothing is blocked. Every checked work item is ready for Done, or was let through with a reason."
          rowsPerPage={10}
        />
        </Box>
      </Stack>

      {d.warned?.length ? (
        <Stack space="space.100">
          <Heading size="medium">Would be blocked: warn only</Heading>
          <Box xcss={SCROLL}>
          <DynamicTable
            head={head(["key", "Work item", 12], ["summary", "Summary"], ["status", "Status"], ["why", "What would block it"])}
            rows={d.warned.map((b) => ({ key: b.key, cells: [{ key: "key", content: keyLink(b.key) }, { key: "summary", content: b.summary }, { key: "status", content: <Lozenge>{b.status}</Lozenge> }, { key: "why", content: why(b.blocker) }] }))}
            rowsPerPage={10}
          />
          </Box>
        </Stack>
      ) : null}

      <Stack space="space.100">
        <Heading size="medium">Tests changed to pass, caught</Heading>
        <Box xcss={SCROLL}>
        <DynamicTable
          head={head(["key", "Work item", 12], ["what", "What was changed"])}
          rows={d.caught.map((x) => ({
            key: x.key,
            cells: [
              { key: "key", content: keyLink(x.key) },
              { key: "what", content: <Stack space="space.050">{x.caught.map((e, i) => <Text key={i}><Strong>{`${e.file}${e.line ? `:${e.line}` : ""}`}</Strong>{` ${e.says} (PR #${e.pr})`}</Text>)}</Stack> },
            ],
          }))}
          emptyView="No test was weakened, skipped or deleted to get a green build."
          rowsPerPage={10}
        />
        </Box>
      </Stack>

      <Stack space="space.100">
        <Heading size="medium">Let through by override</Heading>
        <Box xcss={SCROLL}>
        <DynamicTable
          head={head(["key", "Work item"], ["who", "Who"], ["reason", "Reason"], ["when", "When"])}
          rows={d.overrides.map((o) => ({ key: o.key, cells: [{ key: "key", content: keyLink(o.key) }, { key: "who", content: o.accountId ? <User accountId={o.accountId} /> : "" }, { key: "reason", content: o.reason }, { key: "when", content: at(o.at) }] }))}
          emptyView="No block was overridden."
          rowsPerPage={10}
        />
        </Box>
      </Stack>

      {d.overrideRates?.length ? (
        <Stack space="space.100">
          <Heading size="medium">Which checks get overridden</Heading>
          <Text color="color.text.subtle">A check that is overridden again and again is either too strict for this team, or work is being pushed through under pressure. Worth a look either way.</Text>
          <Box xcss={SCROLL}>
          <DynamicTable
            head={head(["check", "Check"], ["blocks", "Blocks", 15], ["overridden", "Overridden", 15], ["rate", "Rate", 12])}
            rows={d.overrideRates.map((r) => ({ key: r.kind, cells: [{ key: "check", content: r.label }, { key: "blocks", content: String(r.blocks) }, { key: "overridden", content: String(r.overridden) }, { key: "rate", content: `${r.rate}%` }] }))}
          />
          </Box>
        </Stack>
      ) : null}

      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Button onClick={load}>Refresh</Button>
        <Text color="color.text.subtle">
          {`Latest ${d.shown} work items.`}
          {c.unchecked ? ` ${c.unchecked} not checked yet: a work item is checked when its Proof of Done panel opens or when it moves to Done.` : ""}
        </Text>
      </Inline>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <Dashboard />
  </React.StrictMode>,
);
