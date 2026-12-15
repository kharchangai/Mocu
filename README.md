# Mocu — design your own agentic environment

**Mocu isn't another place to build agents. It's a personal, open-source environment for agentic work—one you design yourself, from tools that come with it and tools you add with Mocu itself.**

**Languages:** [English](README.md) · [فارسی](README.fa.md)

<p align="center">
  <a href="public/github.mp4" title="Play the full-quality Mocu demo video">
    <img src="public/mocu-demo.webp" alt="Mocu demo — agents, skills, apps and computer control in action" width="100%" />
  </a>
  <br/>
  <sub><a href="public/github.mp4">▶ Open the full-quality demo video (23s, with audio)</a></sub>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Open%20Source-Apache%202.0-green?style=for-the-badge" alt="Open source under Apache 2.0" />
  <img src="https://img.shields.io/badge/Download-Windows-0078D4?style=for-the-badge" alt="Windows installer available" />
  <img src="https://img.shields.io/badge/Models-Bring%20your%20own-4d645d?style=for-the-badge" alt="Bring your own model provider" />
  <img src="https://img.shields.io/badge/Status-Alpha-orange?style=for-the-badge" alt="Status: alpha" />
</p>

**Mocu is a free, open-source desktop environment for intelligent, agentic work.** Most AI tools hand you an assistant with a fixed feature list. Most agent builders hand developers a framework and leave the environment to code. Mocu starts somewhere else: you arrange the tools around your work—agents, skills, extensions, apps, documents, memory, schedules—into an environment that fits *you*, then reshape it as your work changes. It runs on your machine, on **any model you choose**.

