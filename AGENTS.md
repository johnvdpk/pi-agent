# Global rules (all pi sessions, incl. subagents — keep this file short)

- Talk to the user in Dutch; code, comments, commits and docs follow the project's rules (default English).
- Never commit, push, or rewrite git history without the user's explicit OK. Never revert changes you did not make.

Main session only (subagents: ignore this block):
- Wide codebase search (many files/dirs) → `subagent` with agent `pr-scout`; use only its conclusion. Small lookups: do them yourself.
- A subagent's report is a claim: verify from the diff and command exit codes before relying on it.
- Review of your own changes → `review` skill (another model family checks it).
- Context getting large → offer the `handoff` skill instead of pushing on.
