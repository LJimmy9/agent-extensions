## [Unreleased]

### Added

- Other plugins' parts can be quoted from, and offer whole lines picked by a tap.
- On a phone, Quote in the Changes tab: the quote goes to the end of the message in the chat behind it and Changes stays in front, so several can be collected. "Added to message" shows for a moment, and a screen reader says it.
- In the changes plugin's All files: checks with their own picks, Quote, and text of a file quoted with its path and lines. Collapse all closes every folder and file there; there is no Expand all, which would read the whole folder.
- On a phone, the bar for picked files, with Quote and Commit, at the foot of the Changes tab.

### Changed

- The Quote button, the bar over picked files, the files' checks and "Added to message" look and move as Pi's own controls do: its buttons, checkbox, focus halo and shadow, a short fade in place of the bounce, and no lift on hover. Quote has the icon of Pi's own Quote.
- Quote puts the words into the message box itself, with the caret under them, by mouse or touch, in the chat and Changes: write there, with its mentions, files, Send and Queue. In a phone's chat it opens the keyboard, with the message box above it.
- In a narrow Changes pane folders stand in less, only a file's own row stays over its diff, and an open file's name comes before its counts. Rows are 40 px high for a finger.
- For a finger a file's check takes a press over its row's whole height: beside the small box one did nothing, or opened the diff.
- For text selected with a finger the Quote button is thumb-sized and stands below the selection, clear of the phone's own menu and handles, which covered it above. It follows the handles, and no longer waits for the finger's lifting, which a phone may not tell. It hides under the sidebar, sheets and menus.
- A tap on it quotes the text it was shown for, also where the phone drops the selection first.

### Removed

- The card with a reply field of its own, and its keys to add, send and queue. Send and queue from the message box.

### Fixed

- "Added to message" no longer moves for someone who asked for reduced motion.
- The bar for files picked with a finger shows also where the phone's browser tells of a finer pointer than a finger.
- The buttons of the bar over picked files are thumb-sized in Pi's own Changes pane too.
- A tap that picks a file no longer presses what the pick brings under the finger, nor does a double tap. The row picked stays in sight above the bar, on a phone's side too.
- A drag over checks, held at the list's foot over the bar, picks what scrolls by.
- The Quote button is back sooner after a selection was changed once.
- A selection from one table cell to another quotes as a table's rows, its cells in their columns, not run together.
- A file's chip quotes as the name it shows, once, without "Upload" before it or its unseen words.

## [0.6.0]

### Added

- Commit in the bar over picked files, where the pane can commit (the changes plugin's, showing uncommitted changes). Committed, they are no longer picked.

### Changed

- The Changes pane is one list: its file tree, with each file's diff under the file's own row, in place of the tree over a list of cards. Files start closed; a file's row stays at the top while its diff scrolls, its folder's row above it, and closing one there keeps its row in place. Folders open and close. With commits to pick, they stay beside (or over) the list.
- Expand all opens closed folders too. A span of checks (a drag, Shift) leaves out files in closed folders.
- Where the pane doesn't list all its files' diffs (more than 100 files, a new folder of 100 files or more), it looks as before.

## [0.5.0]

### Added

- A button in the Changes pane's head, before the layout switch and Refresh, that folds all the files it lists: Collapse all while any file's diff is open, Expand all once none is.

## [0.4.0]

### Added

- File checks in the Changes pane: one before each file of the tree and one at the start of each file's header, in the place of Viewed (which goes). A press flips a check; held and dragged over other files (their rows, or their sections and diffs) it sets them all as it set the first, scrolling the list at its edges; Shift-press sets every file from the one pressed last; Space flips a header's check.
- While files are picked, a bar over the pane's bottom says how many, with Quote (the card, quoting the files' paths with their lines added and removed, in the pane's order) and Clear. Quoted, the files are no longer picked.

### Changed

- A press on a file's header in the Changes pane, anywhere but its path, its check and its buttons, opens or closes the file's diff.

## [0.3.0]

### Added

- Quote in the Changes pane: select anything in a session's diffs (lines, a part of a line, comments, file paths, the navigator) and the Quote pill offers it to the conversation's composer. Lines quote as code under their file's path and line numbers (`src/move.ts:40-52`), a `diff` block with each line's sign where lines changed, else in the file's language; a part of one line as a code span. In the split layout a selection made down one side quotes that side only. Lines only of the file before the change are marked so.
- The Changes pane quotes into the composer of the conversation last used in the session's frame (pressed or focused in), else the main conversation's.

## [0.2.0]

### Added

- Option+Enter (Alt+Enter) in the quote card queues: it adds the quote and the message to the composer and queues all it holds, sent when the agent's run ends, as the composer's Queue does. Option-click (Alt-click) on Add to chat does the same.
- The card's hint shows the queue key; the send and queue hints and Add to chat tell what each does on hover.

### Changed

- Cmd+Enter (Ctrl+Enter) in the card, which sends, is named as steering: a working agent takes the message at its next step.

