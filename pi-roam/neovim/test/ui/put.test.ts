// `p` and the browser's clipboard, in real browsers with a real Neovim and the plugin's configuration: what is put, and
// that nothing but a pressed put key reads the clipboard. The clipboard itself is a variable, see `openPage`.

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
	hasBrowser,
	type Loose,
	launch,
	lua,
	type Nvim,
	openPage,
	type PageOptions,
	press,
	quiet,
	serve,
	sleep,
	startNvim,
} from "./harness.ts";

for (const name of ["chrome", "webkit"] as const)
	describe(`p, ${name}`, { skip: hasBrowser(name) ? false : "not installed" }, () => {
		let browser: Loose;
		let nvim: Nvim;
		let server: Awaited<ReturnType<typeof serve>>;
		before(async () => {
			browser = await launch(name);
		});
		after(() => browser?.close());

		/** Runs `run` with a Neovim and a page of its own. */
		const on = async (options: PageOptions, run: (page: Loose) => Promise<void>) => {
			nvim = startNvim();
			server = await serve(() => nvim.socket);
			const page = await openPage(browser, server.url, { cols: 80, rows: 24, mount: { here: false }, ...options });
			try {
				await run(page);
			} finally {
				await page.context().close();
				server.stop();
				nvim.stop();
			}
		};
		const granted: PageOptions = { permission: "granted" };

		const lines = (page: Loose) => lua(page, "return vim.api.nvim_buf_get_lines(0, 0, -1, false)");
		const reads = (page: Loose): Promise<number> => page.evaluate(() => (window as Loose).clip.reads);
		/** An empty buffer with these lines, the cursor at its start, in normal mode. */
		const fresh = async (page: Loose, ...text: string[]) => {
			await press(page, "<Esc><Esc>");
			await lua(page, "vim.cmd('enew!') vim.api.nvim_buf_set_lines(0, 0, -1, false, ...)", text);
			await quiet(page);
		};
		/** Leaves the pane, copies `text` there, or nothing, and comes back. */
		const elsewhere = async (page: Loose, text?: string) => {
			await page.evaluate(async (text: string | undefined) => {
				(document.activeElement as HTMLElement).blur();
				if (text !== undefined) (window as Loose).clip.text = text;
				await new Promise((done) => setTimeout(done, 20));
				(window as Loose).test.ui.focus();
			}, text);
			await quiet(page);
		};
		/** Presses the keys as a hand does, one after another without waiting. */
		const type = async (page: Loose, ...keys: string[]) => {
			await page.evaluate(() => {
				(window as Loose).test.at = performance.now();
			});
			for (const key of keys) await page.keyboard.press(key);
			await quiet(page, 200);
		};

		test("p puts what was copied elsewhere; one press, one read", () =>
			on(granted, async (page) => {
				await fresh(page, "one", "two");
				await elsewhere(page, "copied\n");
				assert.equal(await reads(page), 0, "going into the pane reads nothing");
				await type(page, "p");
				assert.deepEqual(await lines(page), ["one", "copied", "two"], "whole lines, as they end with one");
				assert.equal(await reads(page), 1);
				await type(page, "u");
				assert.deepEqual(await lines(page), ["one", "two"], "one undo");
				await elsewhere(page, "X");
				await type(page, "P");
				assert.deepEqual(await lines(page), ["Xone", "two"]);
				await type(page, "j", "0", ".");
				assert.deepEqual(await lines(page), ["Xone", "Xtwo"], "the dot repeats it");
				assert.equal(await reads(page), 2, "without a read");
				// Copied without leaving the pane, by a program or another device.
				await page.evaluate(() => {
					(window as Loose).clip.text = "Y";
				});
				await type(page, "P");
				assert.deepEqual(await lines(page), ["Xone", "YXtwo"]);
			}));

		test("the very first key in a new Neovim may be a p", () =>
			on(granted, async (page) => {
				await page.evaluate(() => {
					(window as Loose).clip.text = "X";
				});
				await type(page, "p");
				assert.deepEqual(await lines(page), ["X"]);
				await type(page, '"', '"', "p");
				assert.equal(await reads(page), 1, "the unnamed register, asked for by name");
			}));

		test("counts, registers and the related puts", () =>
			on(granted, async (page) => {
				const forms: [string[], string[]][] = [
					[["3", "p"], ["aXXXb"]],
					[["1", "2", "P"], [`${"X".repeat(12)}ab`]],
					[["g", "p"], ["aXb"]],
					[["2", "g", "P"], ["XXab"]],
					[["]", "p"], ["aXb"]],
					[["z", "p"], ["aXb"]],
					[['"', "+", "p"], ["aXb"]],
					[['"', "*", "P"], ["Xab"]],
					[["2", '"', "+", "p"], ["aXXb"]],
					[['"', "+", "2", "p"], ["aXXb"]],
					[["v", "p"], ["Xb"]],
					[["v", "2", "P"], ["XXb"]],
				];
				for (const [i, [keys, want]] of forms.entries()) {
					await fresh(page, "ab");
					await press(page, '"_x"_x');
					await lua(page, "vim.api.nvim_buf_set_lines(0, 0, -1, false, { 'ab' })");
					await elsewhere(page, `X${i}`);
					const before = await reads(page);
					await type(page, ...keys);
					assert.deepEqual(
						await lines(page),
						want.map((line) => line.replaceAll("X", `X${i}`)),
						keys.join(""),
					);
					assert.equal(await reads(page), before + 1, `${keys.join("")} reads once`);
				}
			}));

		test("a p that is no put of the clipboard reads nothing", () =>
			on(granted, async (page) => {
				const cases: [string[], string, string[]][] = [
					[["i", "p", "3", "p", "g", "p"], "typed", ["p3pgpa(p)p"]],
					[["R", "p"], "typed over", ["p(p)p"]],
					[["f", "p"], "fp", ["a(p)p"]],
					[["t", "p"], "tp", ["a(p)p"]],
					[["2", "f", "p"], "2fp", ["a(p)p"]],
					[["r", "p"], "rp", ["p(p)p"]],
					[["r", "3"], "r3", ["3(p)p"]],
					[["q", "p", "q"], "qp", ["a(p)p"]],
					[["v", "i", "p", "Escape"], "ip", ["a(p)p"]],
					[["d", "i", "p"], "dip", [""]],
					[["Control+w", "p"], "to the last window", ["a(p)p"]],
					[["/", "p", "Escape"], "a search", ["a(p)p"]],
					[[":", "p", "p", "Escape"], "the command line", ["a(p)p"]],
					[["Space", "p"], "after the leader", ["a(p)p"]],
				];
				for (const [keys, what, want] of cases) {
					await fresh(page, "a(p)p");
					await elsewhere(page, "SECRET");
					await type(page, ...keys);
					if (what !== "after the leader") assert.deepEqual(await lines(page), want, what);
					assert.equal(await reads(page), 0, what);
				}
				await fresh(page, "ab");
				await press(page, '"ayl');
				await elsewhere(page);
				const before = await reads(page);
				await type(page, '"', "a", "p");
				assert.deepEqual(await lines(page), ["aab"], "a named register stays itself");
				await type(page, '"', "0", "p");
				assert.equal(await reads(page), before);
				await press(page, ":enew! | terminal cat<CR>i");
				await type(page, "p", "p");
				assert.equal(await reads(page), before, "in a terminal");
				assert.match((await lines(page)).join("\n"), /pp/);
			}));

		test("nothing but a pressed key reads", () =>
			on(granted, async (page) => {
				await fresh(page, "a");
				await elsewhere(page, "SECRET");
				await page.mouse.move(50, 50);
				await page.mouse.click(60, 60);
				await quiet(page);
				// Neovim, a plugin or an agent: every way it has to reach the page or its own registers.
				await lua(
					page,
					`vim.cmd("normal! p") vim.api.nvim_input("p") vim.fn.getreg("+") vim.cmd("put +")
					for _, name in ipairs({ "clipboard", "put", "puts", "copied", "read", "paste" }) do
						vim.rpcnotify(0, "pi", name, { text = "" })
					end
					require("pi.host").puts("p")`,
				);
				await quiet(page, 300);
				await page.evaluate(() => {
					(window as Loose).clip.text = "SECRET";
				});
				// The page's own code, and an event that a script made.
				await press(page, "p");
				await page.evaluate(() =>
					document
						.querySelector("textarea")
						?.dispatchEvent(new KeyboardEvent("keydown", { key: "p", code: "KeyP", bubbles: true })),
				);
				await quiet(page, 300);
				// A macro that puts, played by hand.
				await lua(page, "vim.fn.setreg('q', 'p')");
				await type(page, "@", "q");
				assert.equal(await reads(page), 0);
				assert.doesNotMatch((await lines(page)).join("\n"), /SECRET/);
				// A key held down is one press.
				await elsewhere(page);
				await page.keyboard.down("p");
				for (let i = 0; i < 5; i++) await page.keyboard.down("p");
				await page.keyboard.up("p");
				await quiet(page, 300);
				assert.equal(await reads(page), 1);
			}));

		test("another page on the same Neovim gets no text and reads nothing", () =>
			on(granted, async (page) => {
				const other = await openPage(browser, server.url, {
					cols: 80,
					rows: 24,
					mount: { here: false },
					...granted,
				});
				await other.evaluate(() => {
					(window as Loose).clip.text = "OTHER";
				});
				await fresh(page, "a");
				await elsewhere(page, "MINE");
				await type(page, "p");
				assert.deepEqual(await lines(page), ["aMINE"]);
				assert.equal(await reads(other), 0);
				await other.context().close();
			}));

		test("the newest wins: deleted, yanked or copied", () =>
			on(granted, async (page) => {
				await fresh(page, "one", "two", "three");
				await elsewhere(page, "old");
				await type(page, "d", "d", "p");
				assert.deepEqual(await lines(page), ["two", "one", "three"], "deleted after coming in");
				assert.equal(await reads(page), 0, "nothing can be newer: not even read");
				await type(page, "g", "g", "y", "y", "p");
				assert.deepEqual(await lines(page), ["two", "two", "one", "three"]);
				assert.equal(await page.evaluate(() => (window as Loose).clip.text), "two\n");
				await elsewhere(page);
				await type(page, "p");
				assert.deepEqual(await lines(page), ["two", "two", "two", "one", "three"], "the page's own copy, as lines");
				await type(page, "G", "d", "d");
				await elsewhere(page);
				await type(page, "p");
				assert.deepEqual((await lines(page)).at(-1), "three", "the clipboard is unchanged since: the delete wins");
				await elsewhere(page, "new");
				await type(page, "0", "P");
				assert.deepEqual((await lines(page)).at(-1), "newthree");
				// The same after the page was loaded anew.
				await type(page, "d", "d");
				await page.evaluate(() => {
					(window as Loose).test.ui.dispose();
					(window as Loose).mount({ here: false });
				});
				await page.waitForFunction(() =>
					(window as Loose).test.events.some((event: Loose) => event.kind === "ready"),
				);
				await page.evaluate(() => (window as Loose).test.ui.focus());
				await quiet(page, 300);
				await type(page, "p");
				assert.equal((await lines(page)).at(-1), "newthree");
			}));

		test("a block stays a block", () =>
			on(granted, async (page) => {
				await fresh(page, "ab", "cd");
				await type(page, "Control+v", "j", "y");
				await elsewhere(page);
				await type(page, "$", "p");
				assert.deepEqual(await lines(page), ["aba", "cdc"]);
				assert.equal(await reads(page), 1);
			}));

		test("keys typed right behind keep their order", () =>
			on(granted, async (page) => {
				await fresh(page, "a", "b", "c");
				await elsewhere(page, "X");
				await page.evaluate(() => {
					(window as Loose).clip.slow = 100;
				});
				await type(page, "p", "j", "p", "i", "p", "Escape", "j", "x");
				assert.deepEqual(await lines(page), ["aX", "bpX", ""]);
				await type(page, "u", "u", "u");
				await elsewhere(page, "Y");
				await type(page, "g", "g", "0", "p", "u");
				assert.deepEqual(await lines(page), ["aX", "b", "c"], "pu");
				await fresh(page, "");
				await elsewhere(page, "Z");
				await page.keyboard.press("p");
				await page.evaluate(() => {
					const data = new DataTransfer();
					data.setData("text/plain", "pasted");
					document
						.querySelector("textarea")
						?.dispatchEvent(
							new ClipboardEvent("paste", { clipboardData: data, cancelable: true, bubbles: true }),
						);
				});
				await type(page, "i", "!");
				assert.deepEqual(await lines(page), ["Zpaste!d"], "a paste right behind it");
			}));

		test("macros and mappings", () =>
			on(granted, async (page) => {
				await fresh(page, "a", "b");
				await elsewhere(page, "X");
				await type(page, "q", "a", "2", "p", "j", "q");
				assert.equal(await lua(page, "return vim.fn.getreg('a')"), "2pj", "recorded as typed");
				await type(page, "0", "@", "a");
				assert.deepEqual(await lines(page), ["aXX", "bXX"]);
				await lua(page, "vim.keymap.set('n', 'p', 'p`[') vim.keymap.set('n', 'P', '\"0P')");
				await fresh(page, "a");
				await elsewhere(page, "Y");
				const before = await reads(page);
				await type(page, "p");
				assert.deepEqual(await lines(page), ["aY"], "a mapping that begins with a put");
				await type(page, "P");
				assert.equal(await reads(page), before + 1, "one that puts something else");
				await lua(page, "vim.keymap.set('n', 'p', function() Hit = (Hit or 0) + 1 end)");
				await type(page, "p");
				assert.equal(await lua(page, "return Hit"), 1);
				assert.equal(await reads(page), before + 1);
			}));

		for (const permission of ["denied", "unknown"] as const)
			test(`${permission}: p as without it, at once`, () =>
				on({ permission }, async (page) => {
					await fresh(page, "a");
					await type(page, "y", "l");
					await elsewhere(page, "SECRET");
					await type(page, "p", "p", "2", "p");
					assert.deepEqual(await lines(page), ["aaaaa"]);
					assert.equal(await reads(page), 0, "nor is the person asked");
				}));

		test("a question left open is asked once and holds nothing up; allowed later, it counts", () =>
			on({ permission: "prompt" }, async (page) => {
				await fresh(page, "a");
				await type(page, "y", "l", "p");
				assert.equal(await reads(page), 0, "not while Neovim has the newest itself");
				await elsewhere(page, "new");
				const start = performance.now();
				await type(page, "p", "p");
				assert.ok(performance.now() - start < 1500);
				await type(page, "p");
				assert.deepEqual(await lines(page), ["aaaaa"]);
				assert.equal(await reads(page), 1);
			}));

		test("refused by a click: no second question", () =>
			on({ permission: "prompt" }, async (page) => {
				await fresh(page, "a");
				await elsewhere(page, "new");
				await page.evaluate(() => {
					const { clip } = window as Loose;
					Object.defineProperty(navigator.clipboard, "readText", {
						value: async () => {
							clip.reads++;
							throw new DOMException("dismissed", "NotAllowedError");
						},
					});
				});
				await type(page, "p");
				await type(page, "p");
				assert.equal(await reads(page), 1);
				await page.evaluate(() => {
					const { clip } = window as Loose;
					clip.status.state = "granted";
					Object.defineProperty(navigator.clipboard, "readText", { value: async () => clip.text });
				});
				await type(page, "p");
				assert.deepEqual(await lines(page), ["anew"], "allowed after all");
			}));

		test("a browser that doesn't answer: one short wait, then as without it", () =>
			on(granted, async (page) => {
				await fresh(page, "a");
				await type(page, "y", "l");
				await elsewhere(page, "late");
				await page.evaluate(() => {
					(window as Loose).clip.slow = -1;
				});
				await page.keyboard.press("p");
				await page.keyboard.press("j");
				await sleep(800);
				assert.deepEqual(await lines(page), ["aa"]);
				await type(page, "p");
				assert.deepEqual(await lines(page), ["aaa"]);
				assert.equal(await reads(page), 1, "none on top of one that is still open");
			}));

		test("nothing to put, an http page, one device, a phone", async () => {
			await on(granted, async (page) => {
				await fresh(page, "a");
				await type(page, "y", "l");
				await elsewhere(page, "");
				await type(page, "p");
				assert.deepEqual(await lines(page), ["aa"], "a picture or nothing in the clipboard");
			});
			for (const mount of [{ here: true }, { here: false, touch: true }])
				await on({ ...granted, mount }, async (page) => {
					await fresh(page, "a");
					await elsewhere(page, "SECRET");
					await type(page, "p");
					assert.equal(await reads(page), 0);
				});
			await on({ ...granted, bare: true }, async (page) => {
				await page.evaluate(() => {
					Object.defineProperty(navigator, "clipboard", { value: undefined });
					(window as Loose).mount({ here: false });
				});
				await page.waitForFunction(() =>
					(window as Loose).test.events.some((event: Loose) => event.kind === "ready"),
				);
				await page.evaluate(() => (window as Loose).test.ui.focus());
				await quiet(page, 300);
				await fresh(page, "a");
				await type(page, "x", "p", "p");
				assert.deepEqual(await lines(page), ["aa"], "no navigator.clipboard at all");
			});
		});
	});
