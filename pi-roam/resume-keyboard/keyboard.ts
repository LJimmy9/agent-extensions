// Where the on-screen keyboard is, said once for the whole page (`keyboard.module.css`, README "For other plugins"),
// and the field in use brought to sit right above it.
//
// On a page of its own the visual viewport tells: it ends at the keyboard. In Radius the page is a frame of another
// site, and nothing tells: WebKit gives a frame its own size as its visual viewport, its intersections are with the
// outer page's full height, a touch's `screenY` counts from the outer page's top, and Radius sends no keyboard over the
// host bridge. iOS lays the keyboard over the outer page and moves that page up until the field shows, never past its
// lower edge. The frame ends there, so what stands at the frame's lower edge ends right above the keyboard. (Read in
// WebKit's source, December 2026: `VisualViewport::update`, `IntersectionObserver::computeIntersectionState`,
// `MouseEvent::screenLocationForTouchAtIndex`, `-[WKWebView _zoomToFocusRect:…]`.)
//
// Which box the phone goes by, and how it is made to bring the lower edge there, is told in `aim.ts`. It moves nothing for a
// field focused with `preventScroll`, as Pi's message box is by a button: here such a focus loses that option.
//
// So in Radius on an iPhone the keyboard is taken to be up from a press that focuses a field, as iOS opens it for no other
// focus, until the field loses the focus: there, closing the keyboard takes it away. An iPad and Android keep the focus,
// so there nothing is assumed. Should Radius ever tell the keyboard's height as its bottom inset, the page makes room by
// that, and this steps back.

import { aim, isDocked, showCaret, shown } from "./aim.ts";
import { caretOf, takesTyping } from "./field.ts";
import { holdPage } from "./hold-page.ts";

/** How much shorter (px) the page gets for a keyboard: more than an address bar, less than any keyboard. */
const KEYBOARD_MIN = 150;

/**
 * The most an iPhone's keyboard with the bar above it takes, upright and on its side: a part of the screen's height, and
 * on a small screen more than that part (px).
 */
const UPRIGHT = { part: 0.46, least: 305 };
const SIDEWAYS = { part: 0.66, least: 232 };
/** The least room (px) an estimate leaves above the keyboard. */
const ROOM = 88;
/** A line of text (px). */
const LINE = 24;
/** The room (px) kept under Send where the message box doesn't stand at the page's foot. */
const AIR = 8;
/** How long (ms) the phone takes to turn its page and its keyboard. */
const TURN_MS = 700;

/** What the root element says: `measured` on a page of its own, `assumed` in Radius on an iPhone. */
const SAYS = "data-jl-keyboard";
/** Pi's own mark on the message box, by which its footer and the room below it go while the keyboard is up. */
const PI_SAYS = "data-keyboard-up";
/** Set for good in Radius on an iPhone: a long draft scrolls in its own field (`keyboard.module.css`). */
const HERE = "data-jl-keyboard-here";
/** The phone's bottom safe area, as Radius tells it. */
const INSET = "--safe-area-inset-bottom";

/** Says that Pi is in another page's frame. */
const FRAMED = "data-jl-framed";
/** Says that the keyboard leaves so little of a page of its own that only the message box fits (`keyboard.module.css`). */
const LOW = "data-jl-keyboard-low";
/** Less than Pi's bars and a message box of one line take (px). */
const LOW_ROOM = 150;
/** Pi's Send, and Stop in its place. */
const SEND = "[data-composer-send], [data-composer-stop]";
/** How far (px) the message box is raised for it (`keyboard.module.css`). */
const BELOW = "--jl-keyboard-send";

/** What a press is made of: iOS opens the keyboard for a focus given while one of these is handled. */
const PRESS = ["pointerdown", "touchend", "pointerup", "mousedown", "mouseup", "click"] as const;

