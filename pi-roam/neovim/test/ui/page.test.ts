// The UI in real browsers with a real Neovim: what is on the page is what Neovim says it shows, keys and mouse arrive,
// and nothing is left behind. Browsers that aren't here are skipped.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import {
	hasBrowser,
	type Loose,
	launch,
	lua,
	type Nvim,
	openPage,
	press,
	quiet,
	rowsOf,
	serve,
	sleep,
	startNvim,
} from "./harness.ts";

/** Neovim's own idea of its screen. */
const SCREEN = `vim.cmd.redraw()
local rows = {}
for row = 1, vim.o.lines do
	local cells = {}
	for col = 1, vim.o.columns do cells[col] = vim.fn.screenstring(row, col) end
	rows[row] = table.concat(cells)
end
return rows`;

const mac = process.platform === "darwin";

for (const name of ["chrome", "webkit"] as const)
	describe(name, { skip: hasBrowser(name) ? false : "not installed" }, () => {
		const folder = mkdtempSync(join(tmpdir(), "nvc-"));
		let nvim: Nvim;
		let server: Awaited<ReturnType<typeof serve>>;
		let browser: Loose;
		let page: Loose;
		before(async () => {
			// A configuration that maps nothing: keys are seen as they come.
			writeFileSync(
				join(folder, "init.lua"),
				"vim.o.termguicolors = true vim.o.swapfile = false vim.o.showcmd = false vim.o.more = false\n",
			);
			nvim = startNvim({ config: folder });
			server = await serve(() => nvim.socket);
			browser = await launch(name);
			page = await openPage(browser, server.url, { cols: 80, rows: 24 });
		});
		after(async () => {
			await browser?.close();
			server?.stop();
			nvim?.stop();
			rmSync(folder, { recursive: true, force: true });
		});

		const same = async (what: string) => {
			await quiet(page);
			const want = await lua(page, SCREEN);
			await quiet(page);
			assert.deepEqual(await rowsOf(page), want, what);
		};

		test("shows exactly Neovim's rows", async () => {
			const lines = [
				"漢字 and 한글 beside a",
				"emoji 🙂 👩‍💻 ❤️ x",
				"combining a\u030a e\u0301 x",
				"\ttab\tstops",
				"x".repeat(200),
				"\u{10f100} icon",
				"│ line ─┼─",
				...Array.from({ length: 200 }, (_, i) => `row ${i} ${"ab ".repeat(i % 20)}`),
			];
			await lua(
				page,
				"vim.api.nvim_buf_set_lines(0, 0, -1, false, ...) vim.bo.modified = false vim.wo.number = true",
				lines,
			);
			await same("a buffer");
			for (const keys of [
				"5<C-e>",
				"3<C-y>",
				"<C-f>",
				"<C-b>",
				":vsplit<CR>",
				":split<CR>",
				"<C-d>",
				"<C-w>j<C-u>",
				"<C-w>l",
				"20j",
				"zt",
				"zb",
				"gg",
				"dd",
				"3p",
				"u",
				":set nowrap<CR>",
				"G",
				"10k",
				"<C-e><C-e>",
				"V3j",
				"<Esc>",
				":echo 'a' | echo 'b'<CR><CR>",
				":set list<CR>",
				"gg",
				"20zl",
				"20zh",
			]) {
				await press(page, keys, 40);
				await same(keys);
			}
			await lua(
				page,
				`local buffer = vim.api.nvim_create_buf(false, true)
				vim.api.nvim_buf_set_lines(buffer, 0, -1, false, { "in a float 漢", "🙂 two" })
				Float = vim.api.nvim_open_win(buffer, false, { relative = "editor", row = 3, col = 5, width = 30, height = 5, border = "rounded", title = " T " })`,
			);
			await same("a float");
			await press(page, "<C-e>", 40);
			await same("scrolling under a float");
			await lua(page, "vim.api.nvim_win_close(Float, true) vim.cmd('only')");
			await same("the float gone");
			const size = page.viewportSize();
			for (const [width, height] of [
				[500, 300],
				[900, 700],
				[size.width, size.height],
			] as const) {
				await page.setViewportSize({ width, height });
				await sleep(150);
				await same(`${width} by ${height}`);
			}
		});

		test("every key arrives as Neovim names it", async () => {
			await lua(
				page,
				`vim.cmd.enew()
				Got = {}
				vim.on_key(function(_, key) if key and key ~= "" and Listen then Got[#Got + 1] = vim.fn.keytrans(key) return "" end end)
				Listen = true`,
			);
			const table: [string, string][] = [
				["a", "a"],
				["Shift+A", "A"],
				["Shift+<", "<lt>"],
				["Space", "<Space>"],
				["\\", "<Bslash>"],
				["|", "<Bar>"],
				["Enter", "<CR>"],
				["Shift+Enter", "<S-CR>"],
				["Control+Enter", "<C-CR>"],
				["Tab", "<Tab>"],
				["Shift+Tab", "<S-Tab>"],
				["Escape", "<Esc>"],
				["Backspace", "<BS>"],
				["Delete", "<Del>"],
				["Control+w", "<C-W>"],
				["Control+Shift+w", "<C-S-W>"],
				["Control+Space", "<C-Space>"],
				["Control+1", "<C-1>"],
				["Control+/", "<C-/>"],
				["Control+=", "<C-=>"],
				["Control+ArrowLeft", "<C-Left>"],
				["Shift+ArrowDown", "<S-Down>"],
				["Home", "<Home>"],
				["End", "<End>"],
				["PageUp", "<PageUp>"],
				["PageDown", "<PageDown>"],
				["F1", "<F1>"],
				["F5", "<F5>"],
				["F12", "<F12>"],
				["Shift+F2", "<S-F2>"],
				["Alt+ArrowUp", "<Esc><Up>"],
				...(mac
					? ([
							["Meta+s", "<D-s>"],
							["Meta+Shift+z", "<D-Z>"],
						] as [string, string][])
					: ([["Alt+x", "<M-x>"]] as [string, string][])),
			];
			const wrong: string[] = [];
			for (const [press, want] of table) {
				await page.keyboard.press(press);
				await sleep(8);
				const got = (await lua(page, "local got = table.concat(Got) Got = {} return got")) as string;
				if (got.toLowerCase() !== want.toLowerCase() || (/^.$/.test(want) && got !== want))
					wrong.push(`${press}: ${got}, not ${want}`);
			}
			assert.deepEqual(wrong, []);
			await page.keyboard.press(mac ? "Meta+1" : "Control+Shift+v");
			await sleep(20);
			assert.equal(await lua(page, "Listen = false return table.concat(Got)"), "", "the page keeps its own keys");
			// Neovim itself takes these for one key, unless they are mapped apart.
			const twins = [
				["Tab", "<Tab>"],
				["Control+i", "<C-i>"],
				["Enter", "<CR>"],
				["Control+m", "<C-m>"],
				["Escape", "<Esc>"],
				["Control+[", "<C-[>"],
				...(mac ? [["Meta+Shift+z", "<D-S-z>"]] : []),
			];
			await lua(
				page,
				"Hit = {} for _, each in ipairs(...) do vim.keymap.set('n', each[2], function() Hit[#Hit + 1] = each[1] end) end",
				twins,
			);
			for (const [press] of twins) await page.keyboard.press(press);
			await quiet(page);
			assert.deepEqual(
				await lua(page, "for _, each in ipairs(...) do vim.keymap.del('n', each[2]) end return Hit", twins),
				twins.map(([press]) => press),
			);
			await press(page, "i");
			await page.keyboard.insertText("é 🙂 <x>");
			await page.keyboard.down("j");
			for (let i = 0; i < 4; i++) await page.keyboard.down("j");
			await page.keyboard.up("j");
			await quiet(page);
			assert.equal(
				await lua(page, "return vim.api.nvim_get_current_line()"),
				"é 🙂 <x>jjjjj",
				"text without keys, and a held key",
			);
		});

		test("dead keys and input methods bring their text, at the cursor", async () => {
			await press(page, "<Esc>:enew!<CR>ix");
			const compose = (type: string, data: string, caret = data.length) =>
				page.evaluate(
					([type, data, caret]: [string, string, number]) => {
						const field = document.querySelector("textarea") as HTMLTextAreaElement;
						field.dispatchEvent(new CompositionEvent(type, { data }));
						if (type !== "compositionupdate") return;
						field.value = data;
						field.setSelectionRange(caret, caret);
						field.dispatchEvent(new InputEvent("input", { data, isComposing: true }));
					},
					[type, data, caret],
				);
			// Where the composed text begins and its cursor stands, in cells from the edge of the text; Neovim's is hidden.
			const shown = (text: string) =>
				page.evaluate((text: string) => {
					const bar = document.querySelector("[data-neovim-composing]") as HTMLElement;
					const box = bar.parentElement as HTMLElement;
					const cursor = document.querySelector("[data-neovim-cursor]") as HTMLElement;
					const range = document.createRange();
					range.selectNodeContents(box.firstChild as Node);
					const letters = range.getBoundingClientRect();
					const at = bar.getBoundingClientRect().left;
					return {
						text: box.textContent === text,
						hidden: cursor.style.display === "none",
						part: Math.round(((at - letters.left) / letters.width) * 100) / 100,
						inside: at + 2 <= document.documentElement.clientWidth,
						left: letters.left,
					};
				}, text);
			const start = await page.evaluate(
				() => document.querySelector("[data-neovim-cursor]")?.getBoundingClientRect().left ?? -1,
			);
			await compose("compositionstart", "");
			await compose("compositionupdate", "かな");
			assert.equal(await lua(page, "return vim.api.nvim_get_current_line()"), "x");
			const end = await shown("かな");
			assert.ok(Math.abs(end.left - start) < 1, "the text so far stands where the cursor was");
			assert.ok(end.text && end.hidden);
			assert.ok(Math.abs(end.part - 1) < 0.05, "its cursor after it");
			await compose("compositionupdate", "かな", 1);
			assert.ok(Math.abs((await shown("かな")).part - 0.5) < 0.05, "or where the input method puts it");
			await page.evaluate(() => (document.querySelector("textarea") as HTMLTextAreaElement).setSelectionRange(0, 0));
			await sleep(50);
			assert.equal((await shown("かな")).part, 0, "also when only the cursor moves");
			await compose("compositionupdate", "漢");
			await compose("compositionend", "漢");
			await quiet(page);
			assert.equal(await lua(page, "return vim.api.nvim_get_current_line()"), "x漢");
			const after = await page.evaluate(() => ({
				bar: document.querySelector("[data-neovim-composing]") !== null,
				cursor: (document.querySelector("[data-neovim-cursor]") as HTMLElement).style.display,
			}));
			assert.deepEqual([after.bar, after.cursor === "none"], [false, false], "Neovim's cursor is back");
			// At the right edge the cursor stays in sight.
			await press(page, "<Esc>:enew!<CR>:put =repeat('m', &columns - 8)<CR>A");
			await compose("compositionstart", "");
			await compose("compositionupdate", "かなかなかなかな");
			const edge = await shown("かなかなかなかな");
			assert.ok(edge.inside, JSON.stringify(edge));
			await compose("compositionend", "");
			await quiet(page);
		});

		test("pastes whole, in order with the keys after it", async () => {
			const text = Array.from({ length: 9000 }, (_, i) => `line ${i} 🙂`).join("\n");
			await press(page, "<Esc>:enew!<CR>i");
			await page.evaluate((text: string) => {
				const data = new DataTransfer();
				data.setData("text/plain", text);
				document
					.querySelector("textarea")
					?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, cancelable: true, bubbles: true }));
				(window as Loose).test.ui.input("END<Esc>");
			}, text);
			await quiet(page, 300);
			const got = (await lua(page, "return vim.api.nvim_buf_get_lines(0, 0, -1, false)")) as string[];
			assert.equal(got.length, 9000);
			assert.ok(got.join("\n") === `${text}END`);
			await press(page, "u");
			assert.equal(await lua(page, "return vim.fn.line('$')"), 1, "one undo takes it all back");
		});

		test("mouse: click, drag, double click, wheel", async () => {
			await lua(
				page,
				"vim.cmd('enew!') vim.o.mouse = 'a' vim.wo.wrap = false vim.wo.number = false vim.api.nvim_buf_set_lines(0, 0, -1, false, ...)",
				Array.from({ length: 300 }, (_, i) => `word${i} other ${"z".repeat(200)}`),
			);
			await quiet(page);
			await press(page, "gg0");
			const { cell, row, left, top } = await page.evaluate(() => {
				const cursor = document.querySelector("[data-neovim-cursor]")?.getBoundingClientRect() as DOMRect;
				const { font } = getComputedStyle(document.querySelector("[data-neovim]") as HTMLElement);
				const probe = document.createElement("span");
				probe.style.cssText = `position:absolute;white-space:pre;font:${font}`;
				probe.textContent = "0".repeat(100);
				document.body.append(probe);
				const cell = probe.getBoundingClientRect().width / 100;
				probe.remove();
				return { cell, row: cursor.height, left: cursor.left, top: cursor.top };
			});
			const at = (line: number, col: number) => [left + (col + 0.5) * cell, top + (line + 0.5) * row] as const;
			const where = () =>
				lua(
					page,
					"return { vim.fn.line('.'), vim.fn.col('.'), vim.fn.mode(), vim.fn.line('w0'), vim.fn.winsaveview().leftcol }",
				);
			await page.mouse.click(...at(4, 3));
			await quiet(page);
			assert.deepEqual(await where(), [5, 4, "n", 1, 0]);
			await page.mouse.move(...at(1, 2));
			await page.mouse.down();
			await page.mouse.move(...at(3, 6), { steps: 5 });
			await page.mouse.up();
			await quiet(page);
			assert.deepEqual(await where(), [4, 7, "v", 1, 0]);
			await press(page, "<Esc>");
			await sleep(600);
			await page.mouse.dblclick(...at(2, 1));
			await quiet(page);
			assert.deepEqual((await where()).slice(0, 3), [3, 5, "v"]);
			await press(page, "<Esc>");
			// Chrome that plays a sharper screen reports half of what is asked for: what the page was told counts.
			await page.evaluate(() => {
				Object.assign(window, { wheel: [0, 0] });
				addEventListener(
					"wheel",
					(event) => {
						(window as Loose).wheel[0] += event.deltaX;
						(window as Loose).wheel[1] += event.deltaY;
					},
					true,
				);
			});
			const turned = () => page.evaluate(() => (window as Loose).wheel.splice(0, 2, 0, 0));
			for (let i = 0; i < 12; i++) await page.mouse.wheel(0, row / 2);
			await sleep(150);
			const down = Math.floor((((await turned()) as number[])[1] as number) / row / 3 + 0.01) * 3;
			assert.ok(down >= 3);
			assert.equal((await where())[3], 1 + down, "down the page is down the file, as far as the pixels say");
			for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -row / 2);
			await sleep(150);
			await turned();
			await page.mouse.wheel(cell * 24, 0);
			await sleep(150);
			const along = Math.floor((((await turned()) as number[])[0] as number) / cell / 6 + 0.01) * 6;
			assert.deepEqual((await where()).slice(3), [1, along]);
			assert.equal(await page.evaluate(() => String(getSelection())), "");
			await press(page, "0");
		});

		test("the clipboard: written, or handed back when refused", async () => {
			const yank = async (text: string) => {
				await lua(
					page,
					"vim.rpcnotify(0, 'pi', 'clipboard', { text = ... }) vim.rpcnotify(0, 'pi', 'chat', { text = 'c' })",
					text,
				);
				await quiet(page);
				return page.evaluate(() => (window as Loose).clip.text);
			};
			assert.equal(await yank("one"), "one");
			await page.evaluate(() => Object.assign((window as Loose).clip, { refuse: true }));
			assert.equal(await yank("two"), "two", "the older way");
			await page.evaluate(() => Object.assign((window as Loose).clip, { old: false }));
			await yank("three");
			const events = await page.evaluate(() => (window as Loose).test.events.map(({ at, ...rest }: Loose) => rest));
			assert.deepEqual(events.at(-1), { kind: "copy-blocked", text: "three" });
			assert.deepEqual(
				events.find((each: Loose) => each.kind === "host"),
				{ kind: "host", name: "chat", payload: { text: "c" } },
			);
			assert.equal(readFileSync(nvim.clipboard, "utf8"), "");
		});

		test("the clipboard reaches Neovim only by a paste", async () => {
			const own = startNvim(); // with the plugin's configuration, which keeps what was pasted for p
			const pages = await serve(() => own.socket);
			try {
				for (const here of [false, true]) {
					const page = await openPage(browser, pages.url, { cols: 80, rows: 24, mount: { here } });
					const lines = () => lua(page, "return vim.api.nvim_buf_get_lines(0, 0, -1, false)");
					const told = () =>
						page.evaluate(() => {
							const sent = (window as Loose).test.sent.map((bytes: Uint8Array) =>
								new TextDecoder().decode(bytes),
							);
							return {
								reads: (window as Loose).reads,
								handed: sent.filter((each: string) => each.includes("clipboard")).length,
								outside: sent.some((each: string) => each.includes("copied outside")),
							};
						});
					const paste = (text: string) =>
						page.evaluate((text: string) => {
							const data = new DataTransfer();
							data.setData("text/plain", text);
							document
								.querySelector("textarea")
								?.dispatchEvent(
									new ClipboardEvent("paste", { clipboardData: data, cancelable: true, bubbles: true }),
								);
						}, text);
					await press(page, ":enew!<CR>");
					// The browser allows reading, and the pane loses the focus and gets it back.
					await page.evaluate(async () => {
						const { clip, test } = window as Loose;
						Object.assign(window, { reads: 0 });
						clip.text = "copied outside";
						Object.defineProperty(navigator.permissions, "query", { value: async () => ({ state: "granted" }) });
						Object.defineProperty(navigator.clipboard, "readText", {
							value: async () => {
								(window as Loose).reads++;
								return clip.text;
							},
						});
						(document.activeElement as HTMLElement).blur();
						await new Promise((done) => setTimeout(done, 50));
						test.sent.length = 0;
						test.ui.focus();
					});
					await quiet(page, 300);
					assert.equal(await page.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
					assert.deepEqual(await told(), { reads: 0, handed: 0, outside: false }, `focus, here: ${here}`);

					await press(page, "i");
					await paste("pasted");
					await quiet(page, 300);
					await press(page, "<Esc>");
					assert.deepEqual(await lines(), ["pasted"]);
					// On one machine Neovim asks the clipboard itself.
					assert.deepEqual(await told(), { reads: 0, handed: here ? 0 : 1, outside: false });
					if (!here) {
						await press(page, "p");
						assert.deepEqual(await lines(), ["pastedpasted"], "p gives what was pasted");
						await press(page, ":call setline(1, 'yanked')<CR>yy");
						assert.equal(await page.evaluate(() => (window as Loose).clip.text), "yanked\n", "copied out");
						await press(page, "p");
						assert.deepEqual(await lines(), ["yanked", "yanked"], "p gives what was yanked");
						// In the command line and in a terminal
						await press(page, ":");
						await paste("let g:x = 1");
						await quiet(page);
						assert.equal(await lua(page, "return vim.fn.getcmdline()"), "let g:x = 1");
						await press(page, "<Esc>:enew! | terminal cat<CR>i");
						await paste("to the terminal");
						await quiet(page, 300);
						assert.match(((await lines()) as string[]).join("\n"), /to the terminal/);
						await press(page, "<C-\\><C-n>:bdelete!<CR>");
					}
					await page.context().close();
				}
			} finally {
				pages.stop();
				own.stop();
			}
		});

		test("hidden it takes no part; a lost connection shows no gap; nothing stays", async () => {
			const uis = () => lua(page, "return #vim.api.nvim_list_uis()");
			assert.equal(await uis(), 1);
			await page.evaluate(() => (window as Loose).test.ui.setShown(false));
			assert.equal(await uis(), 0);
			const before = await rowsOf(page);
			assert.ok(before.length > 10, "the last picture stays");
			await page.evaluate(() => (window as Loose).test.ui.setShown(true));
			await quiet(page);
			assert.equal(await uis(), 1);
			await page.evaluate(() => {
				const pane = document.querySelector("#pane") as HTMLElement;
				Object.assign(window, { gaps: 0, watching: true });
				const look = () => {
					if (!pane.textContent?.includes("word1")) (window as Loose).gaps++;
					if ((window as Loose).watching) requestAnimationFrame(look);
				};
				(window as Loose).test.ui.setShown(true);
				requestAnimationFrame(look);
			});
			server.drop();
			await page.waitForFunction(() => (window as Loose).test.events.some((each: Loose) => each.kind === "closed"));
			await page.evaluate(async () => {
				(window as Loose).test.ui.dispose({ keepPicture: true });
				await new Promise((done) => setTimeout(done, 100));
				(window as Loose).mount();
			});
			await page.waitForFunction(() => (window as Loose).test.events.some((each: Loose) => each.kind === "ready"));
			await quiet(page);
			assert.deepEqual(
				await page.evaluate(() => [
					(window as Loose).gaps,
					document.querySelectorAll("#pane > *").length,
					document.querySelectorAll("[data-neovim-kept]").length,
				]),
				[0, 1, 0],
			);
			await page.evaluate(() => {
				(window as Loose).watching = false;
				(window as Loose).test.ui.dispose();
			});
			assert.equal(await page.evaluate(() => document.querySelector("#pane")?.childNodes.length), 0);
			assert.equal(nvim.process.exitCode, null, "Neovim goes on");
			// A page opened while Neovim stands at a prompt.
			await page.evaluate(() => (window as Loose).mount());
			await page.waitForFunction(() => (window as Loose).test.events.some((each: Loose) => each.kind === "ready"));
			await press(page, ":echo 'a' | echo 'b'<CR>");
			await page.evaluate(() => (window as Loose).test.ui.dispose());
			await page.evaluate(() => (window as Loose).mount());
			await page.waitForFunction(() => (window as Loose).test.events.some((each: Loose) => each.kind === "ready"));
			await page.evaluate(() => (window as Loose).test.ui.input(":qa!<CR>"));
			await page.waitForFunction(() =>
				(window as Loose).test.events.some((each: Loose) => each.kind === "closed" && each.code === 4001),
			);
		});

		test("a phone: a tap places the cursor, the keyboard's own events type", async () => {
			const phoneVim = startNvim({ config: folder });
			const phoneServer = await serve(() => phoneVim.socket);
			const phone = await openPage(browser, phoneServer.url, {
				size: { width: 390, height: 484 },
				scale: 3,
				touch: true,
				mount: { touch: true },
			});
			await lua(
				phone,
				"vim.o.mouse = 'a' vim.api.nvim_buf_set_lines(0, 0, -1, false, ...)",
				Array.from({ length: 200 }, (_, i) => `word${i}`),
			);
			await quiet(phone);
			await phone.evaluate(() => (document.activeElement as HTMLElement).blur());
			await phone.touchscreen.tap(30, 2 + 20 * 4 + 10);
			await quiet(phone);
			assert.equal(await lua(phone, "return vim.fn.line('.')"), 5);
			assert.equal(await phone.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
			await press(phone, "S");
			const write = (value: string) =>
				phone.evaluate((value: string) => {
					const field = document.querySelector("textarea") as HTMLTextAreaElement;
					field.value = value;
					field.dispatchEvent(new InputEvent("input", { bubbles: true }));
				}, value);
			for (const value of [" t", " te", " teh", " the ", " the <", " the "]) await write(value);
			await quiet(phone);
			assert.equal(await lua(phone, "return vim.api.nvim_get_current_line()"), "the ");
			await write(" the");
			await press(phone, "<Left>");
			await write("");
			await quiet(phone);
			assert.equal(
				await lua(phone, "return vim.api.nvim_get_current_line()"),
				"te",
				"a Backspace past what the field holds",
			);
			await phone.evaluate(() => (window as Loose).test.ui.holdCtrl(true));
			await write(" u");
			await quiet(phone);
			assert.equal(await lua(phone, "return vim.api.nvim_get_current_line()"), "e", "the held Ctrl");
			assert.deepEqual(
				await phone.evaluate(() =>
					(window as Loose).test.events
						.filter((each: Loose) => each.kind === "ctrl")
						.map((each: Loose) => each.held),
				),
				[true, false],
			);
			await phone.context().close();
			phoneServer.stop();
			phoneVim.stop();
		});
	});
