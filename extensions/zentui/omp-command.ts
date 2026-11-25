import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { saveComponentPreset, saveEditorComponentPatch, type ZentuiConfig } from "./config.ts";
import { componentPresets, getComponentPreset } from "./presets.ts";

const USAGE = `Usage: /zentui editor [enable|disable|toggle], /zentui preset <${componentPresets.map(({ id }) => id).join("|")}>`;
const SETTINGS_NOTE =
	"The interactive Zentui settings panel is Pi-only; edit zentui.json for other options.";
const ACTIONS = ["enable", "disable", "toggle"] as const;

export type OmpCommandHost = {
	getConfig(): ZentuiConfig;
	/** Called after the saved config changed. */
	changed(ctx: ExtensionContext): void;
};

function completions(prefix: string) {
	const normalized = prefix.trimStart().toLowerCase();
	const values = [
		...ACTIONS.map((action) => `editor ${action}`),
		...componentPresets.map(({ id }) => `preset ${id}`),
	];
	const matches = values
		.filter((value) => value.startsWith(normalized))
		.map((value) => ({ value, label: value }));
	return matches.length ? matches : null;
}

function summary(config: ZentuiConfig): string {
	const editor = config.components.editor;
	return `Zentui editor: ${editor.enabled ? "enabled" : "disabled"} (${editor.style}). ${SETTINGS_NOTE}`;
}

export function registerOmpZentuiCommand(pi: ExtensionAPI, host: OmpCommandHost): void {
	pi.registerCommand("zentui", {
		description: "Configure Zentui",
		getArgumentCompletions: completions,
		handler: async (args, ctx) => {
			const notify = (message: string, level: "info" | "warning" | "error" = "info") => {
				if (ctx.hasUI) ctx.ui.notify(message, level);
			};
			const words = args.trim().toLowerCase().split(/\s+/).filter(Boolean);
			const [target, action] = words;
			try {
				if (words.length === 0) return notify(summary(host.getConfig()));
				if (target === "preset") {
					const preset = words.length === 2 ? getComponentPreset(words[1] ?? "") : undefined;
					if (!preset) return notify(USAGE, "warning");
					saveComponentPreset(preset);
					host.changed(ctx);
					return notify(`Preset saved: ${preset.label}`);
				}
				const valid = ACTIONS.find((name) => name === action);
				if (target !== "editor" || !valid || words.length !== 2) return notify(USAGE, "warning");
				const current = host.getConfig().components.editor.enabled;
				const enabled = valid === "toggle" ? !current : valid === "enable";
				saveEditorComponentPatch({ enabled });
				host.changed(ctx);
				notify(`Editor: ${enabled ? "enabled" : "disabled"}`);
			} catch (error) {
				notify(
					`Could not update Zentui settings: ${error instanceof Error ? error.message : String(error)}`,
					"error",
				);
			}
		},
	});
}
