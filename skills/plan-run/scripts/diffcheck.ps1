# plan-run diff check between two snapshots (or any two tree-ish refs).
#
#   diffcheck.ps1 <from> <to>      e.g. refs/plan-run/<plan>/w0 refs/plan-run/<plan>/w3
#
# Prints exactly two parts, nothing else (keeps the parent's context small):
#   SIZE: <lines> lines, <files> files (excl. lockfiles/snapshots) -> ok|LARGE
#   SECRETS: none            or   SECRETS: <n>  followed by  <path>:<line>  <kind>  <masked>
# LARGE = more than 500 changed lines or more than 10 files.
# Exit: 0 = clean, 1 = secrets found, 2 = usage/git error. Size never changes the exit code.
# Same behaviour and output as diffcheck.sh.
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$From,
  [Parameter(Mandatory = $true, Position = 1)][string]$To
)

$MaxLines = 500
$MaxFiles = 10
$Locks = @(':!package-lock.json', ':!**/package-lock.json', ':!pnpm-lock.yaml', ':!**/pnpm-lock.yaml',
           ':!yarn.lock', ':!**/yarn.lock', ':!bun.lockb', ':!**/bun.lockb', ':!*.lock', ':!**/*.lock')
$Snaps = @(':!**/__snapshots__/**', ':!*.snap', ':!**/*.snap')

# Order matters: first match per line wins (same as diffcheck.sh).
$Patterns = @(
  @('private-key',          '-----BEGIN [A-Z ]*PRIVATE KEY-----'),
  @('aws-access-key',       '(AKIA|ASIA)[0-9A-Z]{16}'),
  @('github-token',         '(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})'),
  @('anthropic-key',        'sk-ant-[A-Za-z0-9_-]{20,}'),
  @('openai-key',           'sk-(proj-)?[A-Za-z0-9_-]{32,}'),
  @('stripe-key',           '(sk|rk)_live_[A-Za-z0-9]{16,}'),
  @('slack-token',          'xox[abposr]-[A-Za-z0-9-]{10,}'),
  @('google-api-key',       'AIza[0-9A-Za-z_-]{35}'),
  @('jwt',                  'eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'),
  @('conn-string-password', '[a-z]+://[^:/@ ]+:[^@ /]{6,}@'),
  # Matched against the lower-cased line, like diffcheck.sh.
  @('assigned-secret',      '(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)"?[ \t]*[:=][ \t]*"[^"$ {}<>]{8,}"')
)

$top = git rev-parse --show-toplevel
if ($LASTEXITCODE -ne 0) { exit 2 }
Push-Location $top
try {
  # --- size ---------------------------------------------------------------
  $numstat = git diff --numstat $From $To -- . @Locks @Snaps
  if ($LASTEXITCODE -ne 0) { exit 2 }
  $files = 0; $lines = 0
  foreach ($row in $numstat) {
    if (-not $row) { continue }
    $f = $row -split "`t"
    $files++
    if ($f[0] -ne '-') { $lines += [int]$f[0] + [int]$f[1] }
  }
  $verdict = if ($lines -gt $MaxLines -or $files -gt $MaxFiles) { 'LARGE' } else { 'ok' }
  "SIZE: $lines lines, $files files (excl. lockfiles/snapshots) -> $verdict"

  # --- secrets (added lines only; lockfiles skipped: integrity hashes) ------
  $diff = git -c core.quotepath=false diff -U0 --no-color $From $To -- . @Locks
  if ($LASTEXITCODE -ne 0) { exit 2 }
  $findings = New-Object System.Collections.Generic.List[string]
  $file = ''; $line = 0
  foreach ($d in $diff) {
    if ($d.StartsWith('+++ ')) { $file = $d.Substring(6).TrimEnd("`t"); continue }  # git adds a tab after paths with spaces
    if ($d.StartsWith('@@ ')) {
      $line = [int](($d -split ' ')[2] -split ',')[0].Substring(1); continue
    }
    if ($d.StartsWith('+')) {
      $text = $d.Substring(1)
      for ($i = 0; $i -lt $Patterns.Count; $i++) {
        $subject = if ($i -eq $Patterns.Count - 1) { $text.ToLowerInvariant() } else { $text }
        # [regex]::Match is case-sensitive, like awk.
        $m = [regex]::Match($subject, $Patterns[$i][1])
        if ($m.Success) {
          $masked = $m.Value.Substring(0, [Math]::Min(4, $m.Value.Length)) + '...(' + $m.Value.Length + ' chars)'
          $findings.Add("${file}:$line  $($Patterns[$i][0])  $masked")
          break
        }
      }
      $line++
    }
  }

  if ($findings.Count -eq 0) { 'SECRETS: none'; exit 0 }
  "SECRETS: $($findings.Count)"
  $findings
  exit 1
}
finally {
  Pop-Location
}
