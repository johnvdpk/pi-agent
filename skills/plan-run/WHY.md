# plan-run — design choices and why

This document belongs to `SKILL.md` + `scripts/`. It explains *why* the skill
is built this way, so an agent can update it without breaking the intent.
(English translation of `WAAROM.md` from the Claude Code / Cursor ports, plus
pi-specific points 16–28.)

## 1. A short contract on top, details below

The skill starts with four rules ("Core contract"): when in doubt → fall back
to these four.

**Why:** a model follows a long rule set worse than a short one. More loose
rules means more often one is missed or two contradict each other. Earlier
versions had such contradictions (L2 "optional" vs. mandatory, two retry
counters). A small contract as referee keeps edge-case behaviour predictable.
Adding rules? First check whether they follow from the contract; if so they
are often redundant.

## 2. Mechanics in scripts, not in prose

Snapshots go through `scripts/snapshot.sh` / `.ps1`. The skill forbids setting
`GIT_INDEX_FILE` yourself.

**Why:** git plumbing a model retypes from a code block fails silently.
Concretely in earlier versions:
- `.git/plan-run-idx` fails in a submodule (`.git` is a file there);
- an exported `GIT_INDEX_FILE` that is not cleaned up makes later
  `git add`/`commit` run against the temporary index.

A script is made right and tested once. Tested on: submodule, user's staged
work untouched, no env leak (bash + PowerShell), no leftover index files,
`drop` cleans up, `git log --all` keeps working.

## 3. Snapshots as refs to trees

Each snapshot is pinned as `refs/plan-run/<plan>/<label>` (a tree, not a commit).

**Why:**
- **Per-wave diff:** `git diff w1 w2` shows exactly what happened in wave 2,
  without commits in between.
- **`w0` = snapshot at approval, not `HEAD`.** Existing user work
  (dirty/staged) falls outside every wave diff and is never seen as
  "unexpected".
- **gc-safe:** loose trees are pruned by `git gc` after ~2 weeks; a ref
  prevents that for a plan that sits idle.
- **Tree instead of commit:** a commit ref would show up in `git log --all`
  and graphical history. A tree ref does not.
- **Recovery:** a worker that breaks something can be undone per file with
  `git checkout refs/plan-run/<plan>/wN -- <path>`, without WIP commits.

## 4. No wip-per-wave mode

Commits only happen at the end, per pre-declared commit unit.

**Why:** WIP commits per wave clash with atomic commits per logical change.
Merging them needs squash/rebase, which is destructive, can't be interactive
in the agent environment and would need an extra gate. The two reasons to want
WIP (safe resume, ability to revert) are already covered by snapshot refs.
Fewer modes = fewer branches in the skill.

## 5. Commit units live in the plan

Each task belongs to exactly one unit; two tasks on the same file = same unit,
serial.

**Why:** splitting by file at the end only works if units share no files.
Splitting hunks afterwards is error-prone. Fixing this in the plan phase makes
the commit gate a formality instead of a puzzle.

## 6. Gates: commit always; plan for L, for M only with open questions

**Why:** a plan gate is only useful if your answer can change something. For M
without open points or assumed decisions, `done` adds little: the plan is shown
and the run starts ("stop" interrupts). That is safe because per-wave snapshots
keep everything revertible and nothing is committed without the commit gate.
For L the gate stays: a wrong plan can do damage there before you see it
(migration run, permission bug). Work that turns out bigger or riskier
(S → M/L, M → L) stops the run and the gate applies after all.
Also: "ok" or "go on" is used in conversation for "I've read it" too. A gate
that opens on a vague word is no gate. Silently ignoring it frustrates, so the
parent asks once: "Do you mean `done`?". No second gate for the task table:
it was already in the approved plan.

## 7. Tiers decide the ceremony

S = no plan, no workers. L = always L2.

**Why:** the biggest cost of such a workflow is overhead on small jobs. For S
the parent is faster than briefing a worker and reconciling afterwards. For L
(auth, tenancy, schema) a review is always needed: the L2 triggers are exactly
the definition of L, so "optional" was a contradiction. An S that turns out
bigger is never silently upgraded, because that would bypass the plan gate.

## 8. What a worker reports is a claim

The parent reconciles from the diff itself: path ∈ Files, acceptance per
criterion, re-run L0 when cheap.

**Why:** cheap/fast worker models report too optimistically ("tests pass"
without running them). Because only diff + exit codes count, a cheap model can
safely do the work and the expensive model only has to verify. `--stat` first,
then targeted patches: keeps the parent's context small on big runs.

