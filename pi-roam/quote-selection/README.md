# Quote selection

Select any part of a conversation's transcript, or of a session's Changes pane, and quote it into the composer with a Quote button that appears beside the selection. In the Changes pane, pick files with checks (drag over several) and quote them together.

## Using it

Select words anywhere in a transcript: your messages, the agent's answers, other people's messages, in a session's view, the coding app or a subagent's pane. A **Quote** pill pops up above the selection's end. Press it and a card opens right below the selection: what you quoted, and a field for your message. **Enter** (or **Add to message**) puts the quote, as a Markdown blockquote, and your message into that conversation's composer, on a paragraph of its own after anything already in the draft; **Shift+Enter** writes a new line, **Esc** or a click elsewhere closes the card. The quoted words stay highlighted while you write.

To send right away, the card adds the quote and your message and then sends all the composer holds, as the composer itself would:

| Keys in the card | Click on Add to message | What happens |
| --- | --- | --- |
| **Enter** | click | Added to the composer, not sent. |
| **Cmd+Enter** (Ctrl+Enter) | Cmd-click (Ctrl-click) | Sent, **steering**: an agent that is working takes it at its next step. |
| **Option+Enter** (Alt+Enter) | Option-click (Alt-click) | **Queued**: sent when the agent's run ends. To an agent that is not working, it just sends. |

The card's keys are its own, fixed as above; the composer's Send and Queue keys stay yours to change in the keys editor.

The quote keeps the answer's Markdown: code spans and fenced code blocks, lists, emphasis, links, headings, quotes and tables. A selection inside one code block is quoted as that code, fenced. File and people chips are quoted as the words they show. The transcript's own controls (Copy, Quote, times) are left out.

### On a phone

A phone draws its own menu (Copy, Look Up, …) around text selected with a finger, over the page: right above the selection, or below it where there is no room above. No page can move it. So for a finger the pill is larger and stands **below** the selection, clear of the handles and of that menu. Near the message box it moves closer and to the side; where nothing fits below, it goes above the phone's menu; and for a selection that fills the screen it stands at the bottom, over the text but never on its last line. It goes while a handle is dragged and comes back a moment after. A selection made with a mouse keeps the pill above it, on a touch screen too.

A tap on the pill opens the same small card right under the words, wherever they are: the chat or Changes. As the keyboard comes, the card moves up to stay in sight above it, with its field and buttons; where little room is left, as with the phone on its side, it lies over the message box. The message box and your draft stay as they are.

- **Add to message** puts the quote and your reply at the end of the message box, without opening the keyboard there. You stay where you were reading, so you can collect several quotes, then send them together.
- **Return** writes a new line. **Cancel** closes the card.
- What you wrote is kept as a draft is, on this device: it is there again after another session, a reload or a plugin's update.
- With a keyboard of its own on a tablet, Cmd+Enter (Ctrl+Enter) sends, Option+Enter (Alt+Enter) queues and Esc closes.

With a mouse the card in a diff opens between the lines, pushing the code below it down; on a phone it lies over them. There the Changes tab stands in the chat's place: Changes stays in front, and a note says the quote was added to the message.

### In the Changes pane

The same pill shows for anything you select in a session's **Changes** pane (the diff view of the coding app): the diffs' lines, comments, a file's path, the navigator. The diffs' lines quote as code under where they are:

````markdown
> `src/move.ts:40-42`
> ```diff
>  const a = 1;
> -const b = 2;
> +const b = 3;
>  return a + b;
> ```
````

