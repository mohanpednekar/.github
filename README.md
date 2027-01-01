# Shared basics for all my repos

One place for everything that applies to every repository I work on, so each repo gets the basics
right without copying them. Shared policy is generic; the reviewed release registry contains only
necessary per-repository admission contracts. Each repo keeps its own rules,
commands and overrides in its own files; where the two differ, the repo wins, except that game-specific rules must comply with the Game Constitution.

## What's here

| Path | What it does | How a repo gets it |
| --- | --- | --- |
| `GAME_CONSTITUTION.md` | Owner-wide Game Constitution: gameplay, player experience, competition, payments, privacy, engineering, player safety and game preservation | Read via the shared basics plugin or an explicit link in each game's AI instructions. Existing `GAME_PAYMENT_CONSTITUTION.md` links forward to this document |
| `PUZZLE_GAME_RULES.md` | Product rules shared by the puzzle games (controls, clock, haptics, layout, streaks, hints, reminders, wording), under the Constitution | Linked from each puzzle game's AI instructions |
| `plugins/basics/` | Claude Code plugin: baseline working rules (loaded at every session start), a generic `code-reviewer` agent and an `optimize-ai-files` skill | Opt in once, see below |
| `pull_request_template.md`, `ISSUE_TEMPLATE/` | Default PR template and issue forms (bug report, feature request) | Automatic for any public repo of mine without its own |
| `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `SUPPORT.md`, `FUNDING.yml` | Default community health files | Automatic for any public repo of mine without its own |
| `.github/workflows/` | CI for this repo; reusable workflows go here too | `uses: mohanpednekar/.github/.github/workflows/<name>.yml@main` |
| `.github/workflows/label-community-issues.yml` | Labels issues from anyone outside a repo's maintainers `community` (bots excluded); a manual run labels existing open issues | A small caller workflow, shown at the top of the file |
| `.github/workflows/ios-testflight.yml` + `actions/testflight-groups/` | Native iOS app to TestFlight: archive with automatic signing, upload (internal only by default) once the post-merge checks named in `wait-for-workflows` pass, wait for Apple, add to the dev group; on a schedule, copy the newest dev build to a nightly group. Never submits to the App Store | A caller workflow that keeps its own triggers, project, bundle ID and group names (top of the file) |
| `actions/wait-for-workflows/` | Post-merge gate: waits until the named workflows finish on a commit and fails unless all passed, so a build is made alongside the slow post-merge checks but published only after them. Pull requests then run only the basic checks | A step right before the publishing step, with `actions: read` (the TestFlight workflow takes it as `wait-for-workflows`) |
| `.github/workflows/auto-merge.yml` | Turns on auto-merge for PRs by the listed authors (default: the repo owner) once the named CI workflows pass on the head commit, and off again on a new push, a failure or a `hold` label. Never drafts, forks or outside contributors; callers can also exclude branches and file patterns (for example workflow files) | A caller workflow (on `workflow_run` of CI and of a no-op "PR ready" workflow, plus `pull_request`, whose runs only turn it off) plus an `AUTO_MERGE_TOKEN` secret (Contents and Pull requests read/write, Actions read), so the merge still starts the repo's push workflows |
| `default.json` | Renovate preset: one weekly PR for minor and patch updates, one PR per major, updates at least 7 days old | `renovate.json` with `"extends": ["github>mohanpednekar/.github"]`, and the Renovate GitHub app installed |
| `.github/workflows/release-drafter.yml` + `.github/release-drafter.yml` | Keeps a draft release up to date with merged PRs, grouped by title prefix and label; never publishes | A caller workflow on push to `main` |
| `.github/workflows/stale.yml` | Marks issues untouched for 120 days and PRs for 60 days stale and closes them 30 days later; skips `community`, `pinned`, `security`, drafts, assigned and milestoned items | A weekly caller workflow; `extra-exempt-labels` adds the repo's own |
| `.github/workflows/cross-review.yml` | Claude and Codex review each other's PRs and report two pass/fail commit statuses to require in a ruleset: `cross-review/codex` (read from Codex's own GitHub review of PRs Claude wrote, no OpenAI key needed) and `cross-review/claude` (Claude's review of PRs Codex wrote: one adversarial review when the PR is ready, normal reviews otherwise). Claude's review runs only where `CLAUDE_CODE_OAUTH_TOKEN` (or `ANTHROPIC_API_KEY`) is an Actions secret, and otherwise passes as not reviewed; needs Codex set up to review the repo's PRs | A small caller workflow, shown at the top of the file |

The defaults follow GitHub's [default community health files](https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/creating-a-default-community-health-file)
convention: GitHub uses a file from here only when a repo has no file of that kind of its own (in its
root, `docs/` or `.github/`). A repo's own `ISSUE_TEMPLATE/` folder replaces this whole folder. `LICENSE`
is never inherited, so each repo keeps its own.

## Use the Claude plugin in a repo

Add this to the repo's `.claude/settings.json` (merge with what's there):

```json
{
  "extraKnownMarketplaces": {
    "mohan-basics": {
      "source": { "source": "github", "repo": "mohanpednekar/.github" }
    }
  },
  "enabledPlugins": {
    "basics@mohan-basics": true
  }
}
```

Claude Code then offers to install the plugin when the repo is opened, and cloud sessions install it
on start. The rules arrive through a `SessionStart` hook; the agent and skill show up as
`basics:code-reviewer` and `basics:optimize-ai-files`. A repo that defines its own `code-reviewer`
keeps it, and its `CLAUDE.md` says to use that one.

## Where a rule goes

- Applies to every repo, whatever its language or pipeline: here, in `plugins/basics/BASICS.md`.
- Mentions a repo's commands, files, stack, release pipeline or product: that repo's `CLAUDE.md`.

CI rejects repo names in the plugin, as a reminder.

## Finding community issues

Every repo that calls `label-community-issues.yml` labels outside issues `community`. All of them across
my repos: [open community issues](https://github.com/issues?q=is%3Aissue+is%3Aopen+label%3Acommunity+user%3Amohanpednekar).


## Repository boundary

Keep community defaults, cross-repository engineering policy, reviewed action adapters,
and reusable CI orchestration here. Puzzle and incremental game engines, runtime
services, commerce identities, player data, progression, and visual assets belong in
their respective game or separately versioned library/service repositories. Do not
register private applications with this public controller. Keep future private
project admission state segregated; do not publish private repo identifiers or
configuration. Do not move or rename existing action/workflow entry points without
a reviewed compatibility plan and drained migration.

## Shared macOS scheduling (opt-in)

The Linux-only `.github/workflows/mac-queue.yml` is a single durable admission controller,
not a second layer of Mac runners. The controller records the active child workflow run
in the public `mac-queue-state` branch and waits for that entire run to finish, including
distribution. It does not look at the next commit while a child is active. A dropped,
unassigned Mac job can retry on the same run (bounded); a terminal daily/weekly check that never acquired a Mac yields once to a waiting Dev build instead of retrying stale work. Exhausted no-runner retries release the lease without consuming the slot, but cool down that exact slot for 15 minutes; other work and new commits remain eligible.

A real daily result (including failure) consumes its scheduled UTC day, regardless of later Dev uploads. The next scheduled day pins the newest confirmed signed receipt; failed validation never replaces the previous verified Nightly. A changed main commit may revalidate a failed weekly review; successful slots are not repeated. The Linux coordinator polls a live chain every minute for up to 25 minutes per run, then leaves its durable grant intact for the next wake. Builds (`change` tasks) are admitted first, then manual requests, checks more than 12 hours late and on-time checks. A daily/weekly check a full day late goes ahead of builds, so it cannot starve. After terminal deferral, one waiting build is admitted before ordinary fairness resumes.

Automatic Dev grants require exact successful Linux proof of the **current main** revision:
TENS CI and default CodeQL, SuTark CI and CodeQL. Web preview is separately path-filtered
and remains required by web publication, not native admission; an absent or failed web
run is never represented as green. The reviewed workflow
identities, required Linux jobs, deferral markers and advisory input exclusions live in the isolated
`actions/mac-queue/project-contracts.mjs` registry; the scheduler itself is generic. A
missing, skipped, red, pending or unverifiable gate delays that repository but does not
block a different green build. New registered projects need their own reviewed proof
contract. The controller rechecks evidence and HEAD immediately before a grant,
coalescing intermediate revisions; it never falls back to an older green commit.
A terminal automatic Dev run that demonstrably never acquired a Mac releases its
grant rather than retrying an obsolete or unverified revision. No nonterminal run,
actual Mac result, completed receipt, manual request or daily slot is cancelled or
rewritten. This scheduling proof is not the signing or distribution proof.

The caller's last Linux archive prerequisite can use `actions/mac-dev-preflight`
to re-read the exact active grant, current main and the same Linux proof immediately
before the automatic Mac upload job. Manual pinned grants bypass supersession.
A successful `dev-deferred` marker plus exact skipped archive/no acquired Mac
and no receipt leaves the automatic slot due; the two-minute cooldown applies
only to that SHA. An ambiguous marker retains the durable grant. Already acquired
native runs and distribution-only recovery of an accepted receipt are not interrupted.
Once a Mac job is queued, the controller does not cancel it based on racing runner metadata.
**Active build invariant:** any number of intervening merges must leave the acquired
archive's admitted source, reviewed helper revisions, build identity and receipt intact.
Use the exact checkout and an immutable caller/reusable/helper revision; verify actual
archive source again before export, distribution and receipt. Do not re-evaluate moving
main after admission to the Mac. Reviewed helper upgrades are coordinated caller changes.
External signing credentials, provider availability and runner images remain external
requirements; source pinning is not a promise that external systems cannot fail.

Screenshots are on demand for relevant visual changes, real regressions or release
assets/evidence, not routine per-Dev-build tours. Keep the manual screenshot tasks
available and existing visual verification obligations intact.

**PanchaTarka-only automatic Dev observation.** The reviewed queue pilot may
decline a new automatic Dev archive when the *cumulative* exact main-source
delta since the most recent verified successful actual signed Dev distribution
is exclusively the narrow, explicitly reviewed non-native allowlist. It verifies
the same repository ID and current alias, exact green Linux gates, the real
completed archive and distribution, live receipt metadata and exact complete
source trees. A first, missing, expired, failed, uncertain or mismatched baseline
or an unfamiliar path retains normal archive admission. This observation never
attests that the previous signed binary includes the new source or current
provider configuration, and never changes shipped/validated history, creates
a receipt, or changes manual requests, Nightly, weekly or active grants.

**Operator force rule (required for the pilot):** whenever an authorized
out-of-band Apple bundle identity, internal group, signing/capability, profile,
credential/key, feature/configuration, dependency, SDK/toolchain or runner
setting changes, or an explicit new Dev archive is requested, add or change
PanchaTarka's `ios/dev-archive-epoch.txt` in a normal reviewed source PR to a
unique nonsecret marker (such as UTC timestamp plus a generic reason). Do this
before relying on the observation; never put credentials or private values in
the marker. This path is intentionally not allowlisted, so the exact green
commit requires a real Dev archive through the normal queue. An out-of-band
setting change alone is not a source-head trigger, and a docs commit is not a
substitute for this force request.

The separate archive-equivalence proposal in
[Archive Inputs](actions/mac-queue/ARCHIVE_INPUTS.md) stays advisory-only until
verified configuration and source-equivalence attestations exist. The PanchaTarka
observation is not that equivalence proof; all other products archive normally.
Do not extend the pilot or add broad docs, workflow, Android or test exclusions
without separate evidence and review. The controller yields to queued manual
dispatches before
admitting more automatic work. When idle it keeps checking for new commits until its
budget ends. GitHub can delay scheduled runs by hours, so a run that ends without
ambiguity dispatches the next controller run itself (queued by the concurrency group);
the cron is only a backstop. An uncertain result starts nothing.
Dispatch ambiguity or missing authorization fails closed. Nothing cancels active work.

**Migrate before enabling:** make every Mac-bearing entrypoint dispatch-only from the
queue, with a Linux prerequisite using `actions/mac-admission`. Inputs must contain
`queue_id` and `expected_sha`, and the child must set
`run-name: macq:${{ inputs.queue_id }}`. The guard checks the exact repo, workflow, run ID,
request ID, exact attempt and commit against the durable grant before any Mac job is requested.
All Mac-facing jobs compare the admission output against the current workflow attempt, so a partial UI rerun cannot reuse an old successful prerequisite. Only the controller retries a GitHub-annotated unacquired runner, with a fresh admission in the same run, and only if no earlier Mac job actually ran. Do not directly rerun old Mac jobs. Owners can
always override their repository workflows, so this is a scheduler, not a security
boundary against repository administrators.

Configure the queue repository only after both callers are converted and no old
unregistered Mac path remains:
- `MAC_QUEUE_TARGETS` repository variable: JSON array of public repositories owned by
  this account (queue state contains repo/run/SHA, never signing credentials).
  Each project has `repository`, optional `branch` (main by default),
  `watchWorkflows` (names of old or other Mac-bearing workflows to drain) and
  `tasks`: objects with unique `id`, `workflow` filename, `trigger`
  (`change`, `daily`, `weekly`, `manual`) and optional fixed string `inputs`.
- `MAC_QUEUE_TOKEN` secret: cross-repository fine-grained credential restricted to
  registered project repos, **Actions read/write and Contents read**. The controller's
  own GITHUB_TOKEN writes only the state branch. Do not include private projects in this
  public queue or put signing/API credentials in the state.
- `MAC_QUEUE_ENABLED=true` only after the above are verified. Start with a normal
  manual poll, then the five-minute poll continues. Manual requests specify a registered
  repository and task ID. A task explicitly registered with allowVersion:true accepts an explicit YY.M.D candidate version, never automatic submission. Never infer release/submit credentials or actions from a request.

Daily validation uses `actions/pin-dev-receipt` with the Dev workflow filename;
it selects a successful distribution receipt, validates the source SHA, run ID and
version/build, and outputs the exact target. Run full native checks on that source,
then use `actions/testflight-groups` command `promote-exact` with the pinned version/build
only on success. A newer Dev upload cannot change the selected target. A failed check
does not change Nightly. No rebuild is needed. The shared upload workflow emits a
`dev-receipt` artifact only after confirmed internal Dev distribution; legacy callers
can continue without the new opt-in until migrated.

If dispatch or retry acknowledgement is lost, inspect the stored request and exact
child run before resolving it; never delete/reset the state while any Mac chain
could still be running. Disable the controller and drain queues before migration
rollback. The queue's tests exercise two projects, stale grants, ambiguous dispatch,
retry, terminal failure, priority and exact build promotion.