**Unexpected path in the diff:** looks like the worker → follow-up task; looks
like the user → ask, never revert. The user can keep working during a run.

## 9. One plan = one repo

**Why:** in a monorepo with submodules each repo has its own HEAD, index and
snapshots. One baseline across two repos is never right.

## 10. `.plans/` via `.git/info/exclude`

**Why:** it must not show up in reconcile or commits, but a `.gitignore` line
is itself a repo change that would need the commit gate. `info/exclude` is
local and needs no commit. `git rev-parse --git-path info/exclude` gives the
right path, also in submodules.

## 11. One retry rule

1 retry per task; L1 red at the end → max 2 fix rounds; fix tasks are ordinary
tasks.

**Why:** two counters running through each other give behaviour nobody can
predict. After the limit a human decides: repeated failure usually points to a
wrong plan, not a bad worker.

## 12. Project-specific does not belong in the skill

No tenancy key names, no fixed test commands. The skill refers to
`AGENTS.md`/`CLAUDE.md` for check commands, commit language and tenancy keys.

**Why:** the skill is global and applies to other repos too. Project knowledge
in two places drifts apart.

## 13. L1 between waves = typecheck only

**Why:** a full L1 after every wave is expensive. Nothing in between means
wave 3 builds on type errors from wave 2 and the failure surfaces at the end,
in the wrong place. Typecheck is cheap and catches exactly that. Only when the
next wave depends on this one.

## 14. Model routing by role

**Why:** leaving routing out makes the parent defensive: everything on the most
expensive model. A few roles keep the savings (fast model for search and
mechanical work) and give a safe default when in doubt. Cheap models are safe
here because the parent verifies everything from the diff (point 8).
Review and retry run on a different model family than the author: a model
shares its own blind spots, so it should never check its own code.

## 15. Test snapshot files in Files; script fallback

- `__snapshots__/*.snap` belongs in Files: a worker adding a snapshot test
  writes that file; otherwise it violates "edit only Files" or reconcile sees
  an unexpected path. (vitest/jest snapshots, not plan-run refs.)
- Script not found → stop and ask. The risk is not searching, but the parent
  improvising git plumbing — exactly the failures the scripts prevent (point 2).

## 16. Three ports: Cursor, Claude Code, pi

The same workflow lives in `~/.cursor/skills/plan-run`,
`~/.claude/skills/plan-run` and `~/.pi/agent/skills/plan-run`. Only these
differences should exist:

| | Cursor | Claude Code | pi |
|---|---|---|---|
| Subagent tool | `Task` | `Agent` | `subagent` (local copy of pi example extension) |
| Search / worker | `explore` / `generalPurpose` | `Explore` / `general-purpose` | `pr-scout` / `pr-worker-light`, `pr-worker`, `pr-worker-strong` |
| Models | `composer-2.5-fast` / `inherit` | `haiku` / `sonnet` / `opus` (never Fable) | set per role in `~/.pi/agent/agents/pr-*.md`, split over two accounts (point 21) |
| Don't use plan mode | Cursor Plan mode | `EnterPlanMode` | n/a |
| L2 | `bugbot` / `security-review` | `/code-review` / `/security-review` | `pr-reviewer` agent |
| Script | `.ps1` | `.sh` (Bash tool = Git Bash) | `.sh` (bash tool = Git Bash) |
| Gate word | `klaar`/`done` | `klaar`/`done` | `done` only |
| Worker rules | in every brief | in every brief | in the agent file (brief = task only) |
| Enforcement | prompt | permissions/hooks | `plan-run-guard.ts` extension |

Claude Code: no `isolation: "worktree"`. pi: workers run in the same checkout by
default; don't use `chain` mode (parent must reconcile between tasks).

Workflow rules (contract, tiers, waves, reconcile, retry, commit units) are
kept equal in all ports. Scripts are identical.

## 17. pi: worker rules in the agent file

**Why:** the fixed rules (only Files, no git writes, reply format) are the same
for every task. In the other ports they are re-sent in every brief, costing
parent tokens per call and risking drift between briefs. In pi an agent file is
the worker's system prompt, so the rules live there once and the brief carries
only the task.

## 18. pi: hard enforcement via a guard extension

`~/.pi/agent/extensions/plan-run-guard.ts` blocks, only when env
`PI_SUBAGENT=1`: state-changing git, `GIT_INDEX_FILE`, installs, migrations,
edits to lockfiles/`.git/`/`.plans/`, nested subagents. `pr-scout` and
`pr-reviewer` additionally get read-only tool lists.

