// The plugin's texts people read.

import type { ModelFacts } from "./engine/contract.ts";
import { modelViewerPlugin } from "./plugin.ts";

type Counted = Pick<ModelFacts, "triangles" | "points" | "lines">;
type Size = ModelFacts["size"];

/** "1.2 × 0.4 × 2 m": three digits each, in the metric unit the longest side reads best in. */
function sizeIn(locale: string, size: Size, metres: boolean, units: string): string {
	const longest = Math.max(...size);
	const [unit, times] = !metres ? [units, 1] : longest < 0.01 ? ["mm", 1000] : longest < 1 ? ["cm", 100] : ["m", 1];
	const format = new Intl.NumberFormat(locale, { maximumSignificantDigits: 3 });
	return `${size.map((side) => format.format(side * times)).join(" × ")} ${unit}`;
}

function countIn(locale: string, { triangles, points, lines }: Counted, words: Record<keyof Counted, string[]>) {
	const [count, [one, many]] =
		triangles > 0 ? [triangles, words.triangles] : points > 0 ? [points, words.points] : [lines, words.lines];
	return `${new Intl.NumberFormat(locale).format(count)} ${count === 1 ? one : many}`;
}

const ENGLISH = { triangles: ["triangle", "triangles"], points: ["point", "points"], lines: ["line", "lines"] };
const GERMAN = { triangles: ["Dreieck", "Dreiecke"], points: ["Punkt", "Punkte"], lines: ["Linie", "Linien"] };

/** At most four of `names`, the rest counted. */
const some = (names: readonly string[], more: (count: number) => string) =>
	names.length <= 4 ? names.join(", ") : `${names.slice(0, 3).join(", ")} ${more(names.length - 3)}`;
const and = (names: readonly string[]) => some(names, (count) => `and ${count} more`);
const und = (names: readonly string[]) => some(names, (count) => `und ${count} weitere`);

export const messages = modelViewerPlugin.messages({
	en: {
		title: "3D model",
		canvas: (name: string) => `3D model ${name}. Arrow keys turn it, plus and minus zoom, 0 resets the view.`,
		facts: (counted: Counted, size: Size, metres: boolean) =>
			`${countIn("en", counted, ENGLISH)} · ${sizeIn("en", size, metres, "units")}`,
		inlineCanvas: (name: string) => `3D model ${name}. Enter lets the arrow keys turn it, Escape ends that.`,
		press: "Press to turn",
		play: "Play",
		pause: "Pause",
		animation: "Animation",
		clip: (number: number) => `Animation ${number}`,
		reset: "Reset view",
		missing: (names: readonly string[]) =>
			`Not shown: ${and(names)}. The model keeps this in other files, and the viewer reads only the one opened.`,
		badPictures: (count: number) =>
			count === 1
				? "One picture in this file could not be read."
				: `${count} pictures in this file could not be read.`,
		unknown: (names: readonly string[]) => `It may look different: the viewer does not know ${and(names)}.`,
		elsewhere: (names: readonly string[]) =>
			`This model's shapes are in other files (${and(names)}), and the viewer reads only the one opened. Exported as .glb, it is all in one file.`,
		broken: (detail: string) => `This model can't be read. The file may be damaged (${detail}).`,
		empty: "This file has no shapes to show.",
		tooLarge: (size: string, max: string) =>
			`This model is too large to show here: ${size}, and the viewer opens up to ${max}. You can download it.`,
		noWebgl: "This browser can't show 3D here. WebGL is turned off or not available.",
		notLoaded: "The model could not be loaded. Open it again to retry.",
	},
	de: {
		title: "3D-Modell",
		canvas: (name: string) =>
			`3D-Modell ${name}. Die Pfeiltasten drehen es, Plus und Minus zoomen, 0 setzt die Ansicht zurück.`,
		facts: (counted: Counted, size: Size, metres: boolean) =>
			`${countIn("de", counted, GERMAN)} · ${sizeIn("de", size, metres, "Einheiten")}`,
		inlineCanvas: (name: string) =>
			`3D-Modell ${name}. Mit der Eingabetaste drehen es die Pfeiltasten, Escape beendet das.`,
		press: "Zum Drehen drücken",
		play: "Abspielen",
		pause: "Pause",
		animation: "Animation",
		clip: (number: number) => `Animation ${number}`,
		reset: "Ansicht zurücksetzen",
		missing: (names: readonly string[]) =>
			`Nicht gezeigt: ${und(names)}. Das Modell hat dies in anderen Dateien, und der Betrachter liest nur die geöffnete.`,
		badPictures: (count: number) =>
			count === 1
				? "Ein Bild in dieser Datei konnte nicht gelesen werden."
				: `${count} Bilder in dieser Datei konnten nicht gelesen werden.`,
		unknown: (names: readonly string[]) => `Es kann anders aussehen: Der Betrachter kennt ${und(names)} nicht.`,
		elsewhere: (names: readonly string[]) =>
			`Die Formen dieses Modells sind in anderen Dateien (${und(names)}), und der Betrachter liest nur die geöffnete. Als .glb exportiert ist alles in einer Datei.`,
		broken: (detail: string) => `Dieses Modell ist nicht lesbar. Die Datei ist vielleicht beschädigt (${detail}).`,
		empty: "Diese Datei enthält keine Formen.",
		tooLarge: (size: string, max: string) =>
			`Dieses Modell ist zu groß, um es hier zu zeigen: ${size}, der Betrachter öffnet bis zu ${max}. Du kannst es herunterladen.`,
		noWebgl: "Dieser Browser kann hier kein 3D zeigen. WebGL ist ausgeschaltet oder nicht vorhanden.",
		notLoaded: "Das Modell konnte nicht geladen werden. Öffne es noch einmal, um es erneut zu versuchen.",
	},
});
