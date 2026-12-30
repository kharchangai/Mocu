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

### Step execution location (experimental Personal Server)

In the current development checkout, executable cards with a **Step execution location** selector can inherit the workflow policy, use **Any approved host**, or require **Server** or **Desktop**. When selecting a specific location, the optional **Specific device ID** further restricts the eligible device. A server Decision can also specify an exact server model. These settings do not make a local-only tool portable: the chosen host still needs the required tools and model access, and the workflow must be submitted using the server or backup execution path. See [Personal server](mocu-server.md) for setup and compatibility limits. The updated card layout has not yet been visually verified in the desktop app.

## Create and edit resources

In the Extension assistant, enable **Share the latest four run logs and test result** once per editor session to let the configured model retrieve those diagnostics without a popup. Expand **Preview diagnostics for the model** to inspect them. Turn sharing off to exclude them from subsequent requests.

Open a resource category and choose **New** to open its creation tab. Describe the request to the specialized assistant or fill out the draft manually. Review the draft and select **Install and add to canvas** to save it.

Select an installed agent, extension or skill card and choose **Edit in chat**. Agent and skill changes appear in the draft for review. When you ask to change an installed extension, file edits apply directly without a separate save or confirmation, and the editor reloads from disk. The assistant can edit the entry, supporting files and manifest metadata. The manifest editor preserves the extension ID, runtime, entry path and permissions.

Build assistants can inspect, edit and verify in multiple steps within one request. They can read source in pages and update long drafts in chunks. When an assistant requests local source or logs, review the content before choosing whether to share it with the configured model. On desktop, choose a terminal folder, or use the installed extension's folder automatically. Review the command and then decide separately whether to share its output. The shell starts in the selected folder with your desktop permissions. Follow-up chats for installed resources and saved workflows use recent local conversation history.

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

Open **Build with AI** from Build and describe the workflow and expected output. The assistant searches the library as needed, inspects command inputs, and can install a new agent, skill, or extension when the workflow needs one. Ask it to change a single card or connection, edit an input template, or expand the graph in stages. It can also inspect and edit installed resource definitions; those edits affect other workflows that share the resource. Select **Open saved workflow** to review the graph. Ask the assistant to validate it, or explicitly ask it to run with a specific input.

Build assistant replies render Markdown, including code blocks, tables and links; embedded images and raw HTML are not rendered. Use the folder button (**Choose terminal folder**) in the desktop composer to select the working directory for approved terminal commands.

For a complex design, include the desired stages, decisions, output and a sample input if available. The assistant can track milestones, build and validate the main workflow and any subworkflows, and open the main workflow on the canvas. Ask it to run in your message or select **Run when ready** before sending. **View run** opens that execution and its output in Build.

Use **Architecture → Export workflow Markdown** on a saved workflow to hand off its graphs, wiring, templates, prompts, resource interfaces and local automation details. **Export with latest run** also includes saved examples of step and tool inputs and outputs. Review the file for private material before sharing. For a new design, give another agent **Architecture → Download design template** and the desired outcome. The template includes the graph contract, instructions for agents and extension code, and every file for a working ZIP example. You can download it even when no workflow exists.

In **Build with AI**, use the paperclip button (**Attach design (.md, .zip)**) in the composer and ask the assistant to build a new workflow, compare the design with the selected workflow, or apply specific revisions. Attach the file from **All systems** when starting a new workflow. A ZIP can include a Markdown brief alongside UTF-8 source files, JSON inputs and test fixtures. Use a root `README.md` when the ZIP includes several Markdown files. The assistant can list and read each entry. Attaching a ZIP does not write its entries to disk, so a workflow that reads files by path needs those files in an accessible folder and a matching input path.

A ZIP without a root `mocu-build.json` is a design bundle. Ask the assistant to build from the brief and supporting files. ZIPs with a package manifest can install ready parts before the assistant finishes a design. A review request only reads the bundle.

### Package workflows as ZIP

Put `mocu-build.json` at the root of the ZIP and use paths relative to that root:

