#!/usr/bin/env bash
# plan-run working-tree snapshots, without touching the user's index.
#
#   snapshot.sh <plan> <label>   snapshot working tree -> refs/plan-run/<plan>/<label>, prints tree hash
#   snapshot.sh drop <plan>      delete all refs/plan-run/<plan>/*
#
# Diff two snapshots:  git diff --stat refs/plan-run/<plan>/w0 refs/plan-run/<plan>/w1
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

if [ "${1:-}" = "drop" ]; then
  plan="${2:?usage: snapshot.sh drop <plan>}"
  git for-each-ref --format='%(refname)' "refs/plan-run/$plan/" |
    while read -r ref; do git update-ref -d "$ref"; done
  exit 0
fi

plan="${1:?usage: snapshot.sh <plan> <label>}"
label="${2:?usage: snapshot.sh <plan> <label>}"

# --git-dir works in submodules/worktrees where .git is a file, not a directory.
idx="$(git rev-parse --git-dir)/plan-run-idx.$$"
trap 'rm -f "$idx"' EXIT

# GIT_INDEX_FILE only per command: never exported, so it cannot leak.
GIT_INDEX_FILE="$idx" git read-tree HEAD
# core.safecrlf=false: silence per-file CRLF warnings (noise in the parent context); content is unchanged.
GIT_INDEX_FILE="$idx" git -c core.safecrlf=false add -A
tree="$(GIT_INDEX_FILE="$idx" git write-tree)"

# Pin the tree with a ref so git gc never prunes it during a long-running plan.
git update-ref "refs/plan-run/$plan/$label" "$tree"
echo "$tree"
