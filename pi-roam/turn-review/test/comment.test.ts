import assert from "node:assert/strict";
import { it } from "node:test";
import { callReference, commentText, fileReference } from "../comment.ts";

const file = { path: "src/new.ts", previous: null, status: "added", added: 50, removed: 0 } as const;

it("names a file and what happened to it", () => {
	assert.equal(fileReference(file), "`src/new.ts` (added, +50)");
	assert.equal(fileReference({ ...file, status: "modified", removed: 2 }), "`src/new.ts` (+50 −2)");
	const moved = { ...file, status: "renamed", previous: "old.ts", added: 0 } as const;
	assert.equal(fileReference(moved), "`src/new.ts` (renamed from `old.ts`)");
});

it("names a call by who gives its tool and its line", () => {
	const call = { name: "bash", status: "error", ms: 2000 } as const;
	assert.equal(callReference(call, "sleep 2"), "Tool call Pi bash: `sleep 2` (failed, 2.0 s)");
	assert.equal(callReference({ ...call, status: "ok", ms: null }, "echo `a`"), "Tool call Pi bash: `` echo `a` ``");
	const nested = { name: "pi__subagents__tools__list", status: "ok", ms: 3 } as const;
	assert.equal(
		callReference(nested, "list", "Look things up"),
		"Tool call Pi Subagents list, in the script `Look things up` (3 ms)",
	);
});

it("is a paragraph of its own after what is written", () => {
	assert.equal(commentText("`a`", " why \n", true), "> `a`\n\nwhy");
	assert.equal(commentText("`a`", "why", false), "\n\n> `a`\n\nwhy");
});
