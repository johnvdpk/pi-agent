---
name: review
description: >-
  Cross-family code review of current changes outside plan-run: a reviewer
  from the other model family than the author checks the diff, plus a
  size/secret check. Use when the user asks for a review, "check my/your
  changes", or before committing non-trivial work.
---

# review

Rule: code is never reviewed by the model family that wrote it.

1. **Scope** (ask only if unclear): default = uncommitted changes (staged,
   unstaged, untracked) vs `HEAD`. "branch"/"PR" → `$(git merge-base HEAD <base>)..HEAD`
   (base: `main`, else ask). A commit range if the user names one.
2. **Refs.** Scripts live in `~/.pi/agent/skills/plan-run/scripts/` (run with
   bash). Uncommitted scope: `snapshot.sh review now` → FROM=`HEAD`,
   TO=`refs/plan-run/review/now`. Branch/range: FROM/TO = those commits.
3. **Check:** `diffcheck.sh FROM TO`. Secrets → show them to the user first.
4. **Patch file:** `git diff FROM TO > "$(git rev-parse --git-path review.patch)"`
   (inside `.git`, not the worktree). Don't paste the patch into the brief.
5. **Reviewer:** author family = who wrote the changes (this session's model
   if you wrote them; Codex/GPT if plan-run workers did; ask if unknown).
   Author Claude → `pr-reviewer-codex`; author Codex/GPT → `pr-reviewer`.
   Brief: goal of the change, risk areas, absolute patch path, SIZE line.
6. **Report:** the reviewer's verdict is a claim. Check each `high` finding
   against the code yourself before presenting it as real. Show findings to
   the user (≤15 lines) with your check; never fix without the user's OK.
7. **Clean up:** `snapshot.sh drop review`; delete the patch file.
