# Mocu · Design your own personal AI systems

[فارسی](README.fa.md) · **[Download for Windows](https://github.com/kharchangai/Mocu/releases/latest)** · [Installation](https://kharchangai.github.io/Mocu/install.html) · [User guide](install-resources/docs/mocu-user-guide.md) · [Website](https://kharchangai.github.io/Mocu/)

Mocu is an open-source desktop app for turning the way you work into a personal AI system. Describe a routine in plain language, give agents access to the files and tools they need, and decide what runs on a schedule and what waits for your review.

Imagine opening your laptop on Monday to a brief that lists what changed in your project, which decisions are still open, and the first three things worth doing. You choose the sources, teach Mocu how you set priorities, and refine the same system each week.

[![Watch Mocu in action with agents, apps, skills and desktop controls](public/mocu-demo.webp)](public/github.mp4)

[Watch the 23-second demo with sound](public/github.mp4) · [Release notes](https://github.com/kharchangai/Mocu/releases) · [Report an issue](https://github.com/kharchangai/Mocu/issues)

## What would you build?

| Personal AI system | How it works |
| --- | --- |
| **Research desk** | Give a research agent your papers and notes. Ask a second agent to flag claims that lack a source and collect open questions for your next reading session. |
| **Editorial studio** | Save your style guide as a skill. Have a writer draft from your notes and a reviewer highlight anything that needs your approval before publication. |
| **Language tutor** | Keep a list of phrases you struggle with. Use them in short practice dialogues and ask Mocu to build a small quiz app for daily review. |

## Build your first system in Mocu

Start with a weekly project brief. All you need for the first run is a file of project notes.

1. **Connect a model.** In Settings, enter the base URL, model name and API key for an OpenAI-compatible provider. You can also use a compatible local server.
2. **Create your agent.** Open your project and try this prompt in chat.

   > Create an agent called Monday Brief. Read only the project notes I select. Summarize changes from the past week, list unresolved decisions, and suggest three next steps in priority order. Cite the note behind each suggestion. If a date or owner is missing, mark it unknown. Leave my files unchanged.

3. **Run it once.** Give the agent access to the notes and check the citations. Refine the instructions with a rule you use, such as “Prioritize work that unblocks someone else.”
4. **Make it recurring.** In **Schedule**, select the saved agent, include the notes path in its input, and set a Monday morning run. Keep Mocu open for on-time runs. [How missed runs work](install-resources/docs/mocu-schedule.md)

## Make it yours

- **Keep context across sessions.** Project memory, knowledge documents and notes give agents a place to find past decisions and reference material.
- **Reuse your methods.** Turn a checklist into a skill and share it across agents. Delegate parts of a task to specialists with their own models and tools.
- **Build missing tools inside Mocu.** Describe an extension or a small app with its own interface. You can also connect MCP servers or develop extensions with the Node.js and Python SDKs.
- **Work across apps.** With your supervision, agents can operate a browser or desktop app. Review generated tools and their permissions before running them.

## Models, costs and privacy

Mocu is free under Apache 2.0. Model usage and external services may cost extra. Some extensions require Node.js or Python, and built-in Perplexity search requires its own key.

**In v0.3.5**, you can also sign in with ChatGPT. In account mode, supported ChatGPT models use your plan for chat and saved agents, including scheduled runs. Other models and API-only features still use your configured APIs.

Projects and memory live on your computer. When you use a hosted model or an external tool, relevant content can leave your device. Read the [privacy policy](PRIVACY.md) before connecting sensitive files.

Mocu is in **alpha**. Back up important files and check agent actions and results.


## Build from source

**Tauri 2 + Rust** backend, **React + TypeScript + Vite** interface. You need Git, Rust stable, Node.js 22.12+, the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS, and optionally Python 3 for Python extensions.

```bash
git clone https://github.com/kharchangai/Mocu.git
cd Mocu
npm install
npm run tauri dev     # run the desktop app
npm run tauri build   # produce an installer for this OS
```

Per-OS setup steps (Windows, macOS, Ubuntu/Debian) are in the [install guide](https://kharchangai.github.io/Mocu/install.html).

## Desktop CLI

Open Mocu and copy the example from **Settings → Command Line & Integrations** to discover JSON commands for documents, Build workflows, schedules and more. The [desktop CLI guide](install-resources/docs/mocu-desktop-cli.md) shows how to call them from a terminal or another program. Use the same Settings section to copy a [local MCP configuration](install-resources/docs/mocu-desktop-cli.md#connect-another-app-with-mcp) for Claude Desktop, VS Code or another app that supports MCP over stdio.

Use the [Mocu plugin for ChatGPT](install-resources/docs/mocu-chatgpt.md) to install those commands in ChatGPT Desktop or connect privately from a cloud chat.

## Experimental personal server

The Windows app can install, connect and update a Linux VPS from the **Server** tab using SSH credentials. The tab shows live worker heartbeats, availability, execution activity and approvals. The desktop build includes the server bundle, and Mocu manages the private connection in the background. Compatible managed Linux VPS hosts also receive
a persistent lightweight Google Chrome Stable desktop, with automatic Browser Bridge setup and a live viewer in Server. For advanced administration, build the independent Node CLI with `npm run server:build`. See the [server and VPS guide](install-resources/docs/mocu-server.md) for supported workflows, installation, security and operation.

## Learn more

- [User guide](install-resources/docs/mocu-user-guide.md) · [Agents](install-resources/docs/mocu-agents.md) · [Skills](install-resources/docs/mocu-skills.md)
- [Extensions](install-resources/docs/mocu-extensions.md) · [Extension development](install-resources/docs/mocu-extension-development.md) · [MCP](install-resources/docs/mocu-mcp.md)
- [Projects & memory](install-resources/docs/mocu-projects.md) · [Knowledge docs](install-resources/docs/mocu-knowledge-docs.md) · [Notes](install-resources/docs/mocu-notes.md) · [Schedule](install-resources/docs/mocu-schedule.md)
- [Chat commands](install-resources/docs/mocu-chat-commands.md) · [Privacy](PRIVACY.md) · [Code signing](CODE_SIGNING.md)

## License

[Apache License 2.0](LICENSE).
