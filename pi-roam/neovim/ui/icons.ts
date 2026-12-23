// The icons of the file viewer and the finder: private-use characters that no font here draws. One family, in the manner
// of the Material Symbols in Pi's own Files pane: an outline of one weight with square ends and small round corners, on a
// grid of 16 by 16. Straight lines lie on halves, so an outline of one pixel is sharp. The languages are signs a
// programmer reads at 14 pixels (letters, brackets), not logos.

/** The side of the square icons are drawn on. */
export const ICON_GRID = 16;
/** How thick their outline is, on that grid. */
export const ICON_STROKE = 1.2;

/** The first icon's character; build the others by adding the number each has below. */
const FIRST = 0x10f100;

export interface Icon {
	/** Drawn as an outline. */
	readonly lines: string;
	/** Filled. */
	readonly solid?: string;
}

const S =
	"a1.75 1.75 0 0 0-1.75-1.75h-1.5a1.75 1.75 0 0 0 0 3.5h1.5a1.75 1.75 0 0 1 0 3.5h-1.5a1.75 1.75 0 0 1-1.75-1.75";
const PAGE = "M9.5 1.5h-5a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-9zv3h3";

/** By number: the order is a contract with nvim/lua/pi/icons.lua. New ones go to the end. */
const ICONS: readonly Icon[] = [
	// 00 folder
	{ lines: "M1.5 11.5v-7a1 1 0 0 1 1-1h3.75l2 2h5.25a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" },
	// 01 parent folder
	{ lines: "M13.5 12.5h-5a2 2 0 0 1-2-2v-7M2.75 7.25 6.5 3.5l3.75 3.75" },
	// 02 file
	{ lines: PAGE },
	// 03 text
	{ lines: `${PAGE}M5.5 8.5h5M5.5 11.5h5` },
	// 04 markdown
	{ lines: "M1.5 12V4.5h.25L4.5 8l2.75-3.5h.25V12M12 4v7.5M9.25 8.75 12 11.5l2.75-2.75" },
	// 05 code
	{ lines: "M5.5 4 1.5 8l4 4M10.5 4l4 4-4 4" },
	// 06 typescript
	{ lines: `M1 4.5h6.5M4.25 4.5V12M14.5 6.25${S}` },
	// 07 javascript
	{ lines: `M6.5 4v5.5a2 2 0 0 1-2 2h-.75a2 2 0 0 1-2-2M14.5 6.25${S}` },
	// 08 react
	{
		lines:
			"M14.5 8c0 1.4-2.9 2.5-6.5 2.5S1.5 9.4 1.5 8 4.4 5.5 8 5.5s6.5 1.1 6.5 2.5z" +
			"M11.25 13.63c-1.21.700-3.62-1.26-5.42-4.38S3.54 3.07 4.75 2.37s3.62 1.26 5.42 4.38 2.29 6.18 1.08 6.88z" +
			"M4.75 13.63c-1.21-.7-.72-3.76 1.08-6.88s4.21-5.08 5.42-4.38.720 3.76-1.08 6.88-4.21 5.08-5.42 4.38z",
		solid: "M9 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0z",
	},
	// 09 html
	{ lines: "M4.5 5l-3 3 3 3M11.5 5l3 3-3 3M9.25 3l-2.5 10" },
	// 0a css
	{ lines: "M6.5 2.5l-1.5 11M11 2.5l-1.5 11M2.5 5.5h11.5M2 10.5h11.5" },
	// 0b json
	{
		lines:
			"M6.5 2.5h-1a2 2 0 0 0-2 2v2A1.5 1.5 0 0 1 2 8a1.5 1.5 0 0 1 1.5 1.5v2a2 2 0 0 0 2 2h1" +
			"M9.5 2.5h1a2 2 0 0 1 2 2v2A1.5 1.5 0 0 0 14 8a1.5 1.5 0 0 0-1.5 1.5v2a2 2 0 0 1-2 2h-1",
	},
	// 0c lua
	{
		lines: "M12.5 9a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0zM10.5 7.25a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0z",
		solid: "M15 2.75a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z",
	},
	// 0d python
	{
		lines:
			"M8 4.5H3.5a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h1.5V9.5A1.5 1.5 0 0 1 6.5 8h3A1.5 1.5 0 0 0 11 6.5v-3a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v1" +
			"M8 11.5h4.5a2 2 0 0 0 2-2v-2a2 2 0 0 0-2-2H11M5 10.5v2a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2v-1",
	},
	// 0e rust
	{
		lines: "M13 8A5 5 0 1 1 3 8a5 5 0 0 1 10 0zM8 3V1M8 15v-2M3 8H1M15 8h-2M4.46 4.46 3.05 3.05M12.95 12.95l-1.41-1.41M4.46 11.54l-1.41 1.41M12.95 3.05l-1.41 1.41",
	},
	// 0f go
	{
		lines: "M6.75 5.9A3 3 0 0 0 4.5 4.5h-.25a3 3 0 0 0-3 3v1a3 3 0 0 0 6 0V8H4.5M15 7.5v1a2.75 3 0 0 1-5.5 0v-1a2.75 3 0 0 1 5.5 0z",
	},
	// 10 shell
	{ lines: "M2.5 4l4 4-4 4M8.5 12.5h5.5" },
	// 11 settings
	{
		lines: "M1.5 4.5h6M11.5 4.5h3M1.5 11.5h3M8.5 11.5h6M11.5 4.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM8.5 11.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z",
	},
	// 12 lock file
	{
		lines: "M4.5 6.5h7a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1zM5.5 6.5V4.5a2.5 2.5 0 0 1 5 0v2",
		solid: "M9 10a1 1 0 1 1-2 0 1 1 0 0 1 2 0z",
	},
	// 13 git
	{
		lines:
			"M6 3.5a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0zM6 12.5a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0zM13.5 5a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0z" +
			"M4.25 5.25v5.5M11.75 6.75V7a2 2 0 0 1-2 2h-3.5a2 2 0 0 0-2 2",
	},
	// 14 image
	{
		lines: "M3 2.5h10a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM2.25 12l3.75-4.5 3 3.5 1.75-2 3 3.25",
		solid: "M12 5.75a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0z",
	},
	// 15 media
	{ lines: "M14.5 8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0z", solid: "M6.25 5v6L11 8z" },
	// 16 archive
	{ lines: "M1.5 2.5h13v3.5h-13zM2.5 6v6.5a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V6M6 9.5h4" },
	// 17 data
	{
		lines: "M13.5 4c0 1.24-2.46 2.25-5.5 2.25S2.5 5.24 2.5 4 4.96 1.75 8 1.75 13.5 2.76 13.5 4zM2.5 4v8c0 1.24 2.46 2.25 5.5 2.25s5.5-1.01 5.5-2.25V4M2.5 8c0 1.24 2.46 2.25 5.5 2.25S13.5 9.24 13.5 8",
	},
	// 18 link
	{ lines: "M7 11.5H5a3.5 3.5 0 0 1 0-7h2M9 4.5h2a3.5 3.5 0 0 1 0 7H9M5.5 8h5" },
	// 19 search
	{ lines: "M11 6.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0zM9.75 9.75 14 14" },
	// 1a recent
	{ lines: "M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0zM8 4.5V8.25L10.75 10" },
	// 1b symbol
	{ lines: "M8 1.75 14.25 8 8 14.25 1.75 8z", solid: "M9.25 8a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0z" },
	// 1c key
	{
		lines: "M3 3.5h10a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 11V5A1.5 1.5 0 0 1 3 3.5zM5 9.5h6M4.5 6.5h1M7.5 6.5h1M10.5 6.5h1",
	},
	// 1d buffer
	{ lines: "M2.5 3.5h11a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM8.5 3.5v3h6" },
	// 1e c, c++
	{ lines: "M12.5 5.25A5.25 5.25 0 1 0 12.5 10.75" },
];

/** The icon a cell's text stands for. */
export function iconOf(text: string): Icon | undefined {
	// Private use, plane 16: always these two code units, so most text is told apart by its first.
	if (text.charCodeAt(0) !== 0xdbfc) return undefined;
	return ICONS[(text.codePointAt(0) as number) - FIRST];
}

/** The text of icon number `number`. */
export function iconText(number: number): string {
	return String.fromCodePoint(FIRST + number);
}

export const ICON_COUNT = ICONS.length;
