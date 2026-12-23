// Two texts compared by lines and written as git writes a file's patch (`patchOf`), for files outside a repository, on
// machines that may have no git.

/** The lines kept around a change. */
const CONTEXT = 3;
/**
 * The most lines removed and added that are looked for (the cost is its square). Past it, all between the first and the
 * last difference counts as replaced: true, but not the shortest.
 */
const EDITS_MAX = 2000;

/** Lines `[from, to)` of the old text that became lines `[start, end)` of the new one. */
type Change = { readonly from: number; readonly to: number; readonly start: number; readonly end: number };

/** The patch from `was` to `is` and the lines it removes and adds. `null`: no file; `undefined`: a binary one. */
export function patchOf(
	path: string,
	was: string | null | undefined,
	is: string | null | undefined,
): { patch: string; added: number; removed: number } {
	const name = path.replace(/^\//, "");
	const mode = was === null ? "new file mode 100644\n" : is === null ? "deleted file mode 100644\n" : "";
	const [old, now] = [was === null ? "/dev/null" : `a/${name}`, is === null ? "/dev/null" : `b/${name}`];
	const head = `diff --git a/${name} b/${name}\n${mode}`;
	if (was === undefined || is === undefined)
		return { patch: `${head}Binary files ${old} and ${now} differ\n`, added: 0, removed: 0 };
	const [a, b] = [linesOf(was ?? ""), linesOf(is ?? "")];
	const changes = changesOf(a, b);
	const hunks = hunksOf(a, b, changes);
	return {
		patch: head + (hunks === "" ? "" : `--- ${old}\n+++ ${now}\n${hunks}`),
		added: changes.reduce((sum, { start, end }) => sum + end - start, 0),
		removed: changes.reduce((sum, { from, to }) => sum + to - from, 0),
	};
}

/** A text's lines, each with its newline, so a last one without it differs from the same with it. */
function linesOf(text: string): readonly string[] {
	return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function hunksOf(a: readonly string[], b: readonly string[], changes: readonly Change[]): string {
	const out: string[] = [];
	const put = (sign: string, lines: readonly string[]) => {
		for (const line of lines) out.push(sign, line.endsWith("\n") ? line : `${line}\n\\ No newline at end of file\n`);
	};
	for (let at = 0; at < changes.length; ) {
		let last = at;
		// Changes whose kept lines would meet are one hunk.
		while (last + 1 < changes.length && changes[last + 1]!.from - changes[last]!.to <= 2 * CONTEXT) last++;
		const [first, final] = [changes[at]!, changes[last]!];
		const before = Math.min(CONTEXT, first.from);
		const after = Math.min(CONTEXT, a.length - final.to);
		const range = (from: number, to: number) => `${to === from ? from : from + 1},${to - from}`;
		const old = range(first.from - before, final.to + after);
		out.push(`@@ -${old} +${range(first.start - before, final.end + after)} @@\n`);
		let kept = first.from - before;
		for (const { from, to, start, end } of changes.slice(at, last + 1)) {
			put(" ", a.slice(kept, from));
			put("-", a.slice(from, to));
			put("+", b.slice(start, end));
			kept = to;
		}
		put(" ", a.slice(kept, kept + after));
		at = last + 1;
	}
	return out.join("");
}

/** What changed from `a` to `b`, in order. */
export function changesOf(a: readonly string[], b: readonly string[]): Change[] {
	let from = 0;
	while (from < a.length && from < b.length && a[from] === b[from]) from++;
	let [to, end] = [a.length, b.length];
	while (to > from && end > from && a[to - 1] === b[end - 1]) {
		to--;
		end--;
	}
	if (from === to && from === end) return [];
	return (
		shortest(a.slice(from, to), b.slice(from, end))?.map((change) => ({
			from: from + change.from,
			to: from + change.to,
			start: from + change.start,
			end: from + change.end,
		})) ?? [{ from, to, start: from, end }]
	);
}

/** Myers' shortest edit from `a` to `b`; none past `EDITS_MAX`. */
function shortest(a: readonly string[], b: readonly string[]): Change[] | undefined {
	const most = Math.min(a.length + b.length, EDITS_MAX);
	// reach[k + zero]: how far in `a` the furthest path on diagonal `k` (`a`'s line less `b`'s) comes.
	const zero = most + 1;
	const reach = new Int32Array(2 * zero + 1);
	/** The part of `reach` in use before each step. */
	const steps: Int32Array[] = [];
	/** Whether the path on `k` comes from the diagonal above, by a line of `b`, rather than from below, by one of `a`. */
	const adds = (far: Int32Array, middle: number, k: number, step: number) =>
		k === -step || (k !== step && far[middle + k - 1]! < far[middle + k + 1]!);
	for (let step = 0; step <= most; step++) {
		steps.push(reach.slice(zero - step - 1, zero + step + 2));
		for (let k = -step; k <= step; k += 2) {
			let x = adds(reach, zero, k, step) ? reach[zero + k + 1]! : reach[zero + k - 1]! + 1;
			while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++;
			reach[zero + k] = x;
			if (x >= a.length && x - k >= b.length) return walked(step);
		}
	}
	return undefined;

	/** The changes on the way back from the end, `step` edits long. */
	function walked(step: number): Change[] {
		const changes: Change[] = [];
		let [x, y] = [a.length, b.length];
		for (; step > 0; step--) {
			const far = steps[step]!;
			const k = x - y;
			const added = adds(far, step + 1, k, step);
			const from = far[step + 1 + (added ? k + 1 : k - 1)]!;
			const start = from - (added ? k + 1 : k - 1);
			const [to, end] = added ? [from, start + 1] : [from + 1, start];
			const next = changes[0];
			if (next !== undefined && next.from === to && next.start === end)
				changes[0] = { from, to: next.to, start, end: next.end };
			else changes.unshift({ from, to, start, end });
			[x, y] = [from, start];
		}
		return changes;
	}
}
