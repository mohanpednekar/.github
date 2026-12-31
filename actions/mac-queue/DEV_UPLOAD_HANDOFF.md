# Mac lease split — inactive proof prerequisite

This is local design work, not a queue change. Do not import the module into
the live controller or amend a running workflow. No cancellation, dispatch,
rerun, Apple call, artifact mutation, runner allocation, credential or live
state change is required to review or test it.

## Exact active comparison

- Current protected shared main at the local rebase is `ac3a9b3c6797d56f1ce1f088cc660e6b3f3729fd`
  (tree `6d46a8ca9db91773bd25deeb1ed9c7d1e369a281`); this inactive addition
  does not move the active controller pin. The pinned controller authority is `9587ffd2899832e44c7748935378b3fcc6372eb5`
  (tree `462d704d7ca7141bdbc1c15d4216a060171e846d`). Its
  `actions/mac-queue/controller.mjs` returns `active` for every nonterminal
  run before considering candidates; `main.mjs` only exposes boolean
  `hasActive`, so even a still-running Linux distribution blocks admission.
  State writes already use Contents API prior blob SHA CAS. The
  `studio-authority.mjs` reader validates the predecessor and origin.
- The Studio orchestrator exact `d2591694d232b45775485a605e2f0c8f6873684b`
  checks out exactly 9587ffd and runs that code. It mints a scoped Studio App
  token (actions/contents); keep this authority and no PATs.
- The nested reusable workflow used by the observed Puzzall and Pancha
  callers is `b879a5e2ec7d106497f5ea2313a54145726eb8b7`
  (tree `f74be43cfafea192365c90edff17bf906d3e2629`). Relative to the
  controller's reusable workflow, its one diff is the final Linux preflight
  pin to 9587ffd. Its upload job exports and uploads, then cleans the signing
  key; Linux `distribute` verifies source, calls the group helper and emits
  only legacy `dev-receipt.json` containing repo/sha/version/build/run_id.
  The legacy artifact uses `overwrite: true`, so it is not an immutable
  archive handoff or exact attempt/account proof. The current group helper
  resolves one App by bundle ID, one internal group by name and an exact
  build; it confirms actual membership, but supplies no structured exact
  scope receipt to the controller. Those conditions remain unchanged.

The old local split model (8 pure tests) correctly separates
`active` from `pendingDistribution` and fail-closes ambiguous uploads.
It assumes a future trusted `bytesVerified`/contract proof. This next
module makes the artifact proof concrete: exact canonical bytes, verified
provider-owned digest/size, bounded single-file ZIP, exact run/attempt/
repository/workflow/queue/commit/account identity; separate upload and final
group receipts with artifact ID+digest linkage. Private WeakSet branding
prevents callers passing a plain asserted/serialized proof. After persistence,
re-fetch and re-verify bytes rather than recreating a proof object.
The new module is not an Apple authentication, provider API, job graph
or lease transition by itself. Inputs and test fixtures are synthetic;
no actual GitHub artifact was fetched here. The expected workflow numeric
ID, bundle/group and scope must come from the independent approved immutable
caller contract, never from the uploaded receipt or a caller boolean.

## Least-risk implementation sequence (future reviewed steps, no activation)

1. Land only this inactive validator and tests after exact-head review. Do
   not change controller, caller, reusable workflow, admission or permissions.
   It rejects duplicate/invalid artifact IDs, noncanonical UTC expiry, ambiguous/expired metadata, unknown or duplicate JSON fields,
   malformed bytes, unexpected extra ZIP entries/aliases (only bounded Extended
   Timestamp metadata is supported), CRC/digest/size
   mismatch and mismatched run/attempt/repository/commit/account. Scope is
   a SHA-256 fingerprint of approved exact team, numerical App Store Connect
   app and internal group resource ID; never include private signing key,
   JWT, issuer, tester data or raw group ID in a public artifact.
2. Producer-only pilot (one approved automatic internal Dev repo at a time):
   add a separate immutable `dev-upload-handoff-v1` artifact containing
   exactly `dev-upload-handoff-v1.json` after successful transport, actual
   immutable source checks and signing-key cleanup. Use `overwrite:false`.
   Bind repository numeric ID, numeric caller workflow ID from authenticated
   exact run metadata, queue UUID, run ID and admitted attempt, immutable source,
   version/build, bundle/group and reviewed Apple scope. Read exact scope from
   approved per-app config; no fallback on missing/ambiguous identity.
   Upload job outputs the artifact ID/digest; Linux distribution consumes
   this exact handoff. The old controller still holds the full lease.
