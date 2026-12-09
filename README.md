# pi-agent

Personal pi (pi.dev) setup: `~/.pi/agent` minus secrets and per-device state.

Contents: `settings.json` (default model, enabled models, compaction),
`AGENTS.md` (global rules), `agents/` (subagent roles + fallback models),
`extensions/` (subagent with account fallback, usage-limits footer + `/limits`,
commit-guard, output-trim, plan-run guard/thinking), `skills/` (plan-run,
review, handoff). Design notes: `skills/plan-run/WHY.md`.

Not in git: `auth.json` (log in per device), `sessions/`, `install/`, `bin/`,
`usage-limits.*` (fetched fresh at startup).

## New device

1. Install pi
   - Windows (PowerShell): `powershell -c "irm https://pi.dev/install.ps1 | iex"`
     plus Git for Windows (Git Bash is needed for the `.sh` scripts).
   - macOS/Linux: `curl -fsSL https://pi.dev/install.sh | sh`
2. Pull this config into the existing agent dir (overwrites the default `settings.json`):
   ```sh
   cd ~/.pi/agent
   git init -b main
   git remote add origin https://github.com/johnvdpk/pi-agent.git
   git fetch origin
   git checkout -f -t origin/main
   ```
3. Start `pi`, run `/login` for **Anthropic** and for **OpenAI Codex**.
4. Claude Code / Cursor: `bash ~/.pi/agent/ports/sync.sh install`.
5. Check: footer shows `claude 5h …% · codex 5h …%`; `/limits` lists both.

## Keep devices in sync

- Changed something: `cd ~/.pi/agent && git add -A && git commit -m "…" && git push`
- Other device: `git -C ~/.pi/agent pull`, then restart pi.
- After `pi update`: re-check the `plan-run:` changes in `extensions/subagent/`
  (see `skills/plan-run/WHY.md`, maintenance).

## Claude Code / Cursor ports of plan-run

`ports/claude` and `ports/cursor` hold their `SKILL.md` + `WAAROM.md` (Dutch);
scripts come from `skills/plan-run/scripts` (one source, identical everywhere).

- New device / after pull: `bash ~/.pi/agent/ports/sync.sh install`
- Edited a port in `~/.claude` or `~/.cursor`: `bash ~/.pi/agent/ports/sync.sh collect`, then commit.
