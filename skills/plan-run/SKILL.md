---
name: plan-run
description: >-
  Plan-first workflow for non-trivial changes: clarify with the user until one
  approved plan, execute it through narrow subagents in waves, verify every
  wave from git snapshots and command exit codes (never from agent reports),
  then propose atomic commits. Use when the user says plan-run, plan first,
  plan-first, or asks to plan then execute. Resumes running plans in .plans/.
---

# plan-run (pi port)

## Core contract

1. **Parent thinks, workers do.** This session clarifies, plans, schedules and
   verifies. A worker gets one bounded task and nothing else.
2. **Truth = repo state + exit codes the parent saw.** Worker replies are claims.
3. **Human gates:** commit approval always; plan approval for tier L, and for
   tier M only while questions are open. Only `done` opens a gate. On a soft
   reply ("ok", "ga door", "klaar") ask once: "Bedoel je `done`?"
4. **Never:** expand scope silently, touch user WIP, revert changes you did not
   make, commit or push without the commit gate.

If a rule below is unclear or does not fit, fall back to these four.

## Setup

- Talk to the user in their language (default Dutch). Plans, worker briefs,
  file names and gate words: concise English. Direct; minimize total tokens
  (incl. retries) without sacrificing correctness.
- Repo = `git rev-parse --show-toplevel` from the working dir.
  **One plan = one repo.** Work in a submodule and its parent → one plan per
  repo; the parent's submodule pointer bump is its own commit if the project
  does that.
- Project rules: `AGENTS.md` / `CLAUDE.md` from the working dir upward. They
  define check commands, commit language/trailers and tenancy/isolation keys,
  and they beat any default in this skill.
- Plans live in `<repo>/.plans/plan-<name>.md` (`<name>` kebab-case). Ensure
  `.plans/` is listed in `$(git rev-parse --git-path info/exclude)` — local,
  no commit needed.
- Snapshots: only via `scripts/snapshot.sh` in this skill's directory, run
  with the bash tool (`bash "<skill dir>/scripts/snapshot.sh" ...`).
  Never set `GIT_INDEX_FILE` yourself. Script not found → stop and ask; never
  improvise snapshot plumbing.
- Thinking (tool `set_thinking`, from `~/.pi/agent/extensions/plan-run-thinking.ts`;
  missing → just continue): first action of the skill = `high`, remember the
  previous level. Execution starts (Phase A step 7, or tier S work) → `medium`
  for S/M, stay `high` for L. Tier upgrade or a blocker that needs re-planning
  → `high`. Completion step 4 → restore the previous level.
- After a context compaction: re-read the plan file before doing anything else.
  The plan file is the source of truth, not your memory of the chat.

## Agents and models

- Subagents only via the `subagent` tool (extension in
  `~/.pi/agent/extensions/subagent/`). Tool missing → stop and tell the user;
  never fall back to spawning `pi` via bash.
- Use **roles**, never model names. Models are set in `~/.pi/agent/agents/pr-*.md`
  (the user swaps providers there, not here):
  - `pr-scout` — wide read-only search; take its conclusion only.
  - `pr-worker-light` — mechanical edits, docs, config: clear and bounded only.
    Needs exploration or decisions → not light.
  - `pr-worker` — normal implementation, tests needing design, every retry.
  - `pr-worker-strong` — hard/ambiguous bugs, security- or data-loss-sensitive
    changes; retry of a task that already failed on `pr-worker`.
  - `pr-reviewer` — L2 review, read-only, findings only. Brief: goal, risk
    areas, path of a patch file written with `git diff <w0> <final> >
    "$(git rev-parse --git-path plan-run-<name>.patch)"` — never paste the patch.
    Workers wrote the code on Codex → `pr-reviewer`; if a fallback moved them
    to Claude → `pr-reviewer-codex`.
