# Background bash

An agent waits for a long `bash` command or Code Mode script with its turn open, so Pi shows it as working, and a message to it ends the wait: the command goes on in the background as a job. After 30 seconds it does so by itself, and the agent is asked whether there is a shorter way. It changes the `bash` and `codemode` tools of every agent of a session, subagents too, and adds no tool.

## For the agent

- `bash({ command })` answers when the command ends. When a message for the agent comes in meanwhile, the command is handed back at once: the output so far, a job id, why, and what to mind while it runs. Pi then places the message, and the agent reads it in its next request. Without a message that happens after 30 seconds, with a question (below). `wait` (seconds) shortens that. `background: true` hands it back at once, `timeout` still kills the command and may be longer.
- `bash({ job, action })` controls a job of the agent's own conversation: `read`, `wait` (until the job ends, a message comes in, or the time is up), `stop`, `checkin` (the next check-in after `wait` seconds, any number). `bash({ action: "list" })` lists them. `command` and `action` exclude each other.
- The main agent's `list` also shows its subagents' jobs: see "The main agent and its subagents' jobs". A subagent sees and controls its own only.
- The tool's description and every answer about a running job say: it has not passed or finished, so don't merge, report success or build on it before its result has come; don't edit files it is testing or building; with nothing else to do, wait for the job (unless it never ends, as a server) instead of ending the turn. The answers say it in full once per job, then in a few words.
- A handed-back job's result comes as one message, which wakes an idle agent. No message comes for a result a `wait` got or for a job that was stopped. Check-ins come 2, 5 and 15 minutes after the start, then every 15 minutes, but none while the agent waits for the job.
- A script (Code Mode) is handed back as a job by the same rules, whatever it waits for. It runs on, and the same actions control it; `stop` ends its commands with it. `read` and check-ins show its calls under way.
- Inside a script `bash` waits for its command to finish, however long: the script is what is handed back. With `wait` (any number there), a command still running then is an error naming the job, never a partial result. A message ends no wait inside a script, it hands the script back; the action `wait` takes at most 5 minutes a call there, and no reason.
- Running a command that already runs as a job in the same folder gives a warning.

## The question after 30 seconds

An agent waits 30 seconds for a command or script, in all: several short waits add up. Then it has it back and is asked: what does the output show, why does it take this long, is there a shorter way that still checks what is needed (fewer tests, in parallel, only what changed)? When nothing was printed yet, as with a pipe into `tail`, it reads that too. It stops the job and goes the shorter way (not one that changes things, such as an install, migration or deployment, unless that is surely safe; when unsure, it asks), does something else meanwhile, or waits on with a `reason`: one sentence why it takes this long and why nothing shorter does. That buys up to 5 minutes (`wait` shortens them), then it is asked again, with its last reason. Every further wait needs a new one; without it, the wait ends at once and says so.

- Nothing is stopped for the question. The tool's description says so too: the 30 seconds are no deadline, and a `timeout` to stay under them only loses the work.
- Nobody judges a reason; it only has to be there.
- A command may come with its `reason`, when the agent knows before that it takes long. A script can't: its agent gives one when it waits on.
- `background: true` holds no agent up, so it isn't asked.

## Who sees the reason

- People: on the card of the running call, when they open it. A plugin can show the session's long calls: see "For other plugins".
- The main agent: each message it gets comes with its subagents' long calls (whose, what, how long, why), their subagents' too. They are added to that one request to the model, so nothing wakes the main agent and nothing of it stays in its conversation.

## The main agent and its subagents' jobs

`bash({ action: "list" })` shows the main agent, below its own jobs, those of all its subagents:

- Every command and script that runs, from its start, whether the subagent waits for it or not: job id, subagent, command, how long, the reason to wait. A script stands for the commands it waits for.
- Every command that ended but left processes running (`nohup`, `setsid`, `&`), with those processes, looked up at that moment. A finished or archived subagent's stay listed.

`read` and `stop` work on them by id; `wait` and `checkin` don't, as the result goes to the subagent. `stop` asks nothing first, so the main agent should read the job before: it sends SIGTERM and after 3 seconds SIGKILL, and names the command in its answer. A subagent that was waiting reads that the main agent stopped its command. One that wasn't gets no message, so the answer asks the main agent to tell it.

Another session's jobs can't be reached: each session has a worker process and a store of its own, and `stop` ends only processes that carry the marker of a job found there.

Not listed: processes this plugin can't find (see Limits), those of other tools (Pi's terminals), and what a job left once eight later ones of the same subagent left something too.

When the main agent stops a subagent with the subagents plugin's `stop`, only what the subagent waits for ends; its background jobs run on. Archiving ends them all.

## For other plugins

`contract.ts` declares the remote `RunningCalls` of a session: every command and script from 30 seconds after its start until its end, with its agent, start and last reason, and whether it was started in the background. It changes only when one comes, goes or gets a reason. Read on the session gives it. A page follows it with `useHeld(RunningCalls, { session }, ["calls"])`. Command and reason are an agent's words: show them as text. Without this plugin nobody serves it.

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
- An agent without `bash` could not control a job: its scripts are not handed back, and hold it until they end. The same goes for a script that began before this plugin was there and goes on after a restart. They aren't among the long calls.
- `stop` waits for the processes' end: usually at most 4 seconds, longer where the machine answers slowly.
- What a handed-back script makes later (a document, a board) gets no card in the transcript, and its pictures come with its result. What it keeps with `store()` is there once it ended.
- A restart forgets a script's reason, and what its agent waited for it.
- An agent that stops a job and starts the same command again has 30 seconds anew.
- It doesn't warn about files edited while a job runs.

## Times

Environment variables of Pi's process, in seconds: `BACKGROUND_BASH_HAND_BACK` (30: how long an agent waits without a reason, and from when a call counts as long), `BACKGROUND_BASH_CHECK_INS` (`120,300,900`), and `BACKGROUND_BASH_SCRIPT_HAND_BACK` (120), for a command of a script that is not handed back itself.

## Turn it off

On the Plugins page, or `pi-roam plugin off jl.background-bash`. Do it while no job runs: nothing controls the running ones afterwards.

## Develop

`npm test` runs an isolated Pi on a scripted model. With `CHROME_BIN` (and `CHROME_LIBS`, a folder of libraries it needs) the detached processes are real headless Chromes, else `sleep`s. `npm run latency` compares short commands with a plain Pi. It has no dependencies.
