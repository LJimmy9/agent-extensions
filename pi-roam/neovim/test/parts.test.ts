// The parts that need neither a server nor a page: the colours, the File pane's tab, the pipe's back-pressure.

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Socket } from "node:net";
import { it } from "node:test";
import type { WebSocketHandle } from "@earendil-works/pi-roam/v1/server";
import { colorsFrom, contrast, legible, type Rgb, type Token } from "../colors.ts";
import { Early, pipe } from "../pipe.ts";
import { keyOf } from "../running.ts";
import { fileOfTab } from "../sessions.ts";

const rgb = (color: string): Rgb => {
	const at = (i: number) => Number.parseInt(color.slice(i, i + 2), 16);
	return [at(1), at(3), at(5)];
};

it("makes every colour that is read legible, on a dark and on a light page", () => {
	for (const [bg, fg] of [
		["#1b1b1b", "#f6f6f6"],
		["#fcfcfc", "#111111"],
	] as const) {
		const weak = new Proxy({} as Record<Token, Rgb>, {
			get: (_, name) => (name === "bg" ? rgb(bg) : name === "fg" ? rgb(fg) : ([125, 125, 125] as const)),
		});
		const colors = colorsFrom(weak);
		assert.equal(colors.dark, bg === "#1b1b1b");
		for (const name of ["muted", "comment", "keyword", "string", "warning", "accent"] as const)
			assert.ok(contrast(rgb(colors[name]), rgb(bg)) >= 4.5, `${name} on ${bg}: ${colors[name]}`);
	}
});

it("leaves a colour alone that can be read already", () => {
	assert.deepEqual(legible([200, 200, 255], [255, 255, 255], [[0, 0, 0]], 4.5), [200, 200, 255]);
});

it("reads a File pane's tab", () => {
	assert.deepEqual(fileOfTab("side:pi.files.file/m1/Users/a%20b/it%27s%20%23.ts"), {
		machine: "m1",
		path: "/Users/a b/it's #.ts",
	});
	for (const pane of ["chat", "side:pi.files.files", "side:pi.files.file/m1", "side:pi.files.file/m/%E0%A4%A"])
		assert.equal(fileOfTab(pane), undefined, pane);
});

it("names a folder's Neovim by the folder", () => {
	assert.equal(keyOf("/a"), keyOf("/a"));
	assert.notEqual(keyOf("/a"), keyOf("/b"));
	assert.match(keyOf("/it's"), /^[0-9a-f]{12}$/);
});

/** Both ends as far as the pipe uses them. */
function ends() {
	const sent: (() => void)[] = [];
	const page = Object.assign(new EventEmitter(), {
		bufferedAmount: 0,
		isPaused: false,
		send(bytes: Buffer | string, _options?: unknown, done?: () => void) {
			page.bufferedAmount += bytes.length;
			sent.push(() => {
				page.bufferedAmount -= bytes.length;
				done?.();
			});
		},
		pause: () => {
			page.isPaused = true;
		},
		resume: () => {
			page.isPaused = false;
		},
		ping() {},
		terminate() {},
	});
	const wrote: string[] = [];
	const nvim = Object.assign(new EventEmitter(), {
		writable: true,
		takes: true,
		paused: false,
		write(bytes: Buffer) {
			wrote.push(bytes.toString());
			return nvim.takes;
		},
		pause: () => {
			nvim.paused = true;
		},
		resume: () => {
			nvim.paused = false;
		},
		isPaused: () => nvim.paused,
		destroy() {},
	});
	return { page, nvim, wrote, sent };
}

it("keeps what the page sent early, in order, and only bytes", () => {
	const { page, nvim, wrote } = ends();
	const early = new Early(page as unknown as WebSocketHandle);
	page.emit("message", Buffer.from("one"), true);
	page.emit("message", Buffer.from("text"), false);
	page.emit("message", [Buffer.from("t"), Buffer.from("wo")], true);
	pipe(early, nvim as unknown as Socket, () => {});
	page.emit("message", Buffer.from("three"), true);
	page.emit("close");
	assert.deepEqual(wrote, ["one", "two", "three"]);
});

it("lets a slow page pause Neovim, and a busy Neovim the page", () => {
	const { page, nvim, sent } = ends();
	pipe(new Early(page as unknown as WebSocketHandle), nvim as unknown as Socket, () => {});
	for (let i = 0; i < 3; i++) nvim.emit("data", Buffer.alloc(1024 * 1024));
	assert.equal(nvim.paused, true);
	for (const done of sent.splice(0)) done();
	assert.equal(nvim.paused, false);
	nvim.takes = false;
	page.emit("message", Buffer.from("x"), true);
	assert.equal(page.isPaused, true);
	nvim.emit("drain");
	assert.equal(page.isPaused, false);
	page.emit("close");
});
