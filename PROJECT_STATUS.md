# Mocu project status

Local checkout reviewed **2026-12-20** at `6c07180` with uncommitted changes. [package.json](package.json), [tauri.conf.json](src-tauri/tauri.conf.json) and [Cargo.toml](src-tauri/Cargo.toml) all declare **0.3.6**. Release availability was not checked.

## Implemented in the checkout

- [Build](src/build/system.ts) supports branching, mapped inputs and trigger entry points.
- [Triggers](src/triggers/engine.ts) processes events using a [persistent queue](src/triggers/store.ts).
- [Project chat](src/services/ai/project-tasks.ts) supports independent background jobs and follow-up reports. Its `install-resources/docs/mocu-project-background-tasks.md` guide was untracked at review time.

## Checks on this checkout

- `tsc --noEmit --pretty false` passed using the local TypeScript installation.
- `npm test -- src/build/system.test.ts src/schedule/scheduler.test.ts src/triggers/engine.test.ts src/services/ai/project-tasks.test.ts` passed all 19 selected tests on Node.js 22.15.1.

## Local changes and verification gaps

- Local, uncommitted chat sidebar changes group secondary sections under **More**. Confirm the new navigation in the app before documenting it as the standard path.
- The [Build guide](install-resources/docs/mocu-build.md) and [delegated agents guide](install-resources/docs/mocu-chat-delegated-agents.md) have local label updates matching `BuildPage.tsx` and `ChatBox.tsx`.
- The full test suite, Rust build, desktop trigger and background-task flows, release packaging and guide refresh after upgrade were not verified in this review.

## Plan evidence

- [Development plans](plans/README.md) are separate from the fixtures in `agent-e2e-test/`.
- The [Plan Code Runner fixture](agent-e2e-test/plan.json) has the expected greeting. Its second step references `legacy-dep.ts`, which was absent at review time. The note file alone cannot confirm a successful [manager test](agent-e2e-test/manager-test-plan.json).
