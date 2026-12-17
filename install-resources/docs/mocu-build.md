---
id: mocu-build
title: Build Personal Intelligent Systems in Mocu
description: Create and edit independent visual workflows and connect agents, extension commands, skills, built-in tools and MCP tools.
keywords:
  - Build
  - visual workflow
  - personal intelligent systems
  - build_system
  - connect tools
---
# Build personal intelligent systems

Open **Build** in the sidebar and create a named system. Each system saves its own nodes, connections and layout. Project chats live in **Projects**. Agents, skills, and extensions installed in Mocu are available from the resource library.

## Connect and run

1. Pick a resource category and drag a resource onto the canvas. Clicking it also adds a card. Drag a card to arrange it.
2. Drag a green output port to a green input port to pass data. A step can receive connections from several upstream steps and send its output to several downstream steps. Connected steps run in dependency order.
3. Drag a purple capability output to an agent's purple input to attach a skill, built-in tool, extension or child agent. Enable **Only use capabilities attached here** if the system should use the links on this canvas as its capability list.
4. Connect all cards or remove unused cards, then select **Run**. A workflow can start with executable steps and no Input card. Independent branches run concurrently. A dependent step waits for all its upstream steps, and a failed step blocks downstream steps that depend on it. Inspect the final step in **System output**. When the workflow has multiple final steps, the panel shows each final result. **Stop** requests cancellation. External actions already started can still finish.

In **Inputs & links**, give each connection a destination field name to build an input object. Use **From output field** to select a property such as `report.summary` from the upstream result. Select **Wait for this step only** to keep execution order without passing data. Repeated destination names collect values in connection order. Add fixed values for arguments known in advance. Unnamed connections retain the original value or array behavior when no fixed or named inputs are defined. Use **Discover tools** to find MCP tool names and configure server access in MCP settings.

## Create and edit resources

Open a resource category and choose **New** to open its creation tab. Describe the request to the specialized assistant or fill out the draft manually. Review the draft and select **Install and add to canvas** to save it. The draft assistant never runs extension code.

Select an installed agent, extension or skill card and choose **Edit with AI** to revise it. The editor loads the current installed definition. Review the proposed changes before saving. Build reloads installed resources at run time, so newly attached capabilities and saved changes apply on the next run.

- **Agent** creates a saved agent. Write its purpose, input expectations, actions and output format in the system prompt. Select a model or leave the field blank for Mocu's default. Use **Settings → Capabilities** to choose installed resources. See [Agents](mocu-agents.md).
- **Skill** creates a `SKILL.md`. Describe when to use it in the front matter and put the reusable procedure below. See [Skills](mocu-skills.md).
- **Extension** creates a Node package with a Mocu-provided JSON-RPC wrapper. Declare commands and their input field names in the command editor and provide a matching `handlers` object in JavaScript. Return a structured output value or throw a specific error. Review the [Extension development guide](mocu-extension-development.md) before adding dependencies or permissions.

The resource editor changes the installed definition used across Mocu. Use a new resource when a system needs its own prompt, code or skill. Removing a card or deleting a system removes the graph or reference.

## Build from chat

When asked to save a system, use `build_system` with `resources` to discover exact IDs and names. Use `create_agent` when an agent is missing. The `create_resource` action scaffolds a skill or extension in Mocu. Follow the resource guide and fill in the scaffold before presenting it as complete. Use `list` before updating an existing system and retain its ID. Save the full nodes and connections with `save`. Saving a graph does not execute it.

## Open, run, and schedule saved systems

Build opens to **All systems**. Each card opens the editor, starts a run, or creates a once-only or recurring schedule. Scheduled systems appear in the Schedule calendar and Run history. A scheduled run uses the latest saved version of the graph.

In normal chat or project chat, use `build_system` with `list` to find a system. Use `run` with its ID and optional input when the user requests execution. Use `save` with the same ID to update its graph.

## Build with AI

Open **Build with AI** from Build and describe the workflow and expected output. The assistant looks up installed resources and can install a new agent, skill, or extension when the workflow needs one. Select **Open saved workflow** to inspect the graph and use **Run** on the canvas. Send a follow-up to revise the same system or ask a question. You can also explicitly ask the assistant to run the saved workflow.

## Diagnose a run

Open a saved workflow and choose **Inspect latest run** in the Build assistant. It can read the graph recorded for that run and inspect each step’s resolved input, output, error, and agent tool results. Ask it to repair the workflow or resource once you know where the problem is. On the canvas, a card’s **Output** tab shows its latest recorded diagnostics. Build keeps the latest 20 run reports locally, subject to a storage budget. Long outputs are truncated.

Drag empty canvas space with the left mouse button to pan. Scroll to zoom at the pointer. Click the zoom percentage to reset the view. Drag a card by its body to move it.

Select a saved execution in **Run history**, then select a card and open **Output** to inspect that execution. Workflow agents can call `inspect_build_run` for their own system. Project chat can use the same tool with a system ID and can use the Build tools to create, edit, run, and troubleshoot workflows.

## Reuse a saved workflow

Choose a saved workflow from the **Systems** category and drop it onto the canvas. A data connection runs that system as a step and passes its result downstream. A capability connection makes the linked system available to the receiving agent through `use_build_system`. Nested runs use the latest saved graph and appear in that system’s run history. Mocu rejects recursive calls.

Pan to move across the workspace in any direction. Cards can be placed beyond the initial canvas, including above and to the left of the starting area.
