// What the tests of whole turns share: the calls a stand-in model makes, and a turn's files in short.

import type { ChangedFile } from "../own.ts";

export type Call = readonly [tool: string, args: Record<string, unknown>];
export const edit = (path: string, oldText: string, newText: string): Call => [
	"edit",
	{ path, edits: [{ oldText, newText }] },
];
export const write = (path: string, content: string): Call => ["write", { path, content }];
export const bash = (command: string): Call => ["bash", { command }];
/** A script that makes `calls`, one after the other. */
export const script = (...calls: readonly Call[]): Call => [
	"codemode",
	{ code: calls.map(([name, args]) => `await tools.${name}(${JSON.stringify(args)});`).join("\n") },
];

export const brief = (files: readonly ChangedFile[]) =>
	files.map(({ path, status, added, removed }) => [path, status, added, removed]);
