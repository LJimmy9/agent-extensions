# Background bash

An agent waits for a long `bash` command or Code Mode script with its turn open, so Pi shows it as working, and a message to it ends the wait: the command goes on in the background as a job. It changes the `bash` and `codemode` tools of every agent of a session, subagents too, and adds no tool.

## For the agent

- `bash({ command })` answers when the command ends. When a message for the agent comes in meanwhile, the command is handed back at once: the output so far, a job id, why, and what to mind while it runs. Pi then places the message, and the agent reads it in its next request. Without a message that happens after 5 minutes: `wait` (seconds) only shortens them. `background: true` hands it back at once, `timeout` still kills the command and may be longer.
- `bash({ job, action })` controls a job of the agent's own conversation: `read`, `wait` (until the job ends, a message comes in, or 5 minutes passed; `wait` shortens it), `stop`, `checkin` (the next check-in after `wait` seconds, any number). `bash({ action: "list" })` lists them. `command` and `action` exclude each other.
- The tool's description and every answer about a running job say: it has not passed or finished, so don't merge, report success or build on it before its result has come; don't edit files it is testing or building; with nothing else to do, wait for the job (unless it never ends, as a server) instead of ending the turn, and don't poll.
- A handed-back job's result comes as one message, which wakes an idle agent. No message comes for a result a `wait` got or for a job that was stopped. Check-ins come 2, 5 and 15 minutes after the start, then every 15 minutes, but none while the agent waits for the job.
- A script (Code Mode) is handed back as a job by the same rules, whatever it waits for. It runs on, and the same actions control it; `stop` ends its commands with it. `read` and check-ins show its calls under way.
- Inside a script `bash` waits for its command to finish, however long: the script is what is handed back. With `wait` (any number there), a command still running then is an error naming the job, never a partial result. A message ends no wait inside a script, it hands the script back; the action `wait` takes at most 5 minutes a call there too.
- When the 5 minutes end a wait, the answer says once per job that this is long and often a sign that something is wrong, above all for tests: look at the output so far, find out what takes the time, and prefer running only what is needed, in parallel, or fixing the slow part, to starting it again unchanged. Nothing is ended for it: some builds rightly take long.
- Running a command that already runs as a job in the same folder gives a warning.

## Which messages end a wait

Those Pi places at the end of the tool round under way, so that the agent reads them because the wait ended:

- A steer (a message sent the usual way) from a person, from the main agent or a subagent (a report too), or from another session's agent.
- The result of another job. A check-in ends no wait: it is no news to an agent that waits already.

These don't: a follow-up ("Queue"), which Pi places only once the agent has answered, so ending the wait would gain nothing; what is written into the conversation without asking the agent (chat between people, a compaction's summary); messages of other plugins (a webhook), which come after the round as ever.

One message ends every wait of the round: all its commands, scripts and `wait` actions. A command or script that runs for less than a second isn't handed back for a message, so a quick one still gives its own result; that holds for a message that was queued before it started too. A message withdrawn before the hand-back changes nothing; withdrawn right after it, the agent finds none and can wait for the job again.

## What ends a job

The command's own end, its `timeout`, `stop`, a person's Stop of its conversation, archiving its subagent or session. There is no other time limit. Each of these but the command's own end also ends the processes it detached: SIGTERM, then SIGKILL after 3 seconds. A command that ends by itself keeps what it left running, and its result lists it.

After a restart of Pi or of the session's worker a command's job is reported lost, its processes are ended, and it is never run again. A script goes on where it was, as Code Mode does by itself: finished calls are not run again, and a command the restart cut off is an error in the script.

## Limits

- A message can end only this plugin's waits. When the same round also calls another slow tool (a web search, a subagent's answer waited for outside a script), Pi places the message once that ended too.
- It doesn't interrupt the model while it thinks or writes: Pi places a message after that and the calls that follow.
- A subagent that waits is working: its answer, and the report to the main agent, come when it ends its turn.
- Processes are found by a variable in their environment, `PI_BASH_JOB_<id>`, in `/proc`: Linux only. Elsewhere `stop` ends the command's own process group and says that detached processes could not be looked for.
- A process that cleared its environment and left the job's process groups, or that Docker or systemd runs for the command, isn't found.
- When Pi shuts down, detached processes stay until the session's next start ends them.
- A forgotten job runs on and keeps its session's worker alive. Each check-in of an idle agent costs a model turn.
- An agent without `bash` could not control a job: its scripts are not handed back, and hold it until they end. The same goes for a script that began before this plugin was there and goes on after a restart.
- `stop` waits for the processes' end: usually at most 4 seconds, longer where the machine answers slowly.
- What a handed-back script makes later (a document, a board) gets no card in the transcript, and its pictures come with its result. What it keeps with `store()` is there once it ended.
- It doesn't warn about files edited while a job runs.

## Times

Environment variables of Pi's process, in seconds: `BACKGROUND_BASH_HAND_BACK` (300, and at most that; also a `wait` action's that names no time), `BACKGROUND_BASH_CHECK_INS` (`120,300,900`), and `BACKGROUND_BASH_SCRIPT_HAND_BACK` (120), for a command of a script that is not handed back itself.

## Turn it off

On the Plugins page, or `pi-roam plugin off jl.background-bash`. Do it while no job runs: nothing controls the running ones afterwards.

## Develop

`npm test` runs an isolated Pi on a scripted model. With `CHROME_BIN` (and `CHROME_LIBS`, a folder of libraries it needs) the detached processes are real headless Chromes, else `sleep`s. `npm run latency` compares short commands with a plain Pi. It has no dependencies.
