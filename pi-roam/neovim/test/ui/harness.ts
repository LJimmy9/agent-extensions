// What the page tests and `shot.ts` stand on: a Neovim of their own, a small server that hands the UI to a real browser
// and joins the two, and that browser. Nothing is installed and nothing of the person's is touched: the clipboard
// programs are stubs, the browser's clipboard is a variable, and everything started here ends with this process.

import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
	existsSync,
	globSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { connect, type Socket } from "node:net";
import { homedir, tmpdir } from "node:os";
import { delimiter, extname, join, resolve, sep } from "node:path";
import type { Duplex } from "node:stream";

/** Playwright's objects and what the test page puts on `window`. */
// biome-ignore lint/suspicious/noExplicitAny: playwright-core is no dependency, so its types aren't here
export type Loose = any;

const PLUGIN = resolve(import.meta.dirname, "../..");

const ends: (() => void)[] = [];
process.on("exit", () => {
	for (const end of ends.splice(0)) end();
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(1));

/** The first of these that exists: an address in a variable, or a place such things are usually in. */
function find(variable: string, ...patterns: string[]): string | undefined {
	const named = process.env[variable];
	if (named !== undefined) return named;
	for (const pattern of patterns) {
		const [found] = globSync(pattern.replace(/^~/, homedir()));
		if (found !== undefined) return found;
	}
	return undefined;
}

const onPath = (name: string) => (process.env.PATH ?? "").split(delimiter).map((folder) => join(folder, name));

/** Pi Roam's node_modules, for its tokens and fonts; without them the page falls back to plain ones. */
const modules = find(
	"PI_NODE_MODULES",
	"~/Library/Application Support/Pi/runtime/*/pi-roam/node_modules",
	"~/.local/share/{pi,Pi}/runtime/*/pi-roam/node_modules",
);

export interface Nvim {
	readonly socket: string;
	readonly process: ChildProcess;
	/** What the stub clipboard programs keep. */
	readonly clipboard: string;
	readonly startedAt: number;
	stop(): void;
}

export interface NvimOptions {
	readonly cwd?: string;
	/** A folder with an `init.lua`; the plugin's own by default. */
	readonly config?: string;
}

export function startNvim({ cwd = PLUGIN, config = join(PLUGIN, "nvim") }: NvimOptions = {}): Nvim {
	const nvim = find("PI_NVIM", ...onPath("nvim"));
	if (nvim === undefined) throw new Error("No nvim on the PATH.");
	const temp = realpathSync(mkdtempSync(join(tmpdir(), "nv-")));
	const bin = join(temp, "bin");
	const clipboard = join(temp, "clipboard");
	mkdirSync(bin);
	mkdirSync(join(temp, "state"), { mode: 0o700 });
	writeFileSync(clipboard, "");
	for (const name of ["pbcopy", "wl-copy"])
		writeFileSync(join(bin, name), `#!/bin/sh\ncat > '${clipboard}'\n`, { mode: 0o755 });
	for (const name of ["pbpaste", "wl-paste"])
		writeFileSync(join(bin, name), `#!/bin/sh\ncat '${clipboard}'\n`, { mode: 0o755 });
	const socket = join(temp, "s");
	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: temp,
		XDG_STATE_HOME: join(temp, "state"),
		XDG_DATA_HOME: join(temp, "data"),
		XDG_CACHE_HOME: join(temp, "cache"),
		PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
		PI_NVIM_CONFIG: resolve(config),
		PI_NVIM_STATE: join(temp, "state"),
		NVIM_LOG_FILE: join(temp, "log"),
	};
	const startedAt = performance.now();
	const child = spawn(
		nvim,
		[
			"--headless",
			"--clean",
			"--cmd",
			"let &rtp = $PI_NVIM_CONFIG . ',' . &rtp",
			"-u",
			join(resolve(config), "init.lua"),
			"--listen",
			socket,
		],
		{ cwd, env, stdio: ["ignore", "ignore", "pipe"] },
	);
	child.stderr?.on("data", (data) => process.env.VERBOSE && process.stderr.write(data));
	// Killed itself, or by an alarm, this process runs no handler: then a shell that waits for the end of its input does.
	const guard = spawn("/bin/sh", ["-c", `trap "" TERM HUP INT; read -r done || kill -9 ${child.pid}`], {
		stdio: ["pipe", "ignore", "ignore"],
		detached: true,
	});
	guard.unref();
	(guard.stdin as Socket).unref();
	const stop = () => {
		child.kill("SIGKILL");
		guard.kill("SIGKILL");
		rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
	};
	ends.push(stop);
	return { socket, process: child, clipboard, startedAt, stop };
}

