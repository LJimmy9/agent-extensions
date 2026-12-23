// How long drawing takes: `node test/ui/speed.ts [chrome|webkit]`. A full screen of 200 by 60 coloured cells, "j" held
// through a long file, and the time from opening the page's socket to the first picture.

import { readFileSync } from "node:fs";
import {
	type BrowserName,
	type Loose,
	launch,
	lua,
	openPage,
	press,
	quiet,
	serve,
	sleep,
	startNvim,
} from "./harness.ts";

const name = (process.argv[2] ?? "chrome") as BrowserName;
const nvim = startNvim();
const server = await serve(() => nvim.socket);
const browser = await launch(name);
const round = (value: number) => Math.round(value * 10) / 10;
const spread = (values: number[]) => {
	const sorted = values.toSorted((a, b) => a - b);
	const at = (part: number) => round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? 0);
	return `median ${at(0.5)} ms, 95% ${at(0.95)} ms, longest ${at(1)} ms (${sorted.length})`;
};
const ready = (page: Loose) =>
	page.waitForFunction(() => (window as Loose).test?.events.some((each: Loose) => each.kind === "ready"));
const first = (page: Loose) =>
	page.evaluate(
		() => (window as Loose).test.events.find((each: Loose) => each.kind === "ready").at - (window as Loose).began,
	);

// Neovim started by the page's coming, as the server does it.
const cold = startNvim();
const coldServer = await serve(() => cold.socket);
const coldPage = await openPage(browser, coldServer.url, { cols: 200, rows: 60, bare: true });
const remount = async (page: Loose) => {
	await page.evaluate(() => {
		(window as Loose).test?.ui.dispose();
		Object.assign(window, { began: performance.now() });
		(window as Loose).mount();
	});
	await ready(page);
	return first(page) as Promise<number>;
};
await remount(coldPage);
const warm: number[] = [];
for (let i = 0; i < 10; i++) {
	await sleep(50);
	warm.push(await remount(coldPage));
}
console.log(`${name}: first picture, Neovim running: ${spread(warm)}`);
const starts: number[] = [];
let target = cold;
const freshServer = await serve(() => target.socket);
const freshPage = await openPage(browser, freshServer.url, { cols: 200, rows: 60, bare: true });
for (let i = 0; i < 6; i++) {
	target = startNvim();
	starts.push(await remount(freshPage));
	target.stop();
}
console.log(`${name}: first picture, Neovim started at the same moment: ${spread(starts)}`);
await coldPage.context().close();
await freshPage.context().close();

const page = await openPage(browser, server.url, { cols: 200, rows: 60 });
const source = readFileSync(new URL("../../ui/draw.ts", import.meta.url), "utf8").split("\n");
await lua(
	page,
	"vim.cmd.enew() vim.api.nvim_buf_set_lines(0, 0, -1, false, ...) vim.bo.filetype = 'typescript' vim.bo.modified = false",
	Array.from({ length: 20 }, () => source).flat(),
);
await quiet(page, 300);
/** What a frame's own work takes: from the first of its callbacks until the layout is done. */
await page.evaluate(() => {
	const work: number[] = [];
	const frames: number[] = [];
	Object.assign(window, { work, frames });
	const real = requestAnimationFrame;
	window.requestAnimationFrame = (run) =>
		real((now) => {
			const start = performance.now();
			run(now);
			document.body.getBoundingClientRect();
			work.push(performance.now() - start);
		});
	let last = 0;
	const tick = (now: number) => {
		if (last !== 0) frames.push(now - last);
		last = now;
		real(tick);
	};
	real(tick);
});
const measured = async (what: string) => {
	const { work, frames } = await page.evaluate(() => ({
		work: (window as Loose).work.splice(0),
		frames: (window as Loose).frames.splice(0),
	}));
	console.log(`${name}: ${what}: work a frame ${spread(work)}; between frames ${spread(frames)}`);
};
await page.evaluate(() => {
	(window as Loose).work.length = 0;
	(window as Loose).frames.length = 0;
});
for (let i = 0; i < 40; i++) {
	await page.evaluate(() => (window as Loose).test.ui.input("<C-l>"));
	await page.evaluate((page: number) => (window as Loose).test.ui.input(page % 8 < 4 ? "<C-d>" : "<C-u>"), i);
	await sleep(40);
}
await measured("full redraws");
await press(page, "gg");
await page.evaluate(() => {
	(window as Loose).work.length = 0;
	(window as Loose).frames.length = 0;
});
await page.evaluate(async () => {
	for (let i = 0; i < 300; i++) {
		(window as Loose).test.ui.input("j");
		await new Promise((done) => setTimeout(done, 8));
	}
});
await measured("j held");
const line = await lua(page, "return vim.fn.line('.')");
if (line < 200) throw new Error(`j went to line ${line} only`);
await browser.close();
process.exit(0);
