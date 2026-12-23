// Takes a picture of Neovim as the pane draws it, and prints its rows as text.
//
//   node test/ui/shot.ts --out shot.png [--cwd folder] [--config folder] [--size 100x30] [--light] [--scale 2]
//     [--colors colors.json] [--open file] [--keys "<Space>f"]... [--wait ms] [--browser webkit] [--touch] [--lua code]
//
// Each --keys (nvim_input notation) and --lua runs in its order and is waited for. Colours are those of Pi's own tokens;
// the JSON file replaces some or all by name. Shows Neovim's messages at the end when there are any.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { type BrowserName, launch, lua, openPage, press, quiet, rowsOf, serve, sleep, startNvim } from "./harness.ts";

const { values, tokens } = parseArgs({
	tokens: true,
	options: {
		out: { type: "string", default: "shot.png" },
		cwd: { type: "string" },
		config: { type: "string" },
		size: { type: "string", default: "100x30" },
		light: { type: "boolean", default: false },
		scale: { type: "string", default: "2" },
		colors: { type: "string" },
		open: { type: "string" },
		keys: { type: "string", multiple: true },
		lua: { type: "string", multiple: true },
		wait: { type: "string", default: "0" },
		browser: { type: "string", default: "chrome" },
		touch: { type: "boolean", default: false },
	},
});

const [cols, rows] = values.size.split("x").map(Number);
const nvim = startNvim({
	...(values.cwd === undefined ? {} : { cwd: resolve(values.cwd) }),
	...(values.config === undefined ? {} : { config: values.config }),
});
const server = await serve(() => nvim.socket);
const browser = await launch(values.browser as BrowserName);
try {
	const page = await openPage(browser, server.url, {
		cols: cols ?? 100,
		rows: rows ?? 30,
		dark: !values.light,
		scale: Number(values.scale),
		touch: values.touch,
		mount: {
			touch: values.touch,
			...(values.colors === undefined ? {} : { colors: JSON.parse(readFileSync(values.colors, "utf8")) }),
		},
	});
	if (values.open !== undefined) {
		await lua(page, "vim.cmd.edit(vim.fn.fnameescape(...))", values.open);
		await quiet(page);
	}
	for (const token of tokens) {
		if (token.kind !== "option") continue;
		if (token.name === "keys") await press(page, token.value as string);
		if (token.name === "lua") {
			const answer = await lua(page, token.value as string);
			if (answer !== null) console.log(JSON.stringify(answer));
			await quiet(page);
		}
	}
	await sleep(Number(values.wait));
	await page.screenshot({ path: values.out });
	console.log((await rowsOf(page)).join("\n"));
	// At a prompt Neovim answers only once it is over.
	const messages = await Promise.race([
		lua(page, "return vim.api.nvim_exec2('messages', { output = true }).output"),
		sleep(500),
	]);
	if (messages) console.log(`--- messages\n${messages}`);
} finally {
	await browser.close();
	server.stop();
	nvim.stop();
}
process.exit(0);
