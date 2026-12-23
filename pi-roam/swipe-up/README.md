# Swipe up for sessions

On a phone, a swipe up from a session's message box, or from the bottom of a screen without one there, pulls up a sheet of your sessions and projects, laid out for the thumb of the hand holding the phone. The coding app's own sidebar is unchanged: the menu button and the swipe right open it.

## The sheet

From the thumb up:

1. **Search** and **New session**, each half the width. New session starts in the project chosen above it, else in the one you are in; the button says which.
2. **Projects**, the last used first; the row scrolls sideways. A tap shows that project's sessions, its name at the sheet's top then opens the project itself. Each opening starts at All.
3. **Pinned**, all of them, the last active lowest.
4. **Sessions**, all the others, the newest lowest, with their project, their time and the sidebar's own marks: at work (its moving comet, and the word), unread, failed. "Waiting for you" is a session with a request you can answer.
5. At the top, what can wait: the session open now, the Inbox (a dot while requests wait) and the sidebar.

One swipe and one tap switch the session.

- **Taller**: drag it up by its top or its bar, or swipe further up at the start.
- **Closed**: a tap above it, the phone's Back, a flick down on its top or bar, or a pull down once the list is at its upper end.
- **Search** looks through every session, whatever project was chosen, by its name or its name and project together. The keyboard comes only with a tap on the field, and Cancel ends the search. The best match stands right above the field; Enter opens it.

## Always the same list

- Every session you can open is in the list, the one open now too, marked "Open now". Nothing waits behind a button.
- A project's list holds what is in it and in the projects inside it. Global holds only what is right in it.
- The order is the sidebar's, by the last message. While the sheet is open nothing changes place: names, times and marks follow at once, but a session made meanwhile stands at the far end, and one pinned meanwhile stays where it is, until the sheet opens again. A session that is gone leaves the list at once.
- Without a connection, or right after coming back to the app, the list is the last one known. The sheet then says so at its top, and claims of no session that it works, until Pi has answered. A connection that broke silently can take Pi up to 25 s to replace.

## Rename and delete

Both stand at the end of each session's row, in every list. They show only where you may, as in the sidebar.

- **The pencil** makes the name a field. Enter or the check saves, Esc or the cross gives up; an empty or unchanged name saves nothing. If saving fails, it says why and keeps what you typed. Without a connection nothing is sent, not later either. Leaving the app keeps it too. The session open now also has a pencil at the sheet's top.
- **The bin** asks first, at the sheet's foot. The session then goes for good, with its messages and everything made in it (files in its folder stay), and the sheet stays open for the next one. Without a connection it deletes nothing and says so; if the connection breaks meanwhile, it says that the outcome isn't known. To keep a session out of the way without losing it, archive it in the sidebar.

**The session open now** has both at the sheet's top too. Its question says that it is the open one, that its agent is still working, and that a message you were writing there goes too. After Delete the sheet closes and the page shows the new session screen of its project (Global, if it stood right in Pi). Back passes the deleted session, also the steps its tabs left. If Pi refuses or doesn't answer within 10 s, you are back in the session, your message as it was, and the sheet says why. If it was deleted all the same, the page leaves it once Pi has answered.

A double tap can't delete: the red button stands on the left, away from every bin, and for 0.6 s after something changes under the finger the sheet takes no touch.

Archive, move and settings are left to the sidebar.

## The swipe

- **In a session** it starts anywhere on the message box and around it: the field, its buttons, the row below, the small handle at the bottom edge.
- **On other screens** (a new session, a project, a document, the Inbox) it starts in the lowest 96 px.
- The sheet follows the finger. From 56 px on, letting go opens it; a quick flick opens from 28 px. Going back down, or sideways, cancels.

It does not start:

- In the phone's bottom safe area. That strip is the phone's: a swipe from the iPhone's home indicator goes home or switches apps, and no web page can change that. Start on the message box, above it.
- On anything that scrolls up and down: the transcript, a draft long enough to scroll (start on its button row instead), and lists that reach the bottom of the screen, such as Settings or a long diff.
- Inside a widget, a terminal or a board, which get their own touches.
- While the on-screen keyboard is up, in the field being written in, with a menu or sheet open, while text is selected, or while zoomed in.
- After a finger has rested 0.4 s, which is a long press.
- Outside the coding app, and at desktop sizes, where there is no menu button.

The handle hides where the phone draws its own bar at the bottom.

## Develop

- `gesture.ts` follows the finger and holds the distances, `zone.ts` says where a swipe may start.
- `picker.tsx` is the sheet (Elanor's `Drawer`, and the pull that opens it), `contents.tsx` its parts, `rename.tsx` the name as a field, `question.tsx` Delete's question, `leave.ts` how the open session is left and deleted (its plain rules: `steps.ts`).
- `sessions.ts` is what they read. One list says which sessions there are (`RolePlaces`, whole); the others only add marks, pins and requests to it. `lists.ts` has the rules of their order and the list of marks the server registers (`server.ts`).
- `focus.ts` keeps focus rings away where only a swipe moved the focus.

What isn't a contract of Pi's, and what happens if an update changes it:

| Used | Without it |
| --- | --- |
| `data-coding-rail-open`, the menu button's mark | the swipe stops working |
| `~new/<place>` and `~inbox` in the coding app's address | New session and Inbox open the app's start |
| `pi.coding.pinned-sessions`, the list of pins by its name | no Pinned group; its sessions stand among the others |
| `pi.transcript.draft` in the browser's storage, a person's unsent messages by session | the question doesn't mention a message being written |
| Rename is an editor's (the pencil shows by your role in the session; the field asks for the tick itself) | a pencil that says it can't |
| the drawer's CSS variables `--drawer-snap-point-offset`, `--drawer-swipe-movement-y` | the sheet doesn't follow the finger, or its bar isn't at the foot |

The keyboard's height comes from the jl.resume-keyboard plugin where it is on (`--jl-keyboard-bottom`, `--jl-keyboard-top`), else from Elanor's drawer: one line in `picker.module.css` (`--picker-keyboard`).

Test the rules with `node --test "test/*.test.ts"` where `@earendil-works/pi-roam` is in `node_modules`. Apply changes from Pi, or run `pi-roam apply`.
