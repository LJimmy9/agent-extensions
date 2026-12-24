// A scrolling list over the page with the registered model viewer in each row, as another plugin's card mounts it.
// Below Pi's menus, as a card is.

import { defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type FileViewerProps, FileViewers, fileViewer, type ViewedFile } from "@earendil-works/pi-roam/v1/web/files";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

const listPlugin = plugin("test.models-list");
const messages = listPlugin.messages({ en: { title: "Models in a list" } });
const ROWS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

function List({ file, onStatus }: FileViewerProps) {
	const [open, setOpen] = useState<readonly number[]>([]);
	useEffect(() => onStatus({ kind: "shown" }), [onStatus]);
	return createPortal(
		<div data-list="" style={{ position: "fixed", inset: 0, zIndex: 0, overflow: "auto", background: "Canvas" }}>
			{ROWS.map((row) => (
				<div key={row} data-row={row}>
					<button
						onClick={() => setOpen(open.includes(row) ? open.filter((each) => each !== row) : [...open, row])}
						type="button"
					>
						Row {row}
					</button>
					{open.includes(row) ? <Row file={file} row={row} /> : null}
				</div>
			))}
			<div style={{ blockSize: "150vh" }} />
		</div>,
		document.body,
	);
}

function Row({ file, row }: { readonly file: ViewedFile; readonly row: number }) {
	const viewers = useRegistry(FileViewers);
	const [shown, setShown] = useState(false);
	const viewed = useMemo(() => ({ ...file, name: `row-${row}.glb` }), [file, row]);
	const Viewer = [...(viewers?.values() ?? [])].find(({ value }) => value.extensions.includes("glb"))?.value.component;
	return Viewer === undefined ? null : (
		<div hidden={!shown}>
			<Viewer file={viewed} onStatus={(status) => setShown(status.kind === "shown")} />
		</div>
	);
}

export default defineFacet((_host, self) => {
	fileViewer(self, {
		viewer: listPlugin.id("list"),
		title: messages.message("title"),
		extensions: ["list"],
		holds: "bytes",
		component: List,
	});
});
