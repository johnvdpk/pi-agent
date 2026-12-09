---
name: handoff
description: >-
  Write a compact handoff file so work continues in a fresh session with a
  small context (or on another model), and resume from one. Use when the
  context is getting large, the user says handoff / fresh session / "verder in
  nieuwe sessie", or says "resume handoff-<name>". Not for running plan-run
  plans: their plan file already is the handoff.
---

# handoff

Goal: the next session needs only this file + the repo, not the chat.

## Write

1. Running plan-run plan → stop: tell the user to use "resume plan-<name>".
2. Truth = repo state: run `git status --short` and `git diff --stat`; list
   files from that, not from memory.
3. Write `<repo>/.plans/handoff-<name>.md` (`<name>` kebab-case; ensure
   `.plans/` is in `$(git rev-parse --git-path info/exclude)`). No repo →
   `~/.pi/agent/handoffs/<name>.md`. Concise English, ≤40 lines:

   ```markdown
   # Handoff: <name>   (<date>, branch@hash)
   ## Goal
   ## Done            (verified how: command → exit code)
   ## In progress     (where exactly it stopped)
   ## Next step       (first concrete action)
   ## Decisions       (- decision — rejected: alternative (why))
   ## Open questions  (for the user)
   ## Files touched   (from git status)
   ## Facts           (commands, quirks, paths learned the hard way)
   ```
   No narrative, no transcript, no copied code: point to paths/lines.
4. Tell the user (in their language): start a new session with `/new` (switch
   model first if wanted) and say "resume handoff-<name>".

## Resume

1. Read the handoff file only (not old sessions).
2. Compare `git status` / branch@hash with the file; anything different →
   reconcile first (user edit?) and tell the user.
3. Continue with "Next step". When the work is finished, delete the file.
