// A command that ends in time answers as bash without this plugin does, compared with a plain Pi call by call.
import assert from "node:assert/strict";
import { it } from "node:test";
import { bash, call, context, say, transcript, type World, world } from "./world.ts";

const COMMANDS: readonly Record<string, unknown>[] = [
	{ command: "echo out; echo err >&2" },
	{ command: "echo before; exit 3" },
	{ command: "echo start; sleep 5", timeout: 0.3 },
	{ command: "seq 1 3000 | sed 's/^/line /' | grep -v 9" },
	{ command: "nonexistent-command-xyz" },
	{ command: "true" },
	{ command: "true", timeout: -1 },
];

async function results(w: World): Promise<unknown[]> {
	const all: unknown[] = [];
	for (const args of COMMANDS) {
		w.h.respond([bash(args), say("ok")]);
		assert.equal((await w.h.ask("Run it.", context)).status, "done");
		const { isError, text } = w.h.results().at(-1)!;
		all.push([isError, text.replace(/\/tmp\/\S+/g, "<file>")]);
	}
	// And what a script gets, value or error.
	const code = `const one = await tools.bash({ command: "echo hi" }); let two; try { two = await tools.bash({ command: "echo no; exit 4" }); } catch (error) { two = error.message; } return { one, two };`;
	w.h.respond([call("codemode", { code }), say("ok")]);
	await w.h.ask("Script.", context);
	all.push(
		w.h
			.results()
			.at(-1)!
			.text.replace(/Wall time .*/, "Wall time"),
	);
	return all;
}

it("answers quick commands, exit codes, errors and timeouts as plain bash does", async () => {
	const plain = await world({ plugin: false });
	const expected = await results(plain).finally(() => plain.close());
	const w = await world();
	try {
		const got = await results(w);
		for (const [at, each] of got.entries())
			assert.ok(
				JSON.stringify(each) === JSON.stringify(expected[at]),
				`call ${at}: ${JSON.stringify(each).slice(-300)}`,
			);
		assert.equal(got.length, expected.length);
		assert.equal(w.h.errors.length, 0);
		// No message came of any of them.
		assert.ok(!(await transcript(w.h)).some(([, text]) => text.includes("Background bash")));
	} finally {
		await w.close();
	}
});
