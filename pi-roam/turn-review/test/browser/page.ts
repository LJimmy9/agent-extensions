// A session on a real page whose agent makes the calls a test gives it, in a folder of its own, in Chromium.

import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Browser,
	callAnswer,
	DESKTOP,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import type { Call } from "../calls.ts";

const PLUGIN = fileURLToPath(new URL("../../", import.meta.url));

export type SessionPage = {
	readonly browser: Browser;
	/** The folder the agent works in. */
	readonly work: string;
	close(): Promise<void>;
};

/** Whether words take room: without any font they have no width, and what is only as large as its words can't be pressed. */
const DRAWS_TEXT = `(() => {
	const words = document.createElement("span");
	words.textContent = "Words";
	document.body.append(words);
	const { width } = words.getBoundingClientRect();
	words.remove();
	return width > 0;
})()`;
const NO_FONTS =
	"Chromium found no fonts, so the page has no text. Install a font, or set FONTCONFIG_FILE to a configuration that names a folder of fonts.";

/** The page of a session whose agent made `calls` and answered; `fill` puts there what is before. */
export async function sessionPage(options: {
	readonly calls: (work: string) => readonly Call[];
	readonly fill?: (work: string) => void;
	readonly plugins?: readonly string[];
	readonly viewport?: Viewport;
	readonly colorScheme?: "light" | "dark";
}): Promise<SessionPage> {
	const { calls, fill, plugins = [], viewport = DESKTOP, colorScheme = "light" } = options;
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "turn-review-page-")));
	const work = join(folder, "work");
	mkdirSync(work);
	fill?.(work);
	// A plugin never lies inside another: copies. For the same reason a test's plugin has its `plugin.json` under
	// another name here.
	const beside = plugins.map((path, at) => {
		const copy = join(folder, `plugin-${at}`);
		cpSync(path, copy, { recursive: true });
		const manifest = join(copy, "manifest.json");
		if (existsSync(manifest)) renameSync(manifest, join(copy, "plugin.json"));
		return copy;
	});
	const page = await openPage(
		{
			plugins: [PLUGIN, ...beside],
			shipped: [TEST_MODEL_PROVIDER],
			as: owner,
			viewport,
			colorScheme,
			allowWarnings: "what other plugins and Chromium's software WebGL warn of is not this plugin's",
		},
		context,
	);
	const close = async () => {
		await page.close(context);
		rmSync(folder, { recursive: true, force: true });
	};
	try {
		const { server, browser } = page;
		const by = await owner(server, context);
		const store = await thingsStore(server.host, context);
		const input = { script: [...calls(work).map(([tool, args]) => callAnswer(tool, args as never)), "Done."] };
		const provider = await testModelProvider(server, { workspace: store.pi, by, ...input }, context);
		const machine = await server.host.root(
			async (ctx) => (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value,
			context,
		);
		const session: WorkspaceId = await store.makeWorkspace(
			{
				kind: SessionWorkspace.name,
				name: "Previews",
				workspace: store.pi,
				input: {
					model: { provider, model: "faux-1" as ModelId, thinking: "off" },
					location: { kind: "folder", location: { machine, folder: work } },
				},
				by: { kind: "person", person: by.person },
			},
			context,
		);
		await page.open(`/at/w/${session}/-?app=pi.coding.app`);
		await browser.type("[data-composer] [role='textbox']", "Go on.");
		// A phone's Enter is a new line.
		await browser.click("[data-composer] button[aria-label=Send]");
		await browser.wait("document.querySelector('[data-turn-review-counts] button')");
		if (!(await browser.evaluate<boolean>(DRAWS_TEXT))) throw new Error(NO_FONTS);
		return { browser, work, close };
	} catch (error) {
		await close();
		throw error;
	}
}

/** A row of the card, by the file's name. */
export const row = (name: string) => `[data-review-name=${JSON.stringify(name)}]`;
export const opener = (name: string) => `${row(name)} button[aria-expanded]`;
