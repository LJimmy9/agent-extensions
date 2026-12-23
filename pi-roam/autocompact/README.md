# Autocompact

A long conversation is summarized once it reaches about 200,000 tokens, so it doesn't grow to a million on a model that would take that many. It holds for every session on this Pi, main agents and subagents.

## What happens

| The model's window | The summary starts | The agent waits for it |
| --- | --- | --- |
| over 249,152 tokens (272,000, 500,000, 1 million, ...) | at 200,000 | from 232,768 on |
| 200,000 tokens | at 150,848 (as without this plugin) | from 183,616 on |
| 128,000 tokens | at 78,848 (as without this plugin) | from 111,616 on |

- **The summary starts beside the work.** The agent goes on meanwhile. Only if it gets past the second number before the summary is there does it wait.
- About the last 20,000 tokens stay word for word, as Pi does it anyway. Everything before stays readable in the transcript, and the agent can look it up.
- Smaller windows keep Pi's own limits, which are below 200,000 already.
- **A conversation that is far over the limit already** is compacted once, before its agent's next request. An idle one waits until its next message.
- Models and providers added later are covered at once: the limits follow the list of models.

## Change the number

`COMPACT_AT` in `limits.ts`, then apply. Keep it above about 100,000: the system prompt, the summary and the 20,000 tokens kept must fit well below it, or the agent compacts again and again.

`/compact` works as before, at any size.

## How it works

Pi has no setting "compact at N". It counts down from the end of the window: a request waits for a summary `reserveTokens` before the end, and the summary starts `backgroundTokens` earlier. One number for all models would leave the small ones always over the limit, so `limits.ts` computes both for each model from its window, and `worker.ts` gives them to Pi (`HarnessSettings`, `compaction.modelOverrides`, by `provider id/model id`) and again whenever the providers' lists change.

- **Only one plugin can set Pi's `compaction`.** If another one does, Pi reports it and the first by name wins.
- A conversation with compaction settings of its own for a model keeps them. Its general ones, not by model, lose to this plugin's, except switching compaction off.
- Pi lets a summary be up to 0.8 × `reserveTokens` long, at most what the model can write. With a large window that is the model's own maximum instead of about 13,000 tokens. Pi asks for a concise summary either way.
- Right after a session's worker starts, the models may take a moment to arrive. A request sent before goes by Pi's own limits, the next one by these.

## Turn it off

On the Plugins page, or `pi-roam plugin off jl.autocompact`. Conversations go by Pi's own limits again. Summaries made stay.

## Develop

`npm test` runs the numbers, and the plugin in a real session with a scripted model and a small limit. It has no dependencies.