**[Website](https://kharchangai.github.io/Mocu/) · [Download for Windows](https://github.com/kharchangai/Mocu/releases) · [Install guide](https://kharchangai.github.io/Mocu/install.html) · [Docs](install-resources/docs/mocu-user-guide.md) · [Issues & feedback](https://github.com/kharchangai/Mocu/issues)**

---

## The idea: don't build an agent—design the environment

Most AI products ask *"what should the agent do?"* Mocu asks a better question: ***"what environment does this work need?"***

- **The environment is the product.** The tools within reach, the memory that follows the work, the rules and style that shape how things are done, and the interfaces you actually touch.
- **Agents are one tool inside it.** Specialists you summon for a job—not the whole product.
- **It is personal.** Built around your files, your methods, and your daily rhythm.
- **It extends itself.** Mocu can build new tools for Mocu—an agent, a skill, an extension, a small app—so your environment grows with your work, without leaving the app or writing a line of code.

## What that looks like in practice

| | An assistant or agent-builder | **Mocu** |
|---|---|---|
| **The unit** | One agent, or one chat window | A whole environment: tools, memory, rules, interfaces |
| **Who designs it** | The vendor's feature list, or your code | You, in plain language, from ready building blocks |
| **Tools** | Fixed, or assembled by hand in code | Agents, skills, extensions, apps, MCP—selected and combined for the job at hand |
| **Extending it** | Separate SDK work, or nothing | Ask Mocu to build the tool: agents, skills, extensions and apps are all made inside Mocu |
| **Memory** | The vendor's servers, or a bare store | Files in your own folders—project memory, docs, notes—retrieved when relevant |
| **Cost** | Monthly subscription per seat | Free and open source (Apache 2.0). You pay only your model provider |
| **Model** | Whatever you're given | Any OpenAI-compatible provider: frontier, budget, or local |
| **Automation** | A chat window | Scheduled agent runs, computer control, browser use, notifications |

**Honest version:** Mocu doesn't include a model. You bring an API key (or a local model), so usage is billed by your provider—but there's no Mocu subscription, no per-seat fee, and nothing stops you from pointing it at a cheap or self-hosted model. That is what makes long-running, many-agent environments affordable.

## Building blocks: the parts of your environment

Everything in Mocu is a piece of the environment you put together:

| Building block | What it contributes to your environment |
|---|---|
| **Agents** | Specialists with their own instructions, tools, skills, model, and sub-agents. Describe the role in plain language and Mocu creates it. |
| **Skills** | Reusable methods: how the work should be done, in your style. |
| **Extensions & Apps** | New tools and integrations—and small in-app apps with their own interface for repeated jobs. |
| **MCP & SDKs** | Connect outside tool servers, or write your own tools with the Node.js and Python SDKs. |
| **Docs & Memory** | Your facts and methods, retrieved when relevant; project memory keeps long work continuous. |
| **Notes & Schedule** | Personal context that follows you, plus reminders and automatic agent runs. |
| **Computer & Browser** | Agents that can drive real apps and a real browser session—supervised by you (`/focus`, `/step` for long tasks). |

Chain them and you get genuinely complex systems: a research environment where an agent delegates to a writer and a reviewer, a skill that enforces your editorial rules, an extension wired to your publishing tools, a briefing that runs every morning whether you remember it or not. And because each piece lives locally as something you can inspect, an environment can be backed up, copied to another project, or reshaped for new work.

## Mocu extends Mocu

The defining part of the idea: to make your environment smarter, you never have to leave it. Describe the tool, specialist, or method you're missing in your own words, and it is built into the environment as something you can use right away.

- **Missing a tool?** Ask for an extension or a small app and it appears with its own place in the app.
- **Want a different way of working?** Capture it as a skill, so the method is applied every time.
- **Need a specialist?** Describe the role and Mocu creates an agent with its own instructions, tools, skills, and sub-agents.
- **Going deeper?** The bundled Node.js and Python SDKs, plus MCP, are there for when you want to write the tool yourself.

The environment starts from what ships in the box—and keeps growing with what you ask Mocu to build.

## Shipped in 0.3.x

- **Project memory and project history** — long projects stop starting from zero, and you can review what changed.
- **Computer control and browser bridge** (alpha) — agents that can open apps, screenshot, click, type, and work in a real browser.
- **Image and video generation**, plus **interactive JavaScript previews** inside the chat.
- **Desktop notifications** — agents and extensions can raise always-on-top alerts, with custom HTML/CSS, sound, and placement.
- **Apps in the box** — PDF reader, language tutor, news reader, YouTube insights, SSH, Telegram, and more.
- **Cheaper, cleaner memory** and a **terminal-first coding workflow** for agents.

Full details: [releases](https://github.com/kharchangai/Mocu/releases) · [roadmap](https://kharchangai.github.io/Mocu/#roadmap).

## Who it's for

- **Anyone who uses AI for real work** — design an environment around your actual tasks instead of bending your workflow to someone else's feature list.
- **Creators and marketers** — a content environment: research → write → review pipelines that follow your style and keep the campaign context.
- **Developers and technical founders** — an open blueprint to inspect, extend, and ship on; bring in your own tools with the SDKs and MCP.
- **Solo operators and small teams** — briefings, reports, and reminders that run without anyone remembering to start them.
- **Anyone replacing a subscription** — same daily capabilities, your own keys, your own files, your own rules.

## Get started in a few minutes

**[Download the Windows installer →](https://github.com/kharchangai/Mocu/releases)** (macOS and Linux can build from source today)

1. Open **Settings** and add an OpenAI-compatible provider: API key, base URL, model names.
2. Describe the specialist you need and ask Mocu to create it.
3. Add a knowledge doc and a note about how you like to work.
4. Install the extensions you want and select them with `/extension`.
5. Open a **Project** for ongoing work, then try `/focus` or `/step`.
6. Whenever something is missing from your environment, ask Mocu to build it—an agent, a skill, an extension, or a small app.

Node.js is required for Node extensions, Python for Python extensions, and a Perplexity key is needed for web search.

## FAQ

**Is Mocu really free?**
Yes—Apache 2.0, no subscription, no seat count. Model and API usage is billed by the provider you configure.

**How is Mocu different from an agent builder or an AI assistant?**
It's more than either: a desktop environment where agents are one building block among many. You design the whole environment—tools, memory, rules, and interfaces—in plain language, and Mocu can build new tools for that environment itself, rather than asking you to code an agent from scratch.

**Can it do what ChatGPT, Claude or Grok do?**
For chat, writing, research, coding and image work, yes—with the model of your choice. What it adds is ownership: your agents, files, memory, tools, and automation stay on your machine and under your control.

**Do I need to know how to program?**
No. Describe the agent, skill, extension, or app you want in plain language. Developers can go deeper with the bundled SDKs.

**Does it work offline / where is my data?**
The app, projects, notes, docs and memory live locally (project memory under `.mocu/`). Model calls go to your provider, so responses need a connection unless you point Mocu at a local model. Nothing is uploaded to a Mocu server—see the [privacy policy](PRIVACY.md).

**Is it stable?**
It's an alpha. Expect bugs and breaking changes between releases, review AI-generated output and computer actions, and back up important files.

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

## Learn more

- [User guide](install-resources/docs/mocu-user-guide.md) · [Agents](install-resources/docs/mocu-agents.md) · [Skills](install-resources/docs/mocu-skills.md)
- [Extensions](install-resources/docs/mocu-extensions.md) · [Extension development](install-resources/docs/mocu-extension-development.md) · [MCP](install-resources/docs/mocu-mcp.md)
- [Projects & memory](install-resources/docs/mocu-projects.md) · [Knowledge docs](install-resources/docs/mocu-knowledge-docs.md) · [Notes](install-resources/docs/mocu-notes.md) · [Schedule](install-resources/docs/mocu-schedule.md)
- [Focus & Step-by-Step](install-resources/docs/mocu-chat-commands.md) · [Privacy](PRIVACY.md) · [Code signing](CODE_SIGNING.md)

## License

[Apache License 2.0](LICENSE).

---

**Your work. Your environment. Your AI.**
