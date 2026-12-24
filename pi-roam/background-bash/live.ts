// Tells who follows the running jobs and scripts that something about them changed.

/** On `globalThis`, as the jobs are: after an apply, jobs the old code started still tell the new one. */
const KEY = Symbol.for("jl.background-bash.followers");
const shared = globalThis as { [KEY]?: Set<() => void> };
shared[KEY] ??= new Set();
const followers: Set<() => void> = shared[KEY];

/** A job or script came or went, or its reason changed. */
export function changed(): void {
	for (const follower of followers) follower();
}

/** Calls `follower` at each change; answers what ends that. */
export function follow(follower: () => void): () => void {
	followers.add(follower);
	return () => void followers.delete(follower);
}
