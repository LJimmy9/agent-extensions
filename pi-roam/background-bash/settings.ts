// The plugin's times. An environment variable of the Pi's process overrides each (the tests do, for short waits).

/** Seconds from variable `name`, else `fallback`; as milliseconds. */
function milliseconds(name: string, fallback: string): number[] {
	const given = process.env[name] ?? fallback;
	const values = given.split(",").map((value) => Number(value) * 1000);
	return values.every((value) => Number.isFinite(value) && value >= 0) ? values : milliseconds("", fallback);
}

/**
 * The longest one command, script or `wait` action may hold the agent when no message comes; nothing it passes and no
 * variable raises it.
 */
export const MAX_WAIT_MS = 600_000;

/** How long a command or script runs at least before a message hands it back: a quick one still gives its own result. */
export const QUICK_MS = 1000;

/** How long a command the model runs, a script, or a `wait` that names no time may take before it is handed back. */
export const handBackMs = () => Math.min(milliseconds("BACKGROUND_BASH_HAND_BACK", "600")[0]!, MAX_WAIT_MS);

/** The same for a command of a script that is not handed back itself: there the script can't go on without it. */
export const scriptHandBackMs = () => milliseconds("BACKGROUND_BASH_SCRIPT_HAND_BACK", "120")[0]!;

/** When check-ins come after a job's start. The last one is also the pause between all later ones. */
export const checkInsMs = () => milliseconds("BACKGROUND_BASH_CHECK_INS", "120,300,900");
