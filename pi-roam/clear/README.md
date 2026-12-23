# Clear context

Type `/clear` in a session's message box for a clean start: from the next message on, the agent sees none of the conversation so far.

## Use

- **Send `/clear` by itself.** It is in the list that opens when you type `/`, below `/compact`: pick it, then send. **Clear context** in the command menu (Cmd+K) does the same and leaves your draft alone.
- A **New context** line marks where the fresh start is. Everything above it stays readable, and nothing is deleted.
- The session keeps its name, project, folder, model, settings and open tabs. AGENTS.md, instructions, skills and tools reach the agent as before.
- It makes no summary, asks no model and starts no answer. It just clears and waits for you.
- It stays cleared after a restart.
- Clearing twice, or in a new session, changes nothing.

Only `/clear` alone does it, spaces around it and capitals allowed (a phone may write `/Clear`). With other words or a file beside it, it is an ordinary message to the agent.

## While something is going on

- **The agent works, or messages are queued:** nothing is cleared and nothing is stopped. Your `/clear` stays in the message box with a note saying why. Stop the agent or wait, then send it again.
- **Subagents still run:** the clear goes through and they work on. What they report later arrives as a new message in the fresh context, and the agent answers it. Stop them first if you don't want that.
- **A compaction runs:** the clear goes through, and the summary is dropped when it is done.

In a subagent's tab, `/clear` clears that subagent's conversation only. On a new session's screen it is not in the list, and sending it does nothing.

It is there for people who may compact the conversation (Editor or more). For anyone else it is not in the list, and the text goes to the agent as typed, as with `/compact`.

## What it does not do

- **The agent can still look back if it wants to.** Its context tools (search and read earlier messages) reach what is above the line, and its instructions mention them. Nothing from there is sent on its own. For a conversation the agent cannot look into, start a new session.
- **Chat between people** (chat mode) that the agent had not heard yet still comes along with the next message to it, also when it was written before the clear.
- If the last answer failed, Pi's note about it stays at the end of the conversation, below the line, until your next message.

## If something goes wrong

If this plugin's part of the message box fails (after a Pi update, say), Pi's own message box shows without it, and `/clear` comes back with a note instead of going to the agent. The Plugins page lists the error.

Should the message box ever be missing or broken because of this plugin, turn it off, on the Plugins page or on the machine:

```sh
pi-roam plugin off jl.clear
```

Open pages get Pi's own message box back, with your draft. Cleared conversations stay cleared. `pi-roam plugin on jl.clear` turns it on again.

## How it works

- `clear.ts`, `worker.ts`, `own.ts`: on the session's worker, `ClearContext` writes Durable's own reset entry (`pi.reset`), the kind of entry a handoff writes, without a note. The check that nothing runs or waits and the write are one commit. Who may call it is the session's Configure tick (`admitBySessionAccess`).
- `web.tsx`, `clearing-composer.tsx`: Pi has no place for a plugin's own message box command. So the plugin replaces the `Composer` component with one that draws the composer that was there and looks at each message on its way out. **Only one plugin's replacement of `Composer` wins.** If another plugin replaces it too, Pi reports it; where the other one shows, `/clear` leaves the list and would go to the agent as text. When Pi's transcript plugin reloads on an open page, its new message box is taken over.
- `guard.tsx`: an error boundary around the plugin's own parts. Pi has one around the whole coding view only.
- `completion.tsx`: the entry in the `/` list. `use-clear.ts`: whether you may clear here.

A prompt template named `clear` can't be used by that name: the command wins.

## Develop

`npm test` runs the tests: which messages are the command, and the clear in a real conversation with a scripted model. The page is only proven in a browser: run the plugin in a throwaway Pi (`testServer` of `@earendil-works/pi-roam/v1/testing`) and send `/clear` in WebKit and Chromium, idle and while the agent works.

It has no dependencies, so there is nothing to install. Apply changes from the Plugins page or with `pi-roam apply`.
