#!/usr/bin/env bash
# Git pre-commit hook: scan the STAGED content with plan-run's diffcheck (fail-closed).
# Install per repo:  cp <this file> .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit
# (or call it from an existing hook). Bypass deliberately with: git commit --no-verify
set -uo pipefail
dir="${PI_PLAN_RUN_SCRIPTS:-$HOME/.pi/agent/skills/plan-run/scripts}"
[ -f "$dir/diffcheck.sh" ] || { echo "pre-commit: diffcheck.sh not found in $dir; commit blocked" >&2; exit 1; }
tree="$(git write-tree)" || { echo "pre-commit: git write-tree failed; commit blocked" >&2; exit 1; }
base=HEAD; git rev-parse --verify -q HEAD >/dev/null || base=4b825dc642cb6eb9a060e54bf8d69288fbee4904
out="$(bash "$dir/diffcheck.sh" "$base" "$tree")"; code=$?
[ "$code" -eq 0 ] && exit 0
echo "$out" | grep -v '^SIZE:' >&2
echo "pre-commit: possible secrets or scanner failure (exit $code); commit blocked." >&2
exit 1
