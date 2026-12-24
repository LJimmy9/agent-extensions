// The plugin's times. An environment variable of the Pi's process overrides each (the tests do, for short waits).

/** Seconds from variable `name`, else `fallback`; as milliseconds. */
function milliseconds(name: string, fallback: string): number[] {
	const given = process.env[name] ?? fallback;
	const values = given.split(",").map((value) => Number(value) * 1000);
	return values.every((value) => Number.isFinite(value) && value >= 0) ? values : milliseconds("", fallback);
}

/** The longest an agent waits at a time with a reason; nothing it passes and no variable raises it. */
export const MAX_WAIT_MS = 300_000;

/** How long a command or script runs at least before a message hands it back: a quick one still gives its own result. */
export const QUICK_MS = 1000;

/** How long an agent waits for one command or script in all without a reason. */
export const freeMs = () => Math.min(milliseconds("BACKGROUND_BASH_HAND_BACK", "30")[0]!, MAX_WAIT_MS);

/** What is kept of an agent's waits for a command or script. */
export type Waited = {
	/** Why it takes longer, as its agent last said. */
	reason?: string | undefined;
	/** How long its agent waited for it without a reason, in ms. */
	unreasoned?: number;
	/** Its agent was told in full what to mind while it runs. */
	told?: boolean;
};

/**
 * What one wait for `of` may take, asked for `seconds` or none, with a `reason` or none. When its time is up its agent
 * is `asked` how to go on, unless it only wanted a shorter wait; `missing`: it wanted a longer one without a reason.
 */
export function allowance(of: Waited, reason: string | undefined, seconds?: number) {
	if (reason !== undefined) {
		of.reason = reason;
		return {
			ms: seconds === undefined ? MAX_WAIT_MS : Math.min(seconds * 1000, MAX_WAIT_MS),
			asked: true,
			missing: false,
		};
	}
	const free = Math.max(0, freeMs() - (of.unreasoned ?? 0));
	const wanted = seconds === undefined ? freeMs() : seconds * 1000;
	return { ms: Math.min(wanted, free), asked: wanted >= free, missing: wanted > free };
}

/** How long a command may take in a script that is not handed back itself: the script can't go on without it. */
export const scriptHandBackMs = () => milliseconds("BACKGROUND_BASH_SCRIPT_HAND_BACK", "120")[0]!;

/** When check-ins come after a job's start. The last one is also the pause between all later ones. */
export const checkInsMs = () => milliseconds("BACKGROUND_BASH_CHECK_INS", "120,300,900");
