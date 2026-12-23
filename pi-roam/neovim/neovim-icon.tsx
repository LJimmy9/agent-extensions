// The pane's icon: Neovim's N, drawn as its two leaning halves, at the weight and size of Pi's own icons beside it. Drawn
// here since Pi's icons have none.

import type { SVGProps } from "react";

export function NeovimIcon(props: SVGProps<SVGSVGElement>) {
	return (
		<svg aria-hidden="true" fill="currentColor" height={20} viewBox="0 -960 960 960" width={20} {...props}>
			<path d="M176-228v-438l126-126v252l-54-79v267l54 54v126L176-228Zm482-564 126 126v438L658-102 302-638v-154l356 536v-536Z" />
		</svg>
	);
}