/** Connects as soon as Neovim listens. */
export async function connectTo(path: string): Promise<Socket> {
	for (let tries = 0; ; tries++) {
		try {
			return await new Promise<Socket>((done, failed) => {
				const socket = connect(path);
				socket.once("connect", () => done(socket)).once("error", failed);
			});
		} catch (error) {
			if (tries > 1000) throw error;
			await sleep(3);
		}
	}
}

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

const TYPES: Record<string, string> = {
	".ts": "text/javascript",
	".css": "text/css",
	".woff2": "font/woff2",
	".html": "text/html; charset=utf-8",
};

const PAGE = `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>Neovim</title>
<link rel=stylesheet href=/modules/@earendil-works/design-tokens/dist/elanor/tokens.css>
<link rel=stylesheet href=/modules/@earendil-works/elanor-fonts/niphra-mono.css>
<style>html,body{margin:0;height:100%;overflow:hidden;background:var(--semantic-color-background-canvas,#fff);-webkit-font-smoothing:antialiased}
#pane{position:absolute;left:0;top:0;width:100%;height:100%}</style><div id=pane></div>
<script type=module>
import { mountNeovim } from "/ui/index.ts";
import { readColors } from "/colors.ts";
window.mount = (options = {}) => {
	const element = document.querySelector("#pane");
	const socket = new WebSocket("ws://" + location.host + "/nvim");
	const test = (window.test = { events: [], sent: [], messages: 0, at: performance.now(), socket });
	const send = socket.send.bind(socket);
	socket.send = (bytes) => { test.sent.push(bytes.slice()); send(bytes); };
	socket.addEventListener("message", () => { test.messages++; test.at = performance.now(); });
	const { colors, ...rest } = options;
	test.ui = mountNeovim({ element, socket, colors: { ...readColors(element), ...colors }, touch: false, here: true,
		label: "Neovim", takesKey: (event) => event.metaKey && /^[1-5]$/.test(event.key),
		onEvent: (event) => test.events.push({ ...event, at: performance.now() }), ...rest });
	return test;
};
window.readColors = readColors;
window.loaded = true;
</script>`;

function pathOf(url = "/"): string | undefined {
	try {
		return decodeURIComponent(new URL(url, "http://x").pathname);
	} catch {
		return undefined;
	}
}

/** The file at this path, only when it is one below the folder: "..%2f" arrives here as "../". */
function inside(folder: string | undefined, path: string | undefined): string | undefined {
	if (folder === undefined || path === undefined || path.includes("\0")) return undefined;
	const file = resolve(join(folder, path));
	if (!file.startsWith(resolve(folder) + sep)) return undefined;
	return statSync(file, { throwIfNoEntry: false })?.isFile() ? file : undefined;
}

