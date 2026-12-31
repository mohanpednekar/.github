# Terminal upload capture (evidence only)

This action is an **inactive capture-only pilot**, not the immutable lease
handoff or a distribution receipt. It must not be interpreted by the queue
controller or unblock any runner. There are no Apple credentials, Apple calls,
provider mutations beyond the optional capture artifact, or controller changes.

The existing reusable upload exports the archive and emits its source SHA and
build number. Its existing Linux distribution only runs after the upload job
succeeds and verifies the source matches its immutable plan. A future reviewed
pilot can invoke this action just before that job calls the internal group
helper. This placement needs no Mac time, leaves upload, admission, signing,
group assignment, old receipt, daily/public/release graphs and full workflow
lease unchanged. It uses the exact internal automatic-run inputs, compares
them to runtime context, reads the same run before and after the complete
specific attempt jobs, verifies successful terminal Mac runner plus source,
archive, transport and signing-key cleanup steps, and requires the expected
live Linux distributor with no other incomplete jobs. Any mismatch refuses
capture. Numeric workflow identity must be independently read and approved
for the exact caller in advance; no inference from its display name.

The account scope for the true upload handoff requires the independently
approved signing team, App Store Connect numerical app ID and internal group
resource ID, which the present caller does not provide. The group helper
resolves app and group inside its normal distribution, and does not return
a structured verified scope to the caller. The Mac transport success therefore
does not establish the account scope or Apple processing/group membership.
Do not substitute a bundle/group label for a resource identifier or emit
the handoff schema based on an assumed hash.

The deliberately separate bounded canonical `dev-upload-capture-v1.json`
inside `dev-upload-capture-v1` has `accountScopeVerified:false` and
`leaseReleaseEligible:false`. It omits the actual handoff schema and
confirmation fields entirely. The future workflow wiring must use
`continue-on-error:true` only for this optional capture, after the unchanged
source verification and before the unchanged distribution group step.
A capture failure or API delay must not fail the delivery or prevent its
existing receipt. The controller continues holding the original full lease.

GitHub artifact facts: the pinned v4.6.2 action exposes artifact ID and SHA-256
digest outputs, and does not replace a same-named artifact with overwrite off
([pinned action metadata](https://github.com/actions/upload-artifact/blob/ea165f8d65b6e75b540449e92b4886f43607fa02/action.yml),
[official release](https://github.com/actions/upload-artifact/releases/tag/v4.6.2)).
REST metadata includes digest with `sha256:` prefix, size_in_bytes, expiry and
workflow_run repository/head_repository/run/branch/SHA fields
([REST artifact API](https://docs.github.com/en/rest/actions/artifacts)).
GitHub's [digest validation explanation](https://docs.github.com/en/actions/tutorials/store-and-share-data)
describes verification over the artifact; do not accept the step digest alone
or infer ZIP byte/size semantics from docs. A separately authorized ordinary
pilot must feed the exact unique provider artifact ID, raw ZIP bytes, digest,
size and metadata into the bounded verifier and compare the action output
using strict documented normalization. The synthetic tests here cannot prove
the GitHub service's current ZIP format, actual bytes, API delivery timing,
or the exact Apple account.

Future true handoff activation requires an explicitly approved account scope,
actual read-only ASC lookup matched to that independent scope, the real
terminal upload+archive job and immutable handoff proof; a separate reviewed
group receipt and controller integration follow. No release, queue state,
same-app lock, cross-app dispatch or cancellation change belongs in this patch.
