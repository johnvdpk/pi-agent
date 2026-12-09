/**
 * output-trim — shrink bash output before it enters the model's context.
 *
 * Subagents (env PI_SUBAGENT=1): head 40 / tail 60. Main session: head 60 /
 * tail 120 — more generous, because the parent verifies failures itself.
 * pi's own bash cap is 2000 lines / 50KB (~12k tokens), and every later turn
 * re-sends it. Here: strip ANSI, collapse identical neighbouring lines, and
 * keep head + tail (summaries and exit codes live at the end). The full output
 * stays on disk; the marker gives the path so the worker can grep/read it.
 * Idea taken from Adaptr's tools/trim.ts.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const SUB = process.env.PI_SUBAGENT === "1";
const HEAD = SUB ? 40 : 60;
const TAIL = SUB ? 60 : 120;
const ESC = String.fromCharCode(0x1b);
const ANSI = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]|${ESC}\\][^\\u0007]*\\u0007`, "g");

function collapse(lines: string[]): string[] {
	const out: string[] = [];
	for (let i = 0; i < lines.length; ) {
		let j = i + 1;
		while (j < lines.length && lines[j] === lines[i]) j++;
		out.push(lines[i]);
		if (j - i > 1) out.push(`[... ${j - i - 1} identical lines omitted ...]`);
		i = j;
	}
	return out;
}

function spill(text: string, id: string): string | undefined {
	try {
		const dir = path.join(os.tmpdir(), "pi-output-trim");
		fs.mkdirSync(dir, { recursive: true });
		const file = path.join(dir, `bash-${id.replace(/[^\w-]/g, "").slice(0, 40) || Date.now()}.log`);
		fs.writeFileSync(file, text, "utf-8");
		return file;
	} catch {
		return undefined;
	}
}

function pruneOld(): void {
	try {
		const dir = path.join(os.tmpdir(), "pi-output-trim");
		const cutoff = Date.now() - 24 * 3600 * 1000;
		for (const f of fs.readdirSync(dir)) {
			const p = path.join(dir, f);
			if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
		}
	} catch {
		/* dir missing or busy */
	}
}

export default function (pi: ExtensionAPI) {
	pruneOld();

	pi.on("tool_result", (event: any) => {
		if (event.toolName !== "bash" || !Array.isArray(event.content)) return;
		const parts = event.content as Array<{ type: string; text?: string }>;
		if (parts.some((p) => p.type !== "text")) return;
		const raw = parts.map((p) => p.text ?? "").join("\n");
		const lines = collapse(raw.replace(ANSI, "").replace(/\r(?!\n)/g, "\n").split("\n"));
		let text = lines.join("\n");
		if (lines.length > HEAD + TAIL + 20) {
			const full = event.details?.fullOutputPath ?? spill(raw, String(event.toolCallId ?? ""));
			const where = full ? ` — full output: ${full} (grep/read it if you need the middle)` : "";
			text = [...lines.slice(0, HEAD), `[... ${lines.length - HEAD - TAIL} lines omitted${where} ...]`, ...lines.slice(-TAIL)].join("\n");
		}
		if (text === raw) return;
		return { content: [{ type: "text", text }] };
	});
}