/** Serves the page; `/nvim` is a WebSocket that is Neovim's own socket. `target` is asked anew for each connection. */
export async function serve(
	target: () => string,
): Promise<{ readonly url: string; drop(code?: number): void; stop(): void }> {
	const open = new Set<Duplex>();
	const server = createServer((request, response) => {
		const path = pathOf(request.url);
		if (path === "/") {
			response.setHeader("content-type", TYPES[".html"] as string).end(PAGE);
			return;
		}
		const file = path?.startsWith("/modules/") ? inside(modules, path.slice(9)) : inside(PLUGIN, path);
		if (file === undefined) {
			response.writeHead(404).end();
			return;
		}
		const type = extname(file);
		const body = readFileSync(file);
		response.setHeader("content-type", TYPES[type] ?? "application/octet-stream");
		response.end(type === ".ts" ? stripTypeScriptTypes(body.toString()) : body);
	});
	server.on("upgrade", async (request: IncomingMessage, socket: Duplex) => {
		const key = createHash("sha1")
			.update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
			.digest("base64");
		socket.write(
			`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`,
		);
		open.add(socket);
		const early: Buffer[] = [];
		let nvim: Socket | undefined;
		let rest = Buffer.alloc(0);
		socket.on("data", (data: Buffer) => {
			rest = Buffer.concat([rest, data]);
			for (;;) {
				const frame = readFrame(rest);
				if (frame === undefined) return;
				rest = rest.subarray(frame.size);
				if (frame.code === 8) {
					socket.end(frameOf(8, frame.body.subarray(0, 2)));
					nvim?.end();
				} else if (nvim) nvim.write(frame.body);
				else early.push(frame.body);
			}
		});
		socket.on("error", () => nvim?.destroy());
		socket.on("close", () => {
			open.delete(socket);
			nvim?.end();
		});
		nvim = await connectTo(target());
		for (const each of early) nvim.write(each);
		nvim.on("data", (data) => socket.write(frameOf(2, data)));
		nvim.on("error", () => undefined);
		nvim.on("close", () => socket.writable && socket.end(closing(4001)));
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const stop = () => {
		for (const each of open) each.destroy();
		server.close();
		server.closeAllConnections();
	};
	ends.push(stop);
	const { port } = server.address() as { port: number };
	return {
		url: `http://localhost:${port}/`,
		/** Cuts every connection, as a lost network or a server that restarts. */
		drop: (code) => {
			for (const each of open) code === undefined ? each.destroy() : each.end(closing(code));
		},
		stop,
	};
}

function closing(code: number): Buffer {
	return frameOf(8, Buffer.from([code >> 8, code & 255]));
}

function frameOf(code: number, body: Buffer): Buffer {
	const n = body.length;
	const head = n < 126 ? Buffer.alloc(2) : n < 0x10000 ? Buffer.alloc(4) : Buffer.alloc(10);
	head[0] = 0x80 | code;
	if (n < 126) head[1] = n;
	else if (n < 0x10000) {
		head[1] = 126;
		head.writeUInt16BE(n, 2);
	} else {
		head[1] = 127;
		head.writeBigUInt64BE(BigInt(n), 2);
	}
	return Buffer.concat([head, body]);
}

/** One frame from a browser (always masked). A message cut into frames needs no joining: these are only bytes. */
function readFrame(data: Buffer): { code: number; body: Buffer; size: number } | undefined {
	if (data.length < 6) return undefined;
	let n = (data[1] as number) & 127;
	let at = 2;
	if (n === 126) {
		n = data.readUInt16BE(2);
		at = 4;
	} else if (n === 127) {
		if (data.length < 14) return undefined;
		n = Number(data.readBigUInt64BE(2));
		at = 10;
	}
	if (data.length < at + 4 + n) return undefined;
	const mask = data.subarray(at, at + 4);
	const body = Buffer.from(data.subarray(at + 4, at + 4 + n));
	for (let i = 0; i < n; i++) body[i] = (body[i] as number) ^ (mask[i & 3] as number);
	return { code: (data[0] as number) & 15, body, size: at + 4 + n };
}

export type BrowserName = "chrome" | "webkit";

/** playwright-core, which drives both; not a dependency: the tests are skipped where there is none. */
function playwright(): Loose {
	const found = find(
		"PLAYWRIGHT_CORE",
		"~/.bun/install/cache/playwright-core@1.66.0*",
		"~/.npm/_npx/*/node_modules/playwright-core",
	);
	return found === undefined ? undefined : createRequire(import.meta.url)(found);
}

const chrome = () =>
	find(
		"CHROME",
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
		...onPath("google-chrome"),
		...onPath("chromium"),
	);

export function hasBrowser(name: BrowserName): boolean {
	const driver = playwright();
	if (driver === undefined) return false;
	return name === "chrome" ? chrome() !== undefined : existsSync(driver.webkit.executablePath());
}

export async function launch(name: BrowserName): Promise<Loose> {
	const driver = playwright();
	const browser = await (name === "webkit"
		? driver.webkit.launch()
		: driver.chromium.launch({ executablePath: chrome() }));
	return browser;
}

export interface PageOptions {
	readonly cols?: number;
	readonly rows?: number;
	/** In CSS pixels, instead of `cols` and `rows`. */
	readonly size?: { readonly width: number; readonly height: number };
	readonly dark?: boolean;
	readonly scale?: number;
	readonly touch?: boolean;
	/** Options of `mountNeovim` that can be written as JSON. */
	readonly mount?: Record<string, unknown>;
	/** What the browser says to reading the clipboard; without it, what this browser says itself. */
	readonly permission?: PermissionState | "unknown";
	/** Leave the UI unmounted. */
	readonly bare?: boolean;
}

/** Opens the page and mounts the UI, `cols` by `rows` cells large. */
export async function openPage(browser: Loose, url: string, options: PageOptions = {}): Promise<Loose> {
	const { cols = 100, rows = 30, dark = true, scale = 2, touch = false } = options;
	const context = await browser.newContext({
		viewport: options.size ?? { width: 1400, height: 900 },
		deviceScaleFactor: scale,
		colorScheme: dark ? "dark" : "light",
		hasTouch: touch,
	});
	const page = await context.newPage();
	page.on("pageerror", (error: Error) => console.error("page:", error.stack ?? error.message));
	page.on(
		"console",
		(message: Loose) =>
			/error|warning/.test(message.type()) && !/404/.test(message.text()) && console.error("page:", message.text()),
	);
	// The clipboard is a variable: a test never reads or writes the person's.
	await page.addInitScript((permission: PermissionState | "unknown" | undefined) => {
		const clip = { text: "", refuse: false, old: true, reads: 0, slow: 0, status: undefined as unknown };
		Object.assign(window, { clip });
		const writeText = async (text: string) => {
			if (clip.refuse) throw new DOMException("refused", "NotAllowedError");
			clip.text = text;
		};
		// Like the browser's: an open question is an answer that doesn't come, and so is a `slow` of -1.
		const readText = async () => {
			clip.reads++;
			const { state } = (clip.status as { state?: string } | undefined) ?? {};
			if (state === "denied") throw new DOMException("denied", "NotAllowedError");
			if (state === "prompt" || clip.slow < 0) await new Promise(() => undefined);
			if (clip.slow > 0) await new Promise((done) => setTimeout(done, clip.slow));
			return clip.text;
		};
		Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText, readText } });
		if (permission !== undefined) {
			clip.status = Object.assign(new EventTarget(), { state: permission });
			const query = async () => {
				if (permission === "unknown") throw new TypeError("clipboard-read");
				return clip.status;
			};
			Object.defineProperty(navigator, "permissions", { value: { query } });
		}
		document.execCommand = (command: string) => {
			if (command !== "copy" || !clip.old) return false;
			const event = new ClipboardEvent("copy", {
				clipboardData: new DataTransfer(),
				cancelable: true,
				bubbles: true,
			});
			(document.activeElement ?? document).dispatchEvent(event);
			clip.text = event.clipboardData?.getData("text/plain") ?? "";
			return true;
		};
	}, options.permission);
	await page.goto(url);
	await page.waitForFunction(() => (window as Loose).loaded);
	if (options.size === undefined) {
		const size = await page.evaluate(
			async ([cols, rows]: [number, number]) => {
				const probe = document.createElement("span");
				probe.style.cssText =
					"position:absolute;font:var(--semantic-typography-code-secondary,14px/1.43 ui-monospace,Menlo,monospace);display:inline-block";
				probe.textContent = "0".repeat(100);
				document.body.append(probe);
				await document.fonts.load(getComputedStyle(probe).font);
				await document.fonts.ready;
				const { width, height } = probe.getBoundingClientRect();
				probe.remove();
				return { width: Math.ceil((width / 100) * cols + 8.5), height: Math.round(height) * rows + 4 };
			},
			[cols, rows],
		);
		await page.setViewportSize(size);
	}
	if (!options.bare) {
		await page.evaluate((mount: unknown) => void (window as Loose).mount(mount), options.mount ?? {});
		await page.waitForFunction(() => (window as Loose).test.events.some((event: Loose) => event.kind === "ready"));
		await page.evaluate(() => (window as Loose).test.ui.focus());
		await quiet(page);
	}
	return page;
}

/** Waits until Neovim has said nothing for `ms` and the page has drawn it. */
export async function quiet(page: Loose, ms = 120): Promise<void> {
	await page.evaluate(async (ms: number) => {
		const { test } = window as Loose;
		while (performance.now() - test.at < ms) await new Promise((done) => setTimeout(done, 10));
		await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
	}, ms);
}

/** Sends `nvim_input` keys and waits until all is drawn. */
export async function press(page: Loose, keys: string, ms?: number): Promise<void> {
	await page.evaluate((keys: string) => {
		const { test } = window as Loose;
		test.at = performance.now();
		test.ui.input(keys);
	}, keys);
	await quiet(page, ms);
}

export const lua = (page: Loose, code: string, ...args: unknown[]): Promise<Loose> =>
	page.evaluate(([code, args]: [string, unknown[]]) => (window as Loose).test.ui.lua(code, ...args), [code, args]);

/** The rows as the page has them. */
export const rowsOf = (page: Loose): Promise<string[]> =>
	page.evaluate(() =>
		[...document.querySelectorAll<HTMLElement>("[data-neovim] [data-neovim-row]")]
			.sort((a, b) => Number(a.dataset.neovimRow) - Number(b.dataset.neovimRow))
			.map((row) => row.textContent),
	);
