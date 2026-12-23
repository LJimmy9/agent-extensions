# Orchestrator

A skill that makes the agent coordinate instead of doing the work itself: it splits a task, writes briefs for subagents, passes messages on and reports. The agent needs a tool that starts subagents.

## Install

Copy this whole folder into one of these. The paths are the ones Pi Roam reads; other agents may use different ones.

- **For one project:** `.agents/skills/` in the project
- **For all your projects:** `~/.agents/skills/`

Then ask the agent to orchestrate a task.

## Licence

[MIT](LICENSE)