/** Follows the keyboard until the returned function is called; `active` says whether this device has one now. */
export function followKeyboard(active: () => boolean): () => void {
	const life = new AbortController();
	const { signal } = life;
	const root = document.documentElement;
	const viewport = window.visualViewport;
	const framed = window.parent !== window;
	const assumes = framed && /\biPhone\b/.test(navigator.userAgent);
	let width = 0;
	let tallest = 0;
	let tallestPage = 0;
	/** Whether the phone was turned with the keyboard up. */
	let turnedUp = false;
	/** The message box marked here, where Pi can't see the keyboard. */
	let box: Element | undefined;
	let waiting: ReturnType<typeof setTimeout> | undefined;
	/** Whether a press opened the keyboard, as far as `assumes` can tell. */
	let opened = false;
	/** Whether a press is being handled now. */
	let pressing = false;
	const pressOver = new MessageChannel();
	pressOver.port1.onmessage = () => {
		pressing = false;
	};
	/** The field the page said the keyboard is up for, and the inset it was said at. */
	let said: HTMLElement | undefined;
	let inset = "";
	/** How much (px) of the page's foot the keyboard covers, as far as the page can tell. */
	let covered = 0;
	/** The field whose caret was brought into sight since it took the focus, or its room changed. */
	let settled: { readonly field: Element; readonly room: string } | undefined;
	/** The field the phone is about to look at, and what ends that. */
	let aimed: HTMLElement | undefined;
	let unaim: () => void = () => {};
	let turning: ReturnType<typeof setTimeout> | undefined;
	/** Ends with the writing: the page Pi is in is held meanwhile. */
	let holding: AbortController | undefined;

	/** Whether the visible page is shorter by a keyboard. */
	const measured = (): boolean => {
		if (!viewport) return false;
		// In screen pixels: a pinch zoom shrinks the visual viewport's CSS size, not the room it takes.
		const wide = Math.round(viewport.width * viewport.scale);
		const height = viewport.height * viewport.scale;
		if (wide === width) {
			tallest = Math.max(tallest, height);
			tallestPage = Math.max(tallestPage, root.clientHeight);
		} else {
			// A turned phone starts over. Turned with the keyboard up, only the screen tells how tall the page would be.
			const up = said !== undefined && root.getAttribute(SAYS) === "measured";
			const turned = wide > width ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
			tallest = up ? Math.max(turned, height) : height;
			tallestPage = up ? tallest : root.clientHeight;
			turnedUp = up;
			width = wide;
		}
		return height < tallest - KEYBOARD_MIN;
	};
	/**
	 * Whether something lies over so much of the page's foot that it can only be a keyboard on the screen, also where the
	 * device tells of a finer pointer than a finger and `active` takes it to have a keyboard of its own.
	 */
	const overlaid = (): boolean =>
		!framed && !!viewport && viewport.scale === 1 && root.clientHeight - viewport.height >= KEYBOARD_MIN;
	const mark = (next: Element | undefined) => {
		if (box !== next) box?.removeAttribute(PI_SAYS);
		box = next;
		box?.setAttribute(PI_SAYS, "");
	};
	const say = (how: "measured" | "assumed" | undefined, top = 0, bottom = 0) => {
		if (how === undefined) {
			if (said === undefined) return;
			said = undefined;
			changes.disconnect();
			grows.disconnect();
			root.removeAttribute(SAYS);
			root.style.removeProperty("--jl-keyboard-top");
			root.style.removeProperty("--jl-keyboard-bottom");
			root.style.removeProperty("scroll-padding-bottom");
			return;
		}
		root.style.setProperty("--jl-keyboard-top", `${Math.round(top)}px`);
		root.style.setProperty("--jl-keyboard-bottom", `${Math.round(bottom)}px`);
		root.setAttribute(SAYS, how);
	};
	/** Says `how` for `field`, and hears of it leaving the page (WebKit sends no `focusout` then) or of a new inset. */
	const sayFor = (field: HTMLElement, how: "measured" | "assumed", top = 0, bottom = 0) => {
		say(how, top, bottom);
		if (said === undefined) {
			changes.observe(document, { childList: true, subtree: true });
			changes.observe(root, { attributes: true, attributeFilter: ["style"] });
		}
		if (said !== field) {
			grows.disconnect();
			const messageBox = field.closest("[data-composer]");
			if (messageBox) grows.observe(messageBox);
		}
		said = field;
	};
	/** The room (px) at the top of the page that is taken to be out of sight in Radius. */
	const outOfSight = (): number => {
		const { width, height } = screen;
		const [{ part, least }, side] =
			innerHeight > innerWidth ? [UPRIGHT, Math.max(width, height)] : [SIDEWAYS, Math.min(width, height)];
		return Math.max(0, Math.min(Math.max(part * side, least), innerHeight - ROOM));
	};
	/** Raises a message box whose look hangs Send under it, where Pi's footer was, by as much as Send is below the page. */
	const raise = (field: Element | null) => {
		root.style.removeProperty(BELOW);
		const messageBox = field?.closest("[data-composer]");
		const send = sendOf(field)?.getBoundingClientRect();
		if (!messageBox || !send || send.bottom <= messageBox.getBoundingClientRect().bottom) return;
		const below = Math.ceil(send.bottom - innerHeight + covered);
		if (below > 0) root.style.setProperty(BELOW, `${below}px`);
	};
	/** Where what has to show under `field`'s text ends: with the page, or on a new session's screen with Send. */
	const footOf = (field: HTMLElement): number => {
		const around = field.closest("[data-composer], [data-quote-selection]")?.getBoundingClientRect();
		if (around === undefined || innerHeight - around.bottom < KEYBOARD_MIN) return innerHeight;
		return (sendOf(field)?.getBoundingClientRect().bottom ?? shown(field).bottom) + AIR;
	};
	/** Scrolls the screen the message box is a part of, as a new session's, until Send shows. */
	const showSend = (field: HTMLElement) => {
		const send = sendOf(field)?.getBoundingClientRect();
		if (send === undefined) return;
		for (let box = field.closest("[data-composer]")?.parentElement; box; box = box.parentElement)
			if (/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight) {
				const under = send.bottom + AIR - Math.min(innerHeight - covered, box.getBoundingClientRect().bottom);
				if (under > 0) box.scrollTop += under;
				return;
			}
	};
	/** `midPress`: a press finds its place in the text yet, so the text isn't scrolled. */
	const look = (midPress = false) => {
		clearTimeout(waiting);
		covered = 0;
		const shorter = measured();
		const field = document.activeElement;
		inset = root.style.getPropertyValue(INSET);
		const told = Number.parseFloat(inset) >= KEYBOARD_MIN;
		if (!(active() || overlaid()) || !takesTyping(field)) {
			opened = false;
			turnedUp = false;
			mark(undefined);
			say(undefined);
		} else if (shorter && viewport && !told) {
			// Pi sees it as well, and marks its message box itself; not on a phone turned with the keyboard up.
			if (turnedUp) mark(field.closest("[data-composer]") ?? undefined);
			else box = undefined;
			// iOS scrolls a page it has already shortened for the keyboard (WebKit bug 336534): a gap above the keyboard.
			if (!framed && scrollY > 0 && root.clientHeight < tallestPage - KEYBOARD_MIN && viewport.scale === 1)
				scrollTo({ left: 0, top: 0, behavior: "instant" });
			const { offsetTop, height, scale } = viewport;
			// Zoomed in, most of the page is out of sight for another reason.
			covered = scale === 1 ? Math.max(0, root.clientHeight - offsetTop - height) : 0;
			sayFor(field, "measured", scale === 1 ? offsetTop : 0, covered);
			root.toggleAttribute(LOW, height * scale < LOW_ROOM);
			raise(field);
			// A long text that got less room may have cut off the line just tapped: it shows its caret, once.
			const room = `${innerWidth} ${Math.round(height)}`;
			if ((settled?.field !== field || settled.room !== room) && isDocked(field)) showCaret(field);
			settled = { field, room };
			showSend(field);
		} else if (assumes && opened && !told) {
			mark(field.closest("[data-composer]") ?? undefined);
			sayFor(field, "assumed", (viewport?.scale ?? 1) === 1 ? outOfSight() : 0);
			raise(field);
			if (!midPress) {
				showSend(field);
				follow(field);
			}
		} else {
			mark(undefined);
			say(undefined);
		}
		if (said === undefined) {
			settled = undefined;
			root.removeAttribute(LOW);
			raise(null);
		}
		hold(framed && active() && takesTyping(field) && !told);
	};
	/** Holds the page Pi is in while a field is written in, or lets it go. */
	const hold = (holds: boolean) => {
		if (!holds) {
			holding?.abort();
			holding = undefined;
		} else if (holding === undefined) {
			holding = new AbortController();
			holdPage(holding.signal);
		}
	};
	/**
	 * While typing, iOS moves the outer page until the caret shows, and the root's scroll padding below it: here the rest
	 * of what the field stands in. So a page moved by a finger, or a keyboard grown taller, is put right by the next key.
	 */
	const follow = (field: HTMLElement) => {
		const caret = showCaret(field);
		const { bottom } = shown(field);
		const foot = isDocked(field) || innerHeight - bottom < KEYBOARD_MIN ? footOf(field) : bottom;
		const room = caret === undefined ? foot - bottom + 12 : foot - caret + 4;
		// The caret's own line has to fit above it.
		const most = innerHeight - outOfSight() - LINE;
		const padding = `${Math.max(0, Math.round(Math.min(room, most)))}px`;
		if (root.style.scrollPaddingBottom !== padding) root.style.scrollPaddingBottom = padding;
	};
	/** Lets the phone see `field` so that it brings the page's lower edge onto its keyboard (`aim.ts`). */
	const show = (field: HTMLElement) => {
		unaim();
		// The phone takes the box as it is now or, from iOS 27 on, as it is once the press is over. Where the message box is
		// too tall for the room above the keyboard, it gets its lower form at once, though the press isn't over.
		if (assumes && opened && shown(field).top < outOfSight()) look(true);
		const end = aim(field, footOf(field), () => {
			aimed = undefined;
			if (document.activeElement !== field) return;
			if (said !== undefined && root.getAttribute(SAYS) === "assumed") follow(field);
			else showCaret(field);
		});
		if (end === undefined) return;
		aimed = field;
		unaim = () => {
			aimed = undefined;
			end();
		};
	};
	/** Looks at the page as it is without `aim`, which then goes by where the message box stands now. */
	const lookAnew = () => {
		const field = aimed;
		unaim();
		look();
		if (field === undefined || field !== document.activeElement) return;
		// The box may have become lower with the focus (Android, on its side).
		if (!assumes) showCaret(field);
		show(field);
	};
	const lookSoon = () => {
		clearTimeout(waiting);
		waiting = setTimeout(lookAnew, 0);
	};
	const changes = new MutationObserver(() => {
		if (said !== undefined && (!said.isConnected || root.style.getPropertyValue(INSET) !== inset)) look();
	});

	/** The message box grows as it is written in. */
	const grows = new ResizeObserver(() => {
		if (said === undefined) return;
		// Pi, which took the turned page for a whole one, took its mark away just now.
		if (turnedUp && box?.hasAttribute(PI_SAYS) === false) lookSoon();
		showSend(said);
		if (root.getAttribute(SAYS) === "assumed" && aimed === undefined) follow(said);
	});

	for (const type of PRESS)
		addEventListener(
			type,
			(event) => {
				if (!event.isTrusted) return;
				pressing = true;
				pressOver.port2.postMessage(undefined);
			},
			{ capture: true, passive: true, signal },
		);
	document.addEventListener(
		"focusin",
		({ target }) => {
			opened ||= pressing;
			// Not at once: the rest of the press must meet the page it was aimed at.
			lookSoon();
			if (!framed || !active() || !takesTyping(target as Element)) return;
			const field = target as HTMLElement;
			if (isDocked(field)) {
				// Android looks once its keyboard is up: after the press, which finds its place in the text by the box as it was.
				if (assumes) show(field);
				else aimed = field;
				return;
			}
			// A script that focuses another field with `preventScroll` may do so while it is out of sight, on its way to its
			// place (Base UI in a sheet): focused once more in the same press, before iOS from 27 on acts on the first, it is
			// shown there. Nothing else happens, as it has the focus already.
			queueMicrotask(() => {
				if (document.activeElement === field) field.focus();
			});
		},
		{ capture: true, signal },
	);
	document.addEventListener("focusout", lookSoon, { capture: true, signal });
	// The press is over with its click: before iOS measures the field, to move the page. A tap in a field a script had
	// focused opens the keyboard, too.
	addEventListener(
		"click",
		({ isTrusted, target }) => {
			if (!isTrusted) return;
			opened ||= document.activeElement?.contains(target as Node) === true;
			lookAnew();
		},
		{ signal },
	);
	// Radius's own page took the focus, or the phone left it: the keyboard is gone, the field keeps the focus here.
	addEventListener(
		"blur",
		({ target }) => {
			if (target !== window) return;
			opened = false;
			lookSoon();
		},
		{ signal },
	);
	document.addEventListener("visibilitychange", lookSoon, { signal });
	// A real keyboard's key, which `active` heard just now.
	document.addEventListener("keydown", () => said !== undefined && !active() && lookSoon(), { signal });
	document.addEventListener(
		"selectionchange",
		() => said !== undefined && root.getAttribute(SAYS) === "assumed" && follow(said),
		{ signal },
	);
	let wasUpright = innerHeight > innerWidth;
	addEventListener(
		"resize",
		() => {
			lookSoon();
			const upright = innerHeight > innerWidth;
			if (upright === wasUpright) return;
			wasUpright = upright;
			if (!assumes || said === undefined || !isDocked(said)) return;
			// Turned, the phone shows the caret alone.
			const field = said;
			clearTimeout(turning);
			turning = setTimeout(() => {
				if (said === field && document.activeElement === field) refocus(field);
			}, TURN_MS);
		},
		{ signal },
	);
	viewport?.addEventListener("resize", () => look(), { signal });
	viewport?.addEventListener("scroll", () => look(), { signal });
	root.toggleAttribute(HERE, assumes);
	root.toggleAttribute(FRAMED, framed);
	const preventScroll = framed ? unpreventScroll(active) : undefined;
	look();

	return () => {
		life.abort();
		pressOver.port1.close();
		preventScroll?.();
		unaim();
		hold(false);
		raise(null);
		root.removeAttribute(HERE);
		root.removeAttribute(FRAMED);
		root.removeAttribute(LOW);
		clearTimeout(waiting);
		clearTimeout(turning);
		mark(undefined);
		say(undefined);
	};
}

