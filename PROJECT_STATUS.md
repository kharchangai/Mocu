# Mocu project status

Documentation review **2026-12-26**: committed HEAD remains `eae47be` and the December 25 changes are local. Source inspection confirms the shared Build authoring loop, direct installed-extension edits with separate disclosure/terminal approvals, scoped specialist selection, updated file tools, and server GUI/share corrections documented below. The reported tests were not rerun in this review. The [Build workflow plan](plans/build-agent-workflow.md) still requires a clean generated resource bundle and desktop acceptance; the [server plan](plans/README.md) still requires updated-bundle VPS acceptance. The [Build guide](install-resources/docs/mocu-build.md#diagnose-a-run) now distinguishes stored diagnostic clipping from graph-edge data transport.

On 2026-12-25, the local Extension workshop added optional sharing of the latest four run logs and test report for the open editor. Enabling it removes the repeated context dialog. Twelve focused tests, TypeScript and the diff check passed; the desktop UI was not exercised.

On 2026-12-25, requested edits in the installed Extension workshop began saving directly without a separate confirmation. Source disclosure and terminal approvals still apply. Twelve focused tests, TypeScript and the diff check passed. Desktop behavior was not exercised.

On 2026-12-25, the local Build assistant and resource workshops began using the saved-agent model/tool loop. Installed extensions support approved live edits; draft changes still have a preview. Build conversations persist locally, and workflow agents can look up prior run results through their existing scoped tool. Twenty-eight focused tests, TypeScript and the Git diff check passed. The desktop development build was blocked because its existing install resource bundle lacks the generated marker; live desktop and gateway behavior remain unverified.

On 2026-12-25, the local Extension workshop gained paged reads, file creation and exact text edits for supporting files inside the installed extension directory. Writes require approval; the entry and manifest still use draft review. Twelve focused tests and TypeScript passed. Live desktop behavior remains unverified.

On 2026-12-25, the local Extension workshop began feeding rejected patches back to the model for correction, including full replacements of partially visible source and stale or ambiguous edit anchors. It can request approved desktop terminal diagnostics, with separate approval to share output, and reuses identical command results within a request. Twenty-one focused tests passed. Live desktop and model behavior remain unverified.

On 2026-12-25, the local resource workshop began retrying incomplete model replies against the original draft, with up to two recovery attempts per reply. The extension editor now prefers targeted edits for existing entries. Nine focused workshop and Build tests passed; live desktop and gateway behavior remain unverified.

On 2026-12-25, local ordinary chat gained up to 20 tool rounds for file workflows so it can continue through reading, editing and verification after the usual five-round limit. Text reads now default to 400 lines per page and reject offsets that split a Unicode character. The 63 focused tests passed, including a real on-disk source-file round trip through a Node adapter standing in for Tauri. Live desktop chat remains unverified.

On 2026-12-25, the local desktop chat file tools gained literal code search, directory listing and file metadata, BOM-marked UTF-16 support, preservation of mixed line endings, and optional original-text checks for line edits. TypeScript and all 62 focused filesystem and recovery tests passed. The earlier full suite reported 820 passes, the recovery assertion since fixed and rechecked, and an extension-installer cleanup failure caused by a Windows file lock. Desktop behavior remains unverified because the Tauri dev server could not bind to port 1431.

On 2026-12-25, local Settings exposed the default API agent model and added model selection from the configured gateway. The existing Expensive tier preference is reused. All 46 focused store, model routing, catalog and Build assistant tests passed. Live gateway and desktop UI checks were not performed.

On 2026-12-25, local chat tool supervision was restricted to `terminal_executor`. Ten focused tests passed, covering slow non-terminal tools, cancellation and terminal stall handling. The desktop UI was not exercised.

After the repeated share mkdir error on 2026-12-25, the development desktop resource was found to contain the old explicit setgid mode even though the rebuilt server bundle did not. The Rust development build refreshed the desktop server resource; its SHA-256 matches the corrected bundle. VPS delivery and share creation remain unverified.

On 2026-12-25, the local share coordinator stopped explicitly setting setgid when creating share directories, allowing the managed Linux share root to supply group inheritance while retaining the service's RestrictSUIDSGID setting. Four focused share tests and the server build passed on Windows. Deployment and group inheritance on the VPS are pending.

## Server Chrome tab crashes, 2026-12-25

The local desktop viewer no longer skips frame requests when a status probe reports the display unavailable. It retries failed captures and shows the returned error. Five focused Server page and GUI tests passed; live VPS recovery has not been verified.

Follow-up: the user reported `spawn xdotool EAGAIN` during manual control. The local broker now retries only failed starts and journals the service's task counters on cgroup v2 when available. Four existing GUI tests passed on Windows. Check the journal and task counters during a live VPS reproduction to establish the cause of the spawn failure and any link to Chrome renderer crashes.

The local Linux installer and updater now give the shared GUI service a task budget of 1024 instead of 256 to reduce the chance that Chrome cannot start renderer threads. Bash syntax and diff checks passed. VPS deployment and reproduction are still pending; task exhaustion has not been confirmed as the cause. If the crash persists, correlate its timestamp with the GUI journal, the service cgroup's task-limit events and kernel OOM logs.

Local checkout reviewed **2026-12-22** at committed HEAD `eae47be` with additional local changes described below. The Personal Server prototype, inline interactive answers and their plans/reports are now tracked in `eae47be`; later working-tree changes and the checks recorded below are not evidence of a published installer. [package.json](package.json), [tauri.conf.json](src-tauri/tauri.conf.json) and [Cargo.toml](src-tauri/Cargo.toml) all declare **0.3.6**. Release availability was not checked.

## Implemented in the checkout

- [Build](src/build/system.ts) supports branching, mapped inputs and trigger entry points.
- [Triggers](src/triggers/engine.ts) processes events using a [persistent queue](src/triggers/store.ts).
- [Project chat](src/services/ai/project-tasks.ts) supports independent background jobs and follow-up reports. Its [background tasks guide](install-resources/docs/mocu-project-background-tasks.md) is tracked in that commit.

## Checks from the earlier 6c07180 review

- `tsc --noEmit --pretty false` passed using the local TypeScript installation.
- `npm test -- src/build/system.test.ts src/schedule/scheduler.test.ts src/triggers/engine.test.ts src/services/ai/project-tasks.test.ts` passed all 19 selected tests on Node.js 22.15.1.

## Local changes and verification gaps

- The **More** navigation was committed at 2ea9573 and the main **Server** entry at eae47be. Further local sidebar and chat changes are present; the current navigation was not exercised in this documentation review.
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

2026-12-25 local update: the footer shows a single count for pinned resources; the Tools menu has an Active view for reviewing and unpinning them. The plus menu holds message additions and shortcut hints, and the execution selector shows only the current destination until opened. Model, thinking, voice and send remain in the footer. TypeScript and 63 focused Vitest tests passed. The local preview server responded, but browser navigation timed out; desktop appearance and interaction remain unverified.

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

## Server agent recovery and on-demand tools, 2026-12-21

Local changes enable the durable agent journal for once-only server jobs as well as PC + backup. GUI observations recover independently of effectful commands, known pre-dispatch rejections return to the agent, and temporary lease renewal or checkpoint communication failures are retried within the existing lease. Viewer captures and display probes are shared; an active GUI hold prevents the viewer from restarting Chrome. The broker retains tabs for uncertain runs so they remain available for inspection.

Managed server preparation now resolves missing compatible capabilities for saved agents, child agents and Build dependencies before submission. Provider tools for Perplexity, summarization, entity/typed extraction and screen vision use their saved profiles in scoped deployment packages. Missing exact gateway models and compatible HTTPS/npm MCP servers use the same versioned deployment mechanism as user-created Node/Python extensions. Already available capabilities are retained, and a missing selected tool no longer triggers the reduced-tool confirmation. Credentials are carried in the scoped configuration rather than release definitions. Windows-specific processes and native desktop-only tools still require a compatible host; unavailable provider credentials require configuration. See the [server guide](install-resources/docs/mocu-server.md).

The full suite passed 796 tests in 121 files in the local Windows checkout, and the follow-up targeted suite passed 25 tests in seven files after the final recovery and packaging changes. The TypeScript checks included in the server and desktop production builds passed; both bundles were generated. Targeted coverage includes concurrent viewer frames and a pending browser command, read/pre-dispatch failure recovery versus an ambiguous action, duplicate journal writes, versioned custom tools and model/tool/MCP configuration, provider request formats, the Node extension process and managed vision routing. Actual VPS installation of the updated bundle, hosted model calls with user credentials, live MCP endpoints and measured GUI resource usage have not yet been exercised.

## Long-running server agents and cancellation, 2026-12-21

The reported `Agent turn limit reached` error came from the eight-round portable agent definition. Local changes remove fixed turn, tool-call and shared agent-tree model-call counts from execution, including legacy releases with `maxTurns`. The journal accepts arbitrarily increasing positions and no longer stops when aggregate progress exceeds 4 MiB. Individual request sizes, actual provider context limits, explicit deadlines and lease fencing remain applicable. Live status returns every active scoped run, the agent name and completed journaled tool calls. In progress lists active server work alongside local chats, and both the sidebar and chat composer expose scoped cancellation. Workers check cancellation during three-second lease renewals.

The local focused suite passed 22 tests across five files, including a legacy eight-turn browser agent completing 70 tool calls with more than 4 MiB of journaled results, and a real loopback coordinator cancellation interrupting an in-flight model request. The full suite passed 799 tests in 121 files, including visibility of more than 50 queued jobs. The frontend production build, server bundle and TypeScript checks passed. Live desktop interaction and the updated Linux VPS remain unverified.

## Build card layout, 2026-12-22

Local changes place execution settings in the card's existing control grid and reserve space for the policy selector, optional device field and additional model fields before positioning connection ports. The three focused Build suites passed 31 tests using a workspace-local Vitest temporary directory. TypeScript passed. Live desktop appearance has not been checked.

## Project chat agent references, 2026-12-22

2026-12-25 local update: project chat loads callable specialists from the composer Tools selection and explicit /agent references in the current message. An empty selection no longer loads the saved specialist catalog automatically. Four focused Vitest suites passed 36 tests and TypeScript passed. Desktop and live server interaction remain unverified.

Local changes remove forced delegation and the associated tool restrictions when a saved agent is mentioned or selected. The local project chat model can inspect or update its definition, answer directly, or assign work based on the user's full request. The shared delegation prompt and command guide describe this behavior. The targeted suites for project-agent interactions, slash-resource resolution and agent management passed 27 tests in three files, and TypeScript passed. Desktop and live-model behavior have not been exercised. The explicit Personal Server submission path uses a separate execution graph.

## Build extension authoring and host callbacks, 2026-12-22

Local changes give the Extension workshop and Build resource tools a shared, concrete host-model API contract, including Decision (Jev), text generation, summarization, extraction, embeddings and speech. New extensions created in Build receive a bidirectional JSON-RPC helper that resolves concurrent host replies by ID and propagates failures. The workshop prompts for a complete draft when the request supplies the required behavior. Existing extension editing retains its original runtime and permissions. Seven focused Vitest tests across three files passed, including a generated Node process exchanging decision requests, out-of-order replies and host errors with a test host. TypeScript and diff checks passed. The desktop UI and live configured model calls were not exercised. See the [extension SDK reference](install-resources/docs/mocu-extension-sdk-reference.md).

## Live PC/server file shares, 2026-12-22

Local implementation based on `eae47be`. The Server page manages persistent one-way and two-way shares of selected files and recursive folders. The PC reconciles hashes with actual files under the server's approved share root and retries after disconnection. The project-agent tool discovers and creates shares with user approval. Scoped API access, multi-chunk binary transfer, nested folder updates, concurrent edits, conflict resolution, pause, reconnect after network failure and detach were tested with actual temporary files and a mocked desktop filesystem adapter. The full Vitest suite passed 813 tests across 124 files after local loopback and child-process access were permitted. The focused coordinator and share suites passed 15 tests, TypeScript and server bundle builds passed, the frontend production build passed, and the Linux deployment scripts passed Bash syntax checks. Actual desktop plugin file access, visual interaction and managed Linux VPS filesystem permissions and deployment are pending. The [server guide](install-resources/docs/mocu-server.md#اشتراک-دائمی-فایل-و-پوشه-live-file-shares) describes the share root and database consistency boundary.

The user subsequently reported multiple copies of the Live file shares panel in the desktop Server page. The share and remote-desktop siblings had identical React keys for a managed profile, which could retain duplicate panels during status refreshes. The local correction gives the two panels distinct stable keys. The focused Server page regression and file-share tests passed (two tests), and TypeScript passed. Visual confirmation in the restarted desktop is pending.
