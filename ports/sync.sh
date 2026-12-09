#!/usr/bin/env bash
# Sync the Claude Code / Cursor ports of plan-run with this repo.
#   install : repo -> ~/.claude/skills/plan-run, ~/.cursor/skills/plan-run
#   collect : those dirs -> repo (SKILL.md, WAAROM.md); warns if their scripts drifted
# Scripts have one source: skills/plan-run/scripts (identical across all ports).
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
src_scripts="$repo/skills/plan-run/scripts"
mode="${1:-}"
case "$mode" in install|collect) ;; *) echo "usage: $0 install|collect" >&2; exit 2;; esac
for tool in claude cursor; do
  dest="$HOME/.$tool/skills/plan-run"
  if [ "$mode" = install ]; then
    mkdir -p "$dest/scripts"
    cp "$repo/ports/$tool/SKILL.md" "$repo/ports/$tool/WAAROM.md" "$dest/"
    cp "$src_scripts"/* "$dest/scripts/"
    echo "installed $dest"
  else
    [ -d "$dest" ] || { echo "skip $tool: $dest missing"; continue; }
    cp "$dest/SKILL.md" "$dest/WAAROM.md" "$repo/ports/$tool/"
    for f in "$src_scripts"/*; do
      cmp -s "$f" "$dest/scripts/$(basename "$f")" || echo "WARNING: $tool scripts/$(basename "$f") differs from skills/plan-run/scripts (fix one source, then install)"
    done
    echo "collected $tool"
  fi
done
