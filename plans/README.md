# Development plans

Use one `<topic>.md` per multi-session task. Continue an existing plan when the scope matches. Keep the following fields current so another agent can resume without the original chat.

- **Goal and scope** — What observable result is needed? What must stay unchanged?
- **State** — Record the date, base commit and relevant local changes. Mark the plan proposed, active, blocked or complete.
- **Evidence** — Link to the affected files and record checks and outcomes. Separate decisions from open questions.
- **Next step** — Identify the next action, any blocker and how to verify completion.

When closing a plan, link to any resulting [architecture](../ARCHITECTURE.md) or [status](../PROJECT_STATUS.md) update. Keep test fixtures in their existing test directories.

## Active plans

- [Desktop CLI parity](desktop-cli.md): principal desktop command groups and ChatGPT MCP bridge committed at `4e16a3e`; local changes add a shared bundled bridge and copyable MCP configuration. Installed CLI, VS Code and Claude Desktop live calls, local ChatGPT plugin and private tunnel acceptance remain open.
- [Incoming plugins](incoming-plugins.md): the local Plugins tab and foreground discovery/install tool are implemented. Native navigation, pickers, confirmation, provider connection and a live chat tool call still need acceptance. Standard MCP OAuth is proposed next.

- [Build agent workflow](build-agent-workflow.md): architecture handoff, ZIP installation, incremental edits and run archive committed at `4e16a3e`; refreshed assistant UI is local, desktop acceptance pending.

- [Inline interactive answers](inline-interactive-answers.md): the implementation is tracked at `eae47be`; the [report](inline-interactive-answers-report.md) records checks, with desktop interaction and live model evaluation still pending.
- [Personal server](mocu-server-architecture.md): the earlier prototype and reports are tracked at `618c8d3` alongside working-tree changes; the [report](mocu-server-implementation-report.md) and [status](../PROJECT_STATUS.md) record further local changes and prior user-reported VPS execution. The December 22 local work includes persistent directional file/folder shares and a duplicate-panel correction, with focused checks recorded in the status. The December 25 local changes address share-directory permissions and viewer/input recovery, and increase the GUI service task budget. The focused checks and bundle digest comparison are recorded in [project status](../PROJECT_STATUS.md); no live VPS acceptance is established. The December 26 per-request server status cards and model/thinking selection are now committed at `4e16a3e`; focused checks are recorded in [project status](../PROJECT_STATUS.md). Next verify the latest bundle, recovery, tool preparation, cancellation, actual share transfer with group inheritance, the single share panel after restart, and whether the GUI service task-limit events correlate with the reported Chrome crashes. Test two distinct requests in one conversation and confirm their run cards and replies stay associated with the correct messages; verify selected model and thinking levels on an updated real VPS.

  - Proposed manual-input smoke check (not run): inspect `systemctl show mocu-gui.service -p TasksCurrent -p TasksMax -p EffectiveTasksMax -p ControlGroup -p DropInPaths` on the updated VPS. Compare cgroup v2 `pids.current`, `pids.max` and `pids.events` for the GUI service and its ancestors around separate ordinary manual click and short plain-text paste checks on a blank test surface, correlating with the journal. Only failed starts of `xdotool` are retried up to three attempts; the separate clipboard process is not. An old effective unit, override or ancestor cap may still constrain the service. A successful smoke check is not proof of the root cause or a permanent fix; do not generate artificial load or change service limits as part of this check.
