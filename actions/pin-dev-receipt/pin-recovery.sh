#!/usr/bin/env bash
# Opt-in exact receipt path; ordinary latest Dev pin remains unchanged.
set -euo pipefail
repo="$GITHUB_REPOSITORY"
token="$RECOVERY_DEV_RECEIPT"
sha="$RECOVERY_EXPECTED_SHA"
[[ "$token" =~ ^[1-9][0-9]*:[1-9][0-9]*:[1-9][0-9]*:[a-f0-9]{64}:[1-9][0-9]*$ ]]
[[ "$sha" =~ ^[a-f0-9]{40}$ ]]
IFS=: read -r id attempt artifact digest created <<<"$token"
# Resolve the same reviewed adapter the controller uses, not caller-supplied
# workflow IDs or owner-specific routing. The resolver validates the canonical
# runtime repository ID, workflow/ref and immutable admitted source.
identity="$(node "$(dirname "$0")/recovery-contract.mjs")"
IFS=: read -r repository_id workflow_id <<<"$identity"
[[ "$repository_id" =~ ^[1-9][0-9]*$ && "$workflow_id" =~ ^[1-9][0-9]*$ ]]
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
run() {
  gh api "repos/$repo/actions/runs/$id${1:-}" | jq -ce --arg repo "$repo" --arg sha "$sha"     --arg id "$id" --arg attempt "$attempt" --arg rid "$repository_id" --arg wid "$workflow_id"     --arg file ".github/workflows/$WORKFLOW" '
    select((.id|tostring)==$id and (.run_attempt|tostring)==$attempt and
      .head_sha==$sha and .head_branch=="main" and .event=="workflow_dispatch" and
      .path==$file and (.workflow_id|tostring)==$wid and
      .repository.full_name==$repo and (.repository.id|tostring)==$rid and
      .head_repository.full_name==$repo and (.head_repository.id|tostring)==$rid and
      .status=="completed" and .conclusion=="success" and (.display_title|startswith("macq:")) and
      (.updated_at|type=="string" and length>0)) |
    {id,run_attempt,head_sha,workflow_id,updated_at,run_started_at}
  '
}
meta() {
  gh api "repos/$repo/actions/runs/$id/artifacts?name=dev-receipt&per_page=100" |
    jq -ce --arg id "$id" --arg sha "$sha" --arg artifact "$artifact" --arg digest "sha256:$digest" --arg created "$created" '
      select(.total_count==(.artifacts|length)) |
      [.artifacts[] | select(.name=="dev-receipt" and .expired==false)] |
      select(length==1) | .[0] |
      select((.id|tostring)==$artifact and .digest==$digest and
        .size_in_bytes>0 and .size_in_bytes<=65536 and
        (.workflow_run.id|tostring)==$id and .workflow_run.head_sha==$sha and
        .workflow_run.head_branch=="main" and (.expires_at|fromdateiso8601)>now and
        ((.created_at|fromdateiso8601)*1000|tostring)==$created) |
      {id,digest,size_in_bytes,expires_at,created_at,workflow_run}
    '
}
before="$(run)"
attempt_before="$(run "/attempts/$attempt")"
# The latest run and exact attempt may report different run_started_at for
# reruns. Exact IDs and terminal updated_at must agree; only the per-attempt
# start is evidence of an artifact's attempt.
test "$(jq -c 'del(.run_started_at)' <<<"$before")" = "$(jq -c 'del(.run_started_at)' <<<"$attempt_before")"
jq -e --arg created "$created" '
  ((.run_started_at|fromdateiso8601)*1000)<($created|tonumber) and
  (($created|tonumber)<=((.updated_at|fromdateiso8601)*1000))
' <<<"$attempt_before" >/dev/null
prior_attempt() {
  gh api "repos/$repo/actions/runs/$id/attempts/$((attempt-1))" |
    jq -ce --arg id "$id" --arg prior "$((attempt-1))" --arg repo "$repo" --arg rid "$repository_id"       --arg wid "$workflow_id" --arg sha "$sha" --arg file ".github/workflows/$WORKFLOW" '
      select((.id|tostring)==$id and (.run_attempt|tostring)==$prior and
        .head_sha==$sha and .head_branch=="main" and .event=="workflow_dispatch" and .path==$file and
        (.workflow_id|tostring)==$wid and .status=="completed" and
        .repository.full_name==$repo and (.repository.id|tostring)==$rid and
        .head_repository.full_name==$repo and (.head_repository.id|tostring)==$rid) |
      {id,run_attempt,updated_at}'
}
if ((attempt>1)); then
  prior="$(prior_attempt)"
  jq -e --arg start "$(jq -r .run_started_at <<<"$attempt_before")" '
    (.updated_at|fromdateiso8601)<($start|fromdateiso8601)
  ' <<<"$prior" >/dev/null
fi
metadata="$(meta)"
gh api "repos/$repo/actions/artifacts/$artifact/zip" > "$tmp/receipt.zip"
test "$(sha256sum "$tmp/receipt.zip" | cut -d' ' -f1)" = "$digest"
test "$(unzip -Z1 "$tmp/receipt.zip")" = dev-receipt.json
unzip -p "$tmp/receipt.zip" dev-receipt.json | head -c 65537 > "$tmp/dev-receipt.json"
test "$(wc -c < "$tmp/dev-receipt.json")" -le 65536
receipt="$tmp/dev-receipt.json"
jq -e --arg repo "$repo" --arg sha "$sha" --arg run_id "$id" '
  .repo==$repo and .sha==$sha and .run_id==$run_id and
  (.version|type=="string" and test("^[0-9]+\\.[0-9]+\\.[0-9]+$")) and
  (.build|type=="string" and test("^[1-9][0-9]*$"))
' "$receipt" >/dev/null
test "$(meta)" = "$metadata"
test "$(run)" = "$before"
test "$(run "/attempts/$attempt")" = "$attempt_before"
if ((attempt>1)); then test "$(prior_attempt)" = "$prior"; fi
test "$(run)" = "$before"
{ echo "sha=$sha"; echo "version=$(jq -r .version "$receipt")"; echo "build=$(jq -r .build "$receipt")";
  echo "run-id=$id"; echo "recovery-dev-receipt=$token"; } >> "$GITHUB_OUTPUT"
