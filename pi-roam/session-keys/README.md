# Session shortcuts

Cmd+1 to Cmd+5 (Ctrl+1 to Ctrl+5 off a Mac) open the first five sessions the coding app's rail lists, counted top to bottom as the rail shows them, skipping place headings.

## How rows are counted

- Only session rows count; project and folder headings, things and archived rows are skipped.
- The order is the rail's, top to bottom: Pinned first, then each open project's sessions as listed.
- Sessions inside a folded project are not shown, so they are not counted.
- A session listed twice counts once.
- A collapsed sidebar or closed phone drawer still counts the rows it would show.
- A key with no matching row does nothing. Pressing the key for the session already open does nothing.

The keys belong to one command, **Open session in sidebar**, and each key passes a number. Change them in Settings → Keyboard shortcuts. The editor offers values 1 to 5 for new keys. For keys that open sessions 6 to 9, edit the JSON there or use `keybindings.json`, for example `{ "jl.session-keys.open-rail-session": { "add": [{ "key": "mod+6", "args": 6 }] } }`. The keys work only while the coding app shows. Elsewhere they remain the browser's.

## Browsers

Browsers usually keep Cmd+1 … Cmd+9 (Ctrl+1 … Ctrl+9 elsewhere) for switching tabs. In a normal Chrome or Safari tab, these keys may switch browser tabs instead of reaching Pi. They are meant for the Pi Roam desktop app or an installed web-app window. In a browser tab, add another key for **Open session in sidebar** in Keyboard shortcuts, such as `alt+1` with value 1.

## Develop

The page code is `web.tsx` (the command and its handler) and `rail-sessions.ts` (which rows count). `test/rail-fixture.html` mirrors the rail's markup. Build it with `rail-sessions.ts` inlined and open it in a browser; it prints the session order, which should be `P1,S1,S2,S3,S4`. Apply changes from Pi, or run `pi-roam apply`.
