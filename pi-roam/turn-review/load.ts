// What a part asks the server for (`useLoad`): asked once per key, in a context cancelled as the key changes or the part
// goes.

import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useState } from "react";

export type Loaded<T> =
	| { readonly kind: "loading" }
	| { readonly kind: "ready"; readonly value: T }
	| { readonly kind: "failed"; readonly error: string };

const LOADING = { kind: "loading" } as const;

export function useLoad<Key, T>(key: Key, load: (key: Key, ctx: Context) => Promise<T>): Loaded<T> {
	const action = useAction();
	const [answer, setAnswer] = useState<{ readonly key: Key; readonly loaded: Loaded<T> }>();
	const ask = useEffectEvent((request: Key, signal: AbortSignal) =>
		action.overlap((ctx) => load(request, withAbortSignal(signal, ctx))),
	);
	useEffect(() => {
		const aborted = new AbortController();
		void ask(key, aborted.signal).then((result) => {
			if (aborted.signal.aborted) return;
			setAnswer({
				key,
				loaded:
					result.kind === "done"
						? { kind: "ready", value: result.value }
						: { kind: "failed", error: result.kind === "failed" ? result.error : "" },
			});
		});
		return () => aborted.abort();
	}, [key]);
	return answer?.key === key ? answer.loaded : LOADING;
}
