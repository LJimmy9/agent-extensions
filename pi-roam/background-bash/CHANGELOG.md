## [Unreleased]

## [0.7.1]

### Changed

- The bash description and the notice about a running job no longer tell an agent to wait for a job whose result its work doesn't need, such as a timer or a server: it ends its turn when it has nothing else to do.

## [0.7.0]

### Added

- `bash({ action: "list" })` shows the main agent every job of its subagents, from the start: whose, the command, how long it runs. It also shows processes an ended command left running, those of a finished or archived subagent too. `read` and `stop` work on all of them. Before, it showed only calls over 30 seconds, and the main agent could neither read nor stop them.
- A subagent whose command or script the main agent stopped while it waited reads who stopped it.

### Changed

- The question after 30 seconds says not to stop a command that changes things, such as an install, migration or deployment, unless that is surely safe, and to ask when unsure.
- Ended jobs that left processes running are kept apart from the others (eight of each), so that later jobs don't make them impossible to find.

## [0.6.1]

### Changed

- The agent reads that 30 seconds are no deadline: nothing is stopped then, and a `timeout` to stay under them only loses the work. The question asks for a shorter way that still checks what is needed.

### Fixed

- A check-in no longer comes twice when its timer fires a millisecond early.

## [0.6.0]

### Added

- `reason` on `bash`: why a command takes long and nothing shorter does. It shows on the running call's card and in the list of jobs.
- The main agent reads of its subagents' long commands and scripts, with their reasons, beside the next message it gets. It isn't woken for it.
- Other plugins can follow a session's long commands and scripts (`RunningCalls` in `contract.ts`).

### Changed

- An agent waits 30 seconds for a command or script, 5 minutes before. Then it is asked what the output shows and whether there is a shorter way. Waiting on takes a reason, for at most 5 minutes at a time.
- What an agent reads about a running job is shorter after the first time.

## [0.5.0]

### Changed

- An agent waits at most 5 minutes at a time for a command, a script or a job, 10 before. Nothing is ended then: it goes on in the background.
- When the 5 minutes pass, the agent is told once per job that this is long, and to find out what takes the time instead of starting it again unchanged.

### Fixed

- The warning that the same command is already running names only the agent's own jobs, not another agent's of the session.

## [0.4.0]

### Added

- An agent waits for a long command or script with its turn open. A message to it, or 10 minutes, hands the command back as a job that goes on in the background.
- `bash` controls jobs: list, read, wait, stop, and when to check in next. A stop also ends the processes a command detached.
- A job's result comes to the agent as a message, and check-ins tell of one that runs long.
