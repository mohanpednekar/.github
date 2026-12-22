# Shared basics for all my repos

One place for everything that applies to every repository I work on, so each repo gets the basics
right without copying them. **Nothing here is specific to one repo.** Each repo keeps its own rules,
commands and overrides in its own files; where the two differ, the repo wins.

## What's here

| Path | What it does | How a repo gets it |
| --- | --- | --- |
| `plugins/basics/` | Claude Code plugin: baseline working rules (loaded at every session start), a generic `code-reviewer` agent and an `optimize-ai-files` skill | Opt in once, see below |
| `pull_request_template.md`, `ISSUE_TEMPLATE/` | Default PR template and issue forms (bug report, feature request) | Automatic for any public repo of mine without its own |
| `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `SUPPORT.md`, `FUNDING.yml` | Default community health files | Automatic for any public repo of mine without its own |
| `.github/workflows/` | CI for this repo; reusable workflows go here too | `uses: mohanpednekar/.github/.github/workflows/<name>.yml@main` |
| `.github/workflows/label-community-issues.yml` | Labels issues from anyone outside a repo's maintainers `community` (bots excluded); a manual run labels existing open issues | A small caller workflow, shown at the top of the file |
| `.github/workflows/ios-testflight.yml` + `actions/testflight-groups/` | Native iOS app to TestFlight: archive with automatic signing, upload (internal only by default) once the post-merge checks named in `wait-for-workflows` pass, wait for Apple, add to the dev group; on a schedule, copy the newest dev build to a nightly group. Never submits to the App Store | A caller workflow that keeps its own triggers, project, bundle ID and group names (top of the file) |
| `actions/wait-for-workflows/` | Post-merge gate: waits until the named workflows finish on a commit and fails unless all passed, so a build is made alongside the slow post-merge checks but published only after them. Pull requests then run only the basic checks | A step right before the publishing step, with `actions: read` (the TestFlight workflow takes it as `wait-for-workflows`) |
| `.github/workflows/auto-merge.yml` | Turns on auto-merge for PRs by the listed authors (default: the repo owner) once the named CI workflows pass on the head commit, and off again on a new push, a failure or a `hold` label. Never drafts, forks or outside contributors; callers can also exclude branches and file patterns (for example workflow files) | A caller workflow (on `workflow_run` of CI and `pull_request_target`) plus an `AUTO_MERGE_TOKEN` secret (Contents and Pull requests read/write, Actions read), so the merge still starts the repo's push workflows |
| `default.json` | Renovate preset: one weekly PR for minor and patch updates, one PR per major, updates at least 7 days old | `renovate.json` with `"extends": ["github>mohanpednekar/.github"]`, and the Renovate GitHub app installed |
| `.github/workflows/release-drafter.yml` + `.github/release-drafter.yml` | Keeps a draft release up to date with merged PRs, grouped by title prefix and label; never publishes | A caller workflow on push to `main` |
| `.github/workflows/stale.yml` | Marks issues untouched for 120 days and PRs for 60 days stale and closes them 30 days later; skips `community`, `pinned`, `security`, drafts, assigned and milestoned items | A weekly caller workflow; `extra-exempt-labels` adds the repo's own |
| `.github/workflows/cross-review.yml` | Claude and Codex review each other's PRs (one adversarial review per PR when it's ready, normal reviews otherwise) and report a pass/fail commit status, `cross-review`, to require in a ruleset. Needs `OPENAI_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` (or `ANTHROPIC_API_KEY`) as Actions secrets | A small caller workflow, shown at the top of the file |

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
