// Draws every icon on one sheet, in the dark and the light, as the pane does: `node test/ui/sheet.ts sheet.png [scale]`.

import { ICON_COUNT, iconText } from "../../ui/icons.ts";
import { launch, lua, openPage, quiet, serve, startNvim } from "./harness.ts";

const NAMES =
	"folder parent file text markdown code typescript javascript react html css json lua python rust go shell settings lock git image media archive data link search recent symbol key buffer c".split(
		" ",
	);
const [out = "sheet.png", scale = "2"] = process.argv.slice(2);
const nvim = startNvim();
const server = await serve(() => nvim.socket);
const browser = await launch("chrome");
for (const dark of [true, false]) {
	const page = await openPage(browser, server.url, {
		cols: 56,
		rows: Math.ceil(ICON_COUNT / 3) + 1,
		scale: Number(scale),
		dark,
	});
	const lines: string[] = [];
	for (let i = 0; i < ICON_COUNT; i++) {
		const row = Math.floor(i / 3);
		lines[row] = `${lines[row] ?? ""}${iconText(i)} ${(NAMES[i] ?? `${i}`).padEnd(14)}`;
	}
	await lua(
		page,
		"vim.cmd.enew() vim.wo.number = false vim.o.laststatus = 0 vim.wo.cursorline = false vim.api.nvim_buf_set_lines(0, 0, -1, false, ...) vim.bo.modified = false",
		lines,
	);
	await quiet(page);
	await page.screenshot({ path: out.replace(/(\.\w+)$/, `-${dark ? "dark" : "light"}$1`) });
}
await browser.close();
nvim.stop();
process.exit(0);