- The numbers are the lines of the file as it is now (as the agent's review tools count them). A selection only of removed lines (the split layout's left side, say) gives the numbers before the change, marked **(before the change)**.
- Lines that changed make a `diff` block, each line with its sign, a hunk's head as `@@ … @@`; unchanged lines alone a block in the file's language.
- A selection over several lines quotes them whole; inside one line, just the part selected, as a code span: `` `src/move.ts:40`: `const b` ``.
- In the **split** layout, a selection made down one side quotes that side only; one from a side to the other quotes both, in unified order (removed lines before added ones, unchanged lines once).
- A comment or a note between the lines is quoted as its Markdown between the code; a file's header beside its lines is left out (the label names the file), a file's path alone quotes as a code span. Across files, each file's lines come under their own label.
- Text you are typing (a comment's draft) is never offered.

The Changes pane quotes into a composer shown in the same session frame: the one of the conversation you last pressed or typed in (the main chat, or a subagent's pane), else the main conversation's. With the chat not shown (its tab hidden behind Changes), a selection made with a finger quotes into the chat behind it ("On a phone", above); one made with a mouse gets no pill.

### The Changes pane as one list

The pane shows its file tree, and a press on a file's row opens its diff right under it, in place of the tree over a list of cards. Files start closed (the only file changed starts open). While a diff scrolls, its file's row stays at the top, its folder's row above it (in a narrow pane the file's alone); closing the file (or the folder) there keeps its row where it is. A press on a file's name opens the file, anywhere else on the row its diff. All lines shows on the row of an open file. With commits to pick (Branch), they stay in a column beside the list, or in the bar over it in a narrow pane.

The pane doesn't list every file's diff with more than 100 files, or with a new folder of 100 files or more: there it looks as Pi draws it, the tree and the cards.

A text selection dragged from one file into another follows the pane's own order of files (by path), not the tree's (folders first): it may take in a file shown elsewhere.

### Picking files in the Changes pane

Each file has a check at the start of its row (where the pane has cards: before its name in the tree, and at the start of its card's header). It takes the place of **Viewed**, which is gone.

- **Press** a check to pick or unpick the file.
- **Drag** from a check over other files to set them all as the first was set (a file counts from anywhere in its section, its diff too; one in a closed folder is left out). Dragging back shrinks the span; near the list's top or bottom edge it scrolls.
- **Shift-press** sets every file from the check you pressed last. A header's check takes **Space** too.
- A press on a header anywhere but its path (which opens the file), its check and its buttons (All lines, the chevron) **opens or closes** the file's diff.

The pane's head gets one button, before the Unified/Split switch and Refresh, that folds all the files it lists: **Collapse all** while any file's diff is open, **Expand all** once none is (it opens closed folders too). It follows files you open and close one by one, and works as pressing each file's chevron would (while the pane refreshes, nothing moves).

The changes plugin (`jl.changes`) replaces Pi's Changes pane with one of its own. It is not published here, and nothing else needs it. With it the pane has a second side, **All files**, the folder's own tree. Its files take checks and quotes in the same way. Each side keeps its own picks. The button in the head only collapses there (folders and files): opening all would read the whole folder. Commit is offered under Changes alone.

While files are picked, a bar over the pane's bottom says how many, with **Quote** and **Clear**. Quote opens the same card at the bar; the quote lists the files in the pane's order, each with its lines added and removed:

```markdown
> - `plugins/quote-selection/README.md` (+28 −2)
> - `plugins/quote-selection/web.tsx` (+126 −33)
```

With that changes plugin showing uncommitted changes, the bar has **Commit** too: it opens that plugin's card, which asks for a label and a message.

Once quoted or committed, the files are no longer picked. The picks last while the pane does (not across a reload). The bar shows from the same composer the pane quotes into (below). With a mouse and no chat beside the pane there is none.

With the changes plugin and worked by touch, on a phone say, the bar is the last line of the pane (in Pi's own pane it floats, as for a mouse), with buttons for a thumb in both; the list ends above it. It shows with the chat behind Changes, too. **Quote** opens the card; its note goes into the draft of the chat behind, after what is written there, and Changes stays in front. **Commit** opens the changes plugin's card right above the keyboard. A press that picks a file presses nothing else, whatever it brings under the finger, the second of a double tap included; a row picked at the pane's foot scrolls clear of the bar. For a finger a check is as high as its row and 40 px wide. A drag held over the bar goes on down the list.

The button shows only where you may write: it is a part of the composer (`ComposerParts`, slot `controls`, drawing nothing beside Send), and quotes into the composer that stands with the transcript the selection is in.

## How it works

- `web.tsx`: the composer part. It follows the page's selection and shows the button, in a portal, while the selection lies in the transcript that shares its conversation's view (`[data-attach-drop]`), or in the Changes pane of its session frame when it is the composer that pane quotes into.
- `quote-card.tsx`: the card, one for mouse and touch. Among a diff's lines, for a mouse, it is drawn into an element put between them, else it floats over the page. `kept-note.ts`: what the card holds, a page slot as Pi's own drafts are. `second-tap.ts`: the double tap. `touch.ts`: whether the page is worked by touch.
- `touch-place.ts`: where the pill stands for a selection made with a finger, and the card above the keyboard: plain functions of boxes and the room the phone's menu and handles take (tested in `test/`).
- `diff-markdown.ts`: a selection in the Changes pane as a quote, from the vcs plugin's marks (`data-vcs-file`, `data-vcs-diff`, `data-change`, `data-vcs-line`, `data-vcs-hunk`): its lines as labelled code, the rest through `quote-markdown.ts`.
- `quote-markdown.ts`: a DOM selection as Markdown, and Markdown as a blockquote.
- The icons are from Material Symbols (Apache-2.0). See `THIRD-PARTY-NOTICES.md`.

- `files-bar.tsx`: the bar while files are picked: over the pane's bottom for a mouse, a part of the pane's side (`[data-changes-view]`) for a finger.
- `file-picks.ts`: the file checks. A page hold (`pageHold`) watches the page and puts a check into each tree row (`[data-vcs-tree-file]`) and file header (`[data-vcs-file] > header`) of a Changes pane, takes the presses, drags and keys on them and the clicks on the headers (by its chevron, `button[aria-expanded]`), and keeps what is picked per pane. Unloaded, it takes its checks and marks away again.
- `pane-tools.tsx`: the Expand all / Collapse all button. A page hold puts a place of its own (`display: contents`) at the start of each pane head's tools (the parent of `[data-vcs-refresh]`) and draws Elanor's `IconButton` with its tooltip into it by a portal, as the head draws Refresh. It reads the files' chevrons (`[data-vcs-file] > header button[aria-expanded]`) for which of the two it is, and presses those that aren't as asked.
- `inline-tree.ts`: the pane as one list. A page hold makes the pane's list of diffs (the parent of `[data-vcs-file]`) a grid and places each file's section in the tree's order by `grid-row`: React's elements stay where they are in the page. A folder's row is this plugin's element, spanning the grid's rows of all it holds, so `position: sticky` ends with the folder. It does so only where the bar's count of changed files equals the sections listed, closes each file once as it first sees it (by its chevron), and undoes all of it otherwise and when unloaded.
- `places.ts`: the coding frame's and the Changes pane's selectors.

The vcs plugin's pane is drawn by React; the checks are this plugin's own elements in its markup (React leaves foreign nodes alone), Viewed is hidden by CSS on headers that hold a check (`[data-quote-files-head]`).

For the Changes pane, every composer's part puts a mark (`data-quote-selection-mark`) where it is; a selection in the pane (`[data-coding-view="side:pi.vcs.changes"]`) is offered by the one composer of its frame (`[data-coding-session]`) that `composerFor` picks, so one pill shows however many composers the frame holds.

A selection made with a finger (the last pointer pressed was no mouse) is followed by `selectionchange` alone, at rest for a moment before its pill shows: a phone may send no word of the finger lifting off a long press, and none of a handle's drag. The card opens as the finger lifts off the pill (`touchend`, its click held back): iOS gives no click for a tap on selected text, and may drop the selection first.

In Radius's frame a page can't see the phone's keyboard: no size changes, nothing is sent. The phone itself moves the outer page to the field with the focus, but only for one focused without `preventScroll`, so the card focuses its field plainly, in the tap that opened it.

### For another plugin's part

A part of another plugin can be quoted from as the transcript is (`places.ts`):

- `data-quote-region` on the element that scrolls it, inside the view of a composer (`[data-attach-drop]`).
- Diffs marked as the Changes pane's (`data-vcs-file`, `data-vcs-diff`, `data-change`, `data-vcs-line`) are quoted with their path and lines. `data-quote-after` on another block puts the card right after it.
- The event `jl.quote-selection:picked`, bubbling, with `detail: { range }`, offers whole lines picked by a tap; `range: null` takes that back. The region gets `jl.quote-selection:quoted` once they are quoted or the card is closed.

Sending and queueing from the card: a composer part can insert into its composer but has no way to submit it, so the card presses the composer's own controls once what it added rendered (Send turns enabled). Send for a steer. For a queue, first the composer's Queue key, an Alt+Enter dispatched in the composer's text, when that is the person's Queue key (`useKeyMatch` on `pi.transcript.queue`) and no list at the caret would take it; else Send's menu, opened unseen by a right click on Send, and its Queue item (`[data-composer-send-as="followUp"]`). Outside a session Send has no menu and there is nothing to queue behind: Send is pressed. Should the menu not open, the message stays in the composer, not sent.

## Develop

Pi Roam builds the plugin from this folder: after an edit, apply it (Apply on the Plugins page, or `pi-roam apply`). The tests: `npm test`, after `npm install --ignore-scripts` at the top of the repository.
