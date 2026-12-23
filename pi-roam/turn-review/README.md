# Turn review

What each turn did, under its answer: how many lines it changed and how many tools it called. A press opens a card over the message box with the diffs, or the calls.

## Use

- **The counts** stand in the row under a finished answer, beside Copy, Quote and the time: lines added and removed, then tool calls, and how many failed. What there is none of is left out.
- **The card** is one scroll of closed lines. **Files** has a line for each changed file; a press opens its diff. Its icon tells the kind of file, the icon's color what happened: green added, blue changed, violet renamed, red deleted. **Tool calls** has a line for each call; a press opens its input and output. A script opens to the calls it made, its code and what it returned, each closed until pressed. An icon and its color tell the kind of tool (a script has the one all its calls share). Before the tool's name stands who gives it: Pi, one of its plugins (Pi Subagents), or an MCP server (MCP Search). The time is green under a second, amber from ten seconds, red from a minute.
- The tabs and Close are at its foot. A press anywhere outside closes it too, unless a comment is begun there. The scroll bar is wide enough to drag with a thumb and names the file it passes.
- **Comments**: the bubble at the end of a file's or call's row opens a small field under it. **Add to message** (Enter; on a phone Return is a new line) puts a line naming the file or call, and your comment, at the end of the message box, without the focus going there. The bubble stays filled, so a list can be worked down and all of it sent together. What is written and not added is kept until the page is reloaded.

A turn is everything since the answer before. A run that was stopped or failed counts toward the next answer.

## What it does not show

- **Files of turns before it was installed**, or outside a git repository. Their tool calls show.
- **Who made a change.** It compares the folder before the turn's first tool call and after the turn, so shell commands count, and so does what you or another session changed in it meanwhile.
- Files git ignores. The text of very long diffs.
- **The output of calls made inside a script.** Pi keeps the script's only.

## How it works

- `worker.ts`, `book.ts`: harness hooks note the folder's state before a turn's first call and after its end; the counts and patches are kept with the session.
- `snapshot.ts`: that state is a git tree written with an index and an object folder of its own. The repository's index, objects and refs are not touched. Its hooks and its file watcher (`core.fsmonitor`) are not run; filters its configuration names, such as Git LFS, are, as with any `git add`.
- `turns.ts`: the tool calls, read from the conversation when the card asks.
- `kinds.ts`: a tool's kind by its name, and what counts as fast or slow.
- `web.tsx`, `feet.ts`: a part of every composer. It adds the counts to the rows under the answers (`[data-transcript-answer-foot]`), matched by the answer's time, so it works with a plugin that redraws that row.
- `review-card.tsx`, `scroll-rail.tsx`, `diff-lines.tsx`: the card.
- `comment.ts`, `comment-box.tsx`: a row's comment, and what it puts into the message.
- `patch.ts`, `word-diff.ts`: copies from Pi Roam (<https://github.com/earendil-works/pi>, MIT); parts of `diff-lines.tsx`, its styles and `load.ts` come from there too. See `THIRD-PARTY-NOTICES.md`.
- `hanging.ts`: how far a wrapped line of code is set in.

The tests: `node --test "test/*.test.ts"`.
