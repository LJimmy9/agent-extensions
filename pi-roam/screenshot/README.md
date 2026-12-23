# Screenshot

A camera button above the message box. One tap puts a picture of the page, as it looks at that moment, into the message you are writing, as an attached file. Made for showing an agent what is wrong on a phone.

## Use

- **Tap the camera** at the right end of the row above the message box (beside Share). The picture appears in the message as a file, at the cursor, or at the end if there is none. Add your words and send it; nothing is sent by itself.
- Your draft, the cursor's focus and the phone's keyboard stay as they are. The camera shows a tick for a second; a second tap in that time does nothing, so a double tap makes one picture. Tap again after it for another.
- **Sending before the picture is there**: the message waits and goes with it, sent the way you sent it (Send, your keys, Queue, Send to people, a quote's own send). If that takes a moment, a small box says so, with **Send without it**. What you type meanwhile still goes into that message. Delete it, and nothing is sent. Other message boxes send as always, and so do `/clear` and `/compact`; the picture then goes into the empty box. If you go to another session and come back in time, the message still waits and goes; if the picture is ready while you are away, nothing is sent behind your back: the picture is in the message when you return, and a box offers **Send**.
- The picture is what shows: scroll positions, open panes, menus, theme, half-written draft. The button itself leaves an empty spot.
- **If you go to another session** before the picture is ready, it still goes to the one you took it in. It is there when you come back to it; loading the page anew before that loses it.
- **If something goes wrong**, a small box over the camera says so, with **Try again**: the picture couldn't be made, or it took more than 10 seconds. A message that waited for it is not sent and stays as written. A failed upload is told by Pi's own notice, as with any file.

The button stands above every message box: a session's, a new session's and a subagent's. Pages without one have no button.

## What the picture can't show

- **Embedded content from another place** (HTML widgets, port forwards, PDFs): the browser lets no page read it. A quiet box stands there, saying so.
- **Anything around Pi's page**: the browser's own bars, the phone's status bar and keyboard, Radius's bar.
- On an iPhone, text after an emoji may stand a few pixels off, and rows of a transcript up to a pixel.

The picture is made on the page. It goes to your Pi only, as any file you attach does: at once in a session, with the first message in a new one. The only other requests are for the page's own stylesheets, fonts and images; the first two are read once, shortly after the page opened, so a tap needn't wait for them. The clipboard is never touched.

## How it works

- `web.tsx`: contributes a composer part. No composer slot is above the field, so it uses `below` (drawn by every composer, never folded into More), draws nothing there and puts the button above the field itself. It replaces no part of the page, so it goes with other plugins' replacements.
- `place.ts`: where the button stands. It relies on the page's marks `data-composer-below`, `data-composer`, `data-main-foot`, `data-coding-here` and `data-subagents-bar`; check these after a Pi update.
- `button.tsx`: the tap. The picture goes in through Elanor's `Composer.useActions().attach`, as with Pi's own "+".
- `shots.ts`: the pictures being made, one per conversation, with the send that waits. No camera owns one: any that shows for the conversation says so, holds its sends and puts the picture in, also after another plugin's reload drew the box anew.
- `message-box.ts`: whether the box takes files, read from Pi's mark `data-composer-attach`.
- `hold.ts`: holds a send while a picture is made. Pi offers no way to, so the press itself (a click on Send, a pick in its menu, a key that sends) is kept from the page and repeated later. It relies on the marks `data-composer-send`, `data-composer-send-as`, `data-composer-send-to`, `data-composer-chat-mode` and `data-popup-open`, and on the names of Pi's send keys (`button.tsx`); check these after a Pi update. A send that starts with no press in the page is not held. Only the box's own field counts, the first `data-composer-field` in it: another plugin's card may stand in the same box with the same marks, put its text into the box itself and press the box's Send, which is held then. What `/clear` (`plugins/clear`) and `/compact` accept is repeated there, too: `test/hold.test.ts` compares with the first where it is installed.
- `note.tsx`: the box over the camera.
- `hush.ts`: the message box grows as the file comes in, and the camera moves with it. The second of a double tap is kept from what comes under the finger, the text, which would open a phone's keyboard.
- `capture.ts`: phones let no page record the screen, so the page is copied into one SVG and drawn on a canvas. `page-copy.ts` writes the elements down at once (with scroll positions, typed text, animations as they stand, pixels of images and canvases). `page-styles.ts` takes the page's own stylesheets, settles what a picture can't know (media queries, `:hover` and `:focus`, safe areas, window units) and puts in the fonts and images in use. `reads.ts` keeps what was read.

At most 3 pixels per CSS pixel and 12 million in all.

## Develop

`npm test` runs the tests that need no browser (`test/`). The picture itself is only proven in one: run the plugin in a throwaway Pi (`testServer` of `@earendil-works/pi-roam/v1/testing`), tap the button in WebKit and Chromium, send the message, and compare the file that arrived with the browser's own screenshot. Look at a scrolled transcript, a phone and a desktop size, light and dark.

It has no dependencies, so there is nothing to install. Apply changes from the Plugins page or with `pi-roam apply`.
