## [Unreleased]

## [0.4.0]

### Added

- A script's closed row says how many of its calls failed, and the card's foot how many of all, as the count under the answer does. Before, a command that failed in a script that itself went well was counted, but no row told of it until the script was opened.
- The count of failed calls is a button of its own: it opens the card at the first of them, its reason shown.

### Changed

- The time of a failed call is no longer green, and a stopped call's "Cancelled" no longer red: it does not count as failed.
- The card and the counts look as the rest of Pi does: its own buttons, switch, text field and arrows, the same sizes, hover and focus. The counts are as high as Copy and Quote beside them, their icons as large and as dim.
- On a keyboard, the arrow keys change between Files and Tool calls, as in Pi's other switches; Tab goes on to Close.
- Renamed files are amber, as in the Changes pane, no longer violet.

### Security

- Comparing a repository before and after a turn no longer runs filter programs that the repository's own configuration sets, files it includes and submodules counted in. Filters set for the user or the machine, such as Git LFS, still run. Files with a filter that is off show their lines as they are on disk. Where a filter or hook has a name that is not valid UTF-8, git is not asked at all, and the folder is compared as one without git.

## [0.3.0]

### Added

- Pictures open in place in the card's files, as they are now: small ones enlarged with sharp pixels, on a checkered ground. Closed rows have a small one.
- 3D models open in place where an installed plugin shows their type.
- Open in File pane, for each file.
- Files that commands add, change or delete in a folder without a git repository, by subagents too. The folder is compared by size and time of change, up to 20,000 files and folders or two seconds; the card says when a limit was met. What commands change outside the folder worked in is still not seen.

### Fixed

- A repository whose filters can't run, as where Git LFS is not installed, showed no files that commands had changed.

## [0.2.0]

### Added

- Files that the agent's `edit` and `write` calls change show wherever they are, calls from scripts included: outside a git repository, outside the folder the agent works in, and files git ignores. Before, a turn showed no files without a git repository. What `bash` changes outside the repository is still not seen.
- An answer of the main agent shows the files its subagents changed since the answer before, also those they changed after it had answered, and those in another folder or repository. The tool calls counted stay its own.

### Fixed

- A page opened just as an answer ended could leave that turn without its files.

## [0.1.0]

### Added

- The lines changed and tools called under every finished answer, and a card over the message box to review them and comment on a file or call.
