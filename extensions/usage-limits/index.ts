/**
 * usage-limits recorder — runs in every pi process (parent and subagents).
 *
 * Records per-account usage windows into ~/.pi/agent/usage-limits.{json,md}
 * (see ./store.ts) and warns in the UI when an account crosses the fallback
 * threshold. The subagent extension reads the same file to switch accounts.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { refreshAll } from "./fetch.ts";
import { FALLBACK_PCT, fmtTime, providerState, readUsage, type UsageWindow, updateProvider } from "./store.ts";

/** Skip the startup lookup when data is this fresh. */
const FRESH_MS = 2 * 60 * 1000;

const SHORT: Record<string, string> = { anthropic: "claude", "openai-codex": "codex" };

/** Used % of a window, 0 once its reset time has passed. */
function pctOf(w: UsageWindow, now: number): number {
	return w.resetAt !== undefined && w.resetAt <= now ? 0 : Math.round(w.usedPct);
}

/** Windows whose reset time fell in (since, now] — i.e. a fresh window just started. */
export function passedResets(since: number, now: number): { provider: string; window: string }[] {
	const out: { provider: string; window: string }[] = [];
	for (const [provider, u] of Object.entries(readUsage().providers).sort())
		for (const w of u.windows)
			if (w.resetAt !== undefined && w.resetAt > since && w.resetAt <= now) out.push({ provider, window: w.name });
	return out;
}

/** One footer line, e.g. "claude 5h 48% reset 13:30 · codex 5h nieuw". */
export function footerLine(): string | undefined {
	const now = Date.now();
	const parts: string[] = [];
	for (const [provider, u] of Object.entries(readUsage().providers).sort()) {
		const st = providerState(provider, undefined, now);
		const name = SHORT[provider] ?? provider;
		if (st.blockedUntil) {
			parts.push(`${name} LIMIT tot ${fmtTime(st.blockedUntil)}`);
			continue;
		}
		const w = u.windows.find((x) => x.name === "5h") ?? u.windows[0];
		if (!w) continue;
		if (w.resetAt !== undefined && w.resetAt <= now) parts.push(`${name} ${w.name} nieuw`);
		else parts.push(`${name} ${w.name} ${pctOf(w, now)}%${w.resetAt ? ` reset ${fmtTime(w.resetAt)}` : ""}`);
	}
	return parts.length ? parts.join(" · ") : undefined;
}

/** Full overview for /limits. */
function overview(): string {
	const now = Date.now();
	const lines: string[] = [];
	for (const [provider, u] of Object.entries(readUsage().providers).sort()) {
		const st = providerState(provider, undefined, now);
		const status = st.blockedUntil ? `LIMIET tot ${fmtTime(st.blockedUntil)}` : st.ok ? "ok" : `≥${FALLBACK_PCT}%`;
		lines.push(`${SHORT[provider] ?? provider} (${status}, bijgewerkt ${fmtTime(u.updatedAt)})`);
		for (const w of u.windows) lines.push(`  ${w.name.padEnd(4)} ${String(pctOf(w, now)).padStart(3)}%   reset ${fmtTime(w.resetAt)}`);
	}
	return lines.length ? lines.join("\n") : "Nog geen gegevens: stuur eerst een prompt naar Claude of Codex.";
}

const ANTHROPIC_UTIL = /^anthropic-ratelimit-unified-([a-z0-9_]+)-utilization$/;

function num(v: unknown): number | undefined {
	const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
	return Number.isFinite(n) ? n : undefined;
}

function recordAnthropic(headers: Record<string, string>, status: number): boolean {
	const windows: UsageWindow[] = [];
	for (const [k, v] of Object.entries(headers)) {
		const m = ANTHROPIC_UTIL.exec(k.toLowerCase());
		if (!m) continue;
		const util = num(v);
		if (util === undefined) continue;
		const reset = num(headers[`anthropic-ratelimit-unified-${m[1]}-reset`]);
		windows.push({ name: m[1], usedPct: util * 100, resetAt: reset ? reset * 1000 : undefined });
	}
	const unifiedStatus = headers["anthropic-ratelimit-unified-status"];
	const rejected = unifiedStatus === "rejected" || status === 429;
	if (!windows.length && !rejected) return false;
	const reset = num(headers["anthropic-ratelimit-unified-reset"]);
	const retryAfter = num(headers["retry-after"]);
	updateProvider("anthropic", (cur) => ({
		updatedAt: Date.now(),
		windows: windows.length ? windows : (cur?.windows ?? []),
		limited: rejected
			? {
					at: Date.now(),
					until: reset ? reset * 1000 : retryAfter ? Date.now() + retryAfter * 1000 : undefined,
					reason: `HTTP ${status} unified-status=${unifiedStatus ?? "?"}`,
				}
			: undefined,
	}));
	return true;
}

interface CodexWindow {
	used_percent?: number;
	window_minutes?: number;
	reset_at?: number;
}

