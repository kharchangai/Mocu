# Mocu project status

Local checkout reviewed **2026-12-21** at committed HEAD `2ea9573` with additional local changes described below. [package.json](package.json), [tauri.conf.json](src-tauri/tauri.conf.json) and [Cargo.toml](src-tauri/Cargo.toml) all declare **0.3.6**. Release availability was not checked.

## Implemented in the checkout

- [Build](src/build/system.ts) supports branching, mapped inputs and trigger entry points.
- [Triggers](src/triggers/engine.ts) processes events using a [persistent queue](src/triggers/store.ts).
- [Project chat](src/services/ai/project-tasks.ts) supports independent background jobs and follow-up reports. Its [background tasks guide](install-resources/docs/mocu-project-background-tasks.md) is tracked in that commit.

## Checks from the earlier 6c07180 review

- `tsc --noEmit --pretty false` passed using the local TypeScript installation.
- `npm test -- src/build/system.test.ts src/schedule/scheduler.test.ts src/triggers/engine.test.ts src/services/ai/project-tasks.test.ts` passed all 19 selected tests on Node.js 22.15.1.

## Local changes and verification gaps

- The **More** sidebar navigation is committed at 2ea9573. The current checkout has further local sidebar changes, including a main **Server** entry. The current navigation was not exercised in the app.
- The [Build guide](install-resources/docs/mocu-build.md) and [delegated agents guide](install-resources/docs/mocu-chat-delegated-agents.md) contain committed label updates matching `BuildPage.tsx` and `ChatBox.tsx`.
- The full test suite, Rust build, desktop trigger and background-task flows, release packaging and guide refresh after upgrade were not verified in the earlier 6c07180 review. Reported checks for later local work are listed separately below.

## Plan evidence

- [Development plans](plans/README.md) are separate from the fixtures in `agent-e2e-test/`.
- The [Plan Code Runner fixture](agent-e2e-test/plan.json) has the expected greeting. Its second step references `legacy-dep.ts`, which was absent at review time. The note file alone cannot confirm a successful [manager test](agent-e2e-test/manager-test-plan.json).

## Inline interactive answers, 2026-12-20

Local implementation based on 2ea9573. The ordinary and project chat paths now share a versioned visual contract, renderer and answer-processing boundary. New data is stored with its assistant message while ordinary text remains readable. The QuickJS custom-calculation prototype is behind a closed release gate. The full suite passed 720 tests across 99 files, the final targeted run passed 43 tests, TypeScript passed and the production frontend build succeeded. The Tauri development executable built and opened a blank window during inspection; visual interaction and live model evaluation are pending. The [implementation report](plans/inline-interactive-answers-report.md) records the automated checks, actual desktop observation and outstanding validation.

## Experimental personal server, 2026-12-20

Local implementation based on 2ea9573. The shared Build engine now serves desktop and a separately built Node coordinator/worker runtime. The implemented subset supports data and explicitly configured text-model workflows, immutable nested data releases, selected file snapshots, single-result placement, durable deduplicated runs, fenced leases, checkpoints, review of ambiguous model effects, server schedules and authenticated HTTP ingress, and result receipts. The Build Server panel supports explicit submission, remote scheduling, status and history import. The server guide includes Linux systemd units and private SSH-tunnel deployment.

Verified on Windows with Node 22.15.1. The server build and TypeScript checks passed, the full suite passed 729 tests in 101 files after loopback access was permitted, and the final targeted suite passed 30 tests across four files. The production frontend build passed before the final schedule-panel changes; final TypeScript passed. A two-process CLI smoke test returned the expected sum and validated checkpointing, duplicate registration, auth and inbox receipt. UI inspection and actual VPS installation were not performed. The [implementation report](plans/mocu-server-implementation-report.md) records the remaining architecture stages, including general agent and chat execution, automatic project synchronization, source handoff, GUI and release packaging.

## Personal server continuation, 2026-12-20

Local changes extend the initial server to expiring scoped pairing and revocation, project heads with resumable hashed blob uploads and conflict-safe changesets, portable agent/skill/decision and nested execution, approved process/extension/MCP/provider adapters, a shared desktop/Node worker loop, split/each orchestration, policy revisions, effect approvals, server calendar/trigger rules and explicit desktop handoff, chat and optional voice-text submission, and backup/recovery/statistics/result retention commands. Windows Service templates and an installer using a supplied WinSW 2.x binary complement the Linux systemd units.

