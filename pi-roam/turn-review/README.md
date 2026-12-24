# Turn review

What each turn did, under its answer: how many lines it changed and how many tools it called. A press opens a card over the message box with the diffs, or the calls.

## Use

- **The counts** stand in the row under a finished answer, beside Copy, Quote and the time: lines added and removed, then tool calls, and how many failed. What there is none of is left out. A press on how many failed opens the first of them in the card.
- **The card** is one scroll of closed lines. **Files** has a line for each changed file; a press opens its diff. Its icon tells the kind of file, the icon's color what happened: green added, blue changed, amber renamed (as in the Changes pane), red deleted. A picture has a small one of itself there. **Tool calls** has a line for each call; a press opens its input and output. A script opens to the calls it made, its code and what it returned, each closed until pressed. An icon and its color tell the kind of tool (a script has the one all its calls share). Before the tool's name stands who gives it: Pi, one of its plugins (Pi Subagents), or an MCP server (MCP Search). What failed says so in red: a call at its end, a closed script by how many of its calls did, the tab at the foot by how many in all, the same number as under the answer. A script that failed by itself, not by a call of it, counts as one. A stopped call says "Cancelled" and does not count. The time of a call that went well is green under a second, amber from ten seconds, red from a minute.
- **Pictures** (PNG, JPG, GIF, WebP, AVIF, BMP, ICO) open in place, fitted to the card. Small ones, such as pixel art, are enlarged by whole steps, so their pixels stay sharp; a checkered ground shows what is transparent. An SVG shows as text.
- **3D models** open in place too, drawn by an installed plugin that shows their type, such as `jl.model-viewer`. Without one, the card says so.
- Both are **the file as it is now**. The card says so if it changed since that turn, or is gone. What it was before isn't kept.
- **Open in File pane**, in an opened file, shows the file beside the conversation.
- The tabs and Close are at its foot. A press anywhere outside closes it too, unless a comment is begun there. The scroll bar is wide enough to drag with a thumb and names the file it passes.
- **Comments**: the bubble at the end of a file's or call's row opens a small field under it. **Add to message** (Enter; on a phone Return is a new line) puts a line naming the file or call, and your comment, at the end of the message box, without the focus going there. The bubble stays filled, so a list can be worked down and all of it sent together. What is written and not added is kept until the page is reloaded.

A turn is everything since the answer before. A run that was stopped or failed counts toward the next answer.

**Subagents**: an answer of the main agent has the files its subagents changed too, whether they worked during its run or between two of them.

- What changed up to the end of an answer's run is under that answer; what comes later is under the next one. So a subagent that works after an answer shows under the answer to its report, and one still working when an answer ends is split there: nothing is left out and nothing shows twice.
- Files several agents changed are listed once, with all that happened to them since the answer before.
- Only files are added. The tool calls counted are the main agent's own.
- A subagent's own tab has its own turns. In one folder, what others changed there while it worked can be in them, as before.

## What it does not show

- **What commands did outside the folder worked in**: `bash`, a script it starts, another program. The folder is the git repository that the agent, or the subagent whose shell it was, works in, or where there is none, the folder itself. A file elsewhere shows only if an `edit` or `write` of the agent or a subagent named it in that turn; then what the shell did to it after that call shows too, but not what it did before.
- **Which lines a command changed outside git.** Without a repository, the folder's files are compared by size and time of change only: a new text file shows its text, a changed or deleted file a note. A change that leaves both as they were is not seen, a renamed file shows as one deleted and one added.
- **What such a comparison leaves out**, folders by their names: `.git`, `node_modules`, caches, Python environments (the list is in `folder-look.ts`). It follows no links. It stops at 20,000 files and folders or after two seconds, lists at most 1000 files, and never looks through a home folder or one that holds it, such as `/`. The card says when one of these limits was met.
- **Changes by other tools** (an MCP server's, another plugin's) outside that folder.
- **Changes after the newest answer**: they show once the main agent answers again.
- **Files of turns before it was installed.** Their tool calls show. Turns from before 0.3.0 have no pictures or models.
- **Who made a change.** It compares what was there before with what is there after the turn, so what you or another session changed meanwhile counts too: in the repository from the turn's first tool call on, in another file from the first call that names it; and all the time from one answer to the next where a subagent worked on through the first.
- **What git fails on**: where it can't read a repository's state, takes over ten seconds, or its configuration has a filter or hook whose name is not valid UTF-8, its folder is compared as one without git.
- **A filter set only in a repository's own `.git/config`**, as `git-crypt` and `nbstripout --install` do: it is not run, and the card shows such a file's lines as they are on disk. Set for all repositories (`git config --global`), it is run.
- Files git ignores, unless `edit` or `write` named them. The text of very long diffs. Lines of files over 1 MB outside the repository, or once a turn's such files hold 8 MB: they are listed without them.
- **The output of calls made inside a script.** Pi keeps the script's only.

## How it works

- `worker.ts`, `book.ts`: harness hooks note what was there before a turn's calls, a subagent's for its own turn and for the main agent's, and compare it after its end; the counts and patches are kept with the session.
- `stretch.ts`: what a turn started from, and the one list of files from both comparisons below. A file in both is listed once, as git has it, or from the older of the two starts. While a subagent works on, the state a turn ended at is the next one's start; else that is taken before the next tool call.
- `snapshot.ts`: in a git repository, the folder's state as a git tree written with an index and an object folder of its own. The repository's index, objects and refs are not touched. No program that the repository's own configuration names is run, files it includes and submodules' counted in: no hook, no file watcher (`core.fsmonitor`), no filter. Filters set for the user or the machine, such as Git LFS after `git lfs install`, are run as set there. If that fails, as where Git LFS is not installed, it is tried once more without them.
- `folder-look.ts`: where git has no say, the folder's files by size and time of change, before and after. A look at 1200 files takes under 0.1 seconds, at 14,000 about 0.6. It is taken before a turn's first tool call and after its end.
- `touched.ts`: each file an `edit` or `write` names, also from a script, read just before the call and again at the turn's end. It goes by the file's real path, so neither git nor the folder worked in matters. What it held before is kept with the session until then.
- `line-diff.ts`: those two texts as a patch, without git.
- `turns.ts`: the tool calls, read from the conversation when the card asks.
- `kinds.ts`: a tool's kind by its name, and what counts as fast or slow.
- `web.tsx`, `feet.ts`: a part of every composer. It adds the counts to the rows under the answers (`[data-transcript-answer-foot]`), matched by the answer's time, so it works with a plugin that redraws that row.
- `review-card.tsx`, `scroll-rail.tsx`, `diff-lines.tsx`: the card.
- `preview.tsx`, `look.ts`: a file as what it is. It is read through Pi's own file access (`Files`), as the File pane does. A small picture is loaded once its row is in sight, for files up to 2 MB, four at a time. A model is drawn by the first viewer in Pi's `FileViewers` that takes the type's bytes, only while its row is open.
- `comment.ts`, `comment-box.tsx`: a row's comment, and what it puts into the message.
- `patch.ts`, `word-diff.ts`: copies from Pi Roam (<https://github.com/earendil-works/pi>, MIT); parts of `diff-lines.tsx`, its styles and `load.ts` come from there too. See `THIRD-PARTY-NOTICES.md`.
- `hanging.ts`: how far a wrapped line of code is set in.

The tests: `npm test`, after `npm install --ignore-scripts` at the top of the repository. Those on a real page are apart: `PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<chromium> npm run test:browser`. That needs at least one font on the machine.
