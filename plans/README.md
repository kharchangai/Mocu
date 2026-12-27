# Development plans

Use one `<topic>.md` per multi-session task. Continue an existing plan when the scope matches. Keep the following fields current so another agent can resume without the original chat.

- **Goal and scope** — What observable result is needed? What must stay unchanged?
- **State** — Record the date, base commit and relevant local changes. Mark the plan proposed, active, blocked or complete.
- **Evidence** — Link to the affected files and record checks and outcomes. Separate decisions from open questions.
- **Next step** — Identify the next action, any blocker and how to verify completion.

When closing a plan, link to any resulting [architecture](../ARCHITECTURE.md) or [status](../PROJECT_STATUS.md) update. Keep test fixtures in their existing test directories.

## Active plans

- [Desktop CLI parity](desktop-cli.md): principal desktop command groups implemented; installed desktop acceptance and remaining GUI actions are tracked.

- [Build agent workflow](build-agent-workflow.md): local architecture handoff, ZIP installation, incremental edits and run archive on `618c8d3` plus working-tree changes; desktop acceptance pending.

- [Inline interactive answers](inline-interactive-answers.md): the implementation is tracked at `eae47be`; the [report](inline-interactive-answers-report.md) records checks, with desktop interaction and live model evaluation still pending.
- [Personal server](mocu-server-architecture.md): the earlier prototype and reports are tracked at `618c8d3` alongside working-tree changes; the [report](mocu-server-implementation-report.md) and [status](../PROJECT_STATUS.md) record further local changes and prior user-reported VPS execution. The December 22 local work includes persistent directional file/folder shares and a duplicate-panel correction, with focused checks recorded in the status. The December 25 local changes address share-directory permissions and viewer/input recovery, and increase the GUI service task budget. The focused checks and bundle digest comparison are recorded in [project status](../PROJECT_STATUS.md); no live VPS acceptance is established. The December 26 working-tree changes add per-request server status cards and model/thinking selection; focused checks are recorded in [project status](../PROJECT_STATUS.md). Next verify the latest bundle, recovery, tool preparation, cancellation, actual share transfer with group inheritance, the single share panel after restart, and whether the GUI service task-limit events correlate with the reported Chrome crashes. Test two distinct requests in one conversation and confirm their run cards and replies stay associated with the correct messages; verify selected model and thinking levels on an updated real VPS.
