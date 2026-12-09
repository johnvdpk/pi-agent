# plan-run working-tree snapshots, without touching the user's index.
#
#   snapshot.ps1 <plan> <label>   snapshot working tree -> refs/plan-run/<plan>/<label>, prints tree hash
#   snapshot.ps1 drop <plan>      delete all refs/plan-run/<plan>/*
#
# Diff two snapshots:  git diff --stat refs/plan-run/<plan>/w0 refs/plan-run/<plan>/w1
param(
  [Parameter(Mandatory = $true, Position = 0)][string]$First,
  [Parameter(Mandatory = $true, Position = 1)][string]$Second
)

function Assert-Git([string]$step) {
  if ($LASTEXITCODE -ne 0) { throw "plan-run snapshot: $step failed (exit $LASTEXITCODE)" }
}

$top = git rev-parse --show-toplevel; Assert-Git 'rev-parse --show-toplevel'
Push-Location $top
try {
  if ($First -eq 'drop') {
    $refs = git for-each-ref --format='%(refname)' "refs/plan-run/$Second/"; Assert-Git 'for-each-ref'
    foreach ($ref in $refs) { if ($ref) { git update-ref -d $ref; Assert-Git "update-ref -d $ref" } }
    return
  }

  $plan = $First; $label = $Second
  # --git-dir works in submodules/worktrees where .git is a file, not a directory.
  $gitDir = (Resolve-Path (git rev-parse --git-dir)).Path
  $idx = Join-Path $gitDir "plan-run-idx.$PID"
  $previous = $env:GIT_INDEX_FILE
  try {
    $env:GIT_INDEX_FILE = $idx
    git read-tree HEAD; Assert-Git 'read-tree'
    git -c core.safecrlf=false add -A; Assert-Git 'add -A'
    $tree = git write-tree; Assert-Git 'write-tree'
  }
  finally {
    # Always restore: a leaked GIT_INDEX_FILE would redirect later git add/commit.
    if ($null -eq $previous) { Remove-Item Env:GIT_INDEX_FILE -ErrorAction SilentlyContinue }
    else { $env:GIT_INDEX_FILE = $previous }
    Remove-Item $idx -ErrorAction SilentlyContinue
  }

  # Pin the tree with a ref so git gc never prunes it during a long-running plan.
  git update-ref "refs/plan-run/$plan/$label" $tree; Assert-Git 'update-ref'
  $tree
}
finally {
  Pop-Location
}
