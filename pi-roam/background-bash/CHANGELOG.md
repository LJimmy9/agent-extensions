## [Unreleased]

## [0.4.0]

### Added

- An agent waits for a long command or script with its turn open. A message to it, or 10 minutes, hands the command back as a job that goes on in the background.
- `bash` controls jobs: list, read, wait, stop, and when to check in next. A stop also ends the processes a command detached.
- A job's result comes to the agent as a message, and check-ins tell of one that runs long.
