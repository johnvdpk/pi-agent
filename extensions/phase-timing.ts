/**
 * phase-timing — logs wall time per tool call of the MAIN session (0 model tokens).
 *
 * One TSV line per call in <tmp>/pi-phase-timing.tsv: `<end epoch ms>\t<category>\t<ms>`.
 * plan-run's scripts/timing.sh sums it per category since a plan's w0 snapshot.
 * Categories: subagent, typecheck, test, build, lint, git, plan-run (snapshot/diffcheck),
 * bash (other), edit, read. Parent thinking time is not logged: it is the gap
 * between total wall time and the sum (timing.sh reports it as "parent/other").
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const FILE = path.join(os.tmpdir(), "pi-phase-timing.tsv");
const WEEK = 7 * 24 * 3600 * 1000;

function category(tool: string, input: any): string {
	if (tool === "subagent") return "subagent";
	if (tool === "edit" || tool === "write") return "edit";
	if (tool !== "bash") return "read";
	const c = String(input?.command ?? "");
	if (/snapshot\.(sh|ps1)|diffcheck\.(sh|ps1)/.test(c)) return "plan-run";
	if (/\b(tsc|typecheck|type-check)\b/.test(c)) return "typecheck";
	if (/\b(vitest|jest|playwright|pytest|mocha)\b|\b(npm|pnpm|yarn|bun)\s+(run\s+)?test\b/.test(c)) return "test";
	if (/\b(eslint|biome|prettier|lint)\b/.test(c)) return "lint";
	if (/\b(build|next\s+build|vite\s+build)\b/.test(c)) return "build";
	if (/(^|[;&|]\s*)git\b/.test(c)) return "git";
	return "bash";
}

function prune(): void {
	try {
		const cutoff = Date.now() - WEEK;
		const keep = fs.readFileSync(FILE, "utf-8").split("\n").filter((l) => l && Number(l.split("\t")[0]) >= cutoff);
		fs.writeFileSync(FILE, keep.length ? `${keep.join("\n")}\n` : "");
	} catch {
		/* no file yet */
	}
}

export default function (pi: ExtensionAPI) {
	if (process.env.PI_SUBAGENT === "1") return;
	prune();
	const started = new Map<string, { t: number; cat: string }>();

	pi.on("tool_call", (event: any) => {
		if (event.toolCallId) started.set(String(event.toolCallId), { t: Date.now(), cat: category(event.toolName, event.input) });
	});
	pi.on("tool_result", (event: any) => {
		const s = started.get(String(event.toolCallId));
		if (!s) return;
		started.delete(String(event.toolCallId));
		try {
			fs.appendFileSync(FILE, `${Date.now()}\t${s.cat}\t${Date.now() - s.t}\n`);
		} catch {
			/* logging must never break a session */
		}
	});
}
