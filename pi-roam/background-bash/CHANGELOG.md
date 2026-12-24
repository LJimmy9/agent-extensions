## [Unreleased]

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
