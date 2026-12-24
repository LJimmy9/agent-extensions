// Gives a chat's agents their tools in its container.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import {
	Connection,
	connectionFetch,
	openProcess,
	RemoteExecutionEnv,
	remoteUploadsDir,
} from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { reach } from "./container.ts";
import { ContainerKind } from "./contract.ts";
import { containerPlugin } from "./plugin.ts";

type Reached = { connection: Connection; http: ReturnType<typeof connectionFetch> };

export default defineFacet((host, self) => {
	thingHarness(self, ContainerKind);
	contribute(host, containerPlugin.id("machine"), (part) => {
		/** The connections by container: opened when first used, closed with the worker. */
		const opened = part.open(
			async () => new Map<string, Reached>(),
			async (all) => {
				for (const { connection, http } of all.values()) {
					http.close();
					void connection.close();
				}
			},
		);
		const at = (container: string): Reached => {
			const before = opened.value.get(container);
			if (before) return before;
			const connection = new Connection(reach(container));
			const reached = { connection, http: connectionFetch(connection) };
			opened.value.set(container, reached);
			return reached;
		};
		part.contribute(MachineEnvs, [
			{
				kind: ContainerKind.name,
				env: async (thing, _workspace, { folder }) =>
					new RemoteExecutionEnv({ connection: at(thing).connection, id: thing, cwd: folder }),
				process: async (thing, _workspace, { folder }, options) =>
					openProcess(at(thing).connection, { ...options, cwd: folder }),
				fetch: async (thing, _workspace, input, init) => at(thing).http.fetch(input, init),
				uploads: async (thing, _workspace, context) =>
					remoteUploadsDir(await at(thing).connection.info(context.abortSignal)),
			},
		]);
	});
});
