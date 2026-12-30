# Desktop CLI parity

**Goal and scope:** Make Mocu's desktop operations callable from other programs through discoverable JSON commands. Reuse application services and their existing permissions, while keeping local automation distinct from Personal Server administration.

**State (2026-12-28, committed at `4e16a3e`):** The CLI now covers the principal desktop workflows across chat, projects, Build, documents, notes, schedules, triggers, agents, skills, extensions, MCP, settings, ChatGPT account, the paired server, shares and mirrors. Long-running commands report operation IDs. The [guide](../install-resources/docs/mocu-desktop-cli.md) records supported operations and remaining gaps.

**Evidence:** The [desktop command tests](../src/automation/desktop-commands.test.ts) use the same Build store and executor to create, amend, run, trace and delete a data workflow. See [project status](../PROJECT_STATUS.md) for checks and [architecture](../ARCHITECTURE.md#startup) for the service boundary.

Local saved-agent diagnostics now expose separate model, tool and extension reply events through `agent.logs` and `agent.log`. Verify these commands in an updated installed build with a disposable extension fixture; existing runs cannot be backfilled. A live raw Node protocol probe linked one agent call to Build. Live extension.file edits returned structured acknowledgements after restart and readback confirmed restoration. Next verify concurrent SDK runs and provider cost reporting.

**Next action:** Verify the automatic session, bundled console client and Settings command in a normally installed build, including document and resource changes visible in the GUI, a chat turn and cancellation of an active workflow. Continue parity for live voice and advanced VPS preloads, and audit secondary controls that have no named command yet. Extension apps need individually defined actions for their own embedded UI. Keep approval, credential, and permission boundaries in the corresponding service.

The overrideInput regression passed in Vitest. After reload verify system.run advertises overrideInput and run a disposable Input-to-sum graph with a different saved input.

The [ChatGPT plugin](../install-resources/docs/mocu-chatgpt.md) uses the same CLI session. A local stdio MCP client found 162 commands and read the Build list on December 27. Next, register a private tunnel with the intended ChatGPT workspace and verify tool discovery and a harmless read from a ChatGPT conversation.

For local threads, use the repository's Mocu Local plugin source instead of the tunnel. The packaged launch command worked against the live desktop; verify discovery and installation from the ChatGPT Desktop Plugins picker, confirm the local Mocu plugin icon appears in the composer, discover the catalog and run a harmless `system.list` from a local thread. The icon is a local manifest/asset change, not verified in the UI. Keep private-tunnel acceptance separate.

Local changes on 2026-12-28 bundle the shared stdio bridge and add copyable local MCP settings for VS Code and clients that use `mcpServers`. See the [setup guide](../install-resources/docs/mocu-desktop-cli.md#connect-another-app-with-mcp). Next, copy the settings from an installed build into each client, discover commands and run `system.list`. Record the client version, session target, configuration location and actual result. For VS Code, distinguish editor discovery from a harmless call in a current Copilot session; if needed, follow the guide for native Copilot Global configuration on the same host. Test Claude Desktop separately after fully quitting and reopening it. Leave the existing ChatGPT plugin and tunnel checks separate. These checks are pending.
