// The File pane of a real server's page at a file of this machine, in Chromium.

import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { ModelId } from "@earendil-works/pi-roam/v1/providers";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";

export const PLUGIN = fileURLToPath(new URL("../../", import.meta.url));

export type Pane = {
	readonly page: OpenedPage;
	/** Shows the file at `path` and answers how its viewer stands: `shown`, or `failed` with its words. */
	show(path: string): Promise<{ readonly status: string; readonly text: string }>;
	close(): Promise<void>;
};

export async function pane(colorScheme: "light" | "dark" = "light"): Promise<Pane> {
	const list = await listPlugin();
	const page = await openPage(
		{
			plugins: [PLUGIN, list],
			shipped: [TEST_MODEL_PROVIDER],
			as: owner,
			viewport: DESKTOP,
			colorScheme,
			allowWarnings: "Chromium's software WebGL warns of slow reads, three.js of what a broken model lacks",
		},
		context,
	);
	const { server, browser } = page;
	const by = await owner(server, context);
	const store = await thingsStore(server.host, context);
	const provider = await testModelProvider(server, { workspace: store.pi, by }, context);
	const session: WorkspaceId = await store.makeWorkspace(
		{
			kind: SessionWorkspace.name,
			name: "Models",
			workspace: store.pi,
			input: { model: { provider, model: "faux-1" as ModelId, thinking: "off" }, location: null },
			by: { kind: "person", person: by.person },
		},
		context,
	);
	const machine = await server.host.root(
		async (ctx) => (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value,
		context,
	);
	return {
		page,
		async show(path) {
			const piece = path.split("/").filter(Boolean).map(encodeURIComponent).join("/");
			await page.open(`/at/w/${session}/-/~side/pi.files.file/${machine}/${piece}?app=pi.coding.app`);
			const body = `document.querySelector('[data-files-file=${JSON.stringify(path)}] [data-files-shown]')`;
			await browser.wait(`${body} && ${body}.dataset.filesStatus !== "loading"`);
			return await browser.evaluate(
				`({ status: ${body}.dataset.filesStatus, text: ${body}.querySelector('[role="alert"]')?.textContent ?? "" })`,
			);
		},
		async close() {
			await page.close(context);
			await rm(list, { recursive: true, force: true });
		},
	};
}

/** `list-plugin.tsx` as a plugin in a folder of its own: one plugin can't lie inside another. */
async function listPlugin(): Promise<string> {
	const folder = await mkdtemp(join(tmpdir(), "models-list-"));
	await copyFile(new URL("list-plugin.tsx", import.meta.url), join(folder, "web.tsx"));
	const manifest = {
		name: "test.models-list",
		version: "0.1.0",
		title: "Models in a list",
		description: "Shows a .list file, a GLB by another name, in nine rows of a scrolling list outside the File pane.",
		icon: "shapes",
		requires: ["pi.files"],
	};
	await writeFile(join(folder, "plugin.json"), JSON.stringify(manifest));
	return folder;
}
