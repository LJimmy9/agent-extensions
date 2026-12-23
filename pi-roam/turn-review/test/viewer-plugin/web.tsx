// A viewer as another plugin adds one, for `.stl` files: it counts on the page how many are there, and fails for an
// empty file.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import { type FileViewerProps, fileViewer } from "@earendil-works/pi-roam/v1/web/files";
import { useEffect } from "react";

const testViewer = plugin("jl.turn-review-test-viewer");
const messages = testViewer.messages({ en: { title: "Box" } });
const counts = window as { boxes?: number };

export default defineFacet((_host, self) => {
	fileViewer(self, {
		viewer: "jl.turn-review-test-viewer.box",
		title: messages.message("title"),
		extensions: ["stl"],
		holds: "bytes",
		component: Box,
	});
});

function Box({ file, onStatus }: FileViewerProps) {
	useEffect(() => {
		counts.boxes = (counts.boxes ?? 0) + 1;
		onStatus(file.size === 0 ? { kind: "failed", text: "An empty box." } : { kind: "shown" });
		return () => {
			counts.boxes = (counts.boxes ?? 1) - 1;
		};
	}, [file, onStatus]);
	return <div data-box={file.name}>{file.size}</div>;
}
