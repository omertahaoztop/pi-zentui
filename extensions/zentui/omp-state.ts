import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadConfig, type ZentuiConfig } from "./config.ts";
import {
	buildCostLabel,
	type ContextUsageSnapshot,
	getUsageTotals,
	resolveContextUsage,
	type UsageTotals,
} from "./format.ts";
import { emptyGitStatus, type GitStatusSummary, readGitStatus } from "./git.ts";
import type { OmpComposerSnapshot } from "./omp-composer.ts";
import { editorWantsContext } from "./polished-frame.ts";
import { createInitialState, modelLabelFor, syncModelState } from "./state.ts";

export type OmpStateHost = {
	getThinkingLevel(): string | undefined;
	getFastMode(ctx: ExtensionContext): string | undefined;
};

/** What the OMP composer shape paints, refreshed from session events. */
export class OmpEditorState {
	config: ZentuiConfig = loadConfig();
	private readonly state = createInitialState(emptyGitStatus());
	private ctx: ExtensionContext | undefined;
	private totals: UsageTotals | undefined;
	private context: ContextUsageSnapshot | undefined;
	private git: GitStatusSummary = emptyGitStatus();
	private gitCwd: string | undefined;
	private gitRefresh: Promise<void> | undefined;

	constructor(private readonly host: OmpStateHost) {}

	attach(ctx: ExtensionContext): void {
		this.ctx = ctx;
	}

	detach(): void {
		this.ctx = undefined;
	}

	reloadConfig(): void {
		this.config = loadConfig();
		this.invalidate();
	}

	/** Usage and context are recomputed on the next paint, not on every keystroke. */
	invalidate(): void {
		this.totals = undefined;
		this.context = undefined;
	}

	/** Reads the working tree in the background; the next paint shows the result. */
	refreshGit(): void {
		const cwd = this.ctx?.cwd;
		if (!cwd || this.gitRefresh) return;
		this.gitRefresh = readGitStatus(cwd, { readStash: false, readOperationState: false })
			.then((result) => {
				this.gitCwd = cwd;
				this.git = result.kind === "ok" ? result.status : emptyGitStatus();
			})
			.catch(() => undefined)
			.finally(() => {
				this.gitRefresh = undefined;
			});
	}

	snapshot(): OmpComposerSnapshot {
		const { config, state } = this;
		const ctx = this.ctx;
		const thinkingLevel = this.host.getThinkingLevel();
		if (!ctx) return this.empty(thinkingLevel);
		try {
			syncModelState(state, ctx.model);
			this.totals ??= getUsageTotals(ctx);
			if (!this.context && editorWantsContext(config)) this.context = resolveContextUsage(ctx);
			const totals = this.totals;
			const git = this.gitCwd === ctx.cwd ? this.git : emptyGitStatus();
			const modelLabel = modelLabelFor(state, config.components.editor.modelLabel);
			const fastMode = this.host.getFastMode(ctx);
			const sessionName = ctx.sessionManager.getSessionName() ?? "";
			return {
				config,
				thinkingLevel,
				inputText: ctx.ui.getEditorText(),
				meta: {
					modelLabel,
					modelId: state.modelId,
					modelName: state.modelName,
					providerLabel: state.providerLabel,
					fastMode,
					sessionName,
					contextPercent: this.context?.percent,
					contextWindow: this.context?.contextWindow,
					inputTokens: totals.input,
					outputTokens: totals.output,
					cacheHitRate: totals.latestCacheHitRate,
				},
				minimalist: {
					cwd: ctx.cwd,
					branch: git.branch,
					dirty: git.dirty,
					ahead: git.ahead,
					behind: git.behind,
					costLabel: buildCostLabel(totals),
					modelLabel,
					modelId: state.modelId,
					modelName: state.modelName,
					provider: state.providerLabel,
					inputTokens: totals.input,
					outputTokens: totals.output,
					fastMode,
					contextPercent: this.context?.percent,
					contextWindow: this.context?.contextWindow,
					cacheHitRate: totals.latestCacheHitRate,
					sessionName,
				},
			};
		} catch {
			// A replaced session's context throws on access; paint chrome without live values.
			return this.empty(thinkingLevel);
		}
	}

	private empty(thinkingLevel: string | undefined): OmpComposerSnapshot {
		return {
			config: this.config,
			thinkingLevel,
			inputText: "",
			meta: { modelLabel: "no-model", providerLabel: "Unknown" },
			minimalist: { cwd: "" },
		};
	}
}