**Why:** "a prompt is not a security boundary". A worker that commits or
stashes breaks the snapshot model and can touch user WIP. The guard is
conservative: a false block costs one OPEN line; a miss can cost user work.
The parent session is never affected (env var is set only on child processes).

## 19. pi: local copy of the subagent extension

`~/.pi/agent/extensions/subagent/` is a copy of the pi 1.8.0 example, with
changes marked `plan-run:` (child env `PI_SUBAGENT=1`; account fallback and
`[meta]` line, see point 23).

**Why:** the example lives in a versioned install path (`releases/1.8.0/...`);
a symlink breaks on update. After a pi update: diff the copy against the new
example and re-apply the `plan-run:` changes.

## 20. pi: roles instead of model names; cost log

The skill only names roles. Models (and provider) are set in the agent files.
The parent records role, model and cost per task in `## Result`.

**Why:** pi can switch providers (Anthropic, OpenAI, OpenRouter, …). Model
choice per role should change in one place without touching the workflow.
Subagent cost is shown per call but not added to the session total; logging it
gives real data to tune which model fits which role.
With OAuth subscriptions that cost is the **API-equivalent** (list price), not
what is billed; the real constraint is each account's usage window. So the log
also records provider and tokens, giving usage per account.

## 21. pi: two accounts, split by token volume

Scout and workers (most tokens: reading files, running tests, little
reasoning) run on the Codex account; the parent, `pr-worker-strong` and
`pr-reviewer` (fewest tokens, hardest reasoning) on Anthropic.

**Why:** spreads load over two usage windows and keeps the parent's account
free for planning and verification. It also gives point 14's cross-family
review/retry for free. Thinking level sits in the model string
(`:low`/`:medium`/`:high`) because the subagent extension only forwards the
parent's thinking level to agents *without* a model — otherwise every role
would silently run at the default.

A usage-limit error is not a task failure (no retry budget): the task was
not attempted on its merits.

## 22. pi: parent thinking follows the phase

The parent sets its own thinking level via the `set_thinking` tool
(`~/.pi/agent/extensions/plan-run-thinking.ts`, parent only): `high` while
planning, `medium` while executing S/M, `high` throughout L, back to the
user's level at the end.

**Why:** planning with the user and catching wrong assumptions is where deep
reasoning pays off; reconciling S/M waves is mostly reading diffs and exit
codes. L stays `high` because verification mistakes there are costly. A tool
is needed because a skill cannot change the session's thinking level by
prose, and the user should not have to remember Shift+Tab.

## 23. pi: account fallback in code, zero parent tokens

`~/.pi/agent/extensions/usage-limits/` records per-account usage in every pi
process into `~/.pi/agent/usage-limits.{json,md}` (Anthropic:
`anthropic-ratelimit-unified-<window>-utilization/-reset` headers; Codex:
`codex.rate_limits` stream event, also over WebSocket) and warns in the UI
at ≥90%. The subagent extension reads that file before each run: primary
account ≥90% or limited → `fallbackModel` (other account); a limit hit
mid-run → one rerun on the fallback; both out → unstarted result
`Usage limit (not a task failure)` with free-at times.

**Why:** the user asked that tracking usage must not cost tokens. Recording,
choosing and switching are local code (0 tokens); the parent never reads the
usage file. The only parent tokens are the ~20-token `[meta: ...]` line per
subagent result — needed anyway, because the parent model otherwise cannot
see a subagent's model or cost (the upstream extension shows those only in
the UI). Fresh provider data always overwrites the file, so a stale limit
clears itself on the next successful call.

Visibility (0 tokens): footer status line and `/limits` (shown via
`ctx.ui`, never in the LLM context). `usage-limits/fetch.ts` actively looks
up both accounts at session start (if data is >2 min old) and on `/limits`,
via the usage endpoints Claude Code / Codex CLI use
(`api.anthropic.com/api/oauth/usage`, `chatgpt.com/backend-api/wham/usage`)
with pi's own OAuth credentials — no model call, no quota. Undocumented
endpoints: on failure the last recorded data stays and `/limits` says so.
The footer shows the 5h reset time (`claude 5h 48% reset 13:30`); a
per-minute tick notices a passed reset, says `nieuw` in the footer,
notifies once ("Limiet gereset") and re-looks-up the fresh numbers.
Chosen over the `@mtrojnar/pi-usage` package (reviewed: clean, official
endpoints only) to keep one data source for fallback and no third-party code
with token access; that package may fall back to tiny model probes.

