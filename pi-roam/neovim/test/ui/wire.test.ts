// The parts that need no browser: MessagePack, its RPC, the grid, keys and the lines' geometry.

import assert from "node:assert/strict";
import { get } from "node:http";
import { test } from "node:test";
import { Frames } from "../../ui/frames.ts";
import { Grid, Row } from "../../ui/grid.ts";
import { ICON_COUNT, iconOf, iconText } from "../../ui/icons.ts";
import { keyOf, type Pressed, typed, withCtrl } from "../../ui/keys.ts";
import { isDrawn, shapeOf } from "../../ui/lines.ts";
import { Decoder, Ext, encode } from "../../ui/msgpack.ts";
import { Rpc } from "../../ui/rpc.ts";
import { serve } from "./harness.ts";

const bytes = (...values: number[]) => new Uint8Array(values);
const once = (data: Uint8Array) => new Decoder().push(data);

const VALUES: unknown[] = [
	0,
	127,
	128,
	255,
	256,
	65535,
	65536,
	4294967295,
	4294967296,
	Number.MAX_SAFE_INTEGER,
	-1,
	-32,
	-33,
	-128,
	-129,
	-32769,
	-2147483648,
	-2147483649,
	Number.MIN_SAFE_INTEGER,
	2n ** 64n - 1n,
	-(2n ** 63n),
	0.5,
	-1.25e300,
	Number.POSITIVE_INFINITY,
	null,
	true,
	false,
	"",
	"a",
	"é",
	"漢字🙂",
	"x".repeat(31),
	"x".repeat(32),
	"x".repeat(255),
	"x".repeat(256),
	"y".repeat(70000),
	[],
	[1, [2, [3, []]]],
	Array.from({ length: 20 }, (_, i) => i),
	new Array(70000).fill(7),
	{},
	{ a: 1, b: { c: [null, "d"] } },
	Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}`, i])),
	new Uint8Array(0),
	new Uint8Array(300).fill(9),
	new Ext(1, bytes(5)),
	new Ext(-3, bytes(1, 2, 3)),
];

test("what is encoded comes back, cut anywhere", () => {
	const parts = VALUES.map(encode);
	const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		all.set(part, at);
		at += part.length;
	}
	assert.deepEqual(once(all), VALUES);
	const slow = new Decoder();
	const small = VALUES.filter((_, i) => (parts[i] as Uint8Array).length < 1000);
	const got: unknown[] = [];
	for (const value of small) for (const byte of encode(value)) got.push(...slow.push(bytes(byte)));
	assert.deepEqual(got, small);
	for (let round = 0; round < 40; round++) {
		const decoder = new Decoder();
		const out: unknown[] = [];
		for (let from = 0; from < all.length; ) {
			const size = 1 + Math.floor(Math.random() ** 4 * 40000);
			out.push(...decoder.push(all.slice(from, from + size)));
			from += size;
		}
		assert.deepEqual(out, VALUES);
	}
});

test("every form a stream may use is read", () => {
	assert.deepEqual(once(bytes(0xcc, 1, 0xcd, 0, 1, 0xce, 0, 0, 0, 1, 0xd0, 255, 0xd1, 255, 255)), [1, 1, 1, -1, -1]);
	assert.deepEqual(once(bytes(0xcf, 0, 0, 0, 0, 0, 0, 0, 5, 0xca, 0x3f, 0x80, 0, 0)), [5, 1]);
	assert.deepEqual(once(bytes(0xd4, 0, 7, 0xd5, 1, 7, 8)), [new Ext(0, bytes(7)), new Ext(1, bytes(7, 8))]);
	assert.deepEqual(once(bytes(0xa2, 0xff, 0x61, 0xa1, 0x80)), ["\ufffda", "\ufffd"]);
	assert.deepEqual(once(bytes(0xa3, 0xef, 0xbb, 0xbf)), ["\ufeff"]);
	const [odd] = once(encode({ ["__proto__"]: 1 })) as [object];
	assert.equal(Object.getPrototypeOf(odd), Object.prototype);
	assert.throws(() => once(bytes(0xc1)));
});

test("requests end with their answer, their error, or the pipe", async () => {
	const sent: unknown[] = [];
	const heard: unknown[] = [];
	let broken = 0;
	const rpc = new Rpc({
		send: (data) => sent.push(...once(data)),
		notified: (...all) => heard.push(all),
		broken: () => broken++,
	});
	const good = rpc.request("a", [1]);
	const bad = rpc.request("b", []);
	const never = rpc.request("c", []);
	rpc.notify("d", ["x"]);
	assert.deepEqual(sent, [
		[0, 1, "a", [1]],
		[0, 2, "b", []],
		[0, 3, "c", []],
		[2, "d", ["x"]],
	]);
	rpc.receive(encode([1, 2, [0, "no"], null]));
	rpc.receive(encode([1, 1, null, "yes"]));
	rpc.receive(encode([2, "redraw", [["flush"]]]));
	assert.equal(await good, "yes");
	await assert.rejects(bad, /^Error: no$/);
	assert.deepEqual(heard, [["redraw", [["flush"]]]]);
	rpc.receive(encode([0, 9, "ask", []]));
	assert.equal((sent.at(-1) as unknown[])[1], 9);
	rpc.receive(bytes(0xc1));
	assert.equal(broken, 1);
	await assert.rejects(never, /closed/);
	await assert.rejects(rpc.request("e", []), /closed/);
});

const text = (grid: Grid) => grid.rows.map((row) => row.chars.join(""));

test("the grid follows lines, repeats, scrolls and sizes", () => {
	const grid = new Grid();
	const say = (...events: unknown[]) => grid.redraw(events);
	assert.equal(say(["grid_resize", [1, 6, 4]]), false);
	say(["grid_line", [1, 0, 0, [["a", 5], ["b"], ["-", 7, 3], ["x", 9, 0], ["c"]], false]]);
	assert.equal(text(grid)[0], "ab---c");
	assert.deepEqual(grid.rows[0]?.hls, [5, 5, 7, 7, 7, 9]);
	for (const i of [1, 2, 3]) say(["grid_line", [1, i, 0, [[String(i), 0, 6]], false]]);
	const second = grid.rows[1];
	assert.equal(say(["grid_scroll", [1, 0, 4, 0, 6, 1, 0]], ["flush", []]), true);
	assert.equal(grid.rows[0], second, "a row moves as a whole");
	assert.deepEqual(text(grid).slice(0, 3), ["111111", "222222", "333333"]);
	say(["grid_scroll", [1, 0, 3, 2, 4, -1, 0]]);
	assert.deepEqual(text(grid).slice(1, 3), ["221122", "332233"]);
	say(["grid_scroll", [1, 0, 3, 2, 4, 1, 0]]);
	assert.deepEqual(text(grid).slice(0, 2), ["111111", "222222"]);
	say(["grid_resize", [1, 4, 5]], ["something_new", [1, 2]]);
	assert.deepEqual(text(grid).slice(0, 2), ["1111", "2222"]);
	assert.equal(grid.rows.length, 5);
	say(["hl_attr_define", [3, { underdotted: true, special: 1, reverse: true, blend: 20 }, {}, []]]);
	assert.deepEqual(grid.highlights.get(3), {
		sp: 1,
		bold: false,
		italic: false,
		strike: false,
		reverse: true,
		underline: "dotted",
		blend: 20,
	});
	assert.equal(say(["flush", []], ["grid_line", [1, 0, 0, [["z"]], false]]), true);
	assert.equal(grid.flushed, false, "a picture begun after the flush isn't shown yet");
});

const event = (key: string, more: Partial<Pressed> & { mods?: string } = {}): Pressed => {
	const { mods = "", ...rest } = more;
	return {
		key,
		code: "",
		shiftKey: mods.includes("S"),
		ctrlKey: mods.includes("C"),
		altKey: mods.includes("A"),
		metaKey: mods.includes("M"),
		...rest,
	};
};
const said = (pressed: Pressed, mac: boolean) => {
	const key = keyOf(pressed, mac);
	return key.kind === "keys" ? key.keys : key.kind === "text" ? typed(key.text) : null;
};

test("keys in Neovim's words", () => {
	const both: [string, Parameters<typeof event>[1], string | null][] = [
		["a", {}, "a"],
		["A", { mods: "S" }, "A"],
		["<", {}, "<lt>"],
		[" ", {}, " "],
		["\\", {}, "\\"],
		["|", {}, "|"],
		["Enter", { mods: "S" }, "<S-CR>"],
		["Tab", { mods: "S" }, "<S-Tab>"],
		["Tab", {}, "<Tab>"],
		["i", { mods: "C", code: "KeyI" }, "<C-i>"],
		["m", { mods: "C" }, "<C-m>"],
		["[", { mods: "C" }, "<C-[>"],
		["W", { mods: "CS", code: "KeyW" }, "<S-C-w>"],
		["w", { mods: "C" }, "<C-w>"],
		["1", { mods: "C" }, "<C-1>"],
		[" ", { mods: "C" }, "<C-Space>"],
		["\\", { mods: "C" }, "<C-Bslash>"],
		["<", { mods: "C" }, "<C-lt>"],
		["|", { mods: "C" }, "<C-Bar>"],
		["ArrowUp", { mods: "CSA" }, "<S-C-M-Up>"],
		["F1", {}, "<F1>"],
		["F12", { mods: "S" }, "<S-F12>"],
		["Backspace", {}, "<BS>"],
		["Escape", {}, "<Esc>"],
		["Delete", {}, "<Del>"],
		["Shift", { mods: "S" }, null],
		["Dead", {}, null],
		["a", { isComposing: true }, null],
		["a", { keyCode: 229 }, null],
		["AudioVolumeUp", {}, null],
		["ц", { mods: "C", code: "KeyW" }, "<C-w>"],
		["é", {}, "é"],
	];
	for (const [key, more, want] of both)
		for (const mac of [true, false]) assert.equal(said(event(key, more), mac), want, `${key} mac ${mac}`);
	const mac: typeof both = [
		["@", { mods: "A", code: "KeyL" }, "@"],
		["å", { mods: "A", code: "KeyA" }, "å"],
		["\u00a0", { mods: "A" }, " "],
		["å", { mods: "CA", code: "KeyA" }, "<C-M-a>"],
		["s", { mods: "M" }, "<D-s>"],
		["z", { mods: "MS" }, "<D-S-z>"],
		["Z", { mods: "MS" }, "<D-S-z>"],
		["v", { mods: "M" }, null],
		["1", { mods: "M" }, null],
		["r", { mods: "M" }, null],
		["e", { mods: "CM" }, null],
	];
	for (const [key, more, want] of mac) assert.equal(said(event(key, more), true), want, key);
	const altGr = (name: string) => name === "AltGraph";
	const other: typeof both = [
		["x", { mods: "A" }, "<M-x>"],
		["X", { mods: "AS" }, "<M-X>"],
		["@", { mods: "CA", getModifierState: altGr }, "@"],
		["€", { getModifierState: altGr }, "€"],
		["V", { mods: "CS", code: "KeyV" }, null],
		["s", { mods: "M" }, null],
	];
	for (const [key, more, want] of other) assert.equal(said(event(key, more), false), want, key);
	assert.deepEqual(["w", "<CR>", "<lt>", " ", "ab"].map(withCtrl), [
		"<C-w>",
		"<C-CR>",
		"<C-lt>",
		"<C-Space>",
		undefined,
	]);
});

test("every line and block has a shape on whole pixels, within its cell", () => {
	const box = { left: 8, top: 0, right: 15.5, bottom: 20, pixel: 0.5 };
	for (let code = 0x2500; code <= 0x259f; code++) {
		assert.ok(isDrawn(code));
		const { path } = shapeOf(code, box);
		assert.ok(path.length > 0, code.toString(16));
		assert.ok(!/NaN|undefined/.test(path), code.toString(16));
		if ((code >= 0x256d && code <= 0x2573) || path === "") continue;
		for (const [, name, value] of path.matchAll(/([HV])([\d.]+)/g)) {
			assert.equal((Number(value) * 2) % 1, 0, `${code.toString(16)} ${path}`);
			assert.ok(
				Number(value) <= (name === "H" ? box.right : box.bottom) &&
					Number(value) >= (name === "H" ? box.left : box.top),
			);
		}
	}
});

test("icons are found by their text alone", () => {
	assert.equal(ICON_COUNT, 0x1f);
	for (let i = 0; i < ICON_COUNT; i++) assert.ok(iconOf(iconText(i)));
	for (const other of ["", "a", "│", "🙂", iconText(ICON_COUNT), "\u{10ffff}"]) assert.equal(iconOf(other), undefined);
});

test("what lies outside a frame's line", () => {
	// Highlight 1 is a window's surface, 2 a cursor line, 0 the pane.
	const read = (chars: string[], hls: string[]) => {
		const rows = chars.map((text, at) => {
			const row = new Row(text.length);
			row.chars = [...text];
			row.hls = [...(hls[at] as string)].map(Number);
			return row;
		});
		const frames = new Frames(
			rows,
			chars[0]?.length ?? 0,
			(highlight) => ["", "surface", "line"][highlight] || undefined,
		);
		return (at: number, col: number) => {
			const { part, first, second } = frames.outside(at).get(col) ?? {};
			return [part, first, second];
		};
	};
	const alone = read(
		["a╭Hi─╮b", "a│xx│b", "a╰──╯b", "       "].map((row) => row.padEnd(8)),
		["01111100", "21111222", "01111000", "00000000"],
	);
	assert.deepEqual(alone(0, 1), ["corner", undefined, undefined]);
	assert.deepEqual(alone(0, 2), ["top", undefined, undefined], "a title is part of the edge");
	assert.deepEqual(read(["  ╭──╮  ", "  │xx│  ", "  ╰──╯  "], ["00111100", "22111122", "00111100"])(1, 2), [
		"left",
		"line",
		"line",
	]);
	const edge = read(["╭──╮", "│xx│", "╰──╯"], ["1111", "1111", "1111"]);
	for (const [at, col] of [
		[0, 0],
		[0, 1],
		[1, 0],
		[1, 3],
		[2, 3],
	] as const)
		assert.deepEqual(edge(at, col).slice(1), [undefined, undefined], "at the pane's edge");
	// One over the other: the lower one's surface goes on behind the upper one's foot, from its own side on.
	const over = read(
		["╭────╮   ", "│    │──╮", "╰────╯  │", "   │    │", "   ╰────╯"],
		["111111000", "111111111", "111111111", "000111111", "000111111"],
	);
	assert.deepEqual(over(2, 1), ["bottom", undefined, undefined]);
	assert.deepEqual(over(2, 3), ["bottom", undefined, "surface"]);
	assert.deepEqual(over(2, 4), ["bottom", "surface", "surface"]);
	assert.deepEqual(over(1, 5), ["right", undefined, "surface"]);
	// Lines in a text are no frame.
	assert.equal(read(["├── a", "│    "], ["00000", "00000"])(1, 0)[0], undefined);
});

test("the cursor takes new colours without a change of mode", () => {
	const grid = new Grid();
	const styles = (id: number) => ["mode_info_set", [true, [{ name: "normal", cursor_shape: "block", attr_id: id }]]];
	grid.redraw([styles(3), ["mode_change", ["normal", 0]]]);
	assert.equal(grid.mode.highlight, 3);
	grid.redraw([styles(7)]);
	assert.equal(grid.mode.highlight, 7);
});

test("the test page's server gives nothing from outside the plugin", async () => {
	const server = await serve(() => "");
	const port = new URL(server.url).port;
	// By hand: fetch() would take the dots out before it asks
	const ask = (path: string) =>
		new Promise<number | undefined>((done, failed) =>
			get({ host: "127.0.0.1", port, path }, (response) => {
				response.resume();
				done(response.statusCode);
			}).on("error", failed),
		);
	try {
		assert.equal(await ask("/ui/index.ts"), 200);
		for (const path of [
			"/..%2f..%2f..%2f..%2f..%2f..%2f..%2f..%2f..%2f..%2fetc%2fhosts",
			"/ui%2f..%2f..%2f..%2f..%2f..%2f..%2f..%2f..%2f..%2f..%2fetc%2fhosts",
			"/modules/..%2f..%2f..%2f..%2f..%2f..%2f..%2f..%2f..%2f..%2f..%2fetc%2fhosts",
			"/..%2f",
			"/ui",
			"/%zz",
		])
			assert.equal(await ask(path), 404, path);
	} finally {
		server.stop();
	}
});
