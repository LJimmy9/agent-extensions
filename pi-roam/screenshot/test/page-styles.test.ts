// What of a stylesheet is settled for a picture without a page: selectors, files, text in XML. The rest needs a real
// browser (README, "Develop").

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { escaped } from "../page-copy.ts";
import { inlineUrls, MARK, markedSelector } from "../page-styles.ts";

describe("markedSelector", () => {
	const marked = (name: string) => `[${MARK}~="${name}"]`;

	it("marks the root and the pseudo-classes of the moment", () => {
		assert.equal(markedSelector(":root .a:hover"), `${marked("root")} .a${marked("hover")}`);
		assert.equal(
			markedSelector(".a:has(:focus-within, :focus)"),
			`.a:has(${marked("focus-within")}, ${marked("focus")})`,
		);
	});

	it("leaves pseudo-elements, escaped classes and longer names alone", () => {
		for (const selector of [".a::target-text", ".hover\\:underline", ".a:focusable", ".a:first-child"])
			assert.equal(markedSelector(selector), selector);
	});
});

describe("inlineUrls", () => {
	const asked: string[] = [];
	const inline = async (url: string) => {
		asked.push(url);
		return url.endsWith("gone.png") ? undefined : "data:image/png;base64,AA==";
	};

	it("puts each file in, relative to its stylesheet, once each", async () => {
		const css = "a{mask:url(\"../a.svg\")}b{background:url(../a.svg), url('x y.png')}";
		assert.equal(
			await inlineUrls(css, "https://pi.test/css/one.css", inline),
			'a{mask:url("data:image/png;base64,AA==")}b{background:url("data:image/png;base64,AA=="), url("data:image/png;base64,AA==")}',
		);
		assert.deepEqual([...new Set(asked)].sort(), ["https://pi.test/a.svg", "https://pi.test/css/x%20y.png"]);
	});

	it("keeps references into the page and data addresses, and empties what is missing", async () => {
		const css = 'a{clip-path:url(#c);src:url("data:font/woff2;base64,AA==");mask:url(gone.png)}';
		assert.equal(
			await inlineUrls(css, "https://pi.test/", inline),
			'a{clip-path:url(#c);src:url("data:font/woff2;base64,AA==");mask:url("data:,")}',
		);
	});
});

describe("escaped", () => {
	it("keeps line breaks and drops what XML refuses", () => {
		assert.equal(
			escaped('<a href="x">&\n\u0000\ud800</a>'),
			"&lt;a href=&quot;x&quot;&gt;&amp;&#10;\ufffd&lt;/a&gt;",
		);
	});
});
