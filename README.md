<div align="center">

# KomaBot

**A local-first desktop app for working with a team of AI agents.**

Give each bot a job and a model. Chat with bots one-on-one, bring them together
in a channel, and follow their work as it happens.

**Built with**  
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?style=flat-square&logo=react&logoColor=61DAFB)
![Electron](https://img.shields.io/badge/Electron-2B2E3A?style=flat-square&logo=electron&logoColor=9FEAF9)
![Vite](https://img.shields.io/badge/Vite-563DB0?style=flat-square&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-0F766E?style=flat-square&logo=tailwindcss&logoColor=white)

**Supported agent CLIs**  
![Claude Code](https://img.shields.io/badge/Claude%20Code-3D444D?style=flat-square)
![Codex](https://img.shields.io/badge/Codex-3D444D?style=flat-square)
![Grok CLI](https://img.shields.io/badge/Grok%20CLI-3D444D?style=flat-square)

KomaBot has no affiliation with xAI.

<p align="center">
  <a href="https://github.com/laith-devlm/KomaBot/releases/latest/download/KomaBot-setup.exe"><img src=".github/assets/readme/download-windows.svg" width="216" height="72" alt="Download for Windows — x64"></a>
  <a href="https://github.com/laith-devlm/KomaBot/releases/latest/download/KomaBot.dmg"><img src=".github/assets/readme/download-macos-apple-silicon.svg" width="216" height="72" alt="Download for macOS — Apple Silicon"></a>
  <a href="https://github.com/laith-devlm/KomaBot/releases/latest/download/KomaBot-intel.dmg"><img src=".github/assets/readme/download-macos-intel.svg" width="216" height="72" alt="Download for macOS — Intel"></a>
  <br>
  <a href="https://github.com/laith-devlm/KomaBot/releases/latest/download/KomaBot-amd64.deb"><img src=".github/assets/readme/download-linux-deb.svg" width="216" height="72" alt="Download for Linux — Ubuntu / Debian"></a>
  <a href="https://github.com/laith-devlm/KomaBot/releases/latest/download/KomaBot.AppImage"><img src=".github/assets/readme/download-linux-appimage.svg" width="216" height="72" alt="Download for Linux — AppImage"></a>
</p>

<p align="center">Free to download · Open source · Cross-platform</p>

[![Version](https://img.shields.io/github/v/release/laith-devlm/KomaBot?style=flat-square&label=version&color=6546a0)](https://github.com/laith-devlm/KomaBot/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/laith-devlm/KomaBot/total?style=flat-square&color=28646d)](https://github.com/laith-devlm/KomaBot/releases)
[![License](https://img.shields.io/github/license/laith-devlm/KomaBot?style=flat-square&color=406549)](LICENSE)
[![Official X account: @getkomabot](https://img.shields.io/badge/official-%40getkomabot-3e597e?style=flat-square&logo=x&logoColor=white)](https://x.com/getkomabot)
[![Founder X account: @laith_devlm](https://img.shields.io/badge/founder-%40laith__devlm-795067?style=flat-square&logo=x&logoColor=white)](https://x.com/laith_devlm)

[Build from source](#build-from-source) &nbsp;·&nbsp; [Changelog](https://github.com/laith-devlm/KomaBot/releases)

<img src=".github/assets/screenshots/hero.png" alt="KomaBot showing three bots in the sidebar and Iris planning a neighborhood repair café" width="900">

</div>

## Features

<table>
<tr>
<td width="50%" valign="top">

### Choose a model for each bot

Pick from configured providers and models. Use the bot's default or choose a
different model for one conversation.

<img src=".github/assets/screenshots/model-picker.png" alt="Vale’s supplier comparison with Claude Sonnet open in the model picker" width="100%">

</td>
<td width="50%" valign="top">

### Watch a bot work

Open the Computer panel to watch a bot's browser or desktop. Available options
depend on your setup and can include the built-in browser, a local VM, host
computer controls, or an optional Boat cloud desktop.

<img src=".github/assets/screenshots/computer-panel.png" alt="Cove’s Computer panel showing a live built-in browser preview of example.com" width="100%">

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Review actions in chat

When a tool asks for approval, review the proposed action and choose whether to
allow it. Choose **Ask for approval** when you want to review supported file edits
and shell commands.

<img src=".github/assets/screenshots/approval-card.png" alt="Quill awaiting approval to save a weekly reconciliation report, with Deny and Allow once visible" width="100%">

</td>
<td width="50%" valign="top">

### Connect apps

Use the Apps catalog to connect services such as GitHub, Linear, Gmail, and
Slack through the optional Composio integration. Choose which bots can use
each connected app. The catalog below shows GitHub and Linear before setup.

<img src=".github/assets/screenshots/marketplace.png" alt="Unconfigured KomaBot Apps catalog showing Google Calendar, Notion, GitHub, Linear, Slack, and Gmail" width="100%">

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Manage bots from the sidebar

Open a bot's menu to start a thread, pin the bot, mark a conversation unread,
edit the bot's profile, or duplicate it.

<img src=".github/assets/screenshots/context-menu.png" alt="Pip’s sidebar menu showing New thread, Pin, Mark as Unread, Edit Profile, and Duplicate" width="100%">

</td>
<td width="50%" valign="top">

### Set up optional integrations

Use **Settings → Integration & Providers → Apps and tools** to configure optional
services you want to use, including Composio for self-hosted connected apps,
research keys, and Boat for cloud desktops.

<img src=".github/assets/screenshots/app-settings.png" alt="KomaBot Settings showing an empty Composio project key field under Integration & Providers → Apps and tools" width="100%">

</td>
</tr>
</table>

### Work with a team

- **Channels and threads** keep project conversations separate. Channels can
  have their own bot roster, shared instructions, and working folder.
- **Automations** let bots run on a schedule or respond to a webhook.
  App event triggers depend on the connected-apps setup.
- **Team templates** let you review and import a group of bots, channels,
  instructions, and routines.
- **Voice** lets you listen to replies or talk with a bot. Voice and dictation
  options vary by platform and provider.

## Build from source

Use **Node.js 24 or newer** and the pnpm version declared in
[`package.json`](package.json). Install and sign in to a
supported agent CLI, or configure
a supported API provider.

From the repository root:

```sh
pnpm install --frozen-lockfile
```

Start the local server, web UI, and Electron window in separate terminals:

```sh
pnpm dev:server
pnpm dev
pnpm dev:desktop
```

To build an installable desktop package for your platform, run the corresponding
command:

| Platform | Command |
|---|---|
| macOS (requires Apple build tools) | `pnpm package:mac` |
| Windows x64 | `pnpm package:win` |
| Ubuntu 24.04 x64 (beta) | `pnpm package:linux` |

Packages are written to `release/` and include the local server. Computer
control is separate from screen preview and varies by operating system and session.

## Optional integrations

| Integration | Use it for |
|---|---|
| Boat | An isolated cloud desktop for a bot |
| Composio | Connecting supported apps to bots |
| Voice services | Additional voices, speech recognition, or calls |

A local workspace can use an authenticated agent CLI without setting up these integrations.

## Use KomaBot from other tools

- The **KomaBot CLI** (`komabot`) can send work to a running workspace,
  wait for a result, and export outputs for scripts or CI.
- The **KomaBot MCP server** (`scripts/mcp-server.ts`) lets an external client
  work with bots, channels, tasks, and transcripts.
- **Custom MCP servers** can be attached through the Apps catalog to give bots
  additional tools.
- The [local deployment guide](deploy/local/README.md) covers
  running a workspace on your own server.

## Local data and privacy

The desktop app's local workspace keeps conversations and configuration under
`~/.komabot` by default. The agents and integrations you configure receive the
data they need to handle your requests.

Usage analytics are optional. Turn them off in **Settings → General → Usage
analytics**. See [Security](SECURITY.md) for the trust model.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development and contribution guidance.
Run `pnpm typecheck` for types, `pnpm test` for the test suites, and `pnpm build`
for the production web build.

## Repository History

KomaBot started as a personal project developed privately before being made publicly available. This repository represents a clean snapshot marking the beginning of its public development history.

## License

KomaBot’s open-source code is licensed under the [Apache License 2.0](LICENSE), except for the `enterprise/` directory, which is source-available under a [separate, non-open-source license](enterprise/LICENSE).

See [LICENSING.md](LICENSING.md) for licensing and contribution details, and [NOTICE](NOTICE) for attribution and third-party notices.

Bundled Cua Driver components retain their respective upstream licenses. See [`third_party/cua-driver/`](third_party/cua-driver/) for the applicable license texts, notices, source references, and SBOM.
