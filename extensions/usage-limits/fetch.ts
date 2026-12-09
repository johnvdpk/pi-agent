/**
 * Active usage lookups (no model call, no quota used) for the two subscription
 * accounts, via pi's own stored OAuth credentials (ctx.modelRegistry).
 *
 *   anthropic:    GET https://api.anthropic.com/api/oauth/usage
 *   openai-codex: GET https://chatgpt.com/backend-api/wham/usage
 *
 * Both endpoints are undocumented (same ones Claude Code / Codex CLI and the
 * pi-usage package use) and may change: on any failure we keep the last
 * recorded data and return an error string. Redirects are refused so the
 * token can only go to these two hosts.
 */

import { type UsageWindow, updateProvider } from "./store.ts";

const TIMEOUT_MS = 8000;

type Registry = { getProviderAuth(provider: string): Promise<{ auth: { apiKey?: string; headers?: Record<string, string> } } | undefined> };

export function spanName(minutes: number | undefined, fallback: string): string {
	if (!minutes) return fallback;
	return minutes % 1440 === 0 ? `${minutes / 1440}d` : `${Math.round(minutes / 60)}h`;
}

async function getJson(url: string, headers: Record<string, string>): Promise<any> {
	const res = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res.json();
}

async function token(reg: Registry, provider: string): Promise<{ token: string; headers: Record<string, string> }> {
	const r = await reg.getProviderAuth(provider);
	const t = r?.auth.apiKey;
	if (!t) throw new Error("not logged in");
	return { token: t, headers: r?.auth.headers ?? {} };
}

function pct(v: unknown): number | undefined {
	const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
	return Number.isFinite(n) ? n : undefined;
}

async function fetchAnthropic(reg: Registry): Promise<void> {
	const { token: t } = await token(reg, "anthropic");
	const data = await getJson("https://api.anthropic.com/api/oauth/usage", {
		Authorization: `Bearer ${t}`,
		"anthropic-beta": "oauth-2025-04-20",
		"anthropic-version": "2023-06-01",
		Accept: "application/json",
	});
	const windows: UsageWindow[] = [];
	for (const [key, name] of [
		["five_hour", "5h"],
		["seven_day", "7d"],
	] as const) {
		const w = data?.[key];
		const used = pct(w?.utilization);
		if (used === undefined) continue;
		const reset = typeof w.resets_at === "string" ? Date.parse(w.resets_at) : NaN;
		windows.push({ name, usedPct: used, resetAt: Number.isFinite(reset) ? reset : undefined });
	}
	if (!windows.length) throw new Error("no usage windows in response");
	saveFetched("anthropic", windows);
}

function codexAccountId(jwt: string, headers: Record<string, string>): string | undefined {
	for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === "chatgpt-account-id") return v;
	try {
		const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf-8"));
		return payload?.["https://api.openai.com/auth"]?.chatgpt_account_id;
	} catch {
		return undefined;
	}
}

async function fetchCodex(reg: Registry): Promise<void> {
	const { token: t, headers } = await token(reg, "openai-codex");
	const accountId = codexAccountId(t, headers);
	if (!accountId) throw new Error("no ChatGPT account id in credentials");
	const data = await getJson("https://chatgpt.com/backend-api/wham/usage", {
		Authorization: `Bearer ${t}`,
		"ChatGPT-Account-Id": accountId,
		Accept: "application/json",
	});
	const rl = data?.rate_limit;
	const windows: UsageWindow[] = [];
	for (const [key, fallback] of [
		["primary_window", "5h"],
		["secondary_window", "7d"],
	] as const) {
		const w = rl?.[key];
		const used = pct(w?.used_percent);
		if (used === undefined) continue;
		const resetS = pct(w.reset_at) ?? (pct(w.reset_after_seconds) ? Date.now() / 1000 + (pct(w.reset_after_seconds) as number) : undefined);
		const minutes = pct(w.limit_window_seconds) ? Math.round((pct(w.limit_window_seconds) as number) / 60) : undefined;
		windows.push({ name: spanName(minutes, fallback), usedPct: used, resetAt: resetS ? resetS * 1000 : undefined });
	}
	if (!windows.length) throw new Error("no usage windows in response");
	saveFetched("openai-codex", windows, rl?.limit_reached === true);
}

function saveFetched(provider: string, windows: UsageWindow[], reached = false): void {
	const full = windows.find((w) => w.usedPct >= 100);
	// Fresh data replaces the record: a stale limit clears, a real one is set again.
	updateProvider(provider, () => ({
		updatedAt: Date.now(),
		windows,
		limited: reached || full ? { at: Date.now(), until: full?.resetAt, reason: "usage API: limit reached" } : undefined,
	}));
}

/** Refresh both accounts; returns per-provider error text (empty = all ok). */
export async function refreshAll(reg: Registry): Promise<Record<string, string>> {
	const errors: Record<string, string> = {};
	await Promise.all(
		([
			["anthropic", fetchAnthropic],
			["openai-codex", fetchCodex],
		] as const).map(async ([provider, fn]) => {
			try {
				await fn(reg);
			} catch (e) {
				errors[provider] = e instanceof Error ? e.message : String(e);
			}
		}),
	);
	return errors;
}
