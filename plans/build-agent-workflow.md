# Build agent workflow

- **Goal and scope:** Use a multi-step model and tool loop for the Build assistant, the resource workshops and saved workflow agents. Keep canvas capability selection and draft review.
- **State:** Local implementation on `eae47be`, 2026-12-25. Desktop acceptance remains pending.
- **Evidence:** [Architecture](../ARCHITECTURE.md), [project status](../PROJECT_STATUS.md), and [Build guide](../install-resources/docs/mocu-build.md). Focused tests cover incomplete-call recovery before an install, consecutive updates to a large draft and existing workflow runs.
- **Next step:** Use a clean generated desktop resource bundle. Verify command approval, cancellation, manifest reload and follow-up memory in the desktop app with a configured model.
