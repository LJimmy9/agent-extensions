// The card's scroll bar: wide enough for a thumb to drag, the name of the file or call it passes beside it. It moves
// its own elements as the card scrolls, drawing nothing anew.

import { type PointerEvent, useEffect, useRef } from "react";
import styles from "./turn-review.module.css";

/** The least height (px) of its handle, and how far past the handle a press still takes it where it is. */
const HANDLE = 44;
const AROUND = 8;

export function ScrollRail({ body }: { readonly body: { readonly current: HTMLElement | null } }) {
	const rail = useRef<HTMLDivElement>(null);
	const handle = useRef<HTMLDivElement>(null);
	const tip = useRef<HTMLSpanElement>(null);
	/** Where on the handle the finger holds it; none while it doesn't. */
	const held = useRef<number>(undefined);
	useEffect(() => {
		const element = body.current;
		if (element === null) return;
		const draw = () => {
			if (rail.current === null || handle.current === null || tip.current === null) return;
			const { scrollHeight, clientHeight, scrollTop } = element;
			const far = scrollHeight - clientHeight;
			rail.current.hidden = far < 4;
			if (far < 4) return;
			const room = rail.current.clientHeight;
			const height = Math.max(HANDLE, (room * clientHeight) / scrollHeight);
			const top = ((room - height) * Math.min(1, Math.max(0, scrollTop / far))) | 0;
			handle.current.style.height = `${height}px`;
			handle.current.style.top = `${top}px`;
			if (held.current === undefined) return;
			tip.current.style.top = `${Math.min(room - 16, Math.max(16, top + height / 2))}px`;
			const line = element.getBoundingClientRect().top + 20;
			const passed = Array.from(element.querySelectorAll("[data-review-name]")).findLast(
				(part) => part.checkVisibility() && part.getBoundingClientRect().top <= line,
			);
			tip.current.textContent = passed?.getAttribute("data-review-name") ?? "";
		};
		element.addEventListener("scroll", draw, { passive: true });
		const size = new ResizeObserver(draw);
		const watch = () => {
			size.disconnect();
			size.observe(element);
			for (const part of element.children) size.observe(part);
		};
		const parts = new MutationObserver(watch);
		parts.observe(element, { childList: true });
		watch();
		return () => {
			element.removeEventListener("scroll", draw);
			size.disconnect();
			parts.disconnect();
		};
	}, [body]);
	const to = (event: PointerEvent) => {
		const [bar, element, thumb] = [rail.current, body.current, handle.current];
		if (held.current === undefined || bar === null || element === null || thumb === null) return;
		const top = event.clientY - bar.getBoundingClientRect().top - held.current;
		const share = top / Math.max(1, bar.clientHeight - thumb.offsetHeight);
		element.scrollTop = share * (element.scrollHeight - element.clientHeight);
	};
	const release = () => {
		held.current = undefined;
		rail.current?.removeAttribute("data-held");
	};
	return (
		<div
			aria-hidden="true"
			className={styles.rail}
			onLostPointerCapture={release}
			onPointerDown={(event) => {
				if (rail.current === null || handle.current === null) return;
				event.preventDefault();
				rail.current.setPointerCapture(event.pointerId);
				const { offsetTop, offsetHeight } = handle.current;
				const at = event.clientY - rail.current.getBoundingClientRect().top - offsetTop;
				held.current = at >= -AROUND && at <= offsetHeight + AROUND ? at : offsetHeight / 2;
				rail.current.setAttribute("data-held", "");
				to(event);
			}}
			onPointerMove={to}
			ref={rail}
		>
			<div className={styles.handle} ref={handle} />
			<span className={styles.tip} ref={tip} />
		</div>
	);
}
