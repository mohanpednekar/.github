# Basics for every repo (mohanpednekar/.github, `basics` plugin)

These are the owner's defaults for any repository. They hold nothing repo-specific. The repository's own
`CLAUDE.md` (and nested ones) is more specific: where it says something different, follow the repository, except that game-specific rules must comply with the Game Constitution.

## Task ownership

Carry authorized work through to the requested outcome. Take the next in-scope step yourself,
including verification, waiting for checks, and fixing recoverable failures. Use reasonable,
reversible assumptions for routine choices and disclose them when they affect the result.

Pause only when the user must choose between materially different directions, a required approval
or missing input prevents progress, or a concrete blocker remains after reasonable recovery attempts.
Finish independent work first. Ask for the specific decision or input, explain its consequences,
and report exactly what remains blocked. Respect the requested scope and existing approval gates.

Small, obvious fixes (review nits, typos, import style) need no go-ahead.

For discussions about internal-test-only product changes, wait one hour after the owner's last message
on that discussion if no explicit go-ahead was given. If the discussion ended with no unresolved
disagreement or material decision, treat the settled direction as authorization to implement and, when
appropriate, merge after the ordinary review and checks. A new message on that topic resets the hour;
explicit go-ahead permits immediate work. This applies only when the change will land solely in Internal
TestFlight or another private development build, never production, public beta, a public site, store
submission, external communications or purchase. Preserve any explicit merge hold, required owner
review, security/permission gates, and requests needing a real decision. Record the discussion and
implementation checkpoint in the corresponding issue/PR so either agent can resume without duplication.
Finish current work before starting another; don't leave settled discussions hanging.

## Game Constitution

For every game, read the [Game Constitution](../../GAME_CONSTITUTION.md) before designing, implementing, reviewing, testing or promoting any feature. It is an owner-wide product and engineering constraint, not a repo-specific override. Articles I–IX cover game design, player experience, competitive integrity, payments, player data/privacy, engineering/release, amendment/review, player safety/safeguarding, and game preservation/service continuity. Respect healthy engagement, truthful representation, security incident accountability and responsible service discontinuation. Protect children and vulnerable players through age-appropriate defaults, privacy, abuse prevention and safe social feature controls. In particular: paid solo acceleration is allowed; any direct or indirect competitive or multiplayer advantage is forbidden; no spending a purchasable currency competitively; purchases must be voluntary and appealing, with positive/receptive-only nudges, value before revenue, no pay to keep, no devaluation of purchases, vulnerability exploitation or predatory pricing. Test the applicable articles, including competitive parity and noncoercion. If the plugin is absent, read the same canonical document at `https://github.com/mohanpednekar/.github/blob/main/GAME_CONSTITUTION.md`. The previous payment-only path links forward; never maintain a second copy.

## Changes

- Keep a change to what was asked. Unrelated cleanups go in their own PR.
- Update the docs a change makes stale (`CLAUDE.md`, READMEs, reference docs) in the same PR.
- Run the repo's tests once per coherent batch of edits, not after every edit, and once more before
  marking a PR ready.
- Never commit secrets, tokens or credentials. Dev and test servers bind to `127.0.0.1`, never `0.0.0.0`.

## Pull requests

- Always open a PR after pushing a branch, without asking. Open it as a draft, and mark it ready the moment
  it is finished and its head has an adversarial `APPROVE` (below): a draft is never merged.
- Write the description as Before / After in plain language, then a short How. Use the repo's PR template
  when it has one.
- **Adversarial review on every PR.** After the final commit (nothing further planned, local checks
  green), run the `basics:code-reviewer` agent (or the repo's own adversarial reviewer, if it defines
  one) against that head commit, and post its verdict as a PR comment in this marker format, even if
  that reviewer doesn't print it: `<!-- adversarial-review sha=<full-head-oid> verdict=APPROVE|NEEDS_CHANGES|BLOCK -->`.
  `APPROVE`: mark the PR ready. `NEEDS_CHANGES` or `BLOCK`: fix what it confirms, then review the new
  head again. A new commit needs a new review, so the marker always matches the current head. This is
  on top of any automated review the repo runs in CI. The marker is a record, not a GitHub approval.
- Once anything is pushed to an open PR, stay on it: check CI and every review comment, human or bot.
  Fix small, clear items directly; ask first when one is ambiguous or architecturally significant.
  Repeat until CI is green and nothing actionable is left.
- Reply to every review thread with what you did (fixed, or why not), then resolve it. Sweep the full
  thread list before calling the PR done; one unresolved thread can block a merge.
- Keep PRs green only through real fixes: never `--no-verify`, never skip, disable or delete a failing
  test, never weaken a check. If a check itself is wrong or flaky, fix its definition.
- Keep the branch in sync with its base and resolve conflicts for real, reading both sides. Prefer
  merging the base in over rebasing once review comments are tied to commits.
- Never force-push a branch someone else is working on, never push straight to the default branch,
  and never approve your own PR.

## Shipping

- Default to shipping: once the requested behavior is delivered, every required check passes and the
  current head has an adversarial `APPROVE` marker, merge rather than hold for polish. Leftovers become
  a follow-up PR.
- What a merge ships to is the repo's business (its `CLAUDE.md` says). Releasing to production, an app
  store or any public channel always needs the owner's explicit word.
- Pull requests run only the basic checks: lint, type checks, unit tests and the review checks. Slow
  checks (simulator or UI tests, full native builds, heavy scans) run after merge, alongside the build,
  and must pass before the build is published: put `actions/wait-for-workflows` (this repo) right before
  the publishing step, or pass `wait-for-workflows` to the shared TestFlight workflow. Don't move a slow
  check back onto pull requests to make it block a merge; make it block the publish instead.


- Shift left by default: specify adversarial edge cases, accessibility/visual checks and expected proof alongside the design; run fast deterministic logic, dependency, API-availability, feature-flag and configuration checks as early as possible. For games, keep PR checks Linux-only. Before admitting a native build, validate exact CI, bundle/entitlement and group configuration, ordinary credentials/signing prerequisites and release eligibility with cheap preflight. Use the shared serial Mac lane only for platform-required compile, archive/signing, simulator or device proof. Do not drop checks to move them earlier; record CI-green, admission, runner start, upload and verified availability times to diagnose delays.

## UI changes

Any change to what a user sees needs a visual check before the PR is marked ready: render the real
screen, in light and dark where the app has both, look at the screenshot, fix anything misaligned,
cramped or inconsistent with its neighbours, and share the screenshots. Passing tests don't cover this.

## Model delegation

Spawn subagents on the cheapest model that fits, always by alias (`haiku`, `sonnet`, `opus`), never a
dated model ID: `haiku` for mechanical, well-specified work (test runs, searches, doc sync), `sonnet`
for implementation, `opus` for judgment-heavy work (specs, adversarial review, architecture, ambiguous
debugging). Agent files carry a matching `model:` field.

## AI-instruction files

`CLAUDE.md` loads into every session, so every line costs on every run. Keep it to current behavior
and conventions; move history and rationale to docs it points at. The `basics:optimize-ai-files` skill
trims these files without changing what they instruct. Wherever a repo has its own agent or skill of the
same purpose, use the repo's. Rules that apply to every repo belong in
`mohanpednekar/.github`, not in a repo's own files.
