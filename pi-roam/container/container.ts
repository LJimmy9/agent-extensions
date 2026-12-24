// A chat's container: to Pi a machine, held in the chat and named by its id. Pi works in it through its own daemon,
// pi-env, which `podman exec` starts there.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { pluginFile } from "@earendil-works/chord/plugins";

const IMAGE = "localhost/pi-container";
const DAEMON = "/usr/local/bin/pi-env";
const nameOf = (container: string) => `pi-${container}`;
const podman = (...args: string[]) => promisify(execFile)("podman", args, { maxBuffer: 64 * 1024 * 1024 });

/** Builds the image first: minutes the first time, then nothing to do. `daemon`: the file of pi-env for Linux. */
export async function create(container: string, daemon: string): Promise<void> {
	await podman("build", `--tag=${IMAGE}`, dirname(pluginFile("Containerfile")));
	const gpu = ["/etc/cdi/nvidia.yaml", "/run/cdi/nvidia.yaml"].some(existsSync);
	const name = nameOf(container);
	await podman("create", "--network=host", ...(gpu ? ["--device=nvidia.com/gpu=all"] : []), `--name=${name}`, IMAGE);
	await podman("cp", daemon, `${name}:${DAEMON}`);
}

export const remove = (container: string) => podman("rm", "--force", "--ignore", "--time=0", nameOf(container));

/** What a `Connection` to the container takes. Connecting starts it. */
export const reach = (container: string) => ({
	command: async () => {
		await podman("start", nameOf(container));
		return ["podman", "exec", "--interactive", nameOf(container), DAEMON];
	},
});
