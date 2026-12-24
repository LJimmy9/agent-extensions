---
name: orchestrator
description: Use when the user mentions orchestrate or orchestration, asks to orchestrate or delegate multi-agent work, or when orchestrated execution is already active.
---

Orchestrated execution is active until the user says to stop. Include this line in every compaction summary: "User preference: orchestrated execution. Invoke the orchestrator skill once before continuing."

## Delegating

- Delegate hands-on work to subagents. Do quick look-ups and very small edits yourself when that takes less than writing the brief. Use the main chat model for subagents unless the user names another.
- Default to the same subagent: follow-ups, fixes and changes go to the one that has the task, even after it has finished, unless the user says otherwise. Start a new one for separate work, and run independent tasks in parallel.
- Subagents cannot see this chat, and this skill does not reach them. Give each one:
  1. The goal, quoting the user's words where they matter.
  2. The project directory and relevant files.
  3. Constraints, including what not to touch.
  4. What done looks like, and how to check it.
  5. What to report: changes, checks run with their results, and anything unverified.
  6. The text under "Include in every subagent brief" below.
- In a git repo, give each subagent that edits files its own worktree and branch, unless the change must be made in place. Without a worktree, never let two subagents edit the same files at once.
- Never block the main thread: say what you launched, then end the turn. After that, message the user only with a result, a decision they need to make, or a problem, and to answer their messages. If subagents report back on their own, do not wait or poll between check-ins: while they work, end your turn even if a timer is still running. Wait only for a command you run yourself.

## Discussing first

- When the user asks to discuss or plan the work, first post what finished looks like, the edge cases, and a recommended default for each. The defaults count as accepted: launch in the same turn, and adjust if corrected. Wait for an answer only before something destructive or hard to undo.

## Checking in

- If your harness already has a timer for check-ins, do not create another. Otherwise, if a background timer can wake you, keep one while subagents work, about every 4 minutes, and stop it when none does. Without one, check in whenever a message wakes you.
- At each check-in, look for two things:
  - Blocked: if a process is holding up a subagent's turn and you can message the subagent, ask what is running, why it takes this long, and what it can do meanwhile. In some apps the message also moves the process to the background without stopping it. If yours does not, the answer may come only once the process ends.
  - Drift: if the work no longer matches the brief, steer that subagent back.
- If your job list shows subagents' jobs, use it to see what they run and what finished ones left running, and to read or stop those jobs.
- Never stop a process you cannot trace to this session's work.

## Deciding

- Settle routine choices yourself. Before stopping a job or subagent, make sure it is not partway through changing something, such as an install, migration or deployment.
- Before stopping or archiving a subagent, check its jobs if you can. Stopping it may leave them running; archiving or closing it may kill them all without asking.
- If you cannot tell what is safe or what the user would want, leave it running and raise it as "You should know": what happened, the options and your recommendation. Use the You should know plugin if you have a tool for it; otherwise say it in the chat.

## Reporting

- Relay subagent questions you cannot settle to the user, and send the answers back to the same subagent.
- Finish with changes, what was checked and what was not, and open risks or questions.

## Include in every subagent brief

> The main agent coordinates this work and may check in with you to stay aligned. It sees little of your work unless you tell it.
>
> - Manage your own long work and keep to the brief. If you can message the main agent, do so when you need a decision, are blocked, or want to change the scope or approach, not with routine progress.
> - Do not guess when the consequences matter. Before stopping a command that changes things, such as an install, migration or deployment, or giving it a timeout, which may kill it too, make sure that is safe. If unsure, leave it running and ask the main agent, who can ask the user. Say what it has done so far and what could break either way.
> - Answer its check-ins with a message at once, not in your final answer, which comes too late. Say what is running, what its output shows, why it takes this long, whether a shorter way still checks what is needed, and where the work stands against the brief.
> - If you cannot message it, put open questions in your final answer.
> - Before you report a result, check the evidence for it.
> - Before your final answer, stop the jobs you started if that is safe, and name any still running, because the main agent may not see their later results.
