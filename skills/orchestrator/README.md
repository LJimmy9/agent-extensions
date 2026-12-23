# Orchestrator

A skill that makes the agent coordinate instead of doing the work itself: it splits a task, writes briefs for subagents, passes messages on and reports. The agent needs a tool that starts subagents.

What the subagents learn about a project is kept in its `.agents/encyclopedia/`, as Markdown pages that later agents search first.

## Install

Copy this whole folder into one of these. The paths are the ones Pi Roam reads; other agents may use different ones.

- **For one project:** `.agents/skills/` in the project
- **For all your projects:** `~/.agents/skills/`

Then ask the agent to orchestrate a task.

## The encyclopedia script

`scripts/encyclopedia.ts` writes and searches the pages. It needs Node 22.18 or newer, or Bun, and no packages. Run it inside a project:

```sh
node ~/.agents/skills/orchestrator/scripts/encyclopedia.ts help
```

[encyclopedia.md](encyclopedia.md) tells the agents how to use it. To test the script, run this in this folder:

```sh
node scripts/encyclopedia.test.ts
```

## Licence

[MIT](LICENSE)
