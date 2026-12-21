# Privacy Policy — Mocu

**Last updated:** 20 December 2026

Mocu is a desktop application. Local execution is the default. An optional experimental personal server can process selected workflows on a host that you operate. This page describes the data destinations used by the app.

## 1. What stays on your computer

Mocu stores the following content locally in the application's data folder or project folders by default. You can explicitly submit a supported Build workflow and its selected data to your personal server:

- Projects, chats, and conversation history
- Personal and project memory
- Knowledge documents, notes, and schedules
- Saved agents, skills, and extensions
- Application settings

There is **no Mocu account**, no sign-up, and no Mocu-operated server that receives your content.

## 2. No telemetry, no analytics

Mocu contains no analytics, crash-reporting, or usage-tracking code. The app does not send
usage statistics, device identifiers, or crash dumps to the Mocu project or to any third party.

## 3. Model providers

To generate a response, Mocu sends your request to the AI model provider **that you configure
in Settings**, using **your own API key**:

- By default this is OpenRouter (`openrouter.ai`), or
- any OpenAI-compatible gateway URL or local model server that you enter yourself.

The content of a request can include your prompt, the conversation context Mocu selects for
that request, and any files or documents you attach or ask Mocu to read. That content is
handled under the privacy policy of the provider you chose. If you use a local model server,
data does not leave your machine.

Extension tools you install may contact the third-party services they are built for. Each
extension's own documentation describes what it sends.

## 4. Optional personal server

When you enable personal-server execution, Mocu can send the selected workflow, approved agent/skill definitions, conversation text, selected project snapshot files and subsequent synchronized changes to your chosen host. The administrator of the server and each authorized worker is within the processing trust boundary and can access data processed on that host. Explicitly paired desktops keep limited client/worker credentials, an outgoing job queue and received results in local app storage. The server stores its own versioned resources, requests, worker registrations, checkpoints, approval records, effect intents, results and delivery receipts in a SQLite database.

You choose the allowed project root and relative paths. Automatic synchronization is enabled only for the selected mapping. Proposed remote file changes require explicit application and version checks. The optional personal-server voice mode sends transcribed text and selected conversation context; recording and playback continue to use the chosen desktop speech services. Transfer of a local schedule or trigger explicitly changes its execution ownership.

The personal server accepts owner and limited client/worker bearer tokens. Automatic Linux VPS setup uses SSH with a user-confirmed host key and an independent forwarding key generated on the desktop. The SSH login password, private-key passphrase and optional sudo password are used during setup or pairing repair and are not saved by Mocu. The forwarding key and the paired client profile remain in local application data for reconnecting. Short-lived pending pairing tickets are retained locally until successful pairing, reset or expiry on the next settings load. If you choose to copy saved model credentials to your VPS, the key is transmitted over SSH and written to restricted server configuration files. Managed remote connections use the private SSH tunnel directly without HTTP proxies; existing direct HTTPS pairing is also available. If a model or connector is configured on the execution host, its approved input may be sent to that provider. Approved extension and MCP tools can also communicate with services they are designed to use. The operator manages independent credentials, database retention and backups. See the [server guide](install-resources/docs/mocu-server.md) for deployment, permissions, and supported operations.

PC + backup stores conversation context, approved project files, agent instructions, model responses and tool results on your server. It can execute there when the desktop is unavailable. Switching to This PC stops the automatic project mirror. Existing server copies and accepted jobs remain.

An owner-authorized server connection also transfers the source files of installed extensions, their declared configuration, and selected agent instructions automatically when a submitted task requires them. The scoped coordinator stores immutable packages, including configuration values. Server workers install declared dependencies and execute trusted extension code under the worker service account. Package registries may receive dependency download requests.

Managed extension preparation shows a review before transferring extension settings, including credentials, and linked text agent instructions and skills over SSH. These are stored in a restricted file on the VPS. Enabled extensions can contact external services and keep running while the worker is active. Extensions with agent access can request text replies from the approved agent list. Only enable extensions you trust.

The Server tab periodically retrieves device heartbeat, availability, permitted capabilities and scoped job summaries. A shared worker may be reported as busy, while another scope's job title, checkpoints and results remain private to that scope. A server chat job title can contain a shortened copy of the message you submit. The full request and results are governed by the existing personal-server scope and retention settings.

Managed Linux VPS setup also creates a graphical browser session with its own persistent profile. Website logins, downloads and browser data remain on the selected VPS under its dedicated GUI account. Mocu registers a locally signed Chrome extension on the VPS and grants its private connection credentials through a native messaging host registered for that GUI profile. The Server desktop viewer fetches live screenshots and recent action names over the private connection when opened. Manual control sends mouse, keyboard and text input to the same session. With the optional screen vision setting enabled, a screenshot is sent to the configured vision provider when an agent requests visual analysis. The VPS administrator and authorized desktop clients are within the graphical session's trust boundary.

## 5. Update checks

Mocu checks for new versions through the public GitHub Releases API for this repository
(`github.com/kharchangai/Mocu`). The request contains no personal data and no identifiers
beyond what any ordinary web request includes.

## 6. Links you open yourself

Mocu opens web pages only when you click a link or follow a documentation reference. Those
pages are governed by their own policies.

## 7. Children

Mocu is a general-purpose productivity tool and is not directed at children.

## 8. Changes and contact

This policy may be updated to reflect new features; the date at the top always shows the
current version. Questions or concerns can be raised in the project's issue tracker:

https://github.com/kharchangai/Mocu/issues
