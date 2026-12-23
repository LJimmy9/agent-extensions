// What kind of file one is (`fileKindOf`) and what kind of tool a call used (`kindOf`), which their icons tell, and how long it took in words and as a pace
// (`lasted`, `paceOf`), which its color tells. Plain functions.

export type Kind =
	| "command"
	| "read"
	| "edit"
	| "script"
	| "web"
	| "search"
	| "agent"
	| "made"
	| "docs"
	| "pi"
	| "other";
export type Pace = "fast" | "usual" | "slow" | "long";

/** The first that a tool's name matches; names as `turns.ts` gives them ("html_widgets widget make"). */
const KINDS: readonly (readonly [RegExp, Kind])[] = [
	[/^(bash|terminals)\b/, "command"],
	[/^read$/, "read"],
	[/^(write|edit)$/, "edit"],
	[/^codemode$/, "script"],
	[/web|browser|fetch|chrome/, "web"],
	[/^(subagents|agent_to_agent|sessions)\b/, "agent"],
	[/^docs\b/, "docs"],
	[/^(html_widgets|markdown_documents|canvas|model_tools)\b/, "made"],
	[/search|grep|find|^context\b/, "search"],
	[/^(control|harness|providers|things|prompt|tools|coding|ports|public_address|mcp (files|server)|vcs)\b/, "pi"],
];

export function kindOf(name: string): Kind {
	const plain = name.replaceAll("__", " ").replace(/^pi /, "");
	return KINDS.find(([names]) => names.test(plain))?.[1] ?? "other";
}

/** A script's kind: that of the calls it made where they are all of one, else a script. */
export function kindOfScript(names: readonly string[]): Kind {
	const [kind, ...others] = new Set(names.map(kindOf));
	return kind === undefined || others.length > 0 ? "script" : kind;
}

/** Under a second is fast; from ten it is slow, from a minute long. */
export function paceOf(ms: number): Pace {
	return ms < 1000 ? "fast" : ms < 10_000 ? "usual" : ms < 60_000 ? "slow" : "long";
}

export function lasted(ms: number): string {
	if (ms < 1000) return `${ms} ms`;
	if (ms < 59_950) return `${(ms / 1000).toFixed(1)} s`;
	const seconds = Math.round(ms / 1000);
	return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

export type FileKind = "code" | "data" | "text" | "style" | "image" | "script" | "file";

const FILES: readonly (readonly [RegExp, FileKind])[] = [
	[/\.(md|mdx|markdown|txt|rst|adoc|pdf)$|^(readme|license|changelog|notice)$/, "text"],
	[/\.(jsonc?|json5|ya?ml|toml|ini|env|xml|csv|tsv|plist|lock|sql|conf)$|^\.[^.]+$/, "data"],
	[/\.(css|scss|sass|less)$/, "style"],
	[/\.(png|jpe?g|gif|webp|svg|ico|avif|heic|bmp)$/, "image"],
	[/\.(sh|bash|zsh|fish|ps1|bat)$|^(makefile|dockerfile)$/, "script"],
	[
		/\.(html?|vue|svelte|astro|[cm]?[jt]sx?|py|rb|go|rs|java|kts?|swift|[ch](pp|c|h)?|m|cs|php|lua|vim|ex|exs|zig|dart|scala|r)$/,
		"code",
	],
];

export function fileKindOf(path: string): FileKind {
	const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
	return FILES.find(([names]) => names.test(name))?.[1] ?? "file";
}

/** Who gives a tool, and its own name there: Pi itself or a plugin of it, an MCP server, another's plugin. */
export type Origin = { readonly from: string; readonly tool: string };

/** Reads a tool's whole name: `bash`, `pi__subagents__tools__spawn`, `mcp__search__web_search`. */
export function originOf(name: string): Origin {
	const [owner = "", plugin, ...rest] = name.split("__");
	if (plugin === undefined) return { from: "Pi", tool: name };
	if (owner === "mcp") return { from: `MCP ${titled(plugin)}`, tool: rest.join(" ") };
	// A plugin's only group of tools is often called just that.
	const tool = rest.filter((part) => part !== "tools" || rest.length === 1).join(" ");
	return { from: `${titled(owner)} ${titled(plugin)}`, tool: tool.replaceAll("_", " ") };
}

function titled(id: string): string {
	const words = id
		.replaceAll("_", " ")
		.replace(/^html\b/, "HTML")
		.replace(/^vcs$/, "VCS")
		.replace(/^mcp$/, "MCP");
	return words.charAt(0).toUpperCase() + words.slice(1);
}
