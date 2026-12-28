# Automatic Dev archive input evidence (#44)

**Dormant, advisory-only.** No queue, preflight, receipt, native validation,
promotion, release or publication logic reads `observeArchiveSource`. An equal
digest is a source candidate for investigation, never permission to skip a
signed archive. Incomplete source evidence throws; an unknown input must
retain normal archive behavior.

The observation reconstructs every recursive Git tree object against the
independently selected commit's exact root tree hash, then hashes included
file paths, executable modes and blob identities. The repository, policy
version and exact reviewed exclusions participate in the digest. Excluded
files still participate in the complete-tree proof. Unknown paths participate
in the digest; symlinks, submodules, malformed, duplicate, omitted and
truncated entries reject the observation. This is deliberately not a complete
dependency closure or a changed-path heuristic. Embedded changelogs and static
assets may be native inputs, and packages may supply both web and native.

Before enabling any skip:

1. Constrain real archives to an enforced input projection. Verify imports,
   globs, code generation, checkout filters, dependencies, native resources
   and build recipes; keep unknown inputs included. Retain separately the
   exact source identity used for tests, archive and delivery.
2. Produce trusted attestation during the actual signed archive, bound to
   repository, archived SHA/version/build/run and observed delivery.
   Include effective profile/feature configuration, immutable recipes and
   actions, resolved dependency inputs, installed toolchain, SDK/runner,
   and an opaque owner-controlled signing/config revision with provider
   capability proof. Never store credentials or public hashes of low-entropy
   credential material. Unobservable mutable inputs mean archive normally;
   existing receipts have no such attestation.
3. Independently verify current exact green Linux evidence and the latest
   actual nonexpired signed receipt and configuration, including changes in
   provider identity. Preserve force/manual/release/native/Swift/nightly
   behavior. A future verified equivalence decision should point to the
   previous actual archive, never create a new receipt, relabel its SHA, or
   claim native validation of the new revision.
4. Test real projected archive inputs, drift/expiry/override cases, signed
   identity and visible delivery. Report observations before activating and
   require independent review. Never add a PR Mac requirement.

Reference: [shared #44](https://github.com/mohanpednekar/.github/issues/44).
