// A job's processes, found by a marker variable in their environment (`/proc/<pid>/environ`, Linux only) and never by
// name. Children inherit the marker, also ones that detached into a process group or session of their own.
//
// The scripts run through the job's own environment, so they look on the machine the job runs on. They name the marker
// in their arguments only, which the scan doesn't read, so they never find themselves.

import { BACKGROUND_CONTEXT, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

/** What a scan found: each live process as `<pid> <command>`; `supported` is false where there is no `/proc`. */
export type Found = { readonly supported: boolean; readonly processes: readonly string[] };

const MARKER = /^PI_BASH_JOB_[0-9a-f]{32}$/;

const PRELUDE = `
[ -r /proc/self/environ ] || { echo unsupported; exit 0; }
pids() { for f in $(grep -lF "$m=1" /proc/[0-9]*/environ 2>/dev/null); do f=\${f#/proc/}; echo "\${f%/environ}"; done; }
list() {
	echo supported
	p=$(pids | tr '\\n' ',')
	[ -z "$p" ] || ps -ww -o pid=,args= -p "\${p%,}" 2>/dev/null || echo "$p" | tr ',' '\\n'
}
`;

const SCAN = `${PRELUDE}list`;

// A group is signalled whole when its leader carries the marker or has exited: that also reaches helpers whose
// environment can't be read (Chrome's). A group led by an unmarked process isn't the job's: only the marked ones in it go.
const KILL = `${PRELUDE}
targets() {
	all=" $(pids | tr '\\n' ' ') "
	for p in $all; do
		read -r s 2>/dev/null < "/proc/$p/stat" || continue
		s=\${s##*) }
		set -- $s
		g=$3
		case "$all" in *" $g "*) echo "-$g"; continue;; esac
		if [ "$g" -gt 1 ] 2>/dev/null && [ ! -d "/proc/$g" ]; then echo "-$g"; else echo "$p"; fi
	done | sort -u
}
alive() { for t in $seen; do kill -0 -- "$t" 2>/dev/null && return 0; done; [ -n "$(pids)" ]; }
seen=$(targets)
[ -z "$seen" ] && { list; exit 0; }
for t in $seen; do kill -TERM -- "$t" 2>/dev/null; done
i=0
while [ $i -lt 30 ] && alive; do sleep 0.1; i=$((i+1)); done
i=0
while [ $i -lt 5 ] && alive; do
	seen="$seen $(targets)"
	for t in $seen; do kill -KILL -- "$t" 2>/dev/null; done
	sleep 0.1; i=$((i+1))
done
list`;

async function run(env: ExecutionEnv, script: string, marker: string): Promise<Found> {
	if (!MARKER.test(marker)) throw new Error("background-bash: not a marker");
	let output = "";
	const result = await env.exec(
		`m=${marker}\n${script}`,
		{
			cwd: "/",
			timeout: 20,
			onOutput: (text) => {
				output += text;
			},
		},
		// A sweep goes on when the call that asked for it is cancelled.
		withAbortSignal(AbortSignal.timeout(25_000), BACKGROUND_CONTEXT),
	);
	const [first, ...lines] = output.split("\n");
	if (!result.ok || first !== "supported") return { supported: false, processes: [] };
	return { supported: true, processes: lines.map((line) => line.trim()).filter((line) => line !== "") };
}

/** The live processes carrying `marker`. */
export function scan(env: ExecutionEnv, marker: string): Promise<Found> {
	return run(env, SCAN, marker);
}

/** Ends the processes carrying `marker`, SIGTERM first and SIGKILL after 3 s; answers what is still there. */
export function sweep(env: ExecutionEnv, marker: string): Promise<Found> {
	return run(env, KILL, marker);
}
