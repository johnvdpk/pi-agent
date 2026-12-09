/**
 * plan-run thinking — lets the plan-run parent set its own thinking level.
 *
 * Registers tool `set_thinking` (parent session only; not in subagents, where
 * the level is fixed by the model string in the agent file). The change lasts
 * for the current session only; it does not touch the configured default.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";

const LEVELS = ["low", "medium", "high"] as const;

export default function (pi: ExtensionAPI) {
	if (process.env.PI_SUBAGENT === "1") return;

	pi.registerTool({
		name: "set_thinking",
		label: "Set thinking",
		description:
			"Set the thinking level of this session (plan-run skill only). Takes effect from the next model call. Returns the previous level.",
		parameters: Type.Object({
			level: StringEnum(LEVELS, { description: "Thinking level" }),
		}),
		async execute(_id, params) {
			const previous = pi.getThinkingLevel();
			pi.setThinkingLevel(params.level);
			const now = pi.getThinkingLevel();
			return {
				content: [{ type: "text", text: `thinking: ${previous} -> ${now}` }],
				details: { previous, now },
			};
		},
	});
}