function recordCodex(data: any): boolean {
	const rl = data?.rate_limits;
	if (!rl) return false;
	const windows: UsageWindow[] = [];
	for (const [key, label] of [
		["primary", "primary"],
		["secondary", "secondary"],
	] as const) {
		const w = rl[key] as CodexWindow | null | undefined;
		if (!w || typeof w.used_percent !== "number") continue;
		const span = w.window_minutes ? (w.window_minutes % 1440 === 0 ? `${w.window_minutes / 1440}d` : `${Math.round(w.window_minutes / 60)}h`) : label;
		windows.push({ name: span, usedPct: w.used_percent, resetAt: w.reset_at ? w.reset_at * 1000 : undefined });
	}
	const reached = rl.limit_reached === true || rl.allowed === false;
	const until = reached
		? Math.max(0, ...windows.filter((w) => w.usedPct >= 100 && w.resetAt).map((w) => w.resetAt as number)) || undefined
		: undefined;
	updateProvider("openai-codex", () => ({
		updatedAt: Date.now(),
		windows,
		limited: reached ? { at: Date.now(), until, reason: "codex.rate_limits limit_reached" } : undefined,
	}));
	return true;
}

export default function (pi: ExtensionAPI) {
	const warned = new Set<string>();

	const refreshFooter = (ctx: any) => {
		if (process.env.PI_SUBAGENT === "1") return;
		try {
			ctx?.ui?.setStatus?.("usage-limits", footerLine());
		} catch {
			/* no UI */
		}
	};

	/** Active lookup via the usage APIs (0 tokens, no quota). Errors keep the last recorded data. */
	const lookup = async (ctx: any): Promise<string> => {
		try {
			const errors = await refreshAll(ctx.modelRegistry);
			return Object.entries(errors)
				.map(([p, e]) => `${SHORT[p] ?? p}: verversen mislukt (${e}), laatst bekende cijfers getoond`)
				.join("\n");
		} catch (e) {
			return `verversen mislukt (${e instanceof Error ? e.message : String(e)})`;
		}
	};

	pi.on("session_start", (_event: any, ctx: any) => {
		refreshFooter(ctx);
		// Main interactive session only: subagents and -p runs don't need a lookup.
		if (process.env.PI_SUBAGENT === "1" || !ctx?.hasUI) return;
		const newest = Math.max(0, ...Object.values(readUsage().providers).map((u) => u.updatedAt));
		if (Date.now() - newest < FRESH_MS) return;
		void lookup(ctx).then(() => refreshFooter(ctx));
	});
	pi.on("agent_end", (_event: any, ctx: any) => refreshFooter(ctx));

	// Re-render every minute: subagents update the file, and windows pass their reset while idle.
	let timer: ReturnType<typeof setInterval> | undefined;
	pi.on("session_start", (_event: any, ctx: any) => {
		if (process.env.PI_SUBAGENT === "1" || !ctx?.hasUI || timer) return;
		// Each tick: announce windows that reset since the last tick, then look up the fresh numbers (0 tokens).
		let lastTick = Date.now();
		timer = setInterval(() => {
			const now = Date.now();
			const resets = passedResets(lastTick, now);
			lastTick = now;
			refreshFooter(ctx);
			if (!resets.length) return;
			const what = resets.map((r) => `${SHORT[r.provider] ?? r.provider} ${r.window}`).join(", ");
			try {
				ctx.ui.notify(`Limiet gereset: ${what} — nieuw venster, weer volle ruimte.`, "info");
			} catch {
				/* no UI */
			}
			void lookup(ctx).then(() => refreshFooter(ctx));
		}, 60_000);
		timer.unref?.();
	});

	pi.registerCommand("limits", {
		description: "Toon gebruikslimieten (5h / 7d) per account, vers opgevraagd",
		handler: async (_args: string, ctx: any) => {
			const problems = await lookup(ctx);
			refreshFooter(ctx);
			ctx.ui.notify(problems ? `${overview()}\n${problems}` : overview(), problems ? "warning" : "info");
		},
	});

	const maybeWarn = (provider: string, ctx: any) => {
		const st = providerState(provider);
		if (st.ok) {
			warned.delete(provider);
			return;
		}
		if (warned.has(provider) || process.env.PI_SUBAGENT === "1") return;
		warned.add(provider);
		const msg = st.blockedUntil
			? `${provider}: usage limit reached, free at ${fmtTime(st.blockedUntil)}`
			: `${provider}: ${Math.round(st.pct)}% used (≥${FALLBACK_PCT}%), resets ${fmtTime(st.freeAt)}`;
		try {
			ctx?.ui?.notify?.(msg, "warning");
		} catch {
			/* no UI */
		}
	};

	pi.on("after_provider_response", (event: any, ctx: any) => {
		try {
			const headers = (event.headers ?? {}) as Record<string, string>;
			// The event carries no provider; unified headers identify Anthropic, a bare 429 needs ctx.model.
			const isAnthropic =
				Object.keys(headers).some((k) => k.startsWith("anthropic-ratelimit-unified")) ||
				(event.status === 429 && ctx?.model?.provider === "anthropic");
			if (isAnthropic) {
				if (recordAnthropic(headers, event.status)) maybeWarn("anthropic", ctx);
			}
		} catch {
			/* never break a request over bookkeeping */
		}
	});

	pi.on("provider_stream_event", (event: any, ctx: any) => {
		try {
			if (event?.data?.type === "codex.rate_limits" && recordCodex(event.data)) maybeWarn("openai-codex", ctx);
		} catch {
			/* ignore */
		}
	});
}
