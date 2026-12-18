---
id: mocu-build-agent-capabilities
title: Choose and test agent capabilities in Build
description: Use the Build agent editor to choose, review, and test the tools and resources a saved workflow agent can use.
keywords:
  - Build agent capabilities
  - Choose tools
  - agent tools and permissions
  - Tests & logs
---
# Choose and test agent capabilities in Build

Use the Build agent editor when a workflow agent needs a specific set of tools, or when it should only work with the text it receives. To create an agent, open **Build** and choose **New Agent** from the agent resource category. To edit a saved agent, use **Edit in chat** on its canvas card.

## Choose capabilities

1. Write the agent's purpose, expected inputs, and output in **Instructions**. The assistant needs those instructions before it can suggest tools.
2. Select **Choose tools** to have the editor propose the smallest set of installed capabilities for the task. This changes the draft, not the saved agent. You can also choose resources manually.
3. Open **Capabilities** and review the built-in tools, extensions, skills, and child agents. Uncheck tools the task does not need. For a text-only task, leave the capability list empty.
4. Use **Install and add to canvas** for a new agent or **Save changes** for an existing one. Editing a saved agent updates the installed resource, not just this workflow.

If the canvas step has **Only use capabilities attached here** enabled, the purple links decide which capabilities the agent can use in that workflow. Turn off that option if the step should use the saved agent's selections instead. Green links supply data; they do not grant capabilities.

## Test the saved agent

Use **Prepare test** to suggest an input and expected output without running the agent. Save the draft, then open **Tests & logs**, enter a small sample input, and select **Run saved agent**. Check the actual result and tool activity. The test uses real permissions and can change files, contact services, or use credits. Use non-sensitive sample data and avoid actions with side effects.

See [Build](mocu-build.md) for workflow wiring and [Agents](mocu-agents.md) for saved agent settings.
