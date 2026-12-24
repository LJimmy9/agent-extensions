// The shape of the test that once cost hours: it prints its results, leaves two detached headless Chromes and never
// exits. Arguments: a folder for the Chromes' profiles, and the Chrome to run (none: two detached `sleep`s instead).
import { spawn } from "node:child_process";
import { join } from "node:path";

const [folder, chrome] = process.argv.slice(2);
for (const n of [1, 2]) {
	const profile = join(folder, `profile-${n}`);
	const [program, ...args] = chrome
		? [
				chrome,
				"--no-sandbox",
				"--disable-gpu",
				"--remote-debugging-port=0",
				`--user-data-dir=${profile}`,
				"about:blank",
			]
		: ["sleep", "600"];
	spawn(program, args, {
		detached: true,
		stdio: "ignore",
		env: { ...process.env, LD_LIBRARY_PATH: process.env.CHROME_LIBS ?? "" },
	}).unref();
}
console.log("RESULTS: 12 passed");
setInterval(() => {}, 1000);
