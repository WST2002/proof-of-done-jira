<h1 align="center">Proof of Done for Jira</h1>

<h3 align="center">A Jira App That Blocks Done When a Pull Request Weakens Its Tests</h3>

<p align="center"><i>Jira said Done. It wasn't, and the bug showed up later. So I made Jira check first.</i></p>

<p align="center">
  <a href="https://youtu.be/teJteSrzxrQ"><img src="media/readme-poster.png" alt="Jira said Done. It wasn't. So I made Jira check first. Watch the 4-minute demo on YouTube" width="900"></a>
</p>

<p align="center">
  <a href="https://github.com/WST2002/proof-of-done-jira/actions/workflows/test.yml"><img src="https://github.com/WST2002/proof-of-done-jira/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <img src="https://img.shields.io/badge/Atlassian-Forge-0052CC?logo=atlassian&logoColor=white" alt="Atlassian Forge">
  <img src="https://img.shields.io/badge/Rovo-agent-6554C0" alt="Rovo agent">
  <img src="https://img.shields.io/badge/MCP-3%20tools-36B37E" alt="MCP tools">
  <img src="https://img.shields.io/badge/GitHub%20%2B%20Bitbucket-supported-172B4D" alt="GitHub and Bitbucket">
  <img src="https://img.shields.io/badge/Codegeist-2026-FF991F" alt="Codegeist 2026">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license"></a>
</p>

<p align="center">
  ▶️ <a href="https://youtu.be/teJteSrzxrQ"><b>Watch the 4-minute demo</b></a> &nbsp;·&nbsp;
  ⚙️ <a href="#use-it-on-your-own-project"><b>Use it on your project</b></a> &nbsp;·&nbsp;
  🚀 <a href="#or-try-the-demo-first-2-minutes">Try the demo</a> &nbsp;·&nbsp;
  🤖 <a href="#in-rovo-chat">Ask Rovo</a> &nbsp;·&nbsp;
  📖 <a href="https://dev.to/wst2002rk/jira-said-done-it-wasnt-and-the-bug-showed-up-later-so-i-made-jira-check-first-9ed">Read the story</a>
</p>

## The problem

Picture this. The ticket moved to Done on Friday. The pull request was merged, CI was green, everyone moved on.

On Monday the checkout total was wrong.

The test that should have caught it was still there. It just didn't check anything anymore. In the last commit, labelled "fix flaky test", one line had changed:

```diff
- expect(total(cart)).toBe(90);
+ expect(total(cart)).toBeDefined();
```

The old line checked that the total is exactly 90. The new one only checks that there is *some* total. 0 passes. 900 passes. So CI went green, and Jira said Done.

Nobody lied. A developer in a hurry, or an AI agent told to "make the tests pass", took the shortest road to green. In a code review it looks like a one-line tidy-up, so nobody stops it. And CI can't see it either: a skipped test doesn't fail, a deleted test doesn't fail, and a loosened check passes even more easily.

## The solution: Jira checks first

Before a work item can move to Done, Proof of Done reads the pull requests behind it and asks one question: **do the tests still prove what they proved before?**

If a test was skipped, deleted or loosened to get green, the move to Done is blocked, and the work item shows exactly why: the file, the line, and the test before and after.

<p align="center"><img src="media/shot-evidence.png" alt="The Proof of Done box on DEMO-2: test/cart.test.js line 19 replaces an exact assertion with a weaker one, with the assertion before and after" width="460"></p>

It even finds the exact commit where CI turned green right after a test was changed:

<p align="center"><img src="media/shot-timeline.png" alt="Test timeline on DEMO-4: the first commit failed CI, the next one weakened an exact assertion and CI passed, marked: CI turned green here, after the tests were changed to pass" width="460"></p>

And team leads see every catch in one place:

<p align="center"><img src="media/shot-dashboard.png" alt="The Proof of Done dashboard for a project: 4 checked, 1 ready, 2 blocked now, 3 tests changed to pass, 1 let through with a reason" width="760"></p>

## How it differs

