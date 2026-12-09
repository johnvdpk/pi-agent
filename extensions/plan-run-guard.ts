/**
 * plan-run guard — hard enforcement of worker rules for subagents.
 *
 * Active ONLY in child processes started by the subagent extension
 * (env PI_SUBAGENT=1, set in extensions/subagent/index.ts). The interactive
 * parent session is never affected.
 *
 * Blocks in subagents:
 *   - git commands that change refs, index or working tree state
 *     (add/commit/stash/checkout/switch/restore/reset/rebase/merge/pull/push/...)
 *   - package installs / dependency changes (npm/pnpm/yarn/bun/npx install-like)
 *   - database migrations (prisma migrate/db push, drizzle-kit push/migrate, generic "migrate")
 *   - edits/writes to lockfiles, .git/ and .plans/
 *   - nested subagents (the `subagent` tool)
 *
 * This is a behaviour guard and safety net, NOT a security sandbox: regex filters
 * can be bypassed (sh -c, node -e, scripts). Stronger than a prompt, weaker than
 * isolation. Keep patterns conservative: a false block costs one OPEN line in the
 * worker report, a miss can cost user work. The parent verifies via snapshots.
 */

import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";

const GIT_WRITE =
	/\bgit\s+(?:-[cC]\s+\S+\s+|--[\w-]+(?:=\S+)?\s+)*(add|commit|stash|checkout|switch|restore|reset|rebase|merge|pull|push|fetch|cherry-pick|revert|tag|branch|update-ref|update-index|read-tree|write-tree|rm|mv|clean|am|apply|worktree|submodule|gc|prune|filter-branch|replace|notes|config)\b/i;
const INSTALL =
	/\b(npm|pnpm|yarn|bun)\s+(i|install|ci|add|remove|rm|uninstall|update|upgrade|up|link|dedupe)\b|\bnpx\s+(-y\s+)?\S*(install|add)\b|\bpip3?\s+install\b|\bcorepack\b/i;
const MIGRATE =
	/\bprisma\s+(migrate|db\s+push)\b|\bdrizzle-kit\s+(push|migrate)\b|\b(knex|sequelize|typeorm)\b[^\n]*\bmigrat|\b(run|db):?\s*migrat|\bmigrate\s+(up|deploy|dev|reset)\b/i;
const ENV_LEAK = /\bGIT_INDEX_FILE\s*=/;

const PROTECTED_PATH =
	/(^|[\\/])(\.git|\.plans)([\\/]|$)|(^|[\\/])(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|npm-shrinkwrap\.json)$/i;

function bashViolation(command: string): string | undefined {
	if (GIT_WRITE.test(command)) return "git state-changing commands are reserved for the parent (read-only git like status/diff/log/show is allowed)";
	if (ENV_LEAK.test(command)) return "setting GIT_INDEX_FILE is forbidden";
	if (INSTALL.test(command)) return "installs / dependency changes are forbidden for workers";
	if (MIGRATE.test(command)) return "migrations are forbidden for workers";
	return undefined;
}

export default function (pi: ExtensionAPI) {
	if (process.env.PI_SUBAGENT !== "1") return;

	pi.on("tool_call", async (event) => {
		if (event.toolName === "subagent") {
			return { block: true, reason: "plan-run guard: workers may not start subagents. Report under OPEN." };
		}
		if (isToolCallEventType("bash", event)) {
			const why = bashViolation(event.input.command);
			if (why) return { block: true, reason: `plan-run guard: ${why}. Do not work around this; report under OPEN.` };
		}
		if (isToolCallEventType("edit", event) || isToolCallEventType("write", event)) {
			const p = String(event.input.path ?? "");
			if (PROTECTED_PATH.test(p)) {
				return { block: true, reason: `plan-run guard: ${p} is protected (lockfile/.git/.plans). Report under OPEN.` };
			}
		}
		return undefined;
	});
}
