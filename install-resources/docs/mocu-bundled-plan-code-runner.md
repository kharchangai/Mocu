---
id: mocu-bundled-plan-code-runner
title: "Mocu extension — Plan Code Runner"
description: "Use for Plan Code Runner setup, command inputs and troubleshooting. Runs or resumes implementation plans through the coder agent. Persisted checkpoints recover completed steps, interrupted coder calls, and pending deviation revisions."
keywords:
  - "Plan Code Runner"
  - "plan-code-runner"
  - "run_plan"
  - "resume_plan"
  - "preview_plan"
---
# Plan Code Runner

Runs or resumes implementation plans through the coder agent. Persisted checkpoints recover completed steps, interrupted coder calls, and pending deviation revisions.

## Setup and use

Version 0.1 · Runtime node >=20 · Extension ID `plan-code-runner`

Install from Extensions in Integrations. For chat, select it with /extension or assign it to the saved agent.

Preview the plan first. Resolve missing project paths and agent names before the first run. For an interrupted job, inspect completed steps and resume the existing plan instead of repeating edits.

Permissions declared: `agents.invoke`, `filesystem`.

## Command reference

These are command IDs. For agent calls, use only a tool actually exposed in the current request. Pass its command payload under `input` and follow the live schema. App calls may supply their own context.

### `run_plan` — Run implementation plan

Starts or resumes a plan. Input: {"planPath":"absolute plan JSON path", optional "projectPath":"absolute project root folder passed to the coder agent", optional agent names/limits/timeouts, "startNew":false}. projectPath falls back to the plan's project_path field, then to the directory containing the plan file (for plans saved by Implementation Plan Architect). Saves checkpoints in <planPath>.run-state.json after every step and before risky transitions. Use resume_plan after stops/errors; unfinished work cannot restart accidentally. startNew:true archives prior state for an intentional restart.

### `resume_plan` — Resume implementation plan

Resumes a paused run from <planPath>.run-state.json. Accepts the same optional "projectPath" as run_plan (falls back to plan.project_path, then the directory containing the plan file). Completed coder steps are skipped. An interrupted coder step is cautiously rechecked; a pending deviation revision resumes by invoking the reviser, without invoking the coder again for that already-reported step.

### `preview_plan` — Preview plan steps

Reads and validates a plan JSON file without executing agents, and reports whether a saved run checkpoint is available. Input: {"planPath":"absolute plan JSON path"} or a plain path string.
