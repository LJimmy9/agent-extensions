// Mouse, wheel and fingers. Everything goes to Neovim as mouse input at a cell; the page's own text selection never
// starts here. A finger that moves scrolls, with the way it had when lifted running out slowly; one that doesn't is a
// click, and brings up the on-screen keyboard.

export interface PointerHost {
	readonly mac: boolean;
	/** Whether Neovim takes the mouse now, and the mouse merely moving. */
	mouse(): boolean;
	moves(): boolean;
	cellAt(x: number, y: number): { row: number; col: number };
	/** A row's height and a cell's width. */
	cell(): { height: number; width: number };
	/** How many rows and columns one turn of the wheel scrolls in Neovim (its option `mousescroll`). */
	turn(): { rows: number; cols: number };
	send(button: string, action: string, modifiers: string, row: number, col: number): void;
	/** Takes the keyboard. */
	focus(): void;
}

/** A finger may tremble this many pixels and still tap. */
const SLOP = 8;
/** Scrolling that paused this long starts counting from nothing. */
const PAUSE_MS = 250;

export class Pointer {
	readonly #area: HTMLElement;
	readonly #host: PointerHost;
	readonly #stop = new AbortController();
	#button: string | undefined;
	#cell = "";
	#rest = { x: 0, y: 0, at: 0 };
	#finger:
		| { id: number; x: number; y: number; at: number; startX: number; startY: number; moved: boolean; speed: number }
		| undefined;
	#coasting = 0;

