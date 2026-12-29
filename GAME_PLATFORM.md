# Studio game platform architecture

The [Game Constitution](GAME_CONSTITUTION.md) governs every game, library and service. Build a portfolio that can grow beyond TENS, PentaStellar and PanchaTarka without turning independent games into one application or one backend. This is a design and migration guide, not authorization to create infrastructure, expose private information, activate commerce or publish games.

## Boundaries and extraction order

| Component | Responsibility | Status |
| --- | --- | --- |
| PuzzleCore | Neutral deterministic puzzle mechanics, generation, validation, solving, hints and calibrated difficulty; versioned seeds and compatibility fixtures. No player accounts, product identity, presentation or commerce. | Existing extraction; consumer adoption requires independent compatibility proof. |
| Game platform | Small reusable data/receipt, account-scoping, notification, achievements, competitive-admission and fair-commerce contracts, with platform-native adapters. | Proposed; extract proven duplicate contracts in packages first. |
| Game UI | Accessible input, haptic vocabulary, and layout/navigation primitives shared only where APIs and behavior genuinely match. | Candidate; themes, wording, progression and artwork stay product-specific. |
| Game services | Authoritative cross-platform identity, synchronization and competition where native providers cannot meet the requirement. | Proposed only when a demonstrable need and budget justify deployment. |
| Shared .github | Constitution, agent guidance, reusable immutable workflows, release/admission policy, and onboarding contracts. | Existing. |
| Game applications | Independent product identity, editorial selection, unique mechanics and progression, UI/branding, provider identifiers and release cadence. | TENS, PentaStellar (SuTark migration), PanchaTarka, future applications. |

Prefer a module inside an existing repository before creating a repository; split when independent versioning, ownership, technology, deployment or consumer reuse requires it. Extract PuzzleCore first, then genuinely shared domain contracts, then proven UI primitives. Do not move domain logic to network services just to share it. TENS retains its incremental engine. Do not assert that a proposed repository or module already exists.

## Consumer and identity contracts

- Each game declares a durable internal product key, canonical repository identity, supported platforms, capability modules and product-specific data, purchase, sync and ranking namespaces. Product display names may change independently.
- An app depends on immutable reviewed library versions; libraries never depend on apps. Maintain representative contract fixtures and independent consumer upgrade PRs. Preserve historical seeds, receipts, checksums, score/progression rules and intentional compatibility paths.
- Each app is independently releasable. A library merge must not release every game. Documentation-only changes require no native build.
- Build and release configuration is additive per reviewed product. Unknown identities, missing declarations or credentials fail closed; onboarding never automatically grants secret, service or release permissions.
- Prefer Apple Game Center, CloudKit and StoreKit (and appropriate Android equivalents) when sufficient. A shared service requires explicit need, threat model, product isolation, privacy/fairness tests and spend safeguards. Never expose keys, tester details, nonpublic product configuration or private workflow metadata in a public repository.
- A public repository is not necessarily open source. Preserve rights notices and third-party licenses; verify repository visibility and data before transfers.

## Release and migration

Use [Studio repository transfer](STUDIO_MIGRATION.md) before each ownership move. One authoritative Mac queue remains shared across eligible games; PRs run fast Linux checks, exact native builds run only via admission, and active immutable builds are never restarted merely because newer changes arrive. Separate internal testing, public beta and production. Verify real signing, receipt and host integrations; preserve release approvals. No new paid capacity.

PentaStellar and PanchaTarka are separate products planned for worldwide availability, with different content focus and presentation. PentaStellar is cosmic/global with selected Indian puzzles; PanchaTarka is India-focused with more Indian puzzles and its own living-banyan identity. Future products may choose their own themes and engines. Passive discovery links should point only to verified live listings; no reward, forced install, tracking or competitive advantage for cross-promotion.

This guide is deliberately independent of the current owner/name of each repository. Record actual migrations in the reviewed runbook and repository-specific history, not in a second mutable controller registry.