Verified in the local Windows checkout: the full suite passed 746 tests in 106 files before two final focused tests were added and passed individually; the server bundle, frontend production build and TypeScript checks passed. Actual local process, extension protocol, MCP stdio, HTTP coordinator/worker, large chunked snapshot, project conflict and two-process CLI smoke tests passed. Windows service XML and installer syntax were checked. UI, actual VPS installation, locked GUI session and hosted provider parity were not verified. The [continuation report](plans/mocu-server-implementation-report.md) distinguishes implemented features from unfinished full-runtime parity, cross-platform acceptance, OS credential vault, and remaining synchronization and external-effect boundaries.

## Desktop-managed VPS setup, 2026-12-20

The Windows desktop checkout now includes Personal Server Settings, automatic SSH-based provisioning for Linux systemd VPS hosts, optional saved text-model configuration and desktop-worker pairing, host-key pinning, a separate forwarding identity, and on-demand tunnel reconnection. The same server bundle is built and staged by normal Tauri dev/build commands. Scoped Build operations now use the connected client for runs, schedules, approvals, cancellation, abandonment and result import. Existing direct HTTPS pairing and manual administration remain available.

The full Vitest suite passed 749 tests in 108 files, the standalone server bundle and frontend production build passed, TypeScript passed, and two Rust VPS helper tests passed. Windows OpenSSH password authentication through a hidden askpass executable, command input transfer and key-authenticated private forwarding were exercised against a local mock SSH server. Bash syntax was checked. Actual Linux VPS provisioning, reboot, encrypted SSH key passphrase, sudo authentication on a real VPS, automatic Windows Server installation, signed desktop release packaging and UI interaction have not been verified. See the [implementation report](plans/mocu-server-implementation-report.md) and [user guide](install-resources/docs/mocu-server.md).
The final native `cargo check` also passed after the provisioning refinements. The SHA-256 digest of the server bundle copied to the Tauri debug resource directory matched `server/dist/mocu.mjs`.

## SSH host-key compatibility correction, 2026-12-20

The VPS check now uses OpenSSH negotiation in an isolated temporary known_hosts file without sending login credentials. It accepts Ed25519, ECDSA and RSA SHA-2 host keys, displays the negotiated key type, and pins the same identity for provisioning and reconnects. Three Rust VPS tests and TypeScript passed; local RSA-only and ECDSA-only SSH mocks confirmed negotiation, the fingerprint and strict pinning. The reported VPS and UI were not tested. See the [implementation report](plans/mocu-server-implementation-report.md).

## Managed VPS pairing recovery, 2026-12-20

The Windows desktop now uses a proxy-free native HTTP client through the pinned loopback SSH tunnel and checks coordinator health before pairing. Empty and invalid JSON responses are reported with status and API path. Pending short-lived pairing tickets survive a desktop restart, and authenticated SSH repair can issue fresh tickets using the existing installation without restarting services. Six targeted Vitest tests, four Rust VPS tests including complete chunked response delivery, TypeScript, server bundle generation, Bash syntax and three local coordinator recovery scenarios passed. The reported VPS and desktop UI were not inspected. See the [implementation report](plans/mocu-server-implementation-report.md).

## Server and workers workspace, 2026-12-21

Local changes add the primary Server tab, scoped worker/job telemetry with heartbeat and lease-renew presence, shared three-second desktop refresh, current and stale status labels, queue reasons, checkpoints, search, filters, run output and approval review. The chat composer now selects This PC or Server using the regular send action, with tracked remote chat submission state. The Server tab centralizes connection setup, repair and a credentialed SSH update of existing Linux installations while preserving their registrations and data.

The full Vitest suite passed 753 tests in 109 files. The final targeted backend suite passed 19 tests in four files. The server bundle, final TypeScript and production frontend build, Bash syntax and native cargo check passed. The scoped status test verifies worker transitions, long-run renewals, checkpoints and exclusion of other scopes' details. A mocked filesystem/service update fixture verified success, the running-job guard and rollback on restart failure. Actual UI interaction, update on the user's VPS and physical worker observation were not tested. See the [implementation report](plans/mocu-server-implementation-report.md) and [server guide](install-resources/docs/mocu-server.md).