```json
{
  "format": "mocu-build/2",
  "design": "Finish.md",
  "resources": [
    { "key": "ingest", "kind": "extension", "folder": "extensions/ingest" },
    { "key": "reviewer", "kind": "agent-definition", "source": "agents/reviewer.json" },
    { "key": "guide", "kind": "skill", "name": "Review guide", "description": "Review the result", "source": "skills/review.md" }
  ],
  "systems": [
    { "key": "main", "graph": "systems/main.json", "draft": true },
    { "key": "prepare", "graph": "systems/prepare.json" }
  ],
  "main": "main",
  "runInput": "examples/input.json"
}
```

- **Ready package:** Omit `design` and `draft` if there is nothing left to author. Markdown is optional. Ask Build to install the package.
- **Hybrid package:** Point `design` to a Markdown file describing what remains; mark incomplete graphs with `"draft": true`. Ask Build to install the ready parts and finish the design. A package can supply only ready resources and leave the graphs to the design; omit `systems`, `main` and `runInput` in that case.
- **Graphs:** Each graph JSON contains `name`, `nodes` and `edges` in the design template's format. Use a ref like `@prepare` on a system card or `@ingest` on an extension card; set its `command` to the exact manifest command ID. An exported graph's optional `id` can also identify it inside the package; Build assigns new saved IDs and remaps internal links. Local project paths from exported graphs are not imported. To bind the new graphs locally, select a workspace in the assistant.
- **Resources:** An extension folder contains its [native manifest and entry code](mocu-extension-development.md) plus any supporting text files. A Node extension with `package.json` uses the normal dependency installer after approval. An `agent-definition` points to a saved agent JSON; use explicit tool and capability lists, with `@key` for bundled entries in `agents`, `extensions`, `skills` and `buildSystemIds`. For a Markdown agent prompt use `"kind": "agent"` with `name`, `description` and `source`; you can set those same capability lists on the manifest entry. A skill's `source` contains its procedure without frontmatter.
- **Execution:** Build previews the package and asks for confirmation before installation. New workflows and resources do not overwrite existing ones. Installing does not run anything. Ask to run after completing any draft, or enable **Run when ready**. `runInput` passes the contents of that file to the main workflow; it does not install the file or resolve relative paths inside it. A workflow that reads local files needs an accessible folder and usable paths.

ZIP entries must be UTF-8 text. Attachments are limited to 48,000,000 bytes, up to 128 ZIP entries, 12,000,000 uncompressed bytes per entry, and 48,000,000 bytes total uncompressed. The reader accepts ordinary stored or deflate ZIP32 entries with supported text file extensions; encrypted archives, links, duplicate names and unsafe paths are rejected. Keep secrets, binary assets and machine-specific settings out of the bundle. Existing `mocu-build/1` packages with a single graph are still supported.

## Diagnose a run

Open a saved workflow and choose **Inspect latest run** in the Build assistant. It can compare the recorded graph with the current canvas and page through resolved step input, output, errors, and recorded agent tool calls. You can ask for older archived runs or runs involving a specific resource. Desktop runs now store detailed records in a local IndexedDB archive, including recorded tool inputs and outputs. The canvas **Output** tab still uses the recent preview cache (up to 20 runs, subject to its storage budget; strings longer than 8,000 UTF-16 code units are clipped). Earlier cached reports are migrated as recorded, so the archive cannot recover text already clipped by an older report, tool or server trace. When inspecting a long archived field with `inspect_build_run`, follow `nextOffset` until it is null; each returned page is limited to 8,000 code units. The graph runner passes the original result through ordinary data links; a clipped preview does not show what a connected step received. To troubleshoot large JSON, pass a known complete payload through the actual connection to a read-only receiving step and check whether it parses and includes the expected fields.

Drag empty canvas space with the left mouse button to pan. Scroll to zoom at the pointer. Click the zoom percentage to reset the view. Drag a card by its body to move it.

Select a saved execution in **Run history**, then select a card and open **Output** to inspect that execution. Workflow agents can call `inspect_build_run` for their own system. Project chat can use the same tool with a system ID and can use the Build tools to create, edit, run, and troubleshoot workflows.

## Branches and return paths

