// The server's part: registers the list of sessions with their marks the picker names (`lists.ts`).

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveSelections } from "@earendil-works/pi-roam/v1/server";
import { RecentSessions } from "./lists.ts";

export default defineFacet((host) => {
	serveSelections(host, [RecentSessions]);
});
