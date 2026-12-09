#!/usr/bin/env bash
# plan-run diff check between two snapshots (or any two tree-ish refs).
#
#   diffcheck.sh <from> <to>      e.g. refs/plan-run/<plan>/w0 refs/plan-run/<plan>/w3
#
# Prints exactly two parts, nothing else (keeps the parent's context small):
#   SIZE: <lines> lines, <files> files (excl. lockfiles/snapshots) -> ok|LARGE
#   SECRETS: none            or   SECRETS: <n>  followed by  <path>:<line>  <kind>  <masked>
# LARGE = more than 500 changed lines or more than 10 files.
# Exit: 0 = clean, 1 = secrets found, 2 = usage/git error. Size never changes the exit code.
set -euo pipefail

from="${1:?usage: diffcheck.sh <from> <to>}"
to="${2:?usage: diffcheck.sh <from> <to>}"
cd "$(git rev-parse --show-toplevel)"

MAX_LINES=500
MAX_FILES=10
LOCKS=(':!package-lock.json' ':!**/package-lock.json' ':!pnpm-lock.yaml' ':!**/pnpm-lock.yaml'
       ':!yarn.lock' ':!**/yarn.lock' ':!bun.lockb' ':!**/bun.lockb' ':!*.lock' ':!**/*.lock')
SNAPS=(':!**/__snapshots__/**' ':!*.snap' ':!**/*.snap')

# --- size -----------------------------------------------------------------
read -r files lines < <(git diff --numstat "$from" "$to" -- . "${LOCKS[@]}" "${SNAPS[@]}" |
  awk '{ n++; if ($1 != "-") l += $1 + $2 } END { print n+0, l+0 }') || exit 2
verdict=ok
if [ "$lines" -gt "$MAX_LINES" ] || [ "$files" -gt "$MAX_FILES" ]; then verdict=LARGE; fi
echo "SIZE: $lines lines, $files files (excl. lockfiles/snapshots) -> $verdict"

# --- secrets (added lines only; lockfiles skipped: integrity hashes) --------
findings="$(git -c core.quotepath=false diff -U0 --no-color "$from" "$to" -- . "${LOCKS[@]}" | awk '
  BEGIN {
    k[1]="private-key";    p[1]="-----BEGIN [A-Z ]*PRIVATE KEY-----"
    k[2]="aws-access-key"; p[2]="(AKIA|ASIA)[0-9A-Z]{16}"
    k[3]="github-token";   p[3]="(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})"
    k[4]="anthropic-key";  p[4]="sk-ant-[A-Za-z0-9_-]{20,}"
    k[5]="openai-key";     p[5]="sk-(proj-)?[A-Za-z0-9_-]{32,}"
    k[6]="stripe-key";     p[6]="(sk|rk)_live_[A-Za-z0-9]{16,}"
    k[7]="slack-token";    p[7]="xox[abposr]-[A-Za-z0-9-]{10,}"
    k[8]="google-api-key"; p[8]="AIza[0-9A-Za-z_-]{35}"
    k[9]="jwt";            p[9]="eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}"
    k[10]="conn-string-password"; p[10]="[a-z]+://[^:/@ ]+:[^@ /]{6,}@"
    k[11]="assigned-secret"
    p[11]="(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)[\"]?[ \t]*[:=][ \t]*[\"][^\"$ {}<>]{8,}[\"]"
    n = 11
  }
  /^\+\+\+ / { file = substr($0, 7); sub(/\t$/, "", file); next }   # git adds a tab after paths with spaces
  /^@@ / { split($3, a, ","); line = substr(a[1], 2) + 0; next }
  /^\+/ {
    text = substr($0, 2)
    for (i = 1; i <= n; i++) {
      subject = (i == 11) ? tolower(text) : text   # p[11] is lowercase: case-insensitive key names
      if (match(subject, p[i])) {
        hit = substr(subject, RSTART, RLENGTH)
        masked = substr(hit, 1, 4) "...(" length(hit) " chars)"
        printf "%s:%d  %s  %s\n", file, line, k[i], masked
        break
      }
    }
    line++
  }
')" || exit 2

if [ -z "$findings" ]; then
  echo "SECRETS: none"
  exit 0
fi
echo "SECRETS: $(printf '%s\n' "$findings" | wc -l | tr -d ' ')"
printf '%s\n' "$findings"
exit 1
