---
name: optimize-ai-files
description: Reduces the token footprint of a repo's AI-instruction files (CLAUDE.md, nested CLAUDE.md, AGENTS.md, .claude/agents/*.md, .claude/skills/*/SKILL.md) without changing any instructed behavior. Use when asked to cut AI-file cost, when these files have grown long or repetitive, or when a periodic cost-hygiene routine fires.
---

This is a process, not a list of things to cut. Re-derive what is redundant from the current text
every run; never hardcode a sentence or section to remove.

## Scope, in priority order

1. `CLAUDE.md` and `.claude/CLAUDE.md`: loaded into every session, so the most value per word cut.
   Then nested `**/CLAUDE.md` files.
2. `AGENTS.md`: read by non-Claude tools. Where it mirrors `CLAUDE.md`, it should be the condensed copy.
3. `.claude/agents/*.md` and `.claude/skills/*/SKILL.md`: loaded only when used, but still worth trimming.

Rules that apply to every repo belong in `mohanpednekar/.github`, which every repo loads. A repo's
copy of such a rule is a candidate for removal, provided the shared copy says the same thing.

## Never remove or weaken

- A documented signature, constant, state-shape fact or naming convention.
- Any explicit "never" or "always" rule, or other safety rule.
- A pointer to a design-history or reference doc that exists because a past attempt was rejected. It can
  be shortened, not deleted.
- A load-bearing number (thresholds, versions). Edit the prose around it, never the number.
- Agent or skill frontmatter, and any heading another file links to.

## Safe reductions

- **Tighten prose:** cut filler, redundant qualifiers and restatements, keeping every distinct fact.
- **Point at moved rationale:** replace narrative (why something was rejected, incident write-ups) with
  one pointer sentence, but only when the same content already exists in full in the doc pointed at.
  Never write new content into reference docs as part of this pass.
- **Cross-file dedup:** where `AGENTS.md` repeats `CLAUDE.md` at full length, condense the `AGENTS.md` copy.
- **Collapse structure:** near-identical bullets can become one table row or one sentence if no nuance is lost.

## Process

1. Record each in-scope file's word count (`wc -w`).
2. Read each whole file, not an excerpt.
3. Draft the edit.
4. Self-check: list every distinct fact and instruction in the old text and confirm each is still in the
   new text, verbatim, reworded or via a pointer to a doc that states it. Restore anything missing.
5. Keep an edit only if it is a real reduction with the checklist fully accounted for. "No safe reduction
   found" is a valid outcome.
6. Check every agent file has a `model:` alias (`haiku`, `sonnet`, `opus`) and no dated model ID is pinned.
7. Run the repo's tests once after all edits.
8. Commit with this trailer on its own line, so a repo's tooling can tell when the last pass ran:

   ```
   AI-File-Cost-Pass: <UTC ISO-8601 timestamp>
   ```

9. Open a PR as usual. Being a docs pass doesn't exempt it from review.

## Report

A short table: one row per file, before and after word count, and the kind of reduction applied.
