#!/usr/bin/env bash
# Time per phase of a plan-run, from the phase-timing extension log.
#   timing.sh <plan-name> [final-snapshot-label]
# Window = commit time of refs/plan-run/<name>/w0 .. now (or the final label).
# Output: one line per category + parent/other (= wall time minus logged tool time:
# mostly the parent model thinking/writing).
set -euo pipefail
name="${1:?usage: timing.sh <plan-name> [final-label]}"
start="$(git log -1 --format=%ct "refs/plan-run/$name/w0")000"
end="$(date +%s)000"
[ -n "${2:-}" ] && end="$(git log -1 --format=%ct "refs/plan-run/$name/$2")000"
tmp="${TMPDIR:-${TEMP:-/tmp}}"
log="$(ls "$tmp"/pi-phase-timing.tsv /tmp/pi-phase-timing.tsv 2>/dev/null | head -1 || true)"
[ -n "$log" ] || { echo "TIME: no log found"; exit 0; }
awk -F'\t' -v s="$start" -v e="$end" '
  $1 >= s && $1 <= e { ms[$2] += $3; n[$2]++; tot += $3 }
  END {
    wall = e - s
    for (c in ms) printf "%-10s %7.1fs  (%d calls)\n", c, ms[c]/1000, n[c]
    other = wall - tot; if (other < 0) other = 0
    printf "%-10s %7.1fs\n", "parent/other", other/1000
    printf "%-10s %7.1fs\n", "WALL", wall/1000
  }' "$log" | sort -k2 -n -r
