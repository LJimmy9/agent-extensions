import { editor, nul, obj, opt, union } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { Location } from "@earendil-works/pi-roam/v1/harness";
import { containerPlugin } from "./plugin.ts";

/** A chat's container. `back`: where the chat worked before. */
export const ContainerKind = containerPlugin.thing("container", {
	implements: Machine,
	version: 1,
	make: { atLeast: editor, for: "people" },
	input: obj({ back: opt(Location) }),
	state: { back: union([Location, nul()]) },
	ticks: {},
});
