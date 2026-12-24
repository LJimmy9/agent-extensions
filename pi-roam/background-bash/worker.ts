// The plugin on a session's worker: it wraps `bash` in every conversation, subagents' too, brings the job task, and
// serves the session's long calls.
//
// What ends jobs besides the agent: a Stop, which the job itself watches for (`job.ts`); archiving their subagent,
// followed here in the session's settings; and the end of the session's work (archived or removed), a step of the
// worker's end.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type ConversationId,
	defineExtension,
	type ToolRegistration,
	WorkerRuntime,
	wrapTool,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { type RunningCall, RunningCalls } from "./contract.ts";
import { jobs, jobTask } from "./job.ts";
import { backgroundBash } from "./plugin.ts";
import { followCalls, tellsMain } from "./running.ts";
import { scripts, scriptTask, withScriptJobs } from "./script.ts";
import { theirJobs } from "./theirs.ts";
import { withJobs } from "./tool.ts";

/** What `wrapTool` reads of the tools it wraps: their names. */
const BASH = { name: "bash" } as ToolRegistration;
const CODEMODE = { name: "codemode" } as ToolRegistration;

export default defineFacet((host) => {
	contribute(host, backgroundBash.id("jobs"), (self) => {
		const settings = self.registry(SessionSettings);
		const harness = self.registry(SessionHarness);
		const runtime = self.registry(WorkerRuntime);
		const isArchived = (key: ConversationKey): boolean => {
			const now = settings.value;
			return now?.known === true && now.conversations.get(key)?.archived === true;
		};
		const archived = (conversation: ConversationId) => isArchived(conversationKey(conversation));
		const task = jobTask(archived);
		const script = scriptTask(archived);
		const theirs = theirJobs(
			() => settings.value,
			() => harness.value,
		);
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: backgroundBash.id("bash"),
				tasks: [task, script],
				hooks: [tellsMain(() => settings.value)],
				wraps: [
					wrapTool(BASH, (base) => withJobs(base, task, theirs)),
					wrapTool(CODEMODE, (base) => withScriptJobs(base, script)),
				],
			}),
		]);
		self.on(settings, () => {
			for (const job of [...jobs.values(), ...scripts.values()])
				if (archived(job.conversation)) job.stop().catch(() => {});
		});
		self.open(
			async () =>
				runtime.value.atEnd(async () => {
					// Scripts need no step: they close with the session, and go on if it ever opens again.
					await Promise.all([...jobs.values()].map((job) => job.stop()));
				}),
			async (unregister) => unregister(),
		);
	});
	host.serve(
		RunningCalls,
		(_params, _principal, _admitted, self) => {
			const settings = self.registry(SessionSettings);
			const calls = self.writable<RunningCall[]>([]);
			const following = followCalls(
				() => settings.value,
				(now) => calls.set(now),
			);
			// A subagent's name may come after its command.
			self.on(settings, following.renew);
			self.open(
				async () => following,
				async ({ end }) => end(),
			);
			const shown = self.derive([calls], ([now]) => now);
			return { calls: () => shown };
		},
		{ admit: admitBySessionAccess(RunningCalls) },
	);
});
