---
id: mocu-schedule
title: Mocu Schedule
description: Explains Mocu reminders, scheduled agents, Build systems, extension commands, recurrence, schedule
  management, and scheduler behavior. Retrieve it when a user asks how to create
  or manage schedules, schedule an agent, or understand when scheduled items
  run.
keywords:
  - Mocu Schedule
  - reminders
  - scheduled agent runs
  - scheduled Build systems
  - scheduled extension commands
  - recurrence
  - schedule_action
  - Schedule page
  - scheduler behavior
  - catch-up
  - spoken reminders
  - schedule management
---
# Mocu Schedule

For task examples and tool selection see [Task recipes](mocu-task-recipes.md). Find extension commands, apps and saved specialists in [Bundled resources](mocu-bundled-resources.md). For ChatGPT plan and API routing see [Settings](mocu-settings.md).

## What scheduling does

The **Schedule** page, available from the sidebar, manages four kinds of scheduled items:

- **Reminder** (`kind: reminder`) — at the set time, Mocu shows the reminder text and speaks it aloud using the configured TTS voice.
- **Agent run** (`kind: agent`) — at the set time, Mocu automatically runs one of your saved specialist agents with the input you provide. For example: “Fetch today's news and analyze them for me.”

- **Build system** runs a saved workflow by systemId with optional systemInput.
- **Extension** runs an installed command by extensionId and commandId. Pass extensionInput as a JSON string or omit it. Commands marked interactive need a chat and cannot run unattended.

All four kinds support recurrence: `none`, `daily`, `weekly`, or `monthly`.

Times are stored as local `YYYY-MM-DDTHH:mm` values using the 24-hour clock.

## The Schedule page

From the Schedule page, you can:

- **Create** a reminder, agent run, system run or extension command by choosing its kind, title, exact date and time, and recurrence. For an agent run, also choose the saved agent and provide its input.
- **List** schedules, optionally filtered to one day.
- **Update** an existing schedule, including its time, text, or recurrence.
- **Delete** one schedule or delete all schedules, optionally limited to one day.
- View the **log** of past schedule triggers, including reminders that fired and agent runs that completed or failed.

## Scheduling from chat

You can request a schedule in chat without opening the Schedule page. For example:

- “Remind me to call Sara tomorrow at 9am.”
- “Every day at 12, run my News Analyzer agent and summarize today's news.”
- “Show my schedules.”
- “Cancel my Friday plans.”

Use schedule_action with action=targets to look up IDs without running anything. Schedule a Build system with kind=system and systemId, or an unattended extension command with kind=extension, extensionId and commandId. Only confirm after creation succeeds. Filter targets by kind or extensionId for command details. Avoid saving secrets in inputs because run history retains them.

The agent uses **`schedule_action`** with `targets`, `create`, `list`, `update`, `delete`, or `run`. To queue an immediate run when the user asks, call `run` with the exact schedule `id`. You can obtain it with `list`. Report that the run was queued. Its outcome appears in Run history.

## Run order

Tasks are sequential by default. Enable **Run in parallel** separately for each task that can overlap. Use `allowParallel: true` in the tool when the user requests it. For each scheduled minute, Mocu starts the opted-in tasks together, waits for them to finish, then runs the remaining tasks one at a time in creation order. Due minutes are processed from oldest to newest. Use sequential mode when tasks depend on the same files or need another task to finish first.

## Run history and retries

Run history shows scheduled and manual runs. Filter by Running, Completed, or Failed, then expand a run to see its input, tool activity, output and errors. A tool error appears in the activity even if the agent recovers and completes the run. A completed reminder means Mocu dispatched it.

Use **Run now** from the agenda to execute the current definition. Use **Run again** from an expanded history entry to reuse the recorded input and target. Mocu uses the currently saved definition of that named agent. Both actions create a separate run and leave the next scheduled occurrence in place. Manual runs wait for the current scheduled work to finish.

When Mocu restarts after an interruption, unfinished runs appear as failed. Review their activity before retrying. Any actions already performed may still have taken effect.

**Important:** The agent must never invent a date or time. If you have not provided an exact date and time, it asks you for them first.

## Triggering and catch-up behavior

When a scheduled agent run finishes, Mocu emits a completion event. When a reminder fires, Mocu emits a reminder event that the avatar speaks.

While Mocu is open, the scheduler checks regularly for due items. Schedules do not run in the background while the app is closed. When Mocu starts again, it catches up items that became due within the last seven days. Recurring items advance to their next future occurrence rather than replaying every missed run.

## Related documents

- [Mocu User Guide](mocu-user-guide.md) — app overview
- [Mocu Agents](mocu-agents.md) — saved agents a schedule can run
- [Mocu Built-in Tools Reference](mocu-tools-reference.md) — `schedule_action` parameters
- [Mocu Settings](mocu-settings.md) — TTS voice used for spoken reminders

## When to use this document

Retrieve this document when a user asks to set a reminder, schedule a task or agent run, or understand how scheduling, recurrence, or the Schedule page works. It is also relevant for questions about timers, cron-like plans, the `schedule_action` tool, schedules while Mocu is closed, catch-up behavior, or running an agent at a specific time.
