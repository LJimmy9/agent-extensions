// The plugin on a session's worker: it wraps `bash` in every conversation, subagents' too, and brings the job task.
//
// What ends jobs besides the agent: a Stop, which the job itself watches for (`job.ts`); archiving their subagent,
// followed here in the session's settings; and the end of the session's work (archived or removed), a step of the
// worker's end.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	defineExtension,
	type ToolRegistration,
	WorkerRuntime,
	wrapTool,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { jobs, jobTask } from "./job.ts";
import { backgroundBash } from "./plugin.ts";
import { scripts, scriptTask, withScriptJobs } from "./script.ts";
import { withJobs } from "./tool.ts";

/** What `wrapTool` reads of the tools it wraps: their names. */
const BASH = { name: "bash" } as ToolRegistration;
const CODEMODE = { name: "codemode" } as ToolRegistration;

export default defineFacet((host) => {
	contribute(host, backgroundBash.id("jobs"), (self) => {
		const settings = self.registry(SessionSettings);
		const runtime = self.registry(WorkerRuntime);
		const isArchived = (key: ConversationKey): boolean => {
			const now = settings.value;
			return now?.known === true && now.conversations.get(key)?.archived === true;
		};
		const archived = (conversation: ConversationId) => isArchived(conversationKey(conversation));
		const task = jobTask(archived);
		const script = scriptTask(archived);
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: backgroundBash.id("bash"),
				tasks: [task, script],
				wraps: [
					wrapTool(BASH, (base) => withJobs(base, task)),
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
});