	constructor(area: HTMLElement, host: PointerHost) {
		this.#area = area;
		this.#host = host;
		const on = <K extends keyof HTMLElementEventMap>(
			name: K,
			listen: (event: HTMLElementEventMap[K]) => void,
			passive?: false,
		) =>
			area.addEventListener(name, listen, {
				signal: this.#stop.signal,
				...(passive === undefined ? {} : { passive }),
			});
		on("pointerdown", (event) => this.#down(event));
		on("pointermove", (event) => this.#move(event));
		on("pointerup", (event) => this.#up(event));
		on("pointercancel", (event) => this.#cancel(event));
		// A press takes the focus away from the hidden field, unless its default is prevented.
		on("mousedown", (event) => event.preventDefault());
		// Where a phone lets a page open its keyboard; a finger that scrolled brings no click.
		on("click", () => host.focus());
		on("contextmenu", (event) => event.preventDefault());
		on("dragstart", (event) => event.preventDefault());
		on("wheel", (event) => this.#wheel(event), false);
	}

	stop(): void {
		cancelAnimationFrame(this.#coasting);
		this.#stop.abort();
	}

	#down(event: PointerEvent): void {
		cancelAnimationFrame(this.#coasting);
		if (event.pointerType === "touch") {
			this.#finger = event.isPrimary
				? {
						id: event.pointerId,
						x: event.clientX,
						y: event.clientY,
						at: event.timeStamp,
						startX: event.clientX,
						startY: event.clientY,
						moved: false,
						speed: 0,
					}
				: undefined;
			this.#rest = { x: 0, y: 0, at: event.timeStamp };
			return;
		}
		this.#host.focus();
		// Ctrl and the button is a Mac's right button.
		const button =
			this.#host.mac && event.button === 0 && event.ctrlKey
				? "right"
				: ["left", "middle", "right", "x1", "x2"][event.button];
		if (button === undefined || !this.#host.mouse()) return;
		event.preventDefault();
		if (this.#button !== undefined) return;
		this.#area.setPointerCapture(event.pointerId);
		this.#button = button;
		this.#mouse(button, "press", event);
	}

	#move(event: PointerEvent): void {
		if (event.pointerType === "touch") {
			this.#swipe(event);
			return;
		}
		const button = this.#button;
		if (button === undefined && !(this.#host.moves() && this.#host.mouse())) return;
		const { row, col } = this.#host.cellAt(event.clientX, event.clientY);
		if (`${row},${col}` === this.#cell) return;
		this.#mouse(button ?? "move", button === undefined ? "" : "drag", event);
	}

	#up(event: PointerEvent): void {
		if (event.pointerType === "touch") {
			const finger = this.#finger;
			this.#finger = undefined;
			if (finger === undefined || finger.id !== event.pointerId) return;
			if (finger.moved) this.#coast(finger, event);
			else if (this.#host.mouse()) {
				this.#mouse("left", "press", event);
				this.#mouse("left", "release", event);
			}
			return;
		}
		const button = this.#button;
		this.#button = undefined;
		if (button !== undefined) this.#mouse(button, "release", event);
	}

	#cancel(event: PointerEvent): void {
		this.#finger = undefined;
		const button = this.#button;
		this.#button = undefined;
		if (button !== undefined) this.#mouse(button, "release", event);
	}

	/** Neovim counts double and triple clicks itself, by time and place. */
	#mouse(button: string, action: string, event: PointerEvent): void {
		const { row, col } = this.#host.cellAt(event.clientX, event.clientY);
		this.#cell = `${row},${col}`;
		const ctrl = event.ctrlKey && !(this.#host.mac && button === "right");
		const mods = [event.shiftKey ? "S" : "", ctrl ? "C" : "", event.altKey ? "A" : ""].filter((each) => each !== "");
		this.#host.send(button, action, mods.join("-"), row, col);
	}

	#wheel(event: WheelEvent): void {
		// Ctrl and the wheel is a pinch: the browser's zoom.
		if (event.ctrlKey) return;
		event.preventDefault();
		const { height, width } = this.#host.cell();
		const unit =
			event.deltaMode === WheelEvent.DOM_DELTA_LINE
				? [width, height]
				: event.deltaMode === WheelEvent.DOM_DELTA_PAGE
					? [width * 40, height * 20]
					: [1, 1];
		this.#scroll(event.deltaX * (unit[0] as number), event.deltaY * (unit[1] as number), event);
	}

	/** Adds up fine steps; a whole turn of Neovim's wheel is sent once its rows are full. Down and right are positive. */
	#scroll(dx: number, dy: number, at: { clientX: number; clientY: number; timeStamp: number }): void {
		if (!this.#host.mouse()) return;
		const rest = this.#rest;
		if (at.timeStamp - rest.at > PAUSE_MS || rest.y * dy < 0 || rest.x * dx < 0) this.#rest = { x: 0, y: 0, at: 0 };
		this.#rest.at = at.timeStamp;
		// A finger never goes quite straight: only the way it mostly goes counts.
		if (Math.abs(dy) >= Math.abs(dx)) this.#rest.y += dy;
		else this.#rest.x += dx;
		const { height, width } = this.#host.cell();
		const { rows, cols } = this.#host.turn();
		const { row, col } = this.#host.cellAt(at.clientX, at.clientY);
		const turns = (rest: number, size: number, back: string, on: string) => {
			if (size === 0) return 0;
			const count = Math.trunc(rest / size);
			for (let i = 0; i < Math.min(60, Math.abs(count)); i++)
				this.#host.send("wheel", count < 0 ? back : on, "", row, col);
			return count * size;
		};
		this.#rest.y -= turns(this.#rest.y, rows * height, "up", "down");
		this.#rest.x -= turns(this.#rest.x, cols * width, "left", "right");
	}

	#swipe(event: PointerEvent): void {
		const finger = this.#finger;
		if (finger === undefined || finger.id !== event.pointerId) return;
		if (!finger.moved && Math.hypot(event.clientX - finger.startX, event.clientY - finger.startY) <= SLOP) return;
		if (!finger.moved) this.#area.setPointerCapture(event.pointerId);
		finger.moved = true;
		const dx = finger.x - event.clientX;
		const dy = finger.y - event.clientY;
		// Mostly the last movement: a finger that slows down before it lifts doesn't throw.
		finger.speed = 0.8 * (dy / Math.max(1, event.timeStamp - finger.at)) + 0.2 * finger.speed;
		Object.assign(finger, { x: event.clientX, y: event.clientY, at: event.timeStamp });
		this.#scroll(dx, dy, event);
	}

	/** Scrolls on after a throw, ever slower. */
	#coast(finger: { x: number; y: number; at: number; speed: number }, event: PointerEvent): void {
		if (event.timeStamp - finger.at > 80 || Math.abs(finger.speed) < 0.3) return;
		let { speed } = finger;
		let last = performance.now();
		const step = (now: number) => {
			const passed = Math.max(0, now - last);
			last = now;
			speed *= 0.996 ** passed;
			if (Math.abs(speed) < 0.05) return;
			this.#scroll(0, speed * passed, { clientX: finger.x, clientY: finger.y, timeStamp: now });
			this.#coasting = requestAnimationFrame(step);
		};
		this.#coasting = requestAnimationFrame(step);
	}
}
