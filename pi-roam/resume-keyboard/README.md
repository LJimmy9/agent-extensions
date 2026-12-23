# Phone keyboard

On a phone, the message box stands right above the on-screen keyboard, also in Radius. Coming back to Pi leaves the keyboard closed until you tap a field.

## Coming back to Pi

From another app, a locked screen or another tab:

- As you leave, the text field you were in lets go of the cursor. The phone then has no keyboard to bring back over the page.
- Your draft stays as it is, also text an input method was still composing, and files being uploaded.
- The first tap into the field continues where you were writing. If the text changed since, such as by an added file, and with every later tap, the cursor goes where you tap.
- After a return (4 seconds) and after the page loads (15 seconds), a field that takes the focus by itself loses it again. Your first tap or key ends that at once.

This holds for every field on the page: the message box, search, a terminal, a widget.

## While the keyboard is up

Send, or Stop in its place, stays on the screen above the keyboard while you write a message. So it does with a long draft, files, a list or a notice, on a small phone and on its side, in a session, a new session and a subagent's chat.

A page of its own (a browser tab or Pi's own home screen icon) sees the keyboard. In Radius, Pi is a frame inside Radius's page and can't see it. There the plugin helps:

- **The field moves above the keyboard**, also when a button puts you in it. Pi's own way of focusing the message box keeps an iPhone from moving the page; the plugin takes that out.
- **The message box stands right on the keyboard** (iPhone). Its footer and the room for the home bar go while you write, as on a page of its own.
- **Lists for / and @, and a long draft, stay in sight** (iPhone), below the top of the screen. A long draft scrolls in the text field itself there, so the phone doesn't go by its full length.
- **A finger doesn't move the page away.** A drag that nothing in Pi scrolls for, on the message box or past the conversation's end, moves nothing. Moving the cursor and selecting text work as ever.
- **Turning an iPhone** while you write brings the box back above the keyboard.
- **If the keyboard grew**, as for a taller language, the next key puts the box right again.

On a page of its own:

- **Pi ends at the keyboard** where the keyboard only lies over the page, as in Safari up to iOS 26. So it does on a phone that tells of a finer pointer than a finger, such as a stylus.
- **With little room**, on a phone on its side, the message box comes first: a notice over it is cut off at the top, and the list for / and @ stands at the top of the screen, not over Send. Where less than 150 pixels are left, Pi's top bar and tabs go while the keyboard is up.

## Where it does nothing

- On a computer, and on a tablet with a mouse or trackpad.
- While a real keyboard is in use without a trackpad. It is noticed by Ctrl, Cmd, Alt or Esc, until you next touch the screen.
- When the page never leaves the screen: the notification shade, a glance at the app switcher, a permission prompt or share sheet that lies over the page.

## Limits

- In Radius the page can't measure the keyboard. The space it leaves at the top is an estimate, on the large side: 46% of the screen's height and at least 305 pixels, 66% and at least 232 with the phone on its side.
- In Radius, a keyboard that grows while it is up, without a key, covers a part of Send until the next key. The page isn't told of it.
- In Radius, a drag on the message box no longer shows what is out of sight at the page's top. Close the keyboard for that.
- In Radius on an iPhone, a real keyboard hides the footer until the first shortcut key, as the page can't tell the two apart.
- In Radius on Android and iPad the footer stays, as the page can't tell when the keyboard closes.
- In Radius, a field focused while its panel still fades in is not moved above the keyboard by iOS until the first key.
- After a reload the cursor starts where you tap, not where it was.
- With the keyboard closed by hand, a second file added goes to the start of the message. Pi does that also without this plugin; after coming back it doesn't happen.

## For other plugins

While the keyboard is up, the page's root element has `data-jl-keyboard`: `measured` on a page of its own, `assumed` in Radius on an iPhone, from the press that focused a field until the field loses the focus. Without the plugin, or with the keyboard down, the attribute and both properties are absent, so give a fallback:

| CSS | Meaning |
| --- | --- |
| `var(--jl-keyboard-bottom, 0px)` | How much of the page's bottom the keyboard covers. 0 in Radius, where iOS moves the page up by itself. |
| `var(--jl-keyboard-top, 0px)` | How much of the page's top is out of sight. An estimate in Radius. |
| `var(--safe-area-inset-bottom, …)` | 0 while the keyboard is up: its room is under the keyboard. |

- Place what belongs above the keyboard at `inset-block-end: var(--jl-keyboard-bottom, 0px)`, and at most `100dvh` less both properties tall.
- Should Radius one day tell the keyboard's height as its bottom inset, none of this is set there: the inset then keeps your part clear.
- Give a long text its own scrolling field (`overflow-y: auto`): iOS centres a field that doesn't scroll by its whole height.
- Focus its field inside the tap, with a plain `focus()`, and not in something that fades in from nothing: iOS doesn't move the page for a field that can't be seen yet. Sliding is fine.

## Develop

`leave.ts` holds the rules for leaving and coming back, `keyboard.ts` follows the keyboard and `keyboard.module.css` what follows from it. `aim.ts` says what the phone sees of a message's text as it moves the page, and `hold-page.ts` keeps the page where it is under a finger. `field.ts` says which fields raise a keyboard and remembers the cursor. Test with `node --test "test/*.test.ts"`. Apply changes from Pi, or run `pi-roam apply`.