The original chat request is used as the workflow input when the chat agent runs a system without supplying a separate input. Use the card's input editor to select incoming data, the original workflow input (`{{request}}`), or an earlier connected step's output (`{{steps.NODE_ID}}`). After a run, the source menu also lists known output fields, which can be referenced as `{{steps.NODE_ID.field.path}}`. Connect an earlier step upstream, using a wait-only link when needed, to make its result available before reading it.

Use **Condition** in the library or **If / else** on the canvas. Drag a data output into a condition. Choose a test and an optional dotted field path on the card. For example, check whether `amount` is greater than `100`. Connect **Yes** to both a report and a notification, and **No** to a different step. The condition passes the original data. Multiple matching connections run independently. A join waits for its predecessors and receives only active inputs. Skipped steps do not contribute to final results.

**Decision** is a separate card. Choose the mode on the card, enter a question and optionally select a dotted field path. It uses the Decision model and gateway key configured in Settings. Local Condition cards never call that model.

- **Choice** selects one named option. Add and rename options on the card. Each option has its own output that can feed multiple steps.
- **Score** uses levels ordered from lowest to highest, starting at zero. Mocu routes to the nearest level (halfway rounds up) and retains the exact score in the run history.
- **Noul** compares the probability of Yes with a configurable threshold. Values at or above the threshold take Yes. The default is 50%.

Each branch passes through the input. Enable **Include model result** to send an object containing `input`, `decision`, `branch` and `label`. Map `decision.score`, `decision.noul` or `decision.choice` as needed. Unlink a connected option before removing it. Unlink all outputs before switching between binary and multi-option modes.

For `build_system`, set `kind` and `ref` to `decision` and supply a `decision` object such as `{"type":"choice","question":"Which team handles this?","options":[{"id":"sales","label":"Sales inquiries"},{"id":"help","label":"Technical support"}]}`. Set outgoing `branch` to the stable option ID for Choice and Score, or `yes` and `no` for Noul. Use `threshold` from 0 to 1 for Noul.

Click a connected label to edit its mapping or unlink it. Each connection has its own row. To select several destinations dynamically, set **Only on route** on each connection. A source returning `{"routes":["report","archive"],"data":{"id":7}}` activates those two labels plus any unfiltered links. Use **From output** `data.id` and **To input** `recordId` to send `{"recordId":7}`. For tools with fixed outputs, connect separate condition cards to check different fields. Agents receive the available route names automatically.

Use **Call ↩** on the caller and **Return ↩** on a dedicated target. The caller runs once, passes its output to each selected target, waits for the replies and runs again. Ordinary data links continue from the caller's final output. Map **Return output field** to **Return to caller input** for structured arguments. Multiple unnamed replies form an array in connection order. An agent receives its original task, initial output and replies. Other callers are invoked again with the mapped return data. Avoid repeating actions such as sending messages or creating records. Use a regular data link for one-way actions. Each return target accepts only one call link and no other data links. Use a nested system for multi-step work.

Built-in tools accept JSON arguments. Select a command for grouped tools such as Filesystem. Use the sliders on the card for a template or fixed JSON. The purple **As tool** link makes a capability available to an agent on demand. Skills are instructions and use this link. **Space cards** separates overlapping cards vertically and fits the view.

For `build_system`, use a node with `kind: "condition"`, `ref: "rule"`, and `rule: {"op":"greater","path":"amount","expected":"100"}`. Other operators are `truthy`, `exists`, `equals`, `contains` and `less`. Set `branch` to `yes` or `no` on outgoing flow edges. Named routing uses `route`. Call edges use `kind: "call"` and optional `outputPath`, `field`, `returnPath`, and `returnField`. Keep flow acyclic.

## Reuse a saved workflow

Choose a saved workflow from the **Systems** category and drop it onto the canvas. A data connection runs that system as a step and passes its result downstream. A capability connection selects the linked system for the receiving agent's `use_build_system` tool. If the saved agent also has an explicit `buildSystemIds` list, the local runner permits only IDs in both lists; an empty list grants none. See [saved agent workflow access](mocu-agents.md#using-and-delegating-to-agents-in-chat). Nested runs use the latest saved graph and appear in that system’s run history. Mocu rejects recursive calls.

Pan to move across the workspace in any direction. Cards can be placed beyond the initial canvas, including above and to the left of the starting area.
