# pi.dev-setup

My personal configuration for [pi](https://pi.dev), a terminal coding agent.
This repo **is** the `~/.pi/agent` directory, minus secrets and per-device
state. Clone it onto any machine and pi behaves exactly the same there.

It is built around one idea: **get the most work out of two flat-rate
subscriptions (Anthropic Claude + OpenAI ChatGPT/Codex) while spending as few
tokens as possible, and never let a single model check its own work.**

> Looking for the *why* behind a rule? Every design decision is explained in
> [`skills/plan-run/WHY.md`](skills/plan-run/WHY.md).

---

## Contents

- [What it does](#what-it-does)
- [How a session works](#how-a-session-works)
- [Components](#components)
- [Daily use](#daily-use)
- [Two accounts and usage limits](#two-accounts-and-usage-limits)
- [Install on a new device](#install-on-a-new-device)
- [Keeping devices in sync](#keeping-devices-in-sync)
- [Customizing](#customizing)
- [Maintenance after `pi update`](#maintenance-after-pi-update)
- [Troubleshooting](#troubleshooting)
- [Security](#security)
- [Repo layout](#repo-layout)

---

## What it does

| Problem | What this setup does |
|---|---|
| Big tasks fill the context and the model loses track | **plan-run** skill: plan first, then hand each task to a small, fresh subagent. The main session only plans and verifies. |
| Expensive models burn quota on easy work | Each subagent **role** has its own model + thinking level: cheap and fast for search, strong only for hard bugs and review. |
| One subscription runs out mid-task | **Automatic account fallback**: at ≥90% usage or a limit error a subagent switches to the other account and reruns. Both full → stops and says when they reset. |
| You can't see how much quota is left | **Footer** `claude 5h 48% reset 13:30 · codex 5h 4% reset 15:19` + `/limits`. Notifies when a window resets. Costs 0 tokens. |
| A model reviewing its own code misses its own mistakes | **Cross-family review**: code written by Claude is reviewed by GPT and vice versa. |
| Agents report "done, tests pass" when they aren't | Agent reports are treated as **claims**; the main session verifies from git snapshots and exit codes. |
| Secrets end up in commits | **commit-guard** scans every `git commit` for secrets before it runs (fail-closed: if it cannot scan, it blocks). Optional git `pre-commit` hook scans the staged content. |
| You do not know where the time goes | **phase-timing** logs wall time per tool call; `timing.sh` gives a per-phase breakdown after a plan-run. |
| Long command output floods the context | **output-trim** keeps head + tail of bash output, the full log goes to a temp file. |
| Long sessions get slow and expensive | Earlier **compaction** (~200k tokens) and a **handoff** skill to continue in a fresh session. |

## How a session works

```
 you ──► main session (Claude Sonnet by default; Opus/GPT via Ctrl+P)
          │  plans, decides, verifies — thinks "high" while planning, "medium" while executing
          │
          ├─► pr-scout          wide read-only search            GPT luna   (fallback Haiku)
          ├─► pr-worker-light   mechanical edits                 GPT luna   (fallback Haiku)
          ├─► pr-worker         normal implementation            GPT sol    (fallback Sonnet)
          ├─► pr-worker-strong  hard/risky bugs                  Claude Opus (fallback GPT astra)
          └─► pr-reviewer(-codex) review by the *other* family   Opus ↔ GPT sol
                │
                └─ each result ends with  [meta: model · in/out tok · $x api-eq · note]
```

Workers run on the **Codex** account (they use the most tokens with the least
reasoning); planning, hard work and review stay on **Anthropic**. Subagents
can't commit, install packages, run migrations or start other subagents
(enforced by a guard, not just asked politely; the guard is a regex-based safety net, not a sandbox).

## Components

### `settings.json`
- Default model `anthropic/claude-sonnet-5-5`, thinking `medium`.
- Ctrl+P cycles: Sonnet, Opus, Haiku, GPT 6.2 sol, GPT 6 luna. Models outside
  that list still work when named explicitly (e.g. by an agent).
- Compaction per model (`compaction.modelOverrides.*.reserveTokens`): the 1M
  Claude models compact at ~200k instead of ~984k; GPT models proportionally.

### `AGENTS.md` — global rules (every session, kept short on purpose)
Talk Dutch to me, code/docs in English unless a project says otherwise; never
commit/push/rewrite history without my OK; wide search goes to `pr-scout`;
subagent reports are claims; review via the `review` skill; offer `handoff`
when the context gets large.

### `agents/` — subagent roles

| Agent | Model (`:thinking`) | Fallback | Used for |
|---|---|---|---|
| `pr-scout` | `openai-codex/gpt-6-luna:low` | `anthropic/claude-haiku-5-5:low` | read-only wide search, returns leads |
| `pr-worker-light` | `openai-codex/gpt-6-luna:low` | `anthropic/claude-haiku-5-5:low` | docs, config, renames |
| `pr-worker` | `openai-codex/gpt-6.2-sol:medium` | `anthropic/claude-sonnet-5-5:medium` | normal implementation, every retry |
| `pr-worker-strong` | `anthropic/claude-opus-5-5:high` | `openai-codex/gpt-6.2-astra:high` | hard/ambiguous bugs, security, data-loss risk |
| `pr-reviewer` | `anthropic/claude-opus-5-5:high` | `openai-codex/gpt-6.2-sol:high` | review of code written by GPT |
| `pr-reviewer-codex` | `openai-codex/gpt-6.2-sol:high` | `anthropic/claude-opus-5-5:high` | review of code written by Claude |

`fallbackModel:` is a field added by this setup (see the subagent extension).

### `extensions/`

| Extension | Runs in | What it does |
|---|---|---|
| `subagent/` | main | The `subagent` tool (based on pi's example) plus: `fallbackModel`, pre-run and mid-run account fallback, `[meta]` line per result (model, tokens, $ api-eq, duration), fallback that counts the tokens of every attempt and warns the fallback worker about partial edits, `[parent context]` hint when the main session passes 150k tokens / 50%. Changes are marked `plan-run:`. |
| `usage-limits/` | all | Records usage per account from response headers (Anthropic) and stream events (Codex) into `usage-limits.{json,md}`; footer line, `/limits`, reset notifications; active lookup at startup (`fetch.ts`). Warns at ≥90%. |
| `plan-run-guard.ts` | subagents | Blocks git state changes, package installs, migrations and nested subagents. Behaviour guard / safety net (regex), **not** a security sandbox. |
| `phase-timing.ts` | main | Logs wall time per tool call (category: subagent, test, typecheck, build, lint, git, plan-run, edit, read, bash) to `%TEMP%/pi-phase-timing.tsv` (pruned after 7 days). 0 model tokens. |
| `plan-run-thinking.ts` | main | Tool `set_thinking` so plan-run can switch the main session between `high` and `medium`. |
| `commit-guard.ts` | main | Before any `git commit`: scans everything that could be committed for secrets (via `diffcheck`). With a UI it asks, without one it blocks. **Fail-closed:** if the tree cannot be built or the scanner fails, the commit is blocked. |
| `output-trim.ts` | all | Bash output: strip ANSI, collapse repeats, keep head/tail (main 60/120 lines, subagents 40/60); full output in `%TEMP%/pi-output-trim/` (pruned after 24h). |

### `skills/`

| Skill | Say | What happens |
|---|---|---|
| `plan-run` | "plan-run …", "plan first" | Picks a tier (S: inline, M: plan file + workers, L: plan + explicit approval + review). Plan in `.plans/<name>.md` (git-excluded), work in waves of subagents, every wave verified from git snapshots and exit codes, commits proposed per unit and only made after `done`. Resume with "resume plan-<name>". |
| `review` | "review my changes" | Size/secret check, diff written to a patch file, reviewed by the other model family, high findings verified by the main session. |
| `handoff` | "handoff", "verder in nieuwe sessie" | Writes `.plans/handoff-<name>.md` (≤40 lines: goal, done, next step, decisions, files). Then `/new` and "resume handoff-<name>". |

`skills/plan-run/scripts/` holds the mechanics: `snapshot.sh|ps1` (git
snapshots as refs, no stash/WIP commits) and `diffcheck.sh|ps1` (diff size
`ok|LARGE` at >500 lines or >10 files, plus secret scan with masked output), `timing.sh <plan>` (time per phase since the plan's w0 snapshot) and `pre-commit.sh` (git hook, see below).

**Git pre-commit hook (optional, per repo)**: scans the *staged* content, also for commits made outside pi, and blocks on a finding or a scanner failure:
`cp ~/.pi/agent/skills/plan-run/scripts/pre-commit.sh <repo>/.git/hooks/pre-commit && chmod +x <repo>/.git/hooks/pre-commit` (bypass deliberately: `git commit --no-verify`).

### `ports/` — the same plan-run for Claude Code and Cursor
`ports/claude` and `ports/cursor` hold their own `SKILL.md` and `WAAROM.md`
(design notes in Dutch). Scripts are not duplicated: `ports/sync.sh install`
copies them from `skills/plan-run/scripts`. pi-only features (fallback, meta
line, guards) are not in those ports.

## Daily use

| Want to… | Do |
|---|---|
| See quota | look at the footer, or `/limits` (fresh lookup) |
| Bigger change, done properly | "plan-run: <what you want>" |
| Continue a plan later | "resume plan-<name>" |
| Get a second opinion on changes | "review" |
| Session getting long | "handoff", then `/new`, then "resume handoff-<name>" |
| Switch model | Ctrl+P (or `/model`) |
| Start clean | `/new` |

## Two accounts and usage limits

- Every pi process (main and subagents) records usage per account in
  `~/.pi/agent/usage-limits.json` (+ readable `.md`). Not in git: per device.
- At startup the main session looks up both accounts directly
  (`api.anthropic.com/api/oauth/usage`, `chatgpt.com/backend-api/wham/usage`,
  using pi's own login). No model call, no quota used. These endpoints are
  undocumented; if they break, the recorded data is used and `/limits` says so.
- Before a subagent starts: its account ≥90% or blocked → it runs on
  `fallbackModel`. A limit error mid-run → one rerun on the other account (does
  not count as a task failure). Both accounts out → `Usage limit (not a task
  failure): … free at <time>` and plan-run stops.
- The footer shows `nieuw` once a window has reset and you get a one-time
  "Limiet gereset" notification.

## Install on a new device

1. **Install pi**
   - Windows (PowerShell): `powershell -c "irm https://pi.dev/install.ps1 | iex"`,
     plus [Git for Windows](https://git-scm.com/download/win) (Git Bash runs the `.sh` scripts).
   - macOS / Linux: `curl -fsSL https://pi.dev/install.sh | sh`
2. **Pull this config into the agent dir** (overwrites the default `settings.json`):
   ```sh
   cd ~/.pi/agent
   git init -b main
   git remote add origin https://github.com/johnvdpk/pi.dev-setup.git
   git fetch origin
   git checkout -f -t origin/main
   ```
3. **Claude Code / Cursor ports** (optional): `bash ~/.pi/agent/ports/sync.sh install`
4. **Log in**: start `pi`, run `/login` for **Anthropic** and for **OpenAI Codex**.
5. **Check**: the footer shows `claude 5h …% · codex 5h …%`, `/limits` lists
   both accounts, `Ctrl+P` shows the five models.

## Keeping devices in sync

```sh
# after changing something
cd ~/.pi/agent && git add -A && git commit -m "…" && git push
# on the other device
git -C ~/.pi/agent pull     # then restart pi
```

Edited plan-run in `~/.claude` or `~/.cursor`? Run
`bash ~/.pi/agent/ports/sync.sh collect` first, then commit. It warns if a
port's scripts drifted from `skills/plan-run/scripts`.

## Customizing

| Change | Where |
|---|---|
| Default model / Ctrl+P list | `settings.json` → `defaultModel`, `enabledModels` |
| When to compact | `settings.json` → `compaction.modelOverrides` (`reserveTokens` = window − threshold) |
| Model or thinking per role | `agents/<name>.md` → `model:`, `fallbackModel:` (`provider/id:level`) |
| Fallback threshold (90%) | `extensions/usage-limits/store.ts` → `FALLBACK_PCT` |
| Bash output limits | `extensions/output-trim.ts` → `HEAD`, `TAIL` |
| "Fresh session" hint (150k / 50%) | `extensions/subagent/index.ts` → `parentContextNote` |
| LARGE diff threshold, secret patterns | `skills/plan-run/scripts/diffcheck.*` (keep `.sh` and `.ps1` in step, then `ports/sync.sh install`) |
| Global behaviour | `AGENTS.md` (keep it short: it is sent with every request) |

Restart pi (or `/reload`) after changes.

## Maintenance after `pi update`

- `extensions/subagent/` is a local copy of pi's example with changes marked
  `plan-run:`. After a pi update, compare with the new example and re-apply
  them (see WHY.md, sections 19 and 23).
- Extensions use pi's extension API (`after_provider_response`,
  `provider_stream_event`, `tool_call`, `tool_result`, `ctx.ui.setStatus`).
  If one breaks after an update, check `docs/extensions.md` in the pi install.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Footer shows nothing | No data yet and lookup failed: send one prompt to each account, or `/limits`. |
| `/limits` says "verversen mislukt" | Not logged in (`/login`) or the undocumented usage endpoint changed; recorded data is still used. |
| `pi -p "/limits"` in Git Bash answers about a path | Git Bash rewrites `/limits` to `C:/Program Files/Git/limits`; use `"//limits"`. Interactive pi is not affected. |
| A commit is blocked | commit-guard or the pre-commit hook found something that looks like a secret, or the scanner itself failed (fail-closed); output is masked. Remove it, or confirm in the UI if it's a false positive. |
| Subagent says "Usage limit (not a task failure)" | Both accounts are at their limit; wait for the reset time it gives. |
| Scripts fail on Windows | Run pi from Git Bash, or make sure `bash` is on PATH; `.ps1` variants exist for PowerShell 5.1. |

## Security

- **Not in this repo:** `auth.json` (login tokens), `sessions/`, `install/`,
  `bin/`, `usage-limits.*`. The `.gitignore` is a whitelist: only the folders
  listed there can ever be committed.
- The usage lookup only sends your token to `api.anthropic.com` and
  `chatgpt.com`, with redirects refused.
- No third-party pi packages are used.
- The guards (`plan-run-guard`, `commit-guard`) are safety nets, not isolation:
  regex filters can be bypassed (`sh -c`, scripts) and subagents run with your
  user rights. For untrusted repos use a container/VM.

## Repo layout

```
.
├── AGENTS.md                 global rules
├── settings.json             models, thinking, compaction
├── agents/                   subagent roles (model + fallback + prompt)
├── extensions/
│   ├── subagent/             subagent tool + account fallback + [meta]
│   ├── usage-limits/         usage store, footer, /limits, usage API lookup
│   ├── commit-guard.ts
│   ├── output-trim.ts
│   ├── phase-timing.ts
│   ├── plan-run-guard.ts
│   └── plan-run-thinking.ts
├── skills/
│   ├── plan-run/             SKILL.md, WHY.md, scripts/
│   ├── review/
│   └── handoff/
└── ports/
    ├── claude/  cursor/      plan-run SKILL.md + WAAROM.md for Claude Code / Cursor
    └── sync.sh               install | collect
```
