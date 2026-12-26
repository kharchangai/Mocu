# Development plans

Use one `<topic>.md` per multi-session task. Continue an existing plan when the scope matches. Keep the following fields current so another agent can resume without the original chat.

- **Goal and scope** — What observable result is needed? What must stay unchanged?
- **State** — Record the date, base commit and relevant local changes. Mark the plan proposed, active, blocked or complete.
- **Evidence** — Link to the affected files and record checks and outcomes. Separate decisions from open questions.
- **Next step** — Identify the next action, any blocker and how to verify completion.

When closing a plan, link to any resulting [architecture](../ARCHITECTURE.md) or [status](../PROJECT_STATUS.md) update. Keep test fixtures in their existing test directories.

## Active plans

- [Build agent workflow](build-agent-workflow.md): local implementation with desktop acceptance pending.

- [Inline interactive answers](inline-interactive-answers.md): the implementation is tracked at `eae47be`; the [report](inline-interactive-answers-report.md) records checks, with desktop interaction and live model evaluation still pending.
- [Personal server](mocu-server-architecture.md): the prototype and reports are tracked at `eae47be`; the [report](mocu-server-implementation-report.md) and [status](../PROJECT_STATUS.md) record further local changes and prior user-reported VPS execution. The December 22 local work includes persistent directional file/folder shares and a duplicate-panel correction, with focused checks recorded in the status. The December 25 local changes address share-directory permissions and viewer/input recovery, and increase the GUI service task budget. The focused checks and bundle digest comparison are recorded in [project status](../PROJECT_STATUS.md); no live VPS acceptance is established. Next verify the latest bundle, recovery, tool preparation, cancellation, actual share transfer with group inheritance, the single share panel after restart, and whether the GUI service task-limit events correlate with the reported Chrome crashes.
