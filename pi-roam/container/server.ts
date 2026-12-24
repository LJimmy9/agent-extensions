// Makes, reaches and deletes the containers for Pi's Files and terminals.

import { defineFacet, nul, union } from "@earendil-works/pi-roam/v1";
import { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	Connection,
	connectionFetch,
	piEnvDaemons,
	placedFolder,
	RemoteExecutionEnv,
	remoteUploadsDir,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	keptTerminals,
	MachineHosts,
	machineGone,
	machineStatus,
} from "@earendil-works/pi-roam/v1/server/environments";
import { create, reach, remove } from "./container.ts";
import { ContainerKind } from "./contract.ts";
import { containerPlugin } from "./plugin.ts";

const Back = containerPlugin.thingValue(ContainerKind, "back", {
	version: 1,
	schema: union([Location, nul()]),
	empty: null,
});

export default defineFacet((host, self) => {
	thingServer(host, ContainerKind, {
		values: [Back],
		implement: ({ thing, self }) => ({ status: machineStatus(self, thing), back: Back.at(self, thing).value }),
		making: async ({ thing, input }, ctx) => {
			const daemon = piEnvDaemons().for({ platform: "linux", arch: process.arch === "arm64" ? "arm64" : "x64" });
			if (!daemon) throw new Error("container: this Pi has no pi-env for Linux");
			await Back.start(thing, input.back ?? null, ctx);
			await create(thing, daemon);
		},
		deleted: async (thing, ctx) => {
			await machineGone(thing, ctx);
			await remove(thing);
		},
	});

	self.contribute(MachineHosts, {
		kind: ContainerKind.name,
		connect: async (thing, context) => {
			const connection = new Connection(reach(thing));
			try {
				const info = await connection.info(context.abortSignal);
				const env = new RemoteExecutionEnv({ connection, id: thing, cwd: "/work" });
				const home = await placedFolder(env, info.home, context);
				if (!home.ok) throw home.error;
				const http = connectionFetch(connection);
				return {
					host: {
						env,
						hidden: [],
						platform: "posix",
						home: home.value,
						uploads: remoteUploadsDir(info),
						terminals: keptTerminals(connection),
						fetch: http.fetch,
					},
					close: () => {
						http.close();
						void connection.close();
					},
				};
			} catch (error) {
				void connection.close();
				throw error;
			}
		},
	});

	// No forward carrier (`ForwardCarriers`): a container's ports are This device's, and a carrier isn't told who asks,
	// so it couldn't check that they may use This device. Those who may, forward the port there.
});
