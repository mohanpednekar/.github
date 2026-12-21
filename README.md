# Shared basics for all my repos

One place for everything that applies to every repository I work on, so each repo gets the basics
right without copying them. **Nothing here is specific to one repo.** Each repo keeps its own rules,
commands and overrides in its own files; where the two differ, the repo wins.

## What's here

| Path | What it does | How a repo gets it |
| --- | --- | --- |
| `plugins/basics/` | Claude Code plugin: baseline working rules (loaded at every session start), a generic `code-reviewer` agent and an `optimize-ai-files` skill | Opt in once, see below |
| `pull_request_template.md` | Default PR template | Automatic for any repo without its own template (GitHub's `.github` repo convention) |
| `.github/workflows/` | CI for this repo; reusable workflows go here too | `uses: mohanpednekar/.github/.github/workflows/<name>.yml@main` |

Other files GitHub reads from a `.github` repo (`CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`,
`ISSUE_TEMPLATE/`) can be added at the root and apply the same way.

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
