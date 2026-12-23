#!/usr/bin/env bash
set -euo pipefail
[[ "$WORKFLOW" =~ ^[a-zA-Z0-9_.-]+\.ya?ml$ ]] || { echo "::error::Invalid Dev workflow filename"; exit 1; }
repo="$GITHUB_REPOSITORY"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# Results are sorted newest first by GitHub's workflow-run list. Only successful
# completed runs can have a usable receipt. A success with no receipt may have skipped upload.
runs="$(gh api "repos/$repo/actions/workflows/$WORKFLOW/runs?status=success&branch=main&event=workflow_dispatch&per_page=100" | jq -r --arg repo "$repo" '.workflow_runs[] | select(.head_branch=="main" and .event=="workflow_dispatch" and .head_repository.full_name==$repo and (.display_title|startswith("macq:"))) | [.id,.head_sha] | @tsv')"
while IFS=$'\t' read -r id sha; do
  [[ -n "$id" ]] || continue
  [[ "$id" =~ ^[0-9]+$ && "$sha" =~ ^[a-f0-9]{40}$ ]] || exit 1
  artifacts="$(gh api "repos/$repo/actions/runs/$id/artifacts?name=dev-receipt&per_page=100" --jq '[.artifacts[] | select(.name=="dev-receipt" and .expired==false)] | length')"
  [[ "$artifacts" == 0 ]] && continue
  [[ "$artifacts" == 1 ]] || { echo "::error::Ambiguous Dev receipt for run $id"; exit 1; }
  gh run download "$id" --repo "$repo" --name dev-receipt --dir "$tmp"
  receipt="$tmp/dev-receipt.json"
  jq -e --arg repo "$repo" --arg sha "$sha" --arg run_id "$id" '
    .repo==$repo and .sha==$sha and .run_id==$run_id and
    (.version|type=="string" and test("^[0-9]+\\.[0-9]+\\.[0-9]+$")) and
    (.build|type=="string" and test("^[1-9][0-9]*$"))
  ' "$receipt" >/dev/null || { echo "::error::Invalid or mismatched Dev receipt for run $id"; exit 1; }
  { echo "sha=$sha"; echo "version=$(jq -r .version "$receipt")"; echo "build=$(jq -r .build "$receipt")"; echo "run-id=$id"; } >> "$GITHUB_OUTPUT"
  exit 0
done <<< "$runs"
echo "::notice::No confirmed Dev build receipt; leaving Nightly unchanged."
