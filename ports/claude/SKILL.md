---
name: plan-run
description: >-
  Plan-first workflow for non-trivial changes: clarify with the user until one
  approved plan, execute it through narrow subagents in waves, verify every
  wave from git snapshots and command exit codes (never from agent reports),
  then propose atomic commits. Use when the user says plan-run, plan first,
  plan-first, or asks to plan then execute. Resumes running plans in .plans/.
---

# plan-run

## Core contract

1. **Parent thinks, workers do.** This session clarifies, plans, schedules and
   verifies. A worker gets one bounded task and nothing else.
2. **Truth = repo state + exit codes the parent saw.** Worker replies are claims.
3. **Human gates:** commit approval always; plan approval for tier L, and for
   tier M only while questions are open. Only `klaar`/`done` opens a gate. On a soft reply ("ok", "ga door") ask once:
   "Bedoel je `klaar`?"
4. **Never:** expand scope silently, touch user WIP, revert changes you did not
   make, commit or push without the commit gate.

If a rule below is unclear or does not fit, fall back to these four.

## Setup

- Talk to the user in their language (default Dutch). Plans and worker briefs:
  concise English. Direct; minimize total tokens (incl. retries) without
  sacrificing correctness.
- Repo = `git rev-parse --show-toplevel` from the working dir.
  **One plan = one repo.** Work in a submodule and its parent → one plan per
  repo; the parent's submodule pointer bump is its own commit if the project
  does that.
- Project rules: `CLAUDE.md` / `AGENTS.md` from the working dir upward. They
  define check commands, commit language/trailers and tenancy/isolation keys,
  and they beat any default in this skill.
- Plans live in `<repo>/.plans/plan-<name>.md` (`<name>` kebab-case). Ensure
  `.plans/` is listed in `$(git rev-parse --git-path info/exclude)` — local,
  no commit needed.
- Snapshots: only via `scripts/snapshot.sh` in this skill's base directory,
  run with the Bash tool (`bash "<base>/scripts/snapshot.sh" ...`); from
  PowerShell use `scripts/snapshot.ps1`. Never set `GIT_INDEX_FILE` yourself.
  Script not found → stop and ask; never improvise snapshot plumbing.
- Do not use `EnterPlanMode` instead of this skill.

## Agents and models

- Subagents via the `Agent` tool with `model` set explicitly. Models: `haiku`,
  `sonnet`, `opus` only. Never Fable.
- `Explore` + `haiku`: wide search; take its conclusion only.
- `general-purpose` + `haiku`: mechanical edits, docs, config — clear and
  bounded only. Needs exploration or decisions → not haiku.
- `general-purpose` + `sonnet`: normal implementation, tests needing design,
  every retry.
- `general-purpose` + `opus`: hard/ambiguous bugs, security- or
  data-loss-sensitive changes.
- Trivial work: no agent, do it inline.
- Parallel: several `Agent` calls in one message with `run_in_background: true`;
  you are notified on completion — don't poll. Never `isolation: "worktree"`:
  worker edits must land in the checkout the snapshots see.
- Enforce no-commit / no-migrate / no-install with permissions or hooks where
  possible; a prompt is not a security boundary.

## Tier

Pick in Phase A and state it. It decides the ceremony.

| Tier | When | Plan file + `klaar` | Workers | L2 review |
|---|---|---|---|---|
| S | ≤3 files, clear, low risk | no (short note in chat) | no, parent inline | on request |
| M | multi-file feature | plan file yes; `klaar` only if questions are open | yes | on trigger |
| L | auth, roles, tenancy, schema/migration, irreversible, many packages | yes, with explicit risks | yes | always |

Work turns out bigger or riskier (S → M/L, M → L) → stop, write/upgrade the
plan, get `klaar`. Never upgrade silently.
Commit gate applies to every tier.

## Phase A — Plan

1. `.plans/` (or legacy `plan-*.md` in the repo root) has a `running` plan →
   Resume (below).
2. Read project rules, `git status`, branch. Rules >150 lines → tell the user
   once that every worker reads them (cost × workers); never trim them yourself.
3. Explore. Wide search → `Explore` + `haiku`. Its findings are leads; re-check
   critical paths (auth, tenancy, shared libs) yourself.
4. Ask questions in rounds: max 5, numbered, closed, each with a recommended
   default, only if the answer changes the solution. Cover what is relevant:
   stack decided vs assumed, rejected alternatives, existing helpers, deps,
   risks (migration, data loss, auth, tenancy, irreversible), acceptance
   criteria, test strategy, commit units. Bug reports are claims: plan
   reproduce-first; "not reproducible" is a valid outcome.
5. **Dirty check:** a dirty file that appears in any task's Files → resolve with
   the user (commit/stash/drop from plan) before asking `klaar`.
6. Write the plan (format below). Show a ≤10-line summary.
   - Tier L, or tier M with anything under `## Open points` or an assumed
     (not confirmed) decision → status `awaiting_approval`, ask `klaar`.
   - Tier M with nothing open → start right away; tell the user they can say
     "stop" to interrupt.
7. Start (after `klaar`, or directly per step 6): `snapshot <name> w0`, record
   baseline `branch@HEAD`, status `running`. No further approval of the task table.