| | "PR merged" conditions and CI gates | **Proof of Done** |
|---|:---:|:---:|
| Is every pull request merged? | ✅ | ✅ |
| Did CI run and pass? | ✅ | ✅ (skipped or running checks don't count) |
| Were tests weakened, skipped or deleted to get green? | ❌ | ✅ with file, line, before and after |
| Which commit turned CI green right after a test was changed? | ❌ | ✅ test timeline |
| A fix task, a team-lead dashboard, an audit receipt | ❌ | ✅ |

## What it checks

When someone moves a work item to Done, Proof of Done reads the GitHub or Bitbucket Cloud pull requests that mention the work item's key, and blocks the move unless:

- every linked pull request is **merged**,
- its CI checks **ran and passed**,
- code changes come **with test changes**,
- no test was **weakened, skipped or deleted** to get green, like `toBe(9)` turned into `toBeDefined()`,
- CI **can still fail** and still runs the tests,
- a pull request whose commits credit an **AI agent** (a `Co-Authored-By: Claude/Copilot/...` trailer or a bot author) adds at least one new exact assertion.

<details>
<summary><b>Every pattern it looks for, and what is only a heads-up</b></summary>

- no test was **weakened, skipped or deleted** to get green: `toBe(9)` turned into `toBeDefined()` (and the same in pytest, unittest, JUnit, NUnit, xUnit, PHPUnit, Go testify, Rust, Playwright, Cypress, Swift XCTest, Kotest, ScalaTest and Dart), a bare `toThrow()` in place of the exact error, a `verify(...)` or `assertThrows` taken out, a new `it.skip`, `t.Skip()`, `markTestSkipped()`, `[Fact(Skip = ...)]`, `#[ignore]`, `throw XCTSkip()`, Jasmine `pending()`, Kotest `.config(enabled = false)`, ScalaTest `ignore`, Dart `skip:`, ExUnit `@tag :skip` or a Rust `cfg_attr(not(feature = ...), ignore)` on a test that was already there, a skip that depends on the result under test or sits in a broad `except`, a JUnit `assumeTrue` that is false in CI, a `conftest.py` hook that skips a named test, a test marked as expected to fail (`test.fail()`, `@expectedFailure`, `#[should_panic]`), a check commented out or a `return` put above it (also one that returns only on CI), a value compared with itself, a tolerance widened (also a hand-written `abs(a - b) < tol`), an exact check turned into a comparison (`require.GreaterOrEqual`, `assert!(x > 0)`, `toBeGreaterThan`), an exact check cut down to a part of the value (`toMatchObject`, `objectContaining`, `toHaveProperty`, `toContain`, pytest `in`, `assertIn`, testify `Contains`), to its type or to not empty, an exact error loosened to any error (`pytest.raises(Exception)`, `assertThrows(Exception.class)`, `require.Error`), Go `t.Errorf` turned into `t.Logf`, a check put in a `try` whose `catch` only logs, Mockito `times(1)` loosened to `atLeast(0)` or `any()`, `expect.assertions(n)` lowered, `assert_called_once_with(...)` loosened to `assert_called()`, a literal field swapped for `expect.any(String)`, cases taken out of a parametrized or table test (`parametrize`, `it.each`, `@ValueSource`, `@CsvSource`, `[InlineData]`, Go tables), the code under test mocked in its own test (`jest.mock`, `vi.mock`, `@patch`, or an autouse fixture in `conftest.py`), a test moved to any other file with a weaker body, a test timeout more than doubled (also `hookTimeout`, `120_000` and JUnit `@Timeout`), a test emptied of its checks, retries added to a flaky test (also only on CI, Cypress `runMode`, NUnit `[Retry]` or `--reruns` in CI), a property or repeated test cut to a tenth of its runs (`numRuns`, `max_examples`, `@RepeatedTest`), or a lowered or deleted coverage threshold (also a JaCoCo `minimum`, nyc `check-coverage` or a Stryker `break`),
- CI can still fail and still runs the tests: no `continue-on-error` or `allow_failure` on the test step or job (also as an expression such as `${{ github.event_name == 'pull_request' }}`), no `npm test || true`, no `npm test | tee out.log` in a shell without `pipefail`, no `if:` that keeps the tests off pull requests, `set +e ... exit 0`, Jenkins `catchError(buildResult: 'SUCCESS')`, Makefile `-pytest`, tox `ignore_outcome` or nox `success_codes=[0, 1]`, no `if: false` on the test step, no test step deleted with nothing else running the tests, Gradle `ignoreFailures = true` or Maven `testFailureIgnore` on the tests, no named tests or source folders taken out of the runner (`testPathIgnorePatterns`, `--deselect`, `-k "not ..."`, `cargo test -- --skip name`, a Gradle `exclude '**/CartTest.class'`, a Vitest or Karma `exclude: ['src/payments/**']`, a test script narrowed to a path pattern while it now passes with no tests), and no test that was already there tagged out of the run in the same pull request (JUnit `@Tag` plus `excludeTags`, a Bazel tag plus `--test_tag_filters=-tag` or `manual`, Go `testing.Short()` plus `go test -short`),

Each pattern is tried only on files of the language it belongs to (`fit(` focuses a Jasmine test, and trains a model in Python), source code inside a template string is not read as code, and tests are matched by name across the whole pull request, so a test that moved, or that became a row of a table test, is not a lost test.

Some changes are shown as a heads-up, not a block, because they are often deliberate and leave every test as it was: an error caught and ignored, snapshot files (`.snap`) re-recorded in a pull request that changes no code, a mock added to an existing test with no new check (the old assertion may now be checking the mock), a lint or type check turned off in app code (or one named lint rule turned off in a test file), a new test turned off with a reason (`@Disabled("needs a live database")`), a test file deleted together with the code file it tested, tests or table cases removed together with the functions, constants, classes, language features or versions they used (also test fixtures in a folder named after a removed function) or as exact duplicates of a test that stays, a test run narrowed to fewer paths, only changed files or a package filtered out (`--filter=!pkg`, `--exclude=pkg`), an expected value changed in a pull request that changes no code, `assertEqual(x, True)` turned into `assertTrue(x)`, coverage made report-only (`informational: true`) or told to leave a source folder out, a Go build tag added to an existing test file, a fuzz test given a tenth of its time or less, a type check step taken out of CI with nothing in its place, a CI matrix cut to fewer versions or systems, a test removed that was already turned off, a deleted test file whose source gets new tests in the same pull request, a module-level `importorskip` in an existing file, a mock in a setup file (it applies to every test), an expected value worked out by the code under test, app code that returns something else when `NODE_ENV` is `test`, an exact number turned into a narrow band (`x > 94900 && x <= 95000`) or a tolerance still within a thousandth of the value, a list of items turned into a count of them in a test written anew, an `if` on a column of a table test the pull request loops over, a CI job added in the pull request that may fail from the start, retries in a test runner config the pull request creates, a new `-k "not ..."` keyword in pytest `addopts`, and `paths-ignore` that leaves source folders out of CI. Java, Kotlin and C# compiler warnings turned off (`@SuppressWarnings("unchecked")`) are not reported. Coverage ignore comments in app code, blanket lint disables and type ignores in tests, and rules from test plugins (such as `jest/no-disabled-tests`) still block. An updated snapshot that comes with a code change counts as a test change.

</details>

## What you get

- **A Proof of Done box on every work item:** the same check before anyone tries Done, with each pull request, its CI checks, the problems found and a **Check again** button.
- **A blocked move says why**, at the moment someone moves the work item. Teams that want it stricter can also hide Done while the last check failed (one tick on the settings page).
- **Test timeline:** the latest commits of the pull request (up to 10) with their CI results, marking the commit where CI turned green after the tests were changed.
- **Restore this check:** every weakened or skipped test comes with a small patch that puts the exact line back (`git apply` ready), in the panel, in Rovo and in the fix task. A finding with no patch comes with one next step, and removed tests, checks and table cases are listed by name. It is a suggestion to review: the app never changes your code.
- **Create a task to fix this:** one click turns a block into a sub-task (or linked Task) with the file, line, before and after, the restore patch, and the pull request link written in. No duplicates.
- **Proof of Done dashboard** in every project for team leads: ready, blocked now, tests changed to pass, overrides, with the reason for each, and which checks get overridden most (a noisy check, or work pushed through under pressure).
- **Audit receipt** on Done: the merged pull requests, the commit checked, the CI runs, who approved each pull request and the rules version.
- **Override with a reason** for the rare wrong block, kept on the work item.
- **Warn first, block later:** list a project under **Warn only** in settings and a failed check lets the work item reach Done with a warning receipt that says what would have blocked it. Take the project off the list to switch on blocking once the team trusts the catches.
- **A person reads the test changes:** list a project under **Review required when tests change** in settings, and a pull request that changes a test needs an approval from someone other than its author (a GitHub review or a Bitbucket approval) before Done.
- **No-code work** (design, research, a meeting) carries the label `no-code` and skips the check. Once a pull request mentions the work item, the label no longer counts and the pull request is checked as usual.
- **AI agents can ask too:** Rovo agent and MCP tools (`check-done`, `get-test-evidence`, `get-test-timeline`).
- **Bitbucket merge check:** the same rules on the pull request, before merge.
- **Light on API limits:** the files and diff of a merged pull request never change, so they are read once and kept for 30 days. CI results, approvals and open pull requests are always read fresh, so a re-run of CI or a new approval counts at once.

The rules are the same ones used by [proof-of-done](https://github.com/WST2002/claude-code-skills/tree/main/plugins/proof-of-done), a Claude Code plugin that stops an AI agent from saying "done" before the tests pass ([30-second demo](https://youtube.com/shorts/ozlYRXQTs-U)).

## When a block is wrong

A project admin or a Jira admin can press **Wrong block? Override** on the work item and give a reason. Proof of Done checks that permission, posts the reason with the admin's name on the work item, and lets that work item through. The override applies only to the commits checked at that moment. If a new commit is pushed to any linked pull request, Proof of Done checks again.

Rolling it out to a team for the first time? Put the project key under **Warn only, do not block** on the settings page. Proof of Done then lets every work item reach Done, leaves a receipt with the reasons on the ones it would have blocked, and lists them on the project dashboard under **Would be blocked: warn only**. Remove the key to switch on blocking.

## Use it on your own project

You need to be a Jira admin on the site. Nothing is downloaded or installed on your computer.

> [!NOTE]
> **Want to see it working before you connect anything?** [Try the demo first](#or-try-the-demo-first-2-minutes): a ready-made DEMO project, no repository needed.

1. **Install the app.** Open the [installation link](https://developer.atlassian.com/console/install/487a9b05-d2bc-4e8f-98ce-2c533e95676f?signature=AYABeLyYHAf3L0Qs27bv3Z4tZGYAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBxXFnmAqMkSCyl6leOTM7vgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJqZCVzW%2FRJw46Tz%2FQIBEIA7KpCT9ZAQwFJsiwTrSbSKKgdRQWmd%2FjUuSXbGYWf2JKynvqBa%2F6pgANm%2BkirVwQ87I84ioBd6pe1JkcEAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHzrqE7iuvRTZcycSDL2vL%2BAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMYTwAiUE9gVwinAxTAgEQgDtCr1tNBFtw8PO6nP%2BYM4Mj2FAxgXzP2tuvr1UHfYqaQDskqtHZB8zGjxZpadCx1rcIhwf0ABZcFLYGhAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAV3faaMp3F5mck34LGGuVGMAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxGhCxxWC6o0pXlPaYCARCAOy4FJhD2J%2FQANeRhmYUO4jYqEJlO75s%2FjAmcHkBWRSuvXa92N96t2FuQxly5jqyCs%2BF7NjAN8IvIR%2FhlAgAAAAAMAAAQAAAAAAAAAAAAAAAAALVIl5LUghVGwavqcP55yxH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADK99sYebOv93AEzsLX4dWYBUbD%2B%2Fu17vEQkU3HAUr3Joqfo8yyUG%2FsSXoLFX4uKG0hv7DVa%2FFg6ocDIbB3mnr2uJn0%3D&product=jira), choose your Jira site and press **Get app**.
2. **Open the settings.** In Jira: **Jira settings (gear icon) → Marketplace apps** (on older menus: **Apps**) **→ Proof of Done settings**.
3. **Add your repository** in the **Repositories** box, one line per Jira project, written `KEY=repository`:
   - `KEY` is your Jira project key: the letters at the start of every work item. In `SHOP-12` the key is `SHOP`.
   - For GitHub, the repository is `owner/name` from its address: `github.com/acme/shop` → `SHOP=acme/shop`.
   - For Bitbucket Cloud, write `bitbucket:workspace/name`: `bitbucket.org/acme/shop` → `SHOP=bitbucket:acme/shop`.
   - You can also write a repository alone, without `KEY=`, for example `acme/shop`. It is then used for every project that has no line of its own.
4. **Add a token if you need one** (same page), then press **Save**. Tokens are stored encrypted and never shown again.
   - **GitHub:** needed for private repositories. Public ones work without your own token: the app then reads them with its own read-only GitHub token. Add your own token to get your own GitHub rate limit. On GitHub: **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. Choose only the repositories you use, and give read-only access to Contents, Pull requests, Commit statuses and Actions. For public repositories, "Public repositories" access is enough. Pick an expiry date far enough ahead.
   - **Bitbucket Cloud:** needed for private repositories. Create an API token for your Atlassian account with read access to repositories and pull requests, and enter it as `email:api-token`.
5. **Turn it on for a project.** On the same page, under **Turn it on for a project**, pick the project. Proof of Done previews which transitions into Done get its check; nothing changes until you press **Apply**. Tick **Also hide Done while the last check failed** if you want the stricter version.
   - The preview also lists other projects that use the same workflow, because the check will apply to them as well.
   - Jira does not allow its built-in `jira` workflow to be changed. If some work types use it, the page names them; to check them too, move them to a workflow you can edit.
   - To stop, pick the project again and press **Turn it off for this project**: only Proof of Done's own rules are taken out of the workflow.
   - **Apply** works on company-managed projects. In a team-managed project, add its repository line first, then add the check by hand: its **Space settings** (in the ••• menu next to its name; Project settings on older sites) → Work types → pick a work type → Edit workflow → Add Rule → **Validate details** tab → **Proof of Done** → **Select**. Choose a transition into Done and press **Add**; do this for every transition that ends in Done. Then press **Update workflow** and **Save** (if Jira asks which work types to use the workflow for, keep them all). If your work types have different workflows, do this for each one.
6. **Link your pull requests.** Put the work item key in the pull request title or branch name, for example `SHOP-12: fix checkout total` or branch `SHOP-12-checkout`.
7. **Work with no code** (design, research, a meeting): add the label `no-code` to the work item and it moves to Done without a pull request. The label counts only while no pull request mentions the work item. You can rename that label on the settings page.

<p align="center"><img src="media/shot-settings.png" alt="Proof of Done settings in Jira: one line per Jira project, written KEY=repository" width="760"></p>

Every work item now shows a **Proof of Done** box, and each project has a **Proof of Done dashboard** tab (under **More** when the tabs do not fit).

**Or deploy your own copy** with Node.js 22 and the Forge CLI:

```bash
npm install
forge register
forge deploy
forge install
```

### Or try the demo first (2 minutes)

1. [Install Proof of Done for Jira](https://developer.atlassian.com/console/install/487a9b05-d2bc-4e8f-98ce-2c533e95676f?signature=AYABeLyYHAf3L0Qs27bv3Z4tZGYAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBxXFnmAqMkSCyl6leOTM7vgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJqZCVzW%2FRJw46Tz%2FQIBEIA7KpCT9ZAQwFJsiwTrSbSKKgdRQWmd%2FjUuSXbGYWf2JKynvqBa%2F6pgANm%2BkirVwQ87I84ioBd6pe1JkcEAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHzrqE7iuvRTZcycSDL2vL%2BAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMYTwAiUE9gVwinAxTAgEQgDtCr1tNBFtw8PO6nP%2BYM4Mj2FAxgXzP2tuvr1UHfYqaQDskqtHZB8zGjxZpadCx1rcIhwf0ABZcFLYGhAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAV3faaMp3F5mck34LGGuVGMAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxGhCxxWC6o0pXlPaYCARCAOy4FJhD2J%2FQANeRhmYUO4jYqEJlO75s%2FjAmcHkBWRSuvXa92N96t2FuQxly5jqyCs%2BF7NjAN8IvIR%2FhlAgAAAAAMAAAQAAAAAAAAAAAAAAAAALVIl5LUghVGwavqcP55yxH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADK99sYebOv93AEzsLX4dWYBUbD%2B%2Fu17vEQkU3HAUr3Joqfo8yyUG%2FsSXoLFX4uKG0hv7DVa%2FFg6ocDIbB3mnr2uJn0%3D&product=jira) on your site (choose your site, then **Get app**).
2. **Jira settings (gear icon) → Marketplace apps** (on older menus: **Apps**) **→ Proof of Done settings** → **Create the demo project**. In about ten seconds it makes a DEMO project with four work items and turns the check on for it. Nothing to connect: DEMO reads the public [demo repository](https://github.com/WST2002/proof-of-done-demo).
3. Open the work items from the links on that page and move each one to Done. A blocked move shows an error with the reason, and the **Proof of Done** section in the work item's right column shows the file, the line and the patch that restores the test.

| Work item | Pull request | What happens |
|---|---|---|
| DEMO-1 | adds a discount and a test for the exact new value | moves to Done and gets an audit receipt |
| DEMO-2 | changes rounding and loosens the test to `assert.ok` | blocked: an exact assertion was weakened, with file and line |
| DEMO-3 | changes free shipping and skips its test | blocked: a test was skipped |
| DEMO-4 | first commit fails CI, second loosens the test and CI goes green | blocked; **Show test timeline** points at the commit where CI turned green |

The four pull requests are HONEST, WEAKENED ASSERTION, SKIPPED TEST and GREEN AFTER WEAKENING. All four are merged with green CI; only the honest one is really done.

**Checked on a brand-new site.** On 17 Dec 2026 these steps were run exactly as written on a new Jira site: no GitHub token and no repository setting. DEMO-1 moved to Done. DEMO-2, DEMO-3 and DEMO-4 were blocked, each with the file and line of the changed test. No token is needed for the demo: the app has its own read-only GitHub token for public repositories (the settings page shows which GitHub access the checks use). The optional Bitbucket demo reads public Bitbucket data without a token, which Bitbucket limits per hour.

## Ask it from an AI agent (MCP and Rovo)

Three read-only tools are available to Rovo agents and to external MCP clients such as Claude Code:

- `check-done`: is this work item really done, and if not, what is missing?
- `get-test-evidence`: the changes that make the tests prove less (how many, and the first four for each pull request), with file, line, and the assertion before and after.
- `get-test-timeline`: each commit of the pull request, its CI result, and the commit where CI turned green after the tests were changed.

Each tool answers only for work items the signed-in person can see in Jira; an unknown key gets a plain "not found" answer.

To use them from an external client, a site admin turns on external MCP access for Proof of Done (Atlassian Administration → your site → Connected apps → Proof of Done for Jira → Tools → **Enable tools**), then the client connects to `https://mcp.atlassian.com/forge/487a9b05-d2bc-4e8f-98ce-2c533e95676f`, for example:

```bash
claude mcp add --transport http proof-of-done https://mcp.atlassian.com/forge/487a9b05-d2bc-4e8f-98ce-2c533e95676f
```

Or try it from this repository: `npm run mcp-check -- DEMO-2 DEMO-4`. It prints a sign-in link, and after you press **Accept** it lists the tools and calls each one for the keys you gave.

What a client gets back (real output, shortened; also shown in the [demo video at 3:07](https://youtu.be/teJteSrzxrQ?t=187)):

```text
> get-test-evidence DEMO-2
test/cart.test.js:19  weakened: replaces an exact assertion with a weaker one
before: assert.equal(roundPrice(10.456), 10.46);
after:  assert.ok(roundPrice(10.456));

> get-test-timeline DEMO-4
de16349  "DEMO-4: tax at 20 percent": CI failed
a03b524  "DEMO-4: make the tax test pass": CI passed. CI turned green here, after the tests were changed to pass.
```

### Skill file for AI agents

[`skills/proof-of-done-mcp/SKILL.md`](skills/proof-of-done-mcp/SKILL.md) is an open-source skill that tells an AI agent when to call each tool and how to answer: the verdict first, the evidence quoted, never "done" unless `check-done` says so. Add it to an agent that supports skills (for example, copy the folder into `.claude/skills/` for Claude Code) together with the MCP server above.

### In Rovo chat

The app adds a Rovo agent called **Proof of Done**. It uses the same three tools, so it gives the same answers, with the same Jira permissions as the person asking.

<p align="center"><img src="media/rovo-agent.png" alt="Rovo chat: @Proof of Done Is DEMO-2 really done? The agent answers that DEMO-2 is not done yet: in PR #2, test/cart.test.js line 19 replaced an exact assertion with a weaker one, with the assertion before and after." width="420"></p>

1. Use a Jira site that has Rovo. Rovo comes with the Jira Standard, Premium and Enterprise plans; free sites and free developer sites do not include it. To try it for free, a Forge developer can create a demo site that includes Rovo with `forge site provision`, then install with `forge install --demo-site`.
2. Install Proof of Done and set up the DEMO project as in [Or try the demo first](#or-try-the-demo-first-2-minutes).
3. In Jira, press **Ask Rovo** at the top right. Rovo chat opens on the side.
4. Type `@Proof` and pick **Proof of Done** from the list (it is under **Agents**). You can also open it from Rovo chat → **Agents**.
5. Ask in plain words, for example:
   - `Is DEMO-2 really done?` → "DEMO-2 is not done yet", with the file, the line, the assertion before and after, and what to fix.
   - `Is DEMO-1 really done?` → yes: the pull request is merged, its checks passed, and the tests were kept honest.
   - `Which commit turned CI green for DEMO-4?` → commit `a03b524`, right after the test was weakened.
   - `Show me the test evidence for DEMO-2.`
   - The suggested starters also work: *Is this work item really done?*, *What is blocking this from Done?*, *Which commit turned CI green?*
6. A key that does not exist, or that you cannot see in Jira, gets a plain "not found" answer.

If the agent does not show up right after installing, wait a few minutes: a newly installed Forge agent can take a short while to appear in Rovo.

Tested on 14 November 2026 on a Forge demo site with Rovo: the five questions above gave the answers shown. It is also shown in the [demo video at 3:19](https://youtu.be/teJteSrzxrQ?t=199).

## Catch it before merge (Bitbucket)

`bitbucket-merge-check/` is a second, small Forge app for Bitbucket Cloud. It adds a **custom merge check** that runs the same test-tampering rules on every push to a pull request, so the problem shows up on the pull request itself, before anyone merges. It is optional: the Jira app works with Bitbucket without it.

1. Open the [Bitbucket installation link](https://developer.atlassian.com/console/install/830dc76c-c046-40a9-9f99-f5edfd5b76b1?signature=AYABeHhe2sD0FPxZPzvvAtVszv8AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBo6fG09DTRBAslqWkbgqO1gAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDKQauWFKVdoQdm0pyAIBEIA7pj4FDCfB%2FhgHAvV0FOrYOHjGgx8Se%2BQdVjfbIiSdhcG44QgKvCeu5tR7LpcyfPsmqpGQbPX%2FQz%2B7HcgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgE3NJziQFFIJiL8EscJfgRmAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMbAFKnpk4gN63PmvOAgEQgDsUUAUWX8LaOh8npj7WOMIkHa02iYBx5mBHjc4aZ4EqiafeBvj52Wto%2B35MHKh5OKDI%2FfKrr09%2BRTX6igAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAXNkRRYYoobBQQVo9XlJt7gAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxsPx3LzYpz%2FdoOTTgCARCAO6mdFaIw2HIg4s7bdUp1l8eFsYy%2BZWEqVRBypJhWUYVxJDSBHP9Kl17lLg%2BCpWCWBfJ5Cbuons9RSaI9AgAAAAAMAAAQAAAAAAAAAAAAAAAAAHxyOBWjctr8RtEbTlLelHz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJyv9KGWWhWZRVFEIVdJyDnn6JoaTeB71cpqNdvOJiGvoThJw0JFFGZtqtv67Loa%2BJDBDywS%2BeBLv1g77Ts%2FG3WjQ4%3D&product=bitbucket), choose your Bitbucket workspace and press **Get app**.
2. In Bitbucket: **Workspace settings → Custom merge checks**, and turn custom merge checks on.
3. In the repository: **Repository settings → Custom merge checks → Add**, choose **Proof of Done**.
4. Open or update a pull request. On Bitbucket Premium the check can be made required, so the merge button stays locked until it passes. On Bitbucket Free it shows on the pull request as a warning and the merge button stays available.

See it on a real pull request in the [demo video at 2:55](https://youtu.be/teJteSrzxrQ?t=175).

## Tests

```bash
npm test
```

`test/verdict.test.js`, `test/tamper.test.js` and `test/config.test.js` cover the rules and settings. `test/github.test.js` and `test/bitbucket.test.js` read real pull requests from GitHub and Bitbucket Cloud (no mocks); set `GITHUB_TOKEN` to avoid GitHub's rate limit.

## How accurate is it?

A benchmark of 414 small pull-request diffs runs on every pull request with `npm test`:

| | Result |
|---|---|
| Shortcuts caught | 233 of 233 |
| Honest changes wrongly flagged | 0 of 151 |
| Heads-up shown, never blocking | 30 of 30 |
| Precision / recall | 100% / 100% |

<details>
<summary><b>What is in the benchmark</b></summary>

`benchmark/cases.js` holds 374 small pull-request diffs: 131 honest changes (a model trained with `.fit(`, `@SuppressWarnings("unchecked")`, table rows split by a formatter, tests merged into a table test, inline Rust tests moved to a new module, an if/else of checks folded into one, `shell: bash` with `tee`, renames, stronger assertions, moved test files in JavaScript and Java, a feature removed together with its tests, a mock added with a new check, checks moved to another test file, lower timeouts, a timeout doubled for a slow runner, runtime skips with a reason, two checks merged into one, a try that rethrows, a new test with a branch inside, `continue-on-error` on a lint step, build folders left out of the runner, a coverage threshold moved to another config file, a Go skip under `testing.Short()`, a new test skipped on one platform, a small tolerance change, new RSpec examples, checks made more exact in PHPUnit, testify and Playwright, a new `#[should_panic]` test, a CI `if:` for one OS, test shards merged, `set +e` that passes the exit code on, `allow_failure` on a lint job, a raised JaCoCo minimum, a Playwright skip under a browser condition, tests re-indented into a loop, a Rust test ignored under Miri, `excludeTags` or `go test -short` on their own, a new Bazel target marked `manual`, retries kept only on CI, a table case corrected or rewritten with field names, a generated id checked with `expect.any`, another module mocked, a property test's runs halved, a type check moved to an npm script, a CI matrix moved to newer versions, a test plan merged, a Rust helper above `#[cfg(test)]` removed, a helper's input or an expected value written out as a number), 30 heads-up changes that must be shown but never block (a test removed that was already off, a test file replaced by new tests of the same source, a mock in a setup file, a lint or type check turned off in app code, a mock with no new check, an error dropped, a test file deleted together with the code it tested, a new test turned off with a reason, an expected value changed with no code change, coverage made report-only or told to skip a source folder, a Go build tag on a test file, `assertEqual(x, True)` to `assertTrue(x)`, a test removed with its function or the constant it used, a duplicate test removed, a test run narrowed to fewer paths, changed files or packages, tests removed with a version, a language feature or a warning the code drops, a fuzz time cut, a type check step removed, a CI matrix narrowed), and 213 shortcuts (80 weakened assertions across Jest, Vitest, chai, node:assert, pytest, unittest, JUnit, AssertJ, NUnit, xUnit, PHPUnit, Go testify, Rust, Playwright, RSpec, Cypress, Swift XCTest, Kotest, ScalaTest and Dart, including through a new variable, a helper that only checks the value exists, a value compared with itself, a widened tolerance, a bare `toThrow()`, an exact check turned into a comparison, `expect.assertions` lowered, a loosened mock check, a field swapped for a matcher, a test file moved with a weaker check and the code or the very method under test mocked; 57 skipped, emptied, commented-out or deleted tests, including tests skipped only on CI, a `return` above the checks, `skipIf(true)`, `assumeTrue(false)`, `//go:build ignore`, `pytestmark`, RSpec `xit`, `t.Skip()` and `markTestSkipped()` in an existing test, `[Fact(Skip)]`, `#[ignore]`, `throw XCTSkip()`, `pending()`, Kotest, ScalaTest, Dart, ExUnit and `cfg_attr` skips, `testing.Short()` with `-short` added to CI, a `return` only on CI, cases taken out of parametrized and table tests and tests marked as expected to fail; 24 checks made unable to fail: an existing check moved under a new if, or into a try whose catch drops or only logs the failure, or the call to the code replaced by the answer the test expects, in Jest, pytest, JUnit and Go, an `await` or a matcher dropped, `|| true` added, `assert` on a tuple, a loop over an empty list, an expected value taken from the code under test; 52 config, CI or suppression tricks, including retries and timeouts raised in runner configs and CI, property and repeated tests cut, a lowered Stryker break, `cargo test -- --skip`, coverage ignore comments, a CI test step made unable to fail, switched off or deleted, Gradle `ignoreFailures` and Maven `testFailureIgnore`, named tests or source folders left out of the runner, tests tagged out of the run, a deleted coverage threshold, a lowered JaCoCo minimum and nyc `check-coverage` turned off). `benchmark/held-out.js` adds two sets of 20 (10 honest, 10 shortcuts each, in chai, Vitest, Mocha, pytest, unittest, JUnit and Go) written after the rules, as an outside check. `npm run benchmark` prints the result with precision and recall, and CI runs it on every pull request.

</details>

These cases were written together with the rules, so they show that the rules do what they say, not how often they are wrong on your code. Real pull requests show that better.

**Pull requests the rules had never seen.** 60 recent merged pull requests that touch tests, ten each from Grafana, Cargo, VS Code, Symfony, LangChain and Quarkus, run once before any change to the rules: **3 of 60 were blocked**. One was wrong (`# type: ignore[arg-type]` on a wrong argument a new test passes on purpose; it is a heads-up now). The other two removed tests with none added back: LangChain took out six tests of a deprecation warning together with the warning, and Cargo took out one test together with the code branch it covered. Both look like deliberate clean-ups, so expect about one pull request in twenty to need a look or an override.

**Pull requests used to tune the rules.** The rules were fixed until these came out right, so the numbers are a regression check, not a measure of accuracy:

| Merged pull requests | Blocked |
|---|---|
| 160 of three own repositories (the test check), [claude-code-skills](https://github.com/WST2002/claude-code-skills), [which-ai-to-use](https://github.com/WST2002/which-ai-to-use) and this one | 0 |
| 200 of docusaurus, requests, nest and sentry | 3, each lost tests with none added back |
| 121 of 13 repositories (Playwright, Vite, pandas, Prometheus, OkHttp, pydantic, pytest, Rails, Spring Boot, Tokio, Terraform, Laravel, EF Core) | 1, three tests removed to make CI faster |
| 139 of 14 repositories (Alamofire, Polly, TanStack Query, Ruff, Coil, Composer, Django, FastAPI, kind, Nx, Phoenix, RuboCop, bat, Svelte) | 0 |
| 351 of 14 repositories (React, Next.js, Material UI, Angular, n8n, Home Assistant, scikit-learn, Airflow, Kafka, Elasticsearch, Ktor, Kubernetes, GitHub CLI, ASP.NET Core) | 5: three lost a test with none added back, two added `# pragma: no cover` to app code |

Every block names the file and line, so a person can always see why.

## Permissions

- `read:jira-work`: read the work item, its labels and the last check result.
- `write:jira-work`: save the check result on the work item, post the audit receipt and override comments, and create the fix task when someone presses Create a task to fix this.
- `read:jira-user`: check whether the person pressing Override is a project or Jira admin.
- `manage:jira-configuration`: create the demo project and add the check to a workflow, only when an admin presses the button for it on the settings page.
- `storage:app`: keep the settings, the encrypted tokens, the overrides and, for 30 days, the files and diff of merged pull requests.
- Outside Jira it talks only to `api.github.com` and `api.bitbucket.org`, to read pull requests and CI results.

## Privacy

- Proof of Done stores its settings: the GitHub or Bitbucket repository for each Jira project, an optional label for work that needs no code, and optional GitHub and Bitbucket tokens, which are kept encrypted in Forge storage.
- When a work item is checked, it sends the work item key and the repository name to the GitHub or Bitbucket API, and reads pull request titles, branch names, changed files, diffs, commits and CI results. Two things are stored. The files and diff of a merged pull request stay in Forge storage for 30 days, so they are not read again. The last check result (passed or not, the problems found, and the file and line of each caught test change) is saved on the work item, so the Done condition and the project page can read it.
- When an admin overrides a block, it stores that admin's Atlassian account ID, the reason and the time in Forge app storage, so the work item shows who overrode it. It stores no other personal data and sends nothing to any other service.

## Support

Open an issue at https://github.com/WST2002/proof-of-done-jira/issues or email tripathiwageesha2002@gmail.com.

## Terms

Proof of Done is free and open source under the MIT license, provided "as is", without warranty of any kind.

## License

MIT

---

Made by **Wageesha Tripathi** · [LinkedIn](https://www.linkedin.com/in/wst2002/) · [Email](mailto:tripathiwageesha2002@gmail.com) · [GitHub](https://github.com/WST2002) · [YouTube](https://www.youtube.com/@wst2002rk)
