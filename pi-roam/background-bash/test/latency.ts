// What this plugin adds to a short command, and to a script with one: `true` 60 times in one turn, on a plain Pi and
// with the plugin.
// Run: npm run latency
import { bash, call, context, say, world } from "./world.ts";

const CALLS = 60;
const COMMAND = {
	bash: bash({ command: "true" }),
	script: call("codemode", { code: "await tools.bash({ command: 'true' })" }),
};
const ROUNDS = (Object.keys(COMMAND) as (keyof typeof COMMAND)[]).flatMap((what) =>
	[false, true, false, true].map((plugin) => ({ what, plugin })),
);
for (const { what, plugin } of ROUNDS) {
	const w = await world({ plugin });
	try {
		const at: number[] = [];
		const step = () => {
			at.push(performance.now());
			return COMMAND[what];
		};
		w.h.respond([
			...Array.from({ length: CALLS }, () => step),
			() => {
				at.push(performance.now());
				return say("ok");
			},
		]);
		await w.h.ask("Go.", context);
		// The first ones warm up.
		const each = at.slice(11).map((time, index) => time - at[index + 10]!);
		each.sort((a, b) => a - b);
		const part = (share: number) => each[Math.floor(each.length * share)]!.toFixed(1);
		console.log(
			`${what} ${plugin ? "with the plugin" : "plain          "} median ${part(0.5)} ms, p90 ${part(0.9)} ms a turn`,
		);
	} finally {
		await w.close();
	}
}
process.exit(0);
