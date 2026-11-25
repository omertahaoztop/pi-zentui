import { stripVTControlCharacters as plain } from "node:util";
import { describe, expect, it, vi } from "vitest";
import extension from "../omp";
import { mergeConfig, type ZentuiConfig } from "../extensions/zentui/config";
import {
	createZentuiComposerShape,
	type OmpComposerSnapshot,
} from "../extensions/zentui/omp-composer";
import { getEditorChromeWidths, polishedGutterWidth } from "../extensions/zentui/polished-frame";
import { truncateToWidth, visibleWidth } from "../extensions/zentui/text-width";

vi.mock("@oh-my-pi/pi-ai", () => ({
	realizesPriorityServiceTier: () => false,
	resolveModelServiceTier: () => undefined,
	shouldSendServiceTier: () => false,
}));

// The OMP width module loads native code that only runs under Bun; the omp load test covers it.
vi.mock("../extensions/zentui/text-width-omp", () => ({}));

const theme = {
	fg: (_color: string, text: string) => text,
	bg: (_color: string, text: string) => text,
	style: (_tokens: string, text: string) => text,
	symbols: { box: {} },
};
const styles = ["opencode", "opencode-copy-friendly", "accent-rail", "minimalist"] as const;

function snapshot(config: ZentuiConfig): OmpComposerSnapshot {
	return {
		config,
		inputText: "",
		thinkingLevel: "high",
		meta: { modelLabel: "gpt-test", providerLabel: "Test" },
		minimalist: { cwd: "/tmp/project", branch: "main", modelLabel: "gpt-test" },
	};
}

function chrome(width: number) {
	return { width, paddingX: 0, theme, border: (text: string) => text } as never;
}

function paint(style: (typeof styles)[number], width: number, lines: string[]) {
	const config = mergeConfig({ components: { editor: { style } } });
	const shape = createZentuiComposerShape(() => snapshot(config));
	const side = shape.sideWidth(0);
	const gutter = shape.gutter?.length ?? 0;
	const contentWidth = Math.max(0, width - 2 * side - gutter);
	const rows = lines.flatMap((line, index) => {
		const text = truncateToWidth(line, contentWidth, "");
		return shape.row({
			...(chrome(width) as object),
			text,
			pad: " ".repeat(contentWidth - visibleWidth(text)),
			gutter: " ".repeat(gutter),
			first: index === 0,
			last: index === lines.length - 1,
			overflow: 0,
		} as never);
	});
	return {
		shape,
		gutter,
		rows,
		top: shape.top?.(chrome(width)),
		bottom: shape.bottom?.(chrome(width)),
	};
}

describe("OMP composer shape", () => {
	it.each(styles)("%s paints full-width rows with the content row first", (style) => {
		const { rows, top, bottom, shape } = paint(style, 60, ["hello", "second line"]);
		for (const row of [top, ...rows, bottom]) {
			if (row !== undefined) expect(visibleWidth(row)).toBeLessThanOrEqual(60);
		}
		expect(plain(rows[0] ?? "")).toContain("hello");
		expect(shape.bottomBar).toBe("full");
		expect(shape.label.length).toBeGreaterThan(0);
	});

	it.each(styles)("%s keeps every content row at the composer width", (style) => {
		const { rows, shape } = paint(style, 40, ["a"]);
		const content = rows.find((row) => plain(row).includes("a"));
		expect(visibleWidth(content ?? "")).toBe(40);
		expect(shape.sideWidth(0)).toBe(style === "minimalist" ? 2 : 0);
	});

	it("puts the metadata line after the last polished row, never before it", () => {
		const { rows } = paint("opencode", 80, ["one", "two"]);
		expect(plain(rows[0] ?? "")).toContain("one");
		expect(plain(rows[1] ?? "")).toContain("two");
		expect(plain(rows.join("\n"))).toContain("gpt-test");
		expect(plain(rows[0] ?? "")).not.toContain("gpt-test");
	});

	it.each(["opencode", "opencode-copy-friendly", "accent-rail"] as const)(
		"%s gutter matches the rail the frame renderer draws",
		(style) => {
			const config = mergeConfig({ components: { editor: { style } } });
			if (style !== "accent-rail") {
				expect(polishedGutterWidth(config)).toBe(
					getEditorChromeWidths(config, theme as never, "").railWidth,
				);
			}
			expect(paint(style, 50, ["x"]).gutter).toBe(
				style === "accent-rail" ? 2 : polishedGutterWidth(config),
			);
		},
	);

	it("falls back to bare rows when the composer is too narrow for chrome", () => {
		for (const style of styles) {
			const { rows, top, bottom } = paint(style, 2, ["x"]);
			expect(top).toBeUndefined();
			expect(bottom).toBeUndefined();
			expect(rows.length).toBeGreaterThan(0);
		}
	});
});

describe("OMP entry", () => {
	it("registers the shape and the /zentui command, and applies the shape on session start", async () => {
		const handlers = new Map<string, Array<(event: unknown, ctx: unknown) => unknown>>();
		const shapes: Array<{ id: string; label: string }> = [];
		const commands: string[] = [];
		await extension({
			on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => {
				handlers.set(name, [...(handlers.get(name) ?? []), handler]);
			},
			registerComposerShape: (shape: { id: string; label: string }) => shapes.push(shape),
			registerCommand: (name: string) => commands.push(name),
			getThinkingLevel: () => "off",
			getServiceTiers: () => ({}),
		} as never);
		expect(shapes.map(({ id }) => id)).toEqual(["zentui"]);
		expect(commands).toEqual(["zentui"]);

		const setShape = vi.fn();
		const ctx = { ui: { composer: { setShape } } };
		for (const handler of handlers.get("session_start") ?? []) await handler({}, ctx);
		expect(setShape).toHaveBeenLastCalledWith("zentui");
		for (const handler of handlers.get("session_shutdown") ?? []) await handler({}, ctx);
		expect(setShape).toHaveBeenLastCalledWith(undefined);
	});

	it("does nothing outside the interactive composer", async () => {
		const handlers = new Map<string, Array<(event: unknown, ctx: unknown) => unknown>>();
		await extension({
			on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => {
				handlers.set(name, [...(handlers.get(name) ?? []), handler]);
			},
			registerComposerShape() {},
			registerCommand() {},
			getThinkingLevel: () => "off",
			getServiceTiers: () => ({}),
		} as never);
		for (const handler of handlers.get("session_start") ?? []) await handler({}, { ui: {} });
		for (const handler of handlers.get("session_shutdown") ?? []) await handler({}, { ui: {} });
	});
});