## Phase B — Execute

Per wave:

1. **Pick:** tasks whose Depends are done. Parallel only if Files lists are
   disjoint and they don't share a test DB; default ≤3 at once, max 5. Serial
   when in doubt.
2. **Brief** each worker with the template below. Pass facts (paths,
   constraints), never "the previous agent said…".
3. **Snapshot** `wN`, then `git diff --stat refs/plan-run/<name>/w(N-1) refs/plan-run/<name>/wN`,
   then full patches only for paths that need reading.
4. **Reconcile** (yourself, from the diff):
   - Every changed path is in this wave's Files. Otherwise: worker overreach →
     follow-up task; looks like a user edit → ask the user, never revert.
   - Each acceptance criterion: pass/fail against the diff.
   - L0: re-run when cheap, otherwise require the visible command output.
   - Set task status from evidence; append to `## Result` (snapshot label,
     pass/fail, commands + exit codes).
5. Next wave.

Stop and ask the user only on: blocker, plan ≠ code, scope or tier change, user
WIP conflict, retry budget exhausted.

**Retry budget:** each task gets 1 retry (`sonnet`, or `opus` if it already ran
on `sonnet`, with the failure evidence). Fails again → ask. L1 red at the end →
up to 2 fix rounds (fix tasks are ordinary tasks with their own Files), then ask.

**Need a file outside Files** → add follow-up task (`T3b`) to the plan. No new
gate unless the scope changes.

## Verification

| Layer | Who | What |
|---|---|---|
| L0 | worker | smoke checks on its own Files (e.g. `vitest related`) |
| L1 | parent | Between waves: typecheck only, when the next wave depends on this one. After the last wave: full project check commands; integration tests serially, once, when routes/DB changed. |
| L2 | parent (findings-only, ≤15 lines; `opus` agent for risky diffs) | see tier. M triggers: schema, auth/roles, tenancy keys, widely used shared code, `diffcheck` says LARGE. `/code-review` or `/security-review` only if the user asks. |

- `manual:` criteria (browser/UI) are reported to the user, never marked verified.
- A skipped check gets a written reason in `## Result`. No "if time allows".

## Completion

1. Final snapshot; `scripts/diffcheck.sh` (or `.ps1`, same as snapshots)
   `refs/plan-run/<name>/w0 refs/plan-run/<name>/<final>` (size: LARGE = >500
   lines or >10 files excl. lockfiles/snapshots; secrets in added lines); L1;
   L2 per tier. Secret findings → show them to the user; commit only after each
   is fixed or explicitly accepted by the user.
2. Report: changes per commit unit, check commands + exit codes, `manual:` items
   left for the user, risks, open decisions.
3. Propose commits per **commit unit** with exact file lists. Wait for `klaar`.
   Commit per project rules (`atomic-commit` is fine). Never push unless asked.
4. Status `done`; `snapshot drop <name>`.

## Commit units

- Declared in the plan; every task belongs to exactly one unit.
- Two tasks editing the same file → same unit, run serially.
- Never split hunks across units. If the plan turns out wrong, say so and ask.

## Worker brief

```
Task <ID> of <plan file>. Read the project rules (CLAUDE.md/AGENTS.md) of
<working dir> first, then only your task section.
Goal: ...
Files you may edit (exact, incl. tests and their __snapshots__/*.snap): ...
Steps: ...
Acceptance: ...
Facts: <paths, constraints from the repo>
Bug fix: reproduce first with a failing test. Not reproducible → STATUS blocked, no code change.
Rules:
- Edit only listed Files. Need another file → don't edit, list it under OPEN.
- No refactors, extra features, or unlisted new files.
- No git add/commit/stash/checkout/reset, no migrations, no installs/lockfile,
  no dev server, no full integration suite unless stated.
- Never revert changes you didn't make. Format only your own Files.
- Targeted reads only. Mismatch with the plan → stop and report.
L0 before done: <exact commands>. Report each command + exit code.
Reply ≤10 lines: STATUS (done|blocked|failed), FILES, L0, OPEN.
```

## Plan format

```markdown
# Plan: <name>
Status: awaiting_approval | running | done
Tier: S | M | L
Repo: <toplevel>   Working dir: <path>   Baseline: <branch>@<hash>
Dirty at start: <files | none>

## Goal
## Scope / out of scope
## Decisions
- <decision> — rejected: <alternative> (why)
## Commit units
- C1 <title>: <files> (T1, T2)
## Tasks
### T1 — <title> [pending]
- Agent / Model / Depends / Wave / Unit
- Files: <exact list incl. tests and test snapshot files>
- Do: ...
- Acceptance: ... (`manual:` for user checks)
- L0: <exact commands>
## Open points
## Result
- w1: T1 done, T2 failed (reason) — L0 `cmd` exit 0
- L1: `cmd` exit 0 · L2: <findings>
- Manual left for user / risks
```

## Resume

1. Read the plan; find the last recorded snapshot label.
2. `snapshot <name> resume-<n>`; diff against that label. Anything changed
   since → reconcile it first (user edit or interrupted worker).
3. HEAD moved since baseline (not by approved commits from this plan) → ask.
4. Continue with the next eligible wave. Re-approval only if scope or tier changed.
