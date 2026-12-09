/**
 * commit-guard — secret scan before any `git commit` run through pi's bash tool.
 *
 * Main sessions only (subagents cannot commit: plan-run-guard blocks it).
 * Scans everything that could end up in the commit: HEAD vs a temporary tree of
 * the whole working tree (staged + unstaged + untracked, .gitignore respected),
 * because `git add -A && git commit` stages in the same command, after this
 * hook runs. A superset can flag a file you are not committing; you decide.
 * Scanner = plan-run's scripts/diffcheck.{ps1,sh} (single source of patterns).
 * Costs 0 model tokens unless something is found.
 */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { type ExtensionAPI, getAgentDir, isToolCallEventType } from "@earendil-works/pi-coding-agent";

const GIT_COMMIT = /(^|[;&|(]\s*|\s)git(\s+-[cC]\s+\S+|\s+--[\w-]+(=\S+)?)*\s+commit\b/;
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): { ok: boolean; out: string } {
	const r = spawnSync("git", args, { cwd, env: env ?? process.env, encoding: "utf-8" });
	return { ok: r.status === 0, out: (r.stdout ?? "").trim() };
}

/** Tree of the working tree as `git add -A` would stage it, without touching the user's index. */
function worktreeTree(top: string): string | undefined {
	const gitDir = git(top, ["rev-parse", "--absolute-git-dir"]);
	if (!gitDir.ok) return undefined;
	const idx = path.join(gitDir.out, `commit-guard-idx.${process.pid}`);
	// GIT_INDEX_FILE only in the child env: never set on this process.
	const env = { ...process.env, GIT_INDEX_FILE: idx };
	try {
		const hasHead = git(top, ["rev-parse", "--verify", "-q", "HEAD"]).ok;
		if (!git(top, hasHead ? ["read-tree", "HEAD"] : ["read-tree", "--empty"], env).ok) return undefined;
		if (!git(top, ["-c", "core.safecrlf=false", "add", "-A"], env).ok) return undefined;
		const tree = git(top, ["write-tree"], env);
		return tree.ok ? tree.out : undefined;
	} finally {
		try {
			fs.unlinkSync(idx);
		} catch {
			/* not created */
		}
	}
}

function runDiffcheck(top: string, from: string, to: string): { code: number | null; out: string } {
	const dir = path.join(getAgentDir(), "skills", "plan-run", "scripts");
	// PowerShell on Windows: a bare `bash` may resolve to WSL instead of Git Bash.
	const r =
		process.platform === "win32"
			? spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(dir, "diffcheck.ps1"), from, to], { cwd: top, encoding: "utf-8" })
			: spawnSync("bash", [path.join(dir, "diffcheck.sh"), from, to], { cwd: top, encoding: "utf-8" });
	return { code: r.status, out: (r.stdout ?? "").replace(/\r/g, "").trim() };
}

export default function (pi: ExtensionAPI) {
	if (process.env.PI_SUBAGENT === "1") return;

	pi.on("tool_call", async (event, ctx) => {
		if (!isToolCallEventType("bash", event)) return;
		const command = String(event.input.command ?? "");
		if (!GIT_COMMIT.test(command)) return;

		const top = git(ctx.cwd, ["rev-parse", "--show-toplevel"]);
		if (!top.ok) return; // not a repo here (or `cd`/`-C` elsewhere): the git pre-commit hook is the backstop
		const tree = worktreeTree(top.out);
		const base = git(top.out, ["rev-parse", "--verify", "-q", "HEAD"]).ok ? "HEAD" : EMPTY_TREE;
		// Fail closed: a guard that cannot scan must not wave the commit through.
		if (!tree) {
			return { block: true, reason: "commit-guard: could not build a tree to scan; commit blocked (fail-closed). Tell the user." };
		}
		const scan = runDiffcheck(top.out, base, tree);
		if (scan.code === 0) return;
		if (scan.code !== 1) {
			return { block: true, reason: `commit-guard: scanner failed (exit ${scan.code}); commit blocked (fail-closed). Tell the user.` };
		}

		const findings = scan.out.split("\n").filter((l) => !l.startsWith("SIZE:")).join("\n");
		if (ctx.hasUI) {
			const ok = await ctx.ui.confirm("Possible secrets in this commit", `${findings}\n\nCommit anyway?`);
			if (ok) return;
		}
		return {
			block: true,
			reason: `commit-guard: possible secrets, commit blocked. Show these to the user; fix them or get explicit OK, then retry.\n${findings}`,
		};
	});
}
