# Studio repository transfer — one authoritative macOS queue

This is a staged migration, not a second scheduler. The existing public controller at `mohanpednekar/.github` and its `mac-queue-state` branch remain authoritative. The explicit registry contains reviewed current and intended owner/name identities with stable GitHub repository IDs and exact workflow IDs. An intended identity is **not** active just because it is in source.

## Before each transfer

1. Verify the destination owner, public visibility, stable numeric ID, branch protection/rules, Actions workflow IDs, current workflow pins, release and signing integrations, app installations, Pages/custom domains, webhooks, and existing credentials. Do not transfer any repo with unresolved production integrations.
2. Finish a controller release with reviewed immutable cross-owner admission and preflight pins. Update the target application's callers to that exact released pin, not a mutable branch. Verify the ordinary Linux checks and all native entrypoints still require admission. Keep unrelated existing pins unchanged.
3. Freeze **new admissions** only after the current controller can safely drain; a controller process already running has a cached target list. Disable new conductor jobs if necessary, let every existing admitted workflow and controller finish (never cancel it), then inspect the durable state and Actions. No target transfer is safe while its grant or manual request is outstanding. Do not rewrite or reset the state branch.
4. Record the existing target configuration and state. Remove the moving target from the admission list and confirm the old controller process cannot dispatch it. Other projects can resume through the same controller after the configuration is verified. Do not run an independent organization scheduler.

## Confirm, then re-register

1. Transfer the repository without changing its public visibility, verify the same numeric ID at the explicit new owner/name, confirm old URLs redirect and all branches, PRs, issues and settings remain. If the transfer result is ambiguous, reconcile the stable ID before retrying.
2. Verify the existing runner credential can read the exact new repository metadata and workflow evidence, and has only the needed dispatch access. Use scoped organization permissions; never expose signing secrets in the public state or broaden unrelated access. Reconnect the existing review/CI/hosting integrations and verify native secrets independently. No paid capacity.
3. Confirm the numeric workflow IDs in the reviewed contract are still correct. If GitHub changes them, update them by a separately reviewed source change before re-registration. Redirected metadata and wrong IDs fail closed.
4. Register the actual new canonical owner/name in the **same** controller's target config after the old entry is absent. The registry refuses two aliases of the same repository ID. Preserve historical completed receipts, but do not pretend an old owner/name receipt belongs to a new app identity. Confirm eligibility for the first new build by exact green post-merge checks.
5. Resume normal scheduler operation; observe one immutable admitted run, exact source proof, normal archive/upload and intended internal TestFlight receipt. Existing public/production distribution must not be changed merely because ownership moved.

The app's admission and final Linux Dev proof read the single trusted state location. The read-only public state may be fetched anonymously only if the caller's repo-scoped token cannot read it. All exact evidence reads stay authenticated. No caller-controlled controller URL or independent lease is permitted. If an API read fails or active proof is ambiguous, the job does not request Mac capacity.
