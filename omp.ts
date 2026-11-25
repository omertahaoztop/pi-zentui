import type { ExtensionContext as PiContext } from "@earendil-works/pi-coding-agent";
import {
	realizesPriorityServiceTier,
	resolveModelServiceTier,
	shouldSendServiceTier,
} from "@oh-my-pi/pi-ai";
import type { ExtensionContext, ExtensionFactory } from "@oh-my-pi/pi-coding-agent";
import { registerOmpZentuiCommand } from "./extensions/zentui/omp-command.ts";
import {
	createZentuiComposerShape,
	OMP_COMPOSER_SHAPE_ID,
} from "./extensions/zentui/omp-composer.ts";
import { OmpEditorState } from "./extensions/zentui/omp-state.ts";
import "./extensions/zentui/text-width-omp.ts";

const USAGE_EVENTS = [
	"session_start",
	"session_switch",
	"session_clear",
	"session_branch",
	"session_tree",
	"session_compact",
	"auto_compaction_end",
	"message_end",
	"turn_end",
] as const;

const GIT_EVENTS = [
	"session_start",
	"session_switch",
	"turn_end",
	"tool_execution_end",
	"agent_end",
] as const;

/** Zentui editor chrome as an OMP composer shape; the other Zentui surfaces are Pi-only. */
const extension: ExtensionFactory = (pi) => {
	const state = new OmpEditorState({
		getThinkingLevel: () => pi.getThinkingLevel(),
		getFastMode(ctx) {
			const model = (ctx as unknown as ExtensionContext).model;
			if (!model) return undefined;
			const tier = resolveModelServiceTier(pi.getServiceTiers(), model);
			if (tier === "ultrafast" && shouldSendServiceTier(tier, model)) return "ultrafast";
			return realizesPriorityServiceTier(tier, model) ? "fast" : undefined;
		},
	});
	pi.registerComposerShape(createZentuiComposerShape(() => state.snapshot()));
	const applyShape = (ctx: ExtensionContext) => {
		ctx.ui.composer?.setShape(
			state.config.components.editor.enabled ? OMP_COMPOSER_SHAPE_ID : undefined,
		);
	};
	registerOmpZentuiCommand(pi, {
		getConfig: () => state.config,
		changed(ctx) {
			state.reloadConfig();
			applyShape(ctx);
		},
	});

	// Overloads resolve per literal event; every handler here ignores the payload.
	const onEvents = (events: readonly string[], handler: (ctx: ExtensionContext) => void) => {
		for (const event of events) pi.on(event as "session_start", (_event, ctx) => handler(ctx));
	};
	onEvents(USAGE_EVENTS, (ctx) => {
		state.attach(ctx as unknown as PiContext);
		state.invalidate();
	});
	onEvents(GIT_EVENTS, (ctx) => {
		state.attach(ctx as unknown as PiContext);
		state.refreshGit();
	});
	pi.on("session_start", (_event, ctx) => applyShape(ctx));
	pi.on("session_shutdown", (_event, ctx) => {
		ctx.ui.composer?.setShape(undefined);
		state.detach();
	});
};

export default extension;
