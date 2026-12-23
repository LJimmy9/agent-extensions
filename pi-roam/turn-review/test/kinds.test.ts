// A call's kind and pace.

import assert from "node:assert/strict";
import { it } from "node:test";
import { fileKindOf, kindOf, kindOfScript, lasted, originOf, paceOf } from "../kinds.ts";

it("tells a tool's kind by its name", () => {
	const kinds = [
		"bash",
		"read",
		"write",
		"mcp search web_search",
		"subagents tools spawn",
		"context tools search",
		"x",
	];
	assert.deepEqual(kinds.map(kindOf), ["command", "read", "edit", "web", "agent", "search", "other"]);
	assert.equal(kindOf("pi__html_widgets__widget__read"), "made");
	assert.equal(kindOf("pi__control__plugins__apply"), "pi");
});

it("gives a script the kind its calls share", () => {
	assert.equal(kindOfScript(["bash", "bash"]), "command");
	assert.equal(kindOfScript(["bash", "read"]), "script");
	assert.equal(kindOfScript([]), "script");
});

it("tells how long, and whether that is long", () => {
	const all = [999, 1000, 9999, 10_000, 59_999, 60_000, 125_400];
	assert.deepEqual(all.map(paceOf), ["fast", "usual", "usual", "slow", "slow", "long", "long"]);
	assert.deepEqual([999, 1000, 59_999, 125_400].map(lasted), ["999 ms", "1.0 s", "1 min 0 s", "2 min 5 s"]);
});

it("tells a file's kind by its name", () => {
	const paths = [
		"a/b.tsx",
		"a/turn.module.css",
		"package.json",
		"README.md",
		"x.d/logo.SVG",
		".gitignore",
		"run.sh",
		"a/bin",
	];
	assert.deepEqual(paths.map(fileKindOf), ["code", "style", "data", "text", "image", "data", "script", "file"]);
});

it("tells who gives a tool", () => {
	const names = ["bash", "pi__subagents__tools__spawn", "pi__control__plugins__apply", "mcp__search__web_search"];
	assert.deepEqual(
		names.map(originOf).map(({ from, tool }) => `${from}: ${tool}`),
		["Pi: bash", "Pi Subagents: spawn", "Pi Control: plugins apply", "MCP Search: web_search"],
	);
});
