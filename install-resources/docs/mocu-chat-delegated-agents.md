---
id: mocu-chat-delegated-agents
title: Follow delegated agents in chat
description: See which agents are working in a chat and inspect each assignment, tool call, result, or error.
keywords:
  - delegated agents
  - agent activity
  - running agents
  - tool calls
---
# Follow delegated agents in chat

When Mocu delegates part of a task, the conversation shows a row for each delegated agent. Select a row to inspect that run, or open **Delegated agents** to see the **Agents** panel. On a wide window, the panel can open automatically while agents are working.

- **All** shows the recorded delegated runs in the selected turn. **Running** narrows the list to agents still working. These filters appear when there is more than one agent.
- Expand an agent to see its assignment, tool calls, updates, and result or error, when recorded. **Via** identifies the parent agent for nested work. The tool list under a run belongs to that agent; the main chat's own tools stay in the conversation.
- To inspect an older run, open its row under the relevant chat reply. Select **Return to latest agents** when it appears to switch back to current activity.

A failed tool call does not always mean the delegated assignment failed. Check the agent's final status and result before deciding what to retry.

See [Mocu Agents](mocu-agents.md) and [Mocu Projects](mocu-projects.md).
