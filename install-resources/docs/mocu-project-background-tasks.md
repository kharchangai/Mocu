---
id: mocu-project-background-tasks
title: Run and manage background tasks in project chat
description: Keep chatting while independent jobs run, inspect their results, and control follow-up reports.
keywords:
  - project tasks
  - background tasks
  - Tasks and agents
  - follow-up report
  - retry unfinished
---
# Run and manage background tasks in project chat

Ask Mocu to run independent work in the background when you don't need the results in its next reply. For example, with two research agents available in the project chat, ask: "Have one agent summarize the earnings release and the other summarize the call transcript. Run them in the background so I can keep chatting. Post one comparison after both finish."

Background tasks can use available agents and supported extension or MCP tools. Ask for a report after all jobs succeed, after the first success, after each success, or after the jobs you mark as required succeed. If you ask for no report, open the task to read the individual results.

## Find a task and its results

Open **Tasks and agents** in the project conversation that started the work. In the **Tasks** panel, look under **Background tasks**. **Working** lists active tasks; **History** lists the others. Expand a task to see its original request, each job's status and output, and any reports. If a running job asks a question, choose an answer or write your own in the panel. Completed reports also appear in the originating conversation.

## Change or stop a task

- Use **Pause report** to hold the follow-up report without stopping the jobs. Use **Resume report** to continue reporting.
- Enter new text in **Revise report instructions**, then select **Apply**. This changes the report instructions, not the jobs.
- **Stop** requests cancellation of active work. It doesn't undo actions that have already happened.
- **Retry unfinished** reruns jobs that did not finish successfully, not jobs already marked done. If a job may have taken an external action, check its result before retrying. Closing Mocu completely can interrupt running jobs; inspect their status when you reopen it.
- **Dismiss** removes an inactive task from the panel.

See [Mocu Projects](mocu-projects.md), [Mocu Agents](mocu-agents.md), and [Mocu triggers](mocu-triggers.md) for event-driven work.