3. Preserve existing `dev-receipt` for Nightly/weekly consumers; add
   separate immutable `dev-distribution-receipt-v2` only **after** the group
   helper verifies actual group membership of the exact build. Extend helper
   locally in a separate reviewed PR so before posting any group mutation it
   verifies the actual resolved ASC app and internal group resource IDs
   against approved scope; validate the same scope after successful readback.
   Do not infer account from a group label alone. Sign/export is still the
   app's own task; no signing secrets go to the orchestrator. Final receipt
   includes original handoff artifact ID and provider ZIP digest.
4. With controller unchanged, exercise exact new pilot workflow through an
   ordinary approved Dev build. Observe actual GitHub ZIP metadata/digest,
   size semantics, compression/descriptor, artifact expiry and exact bytes
   from the authenticated allowed run-artifacts endpoint; verify actual
   numeric repository/head_repository IDs and attempt/run metadata. Adjust
   the bounded parser only against verified provider evidence, not guesses.
   Verify normal final group receipt and existing legacy receipt. No active
   authority cutover based on synthetic tests. Keep unrelated game flows and all
   Nightly/Public/RC/manual graphs unaffected.
5. Separately review controller state schema/reader plus capture-only mode.
   Evidence reader needs complete paginated run lists and exact attempt jobs,
   run read before and after, immutable caller workflow blob at admitted SHA
   and nested reusable/action pins, no untracked run/job, exact repository/
   workflow IDs, positive runner and terminal successful Mac archive+transport+
   cleanup+handoff steps, no other runnable Mac job, known Linux-only
   distribution still live, exact unique authenticated handoff validated.
   Existing boolean `hasActive` is insufficient; never allow unknown/mixed,
   missing/partial, rerun, cancelled, stale or manual graph through the fence.
   Capture only, compare observed evidence to old 8-test model against real
   completed pilot runs; still do not release early.
6. Controlled activation only when approved exact source/caller/controller
   graph is drained/immutable and no affected run is already in flight.
   One CAS transition persists the entire grant+exact handoff identity into
   `pendingDistribution[exactRepo]` and clears global `active`; no dispatch
   on failed CAS, and no dispatch in the transition itself. Next tick still
   globally blocks untracked/live/unknown Mac runs, requiring fresh exact
   same-attempt job topology for every whitelisted pending distribution.
   Reject **all** same-repo tasks (including manual/Nightly) while a pending
   upload or recovery hold exists; never rearchive or regenerate its build.
   Other independently green app may be admitted only after proof and
   normal cheap checks. No disruption/cancellation of active immutable jobs.
7. Terminalize pending distribution only after exact terminal success and
   verified final v2 receipt with original ID/digest/build/version/scope.
   If any attempted signed upload may have reached Apple but final proof is
   unavailable/fails, retain durable same-app/account recovery hold; no
   automatic rearchive, no synthetic completion. A successful signed upload
   with ambiguous group association is a distribution recovery, not a new
   archive. Unknown potentially active Mac globally fences; terminal hold
   may free global Mac only with definite terminal no-Mac evidence. Recovery
   must explicitly reconcile exact Apple app/build/group through authorized
   read-only/approved group operations before clearing; no duplicate group
   mutation or reupload. Old schema/absent pending field is backward-compatible
   only after validation; unknown extra legacy state is fail closed.
   Drain-only must reconcile both active+pending, never admit work, and must
   not claim drained until both are terminal and accounted for.

## Tested now / required later

Run `node --test dev-upload-proof.test.mjs` (eight local groups), plus the
existing lease model's eight pure tests. Synthetic ZIP fixtures cover stored/
deflated, data descriptor, bounded extra field, duplicate/trailing/alias,
corrupt CRC, ZIP64/oversize/hidden compressed data, alternate-name/duplicate or malformed ZIP extras, unknown/doubled JSON,
exact identity, canonical expiry, artifact ID uniqueness and list completeness, verified digest, account scope,
and final receipt linkage. They are not real provider readback or Apple proof.

Future integration tests must cover CAS failures, two conductors, lost
dispatch/rerun replies, full pagination with unknown live jobs, same-app
manual/Nightly fences, distinct repo progress, workflow attempt changes
while reading, late artifact appearance, missing/expired/ambiguous receipts,
terminal failure after signed upload, crash after durable handoff, exact
recovery, old receipt consumer compatibility, and complete drain behavior.
No transition should be invoked for today's active immutable build.