- Two accounts (Anthropic, Codex): the agent files put scout and workers on
  one, `pr-worker-strong` and `pr-reviewer` on the other (the parent's).
  Thinking level is part of the model string (`provider/model:level`).
  Never let code be reviewed or retried by the model family that wrote it.
- **Usage limits** are handled by code, not by you: each agent file has a
  `fallbackModel` on the other account; the subagent extension switches to it
  at ≥90% usage or on a limit hit, and says so in the result's `[meta: ...]`
  line. Don't read `~/.pi/agent/usage-limits.md` routinely (costs tokens).
  Result starts with `Usage limit (not a task failure)` → both accounts are
  out: costs no retry; stop, tell the user the free-at times, resume after.
  A fallback means review/retry may share the author's family → note it in
  `## Result`.
- Trivial work: no agent, do it inline.
- Parallel: one `subagent` call with `tasks: [...]` (runs max 4 at once and
  returns when all are finished — don't poll). Sequential dependency → separate
  calls, never `chain` (the parent must reconcile between tasks).
- Workers run in the same checkout (`cwd` = repo working dir), so their edits
  land where the snapshots see them. Don't pass another `cwd` unless the plan's
  working dir is a subfolder.
- Enforcement: `~/.pi/agent/extensions/plan-run-guard.ts` blocks, in subagents
  only, state-changing git, installs, migrations, lockfile/.git/.plans edits and
  nested subagents. Fixed worker rules and the reply format live in the
  `pr-worker*` agent files — don't repeat them in briefs.

## Tier

Pick in Phase A and state it. It decides the ceremony.

| Tier | When | Plan file + `done` | Workers | L2 review |
|---|---|---|---|---|
| S | ≤3 files, clear, low risk | no (short note in chat) | no, parent inline | on request |
| M | multi-file feature | plan file yes; `done` only if questions are open | yes | on trigger |
| L | auth, roles, tenancy, schema/migration, irreversible, many packages | yes, with explicit risks | yes | always |

Work turns out bigger or riskier (S → M/L, M → L) → stop, write/upgrade the
plan, get `done`. Never upgrade silently.
Commit gate applies to every tier.

## Phase A — Plan

1. `.plans/` (or legacy `plan-*.md` in the repo root) has a `running` plan →
   Resume (below).
2. Read project rules, `git status`, branch. Rules >150 lines → tell the user
   once that every worker reads them (cost × workers); never trim them yourself.
3. Explore. Wide search → `pr-scout`. Its findings are leads; re-check critical
   paths (auth, tenancy, shared libs) yourself.
4. Ask questions in rounds: max 5, numbered, closed, each with a recommended
   default, only if the answer changes the solution. Cover what is relevant:
   stack decided vs assumed, rejected alternatives, existing helpers, deps,
   risks (migration, data loss, auth, tenancy, irreversible), acceptance
   criteria, test strategy, commit units. Bug reports are claims: plan
   reproduce-first; "not reproducible" is a valid outcome.
5. **Dirty check:** a dirty file that appears in any task's Files → resolve with
   the user (commit/stash/drop from plan) before asking `done`.
6. Write the plan (format below). Show a ≤10-line summary.
   - Tier L, or tier M with anything under `## Open points` or an assumed
     (not confirmed) decision → status `awaiting_approval`, ask `done`.
   - Tier M with nothing open → start right away; tell the user they can say
     "stop" (or press Esc) to interrupt.
7. Start (after `done`, or directly per step 6): `snapshot <name> w0`, record
   baseline `branch@HEAD`, status `running`. No further approval of the task table.

## Phase B — Execute

Per wave:

1. **Pick:** tasks whose Depends are done. Parallel only if Files lists are
   disjoint and they don't share a test DB; default ≤3 at once, max 4. Serial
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
   - A worker reply mentioning `plan-run guard` → it hit a blocked action; treat
     its OPEN items as plan input, never as permission to do it yourself
     without checking scope.
   - Set task status from evidence; append to `## Result` (snapshot label,
     pass/fail, commands + exit codes, and per task: role + the `[meta: ...]`
     line of its result — model, tokens in/out, `$ api-eq` (= API list
     price, not what the subscription charges), fallback note if any).
5. Next wave. A subagent result ended with `[parent context: ...]` → first
   finish reconcile + `## Result`, then propose a fresh session
   ("resume plan-<name>"); the plan file is the handoff. Never mid-wave.

Stop and ask the user only on: blocker, plan ≠ code, scope or tier change, user
WIP conflict, retry budget exhausted.

**Retry budget:** each task gets 1 retry (`pr-worker`, or `pr-worker-strong` if
it already ran on `pr-worker`, with the failure evidence). Fails again → ask.
L1 red at the end → up to 2 fix rounds (fix tasks are ordinary tasks with their
own Files), then ask.

**Need a file outside Files** → add follow-up task (`T3b`) to the plan. No new
gate unless the scope changes.

## Verification

| Layer | Who | What |
|---|---|---|
| L0 | worker | smoke checks on its own Files (e.g. `vitest related`) |
| L1 | parent | Between waves: typecheck only, when the next wave depends on this one. After the last wave: full project check commands; integration tests serially, once, when routes/DB changed. |
| L2 | parent via `pr-reviewer` (findings-only, ≤15 lines) | see tier. M triggers: schema, auth/roles, tenancy keys, widely used shared code, `diffcheck.sh` says LARGE. |

- `manual:` criteria (browser/UI) are reported to the user, never marked verified.
- A skipped check gets a written reason in `## Result`. No "if time allows".

## Completion

1. Final snapshot; `bash "<skill dir>/scripts/diffcheck.sh" refs/plan-run/<name>/w0
   refs/plan-run/<name>/<final>` (size: LARGE = >500 lines or >10 files excl.
   lockfiles/snapshots; secrets in added lines); L1; L2 per tier.
   Secret findings → show them to the user; commit only after each is fixed or
   explicitly accepted by the user.
2. Report: changes per commit unit, check commands + exit codes, `manual:` items
   left for the user, risks, open decisions, subagent tokens and ≈$ API-eq
   per account, and the time per phase: `bash "<skill dir>/scripts/timing.sh" <name>`
   (subagent / test / typecheck / build / git / edit / parent+other; from the
   phase-timing extension, 0 tokens). Worker durations are also in each `[meta]` line.
3. Propose commits per **commit unit** with exact file lists. Wait for `done`.
   Commit per project rules. Never push unless asked.
4. Status `done`; `snapshot drop <name>`.

## Commit units

- Declared in the plan; every task belongs to exactly one unit.
- Two tasks editing the same file → same unit, run serially.
- Never split hunks across units. If the plan turns out wrong, say so and ask.

## Worker brief

The fixed rules and reply format are in the agent file. The brief is only:

```
Task <ID> of <plan file>. Working dir: <path>.
Goal: ...
Files you may edit (exact, incl. tests and their __snapshots__/*.snap): ...
Steps: ...
Acceptance: ...
Facts: <paths, constraints from the repo>
L0 before done: <exact commands>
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
- Role / Depends / Wave / Unit
- Files: <exact list incl. tests and test snapshot files>
- Do: ...
- Acceptance: ... (`manual:` for user checks)
- L0: <exact commands>
## Open points
## Result
- w1: T1 done (pr-worker, openai-codex/gpt-6.2-sol, 40k/3k tok, ≈$0.12 API-eq), T2 failed (reason) — L0 `cmd` exit 0
- L1: `cmd` exit 0 · L2: <findings>
- Total per account: tokens, ≈$ API-eq
- Manual left for user / risks
```

## Resume

1. Read the plan; find the last recorded snapshot label.
2. `snapshot <name> resume-<n>`; diff against that label. Anything changed
   since → reconcile it first (user edit or interrupted worker).
3. HEAD moved since baseline (not by approved commits from this plan) → ask.
4. Continue with the next eligible wave. Re-approval only if scope or tier changed.