/**
 * Takes `preventScroll` out of the focus of a message's text, until the returned function is called: with it the phone
 * doesn't move the page, and the field stays under the keyboard. Before the focus, not by a second one after it: up to
 * iOS 26 the phone goes by the first alone.
 */
function unpreventScroll(active: () => boolean): () => void {
	const { prototype } = HTMLElement;
	const { focus } = prototype;
	const showing = function (this: HTMLElement, options?: FocusOptions) {
		const shows = options?.preventScroll === true && active() && takesTyping(this) && isDocked(this);
		focus.call(this, shows ? { ...options, preventScroll: false } : options);
	};
	prototype.focus = showing;
	return () => {
		// Another's wrapper around this one stays.
		if (prototype.focus === showing) prototype.focus = focus;
	};
}

/**
 * Has the phone, its keyboard up, look at `field` anew: it does so for a field that takes the focus from another one, and
 * asks for no tap while the keyboard is up. The caret stays.
 */
function refocus(field: HTMLElement): void {
	const restoreCaret = caretOf(field);
	const other = document.createElement("input");
	other.tabIndex = -1;
	other.setAttribute("aria-hidden", "true");
	other.style.cssText =
		"position:fixed;bottom:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px";
	document.body.append(other);
	other.focus();
	field.focus();
	other.remove();
	restoreCaret();
}

/** Send of the message box `field` is in, or Stop in its place. */
function sendOf(field: Element | null): Element | null {
	return field?.closest("[data-composer]")?.querySelector(SEND) ?? null;
}
