# Working on Mocu

These instructions apply to coding agents working in this repository.

## Start a task

1. Check `git status --short` and inspect the relevant diff. Preserve existing edits, including untracked files.
2. Read [project status](PROJECT_STATUS.md) and any matching [plan](plans/README.md). Use [architecture](ARCHITECTURE.md) to find the entry points, then verify the behavior in the current source and tests.
3. Use the [README](README.md#build-from-source) for setup. For product behavior, follow the [docs map](install-resources/docs/mocu-docs-map.md) or [extension docs map](install-resources/docs/mocu-extension-docs-map.md) to the specific guide.

## Keep knowledge in one place

- Record durable implementation boundaries in `ARCHITECTURE.md` and dated, verified results in `PROJECT_STATUS.md`. Distinguish local edits from committed behavior and test results from desktop observations.
- For work spanning sessions, update one file in `plans/` with the next action and evidence. Keep proposals there until verified. Exclude credentials, private chat content and local `.mocu/` data.
- Keep user and extension instructions in `install-resources/docs/`. Link to the relevant guide instead of copying it. Preserve its frontmatter and stable ID. Edit the source guide, never a staged bundle or installed copy.

## Verify and hand off

- Run checks that cover the change. From the repository root, `npm test -- <test-file>` filters Vitest, `npm test` runs the configured suite, and `npx tsc --noEmit` checks TypeScript. For native changes use `cargo check --manifest-path src-tauri/Cargo.toml`.
- Use `npm run tauri dev` for desktop checks involving native commands or windows. For documentation changes, verify relative links, paths and command names.
- Review the final diff and untracked files. Report changed files, checks and outcomes, and anything still unverified. Update only the affected knowledge files.