## Project backup and portable extension execution, 2026-12-21

Local, uncommitted changes add project chat dispatch, direct Build submission and desktop-preferred live runs with server recovery. Automated tests cover worker handoff, replay of completed model and tool results, stale worker rejection, uncertain effects, dependency collection and persistent extension callbacks. The managed server build includes eight Node extension packages. A loopback smoke test with the built worker and a fixture coordinator returned the bundled Telegram extension's inactive status without credentials.

The final full Vitest rerun passed 761 tests in 113 files after two initial MCP HTTP timeouts. TypeScript, server and frontend builds, both Linux deployment script syntax checks, relative links and cargo check passed. Vite reported large chunks and mixed import styles. Cargo copied incremental cache files when hard linking failed. No live VPS deployment, desktop UI, external bot traffic or physical PC disconnect was tested.

## On-demand installation of user extensions, 2026-12-21

Local changes add automatic package discovery for extension commands in project chat, Build and Build schedule/trigger handoff. Installed Node and Python packages are collected with manifest configuration and supported agent callbacks, uploaded using scoped content-addressed blobs, and assigned to approved server workers. The managed installation and upgrade grant extension installation and provide npm, Python virtual environments and native build prerequisites. The worker installs declared dependencies, reports preparation status, executes version-pinned commands and retains installed versions in its systemd state directory across restarts. The Server tab shows extension preparation, installed and failed states. The older bundled catalog remains available to legacy profiles.

The final full suite passed 765 tests in 115 files, including reusing an installed npm package after worker recreation and executing both a custom Node package with a local dependency and a custom Python package. Earlier Windows fixture shutdown and cleanup failures were resolved with process-exit handling and bounded cleanup. TypeScript, server bundle generation, production frontend build, Bash syntax and native cargo check passed. The native check initially encountered an existing unmarked staging directory, which was preserved under src-tauri/target rather than replaced. No actual VPS upgrade or desktop UI interaction has been performed. Desktop-dependent APIs, unavailable operating-system libraries and undeclared dependencies remain compatibility limits. See the [personal server guide](install-resources/docs/mocu-server.md).

## Chat composer layout, 2026-12-21

Local changes move the execution destination above the message editor, leaving the model and message actions more room in the footer. The textarea placeholder has an explicit visible text fill. TypeScript and `git diff --check` passed; desktop appearance and interaction have not been verified.

## Server outbox quota correction, 2026-12-21

Local changes move pending server submissions from localStorage to IndexedDB, migrate legacy queued entries after a successful commit, and serialize enqueue/removal operations. Four focused queue tests and TypeScript passed; actual WebView storage migration and sending to the user’s VPS have not been verified.

## Server connection and confirmations, 2026-12-21

Local changes use the Tauri dialog API for server-flow confirmations, enable OpenSSH keepalives on newly started tunnels, and expose the underlying HTTP transport cause. Ten focused tests and TypeScript passed. Native cargo check waited on an existing build-directory lock and was stopped; the actual VPS failure, Tauri dialog and reconnect behavior have not been verified.

## Server chat delivery size and retry correction, 2026-12-21

Local changes limit server chat context to recent complete messages within 192 KiB of UTF-8 JSON, recover oversized queued chat submissions without changing their IDs, and check request and release sizes before transmission. The Server page displays stable per-job delivery failures, backs off transient errors and enables manual retry of rejected requests. Thirteen focused client/outbox tests, six coordinator tests (including actual coordinator acceptance and deduplication of a recovered oversized chat), and TypeScript passed. Live VPS delivery and the desktop display remain unverified.

## Managed Linux server tools, 2026-12-21

