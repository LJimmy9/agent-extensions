## [Unreleased]

## [0.2.0]

### Added

- Files that the agent's `edit` and `write` calls change show wherever they are, calls from scripts included: outside a git repository, outside the folder the agent works in, and files git ignores. Before, a turn showed no files without a git repository. What `bash` changes outside the repository is still not seen.
- An answer of the main agent shows the files its subagents changed since the answer before, also those they changed after it had answered, and those in another folder or repository. The tool calls counted stay its own.

### Fixed

- A page opened just as an answer ended could leave that turn without its files.

## [0.1.0]

### Added

- The lines changed and tools called under every finished answer, and a card over the message box to review them and comment on a file or call.