Maintenance: `subagent/` now differs from the pi example in three places,
all marked `plan-run:` (PI_SUBAGENT env, fallback wrapper + meta line,
`fallbackModel` in agents.ts). Re-apply them after a pi update (point 19).

## 24. pi: bash output trimmed

`~/.pi/agent/extensions/output-trim.ts`: strips ANSI, collapses identical
neighbouring lines, keeps head + tail (subagents 40/60, main session 60/120),
and points to the full output on disk (pi's own `fullOutputPath`, or a
file in `%TEMP%/pi-output-trim/`, pruned after a day).

**Why:** pi's bash cap is 2000 lines / 50KB (~12k tokens) and every later
turn re-sends it. Workers run tests and typechecks, so this is their largest
avoidable cost. Summaries and exit codes sit at the end, hence the longer
tail. Nothing is lost: the worker can grep/read the file. The main session
gets more lines because it verifies failures itself; it can read the file too.

## 25. pi: fresh parent session at a wave boundary

The subagent extension appends `[parent context: ...]` to a result only when
the parent's context is ≥50% or ≥150k tokens (0 tokens otherwise). The
parent then proposes a new session + Resume after reconciling the wave.

**Why:** each parent turn re-sends the whole history on the most expensive
model; caching lowers the price, not the quota use or the loss of focus in a
long context. The plan file is already a complete handoff (Resume exists), so
a fresh session is cheap. Absolute tokens as well as %, because 50% of a 1M
window is far too late. Only at a wave boundary: mid-wave the Result section
is not up to date yet.

## 26. pi: `diffcheck.sh` — size and secrets in one script

One call at Completion: diff size excluding lockfiles and test snapshots
(LARGE = >500 lines or >10 files → L2 trigger for M) and a secret scan of
added lines (keys, tokens, private keys, passwords in connection strings or
literal assignments; lockfiles skipped, env/template references ignored).
Output is two short blocks; values are masked. `diffcheck.ps1` gives
identical output and exit codes (for the Cursor/PowerShell port).

**Why:** "large diff" without a number was a judgement call; lockfiles and
snapshots inflate line counts without adding risk. A secret in a commit is
irreversible once pushed, and the check costs 0 model tokens. Point 2: the
parent should not improvise the git/awk for this. Threshold 500 rather than
the common ~400 for human review: the reviewer is a model and risk areas
already trigger L2 on their own; size is only a safety net.
Also: `snapshot.sh`/`.ps1` run `git add` with `core.safecrlf=false` so
per-file CRLF warnings don't flood the parent's context (content unchanged).

## 27. Short project rules

Workers read `AGENTS.md`/`CLAUDE.md` first, so their size is paid once per
worker. Keep them to rules (≤150 lines); history and phase logs belong in
git or docs. The parent only points this out; editing them is the user's call.

## 28. Ideas looked at and rejected (Adaptr experiment)

From the earlier Adaptr CLI (own harness): tool-output trimming, the 50%
context signal, diff-size threshold, secret scan and short-AGENTS.md warning
were adopted above. Rejected, don't re-add without new evidence:
- choosing models per role from catalog price/context (price ≠ quality;
  explicit roles per point 14 are predictable);
- auto-fix loop of up to 3 attempts on the same model (same blind spots;
  point 11 + cross-family retry instead);
- hard abort of a subagent at a token/step budget (loses the work and the
  answer);
- passing the whole plan to every step (the brief carries only the task);
- synthetic token benchmarks (the `[meta]` lines give real numbers);
- summaries by the cheapest model as source of truth (the plan file is);
- building and maintaining an own harness (pi already provides it, and
  subscriptions only work through it).

---

## Instructions for the agent maintaining this

- Keep the Core contract unchanged unless the user explicitly wants otherwise.
- Don't add modes, gates or retry counters without checking against points
  1, 4, 6 and 11.
- Snapshot logic changes: only in the scripts, then re-test (submodule, staged
  user work, env leak, `drop`).
- Guard changes: re-test that a subagent is blocked and the parent is not.
- `diffcheck.sh` changes: re-test in a throwaway repo (secrets found and
  masked, env/template refs ignored, lockfiles/snapshots excluded, LARGE,
  path with a space) and `.sh` vs `.ps1` for identical output. Then copy
  all four scripts to the Claude Code and Cursor ports.
- `output-trim.ts` changes: re-test that the exit code line survives and that
  short output is untouched.
- Keep workflow rules equal across the three ports by hand.