Local changes add live server system information and a persistent isolated shell workspace through a private systemd socket, separate service account, bounded command runtime/output and scoped worker/client capabilities. The desktop publishes these tools for default server-only chat when a compatible worker reports them and shows their names on its card. Managed provisioning probes the terminal and waits for both capabilities before granting the paired client. Sixteen focused Vitest tests passed (including host information, command protocol, real subprocess output and capability-based chat publication); the frontend TypeScript check, server bundle generation, Bash syntax and native cargo check passed. The Windows subprocess fixture uses Node as the test interpreter; systemd service operation and the real Linux VPS upgrade remain unverified. An existing unmarked resource staging directory was preserved in the target directory before native checking.


## Managed Linux desktop and Google Chrome Stable, 2026-12-21

Local, uncommitted changes add automatic provisioning of Xvfb, Openbox and official Google Chrome Stable on apt-based Ubuntu/Debian VPS hosts (x64 and ARM64). The dedicated GUI service maintains its browser profile and reconnects the production Mocu Browser Bridge through a locally signed CRX3, a per-VPS signing identity and profile-specific native messaging. The desktop Server page has a live on-demand viewer, manual input, expanded display and recent action status. The scoped worker advertises browser and general desktop tools after a real session probe. Existing browser extension command IDs remain usable in managed server runs, and server-only saved agents using the full Computer Control extension can use the Linux desktop adapter. Optional screen vision uses the explicitly selected provider.

Verified in the Windows checkout: the protocol and authorization, CRX signature and revision, native messaging, portable chat and extension dispatch targeted suite passed 16 tests across five files. The standalone server bundle generated a real signed companion package, with no private token in the CRX. TypeScript, server bundle generation, frontend production build, native `cargo check`, JavaScript syntax, five deployment script syntax checks and the new documentation file links passed. A prior full suite passed 784 tests across 119 files before the Chrome Stable packaging change. The first Chrome Stable full run passed 785 of 786 tests because an existing extension-installer fixture encountered a Windows temporary-directory lock. The isolated rerun passed with the standard Windows temp directory, and the final full suite passed all 786 tests in 120 files with two workers and a 25-second default test timeout. Existing unmarked resource staging directories were preserved in the target directory before native checking. Actual Google Chrome installation and CRX activation on Linux, VPS reboot, GUI interactions, physical resource measurements and live vision provider use remain unverified. See the [server guide](install-resources/docs/mocu-server.md) and [implementation report](plans/mocu-server-implementation-report.md).


## GUI browser idle lifecycle, 2026-12-21

Local changes give the managed GUI broker ownership of Chrome's process lifecycle. A GUI job acquires a renewable session hold when it first invokes a graphical tool, and recorded job completion resets the browser to one new tab. Chrome shuts down after 60 seconds without a GUI job or viewer activity and reopens when a viewer or agent next uses the desktop. The X11 session and the previously verified browser capability remain available. Interrupted leases release their hold without requesting a tab reset.

The active-job hold, correlated reset command, idle shutdown and subsequent wake were verified against a simulated browser process and extension connection. The focused run passed 15 tests, the full suite passed 787 tests across 120 files, TypeScript and the server bundle passed, and the GUI launch script and managed extension syntax checks passed. User reports confirmed the previous Chrome installation and successful agent execution on their VPS. The new idle lifecycle itself has not yet been measured or exercised on that Linux VPS. The user confirmed the earlier Abandon transport error was caused by their internet connection. See the [server guide](install-resources/docs/mocu-server.md).


## Managed VPS recovery from an occupied local tunnel port, 2026-12-21

Local changes preserve the saved pairing URL and outbox identity while selecting an available private runtime port whenever the preferred port is occupied. Native HTTP calls use the actual owned SSH tunnel port only after the saved profile has been validated. Tunnel startup waits for OpenSSH to confirm authenticated session entry with `ExitOnForwardFailure` enabled, retries a contested port, and leaves foreign listeners untouched.

The native `cargo check` and all six VPS Rust tests passed, including occupied-port selection, profile identity retention and chunked response delivery. An additional Windows OpenSSH and local Paramiko fixture compiled the modified tunnel function, deliberately occupied the saved port, established and reused an alternative authenticated SSH tunnel, transferred data, and confirmed the other listener remained available. The previously unmarked resource staging directory was preserved in the target directory. The user's live VPS connection and desktop UI were not retested, and the original port's owner was no longer observable at inspection time. See the [server guide](install-resources/docs/mocu-server.md).
