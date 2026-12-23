// The mark on Quote's buttons and on what is quoted.

/**
 * A filled quote mark: the outline of Material Symbols' `format_quote` (Apache-2.0) without its counters. Drawn here: a
 * plugin's page code may import only the host packages, and Pi Roam's icons don't include this one.
 */
export function FormatQuoteIcon({
	size,
	className,
}: {
	readonly size: number;
	readonly className?: string | undefined;
}) {
	return (
		<svg
			aria-hidden="true"
			className={className}
			fill="currentColor"
			height={size}
			viewBox="0 -960 960 960"
			width={size}
		>
			<path d="m253-288 74-129q-47 0-83-37.31-36-37.3-36-89.69 0-54 37-91t91-37q54 0 91 37t37 91q0 15-4.5 30.5T446-481L336-288h-83Zm288 0 74-129q-47 0-83-37.31-36-37.3-36-89.69 0-54 37-91t91-37q54 0 91 37t37 91q0 17-4.5 33T735-481L624-288h-83Z" />
		</svg>
	);
}
