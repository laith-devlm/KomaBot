<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/readme/komabot-brand.svg">
  <img src=".github/assets/readme/komabot-brand-light.svg" width="272" height="68" alt="KomaBot">
</picture>

**An open-source AI workspace on your computer.**

Create specialized bots, give each one a model and tools, and bring them together in shared conversations.

<p align="center">
  <a href="https://github.com/laith-devlm/KomaBot/releases/latest/download/KomaBot-setup.exe"><picture>
    <source media="(max-width: 620px)" srcset=".github/assets/readme/download-windows-compact.svg">
    <img src=".github/assets/readme/download-windows.svg" alt="Download for Windows — x64">
  </picture></a>
  <a href="https://github.com/laith-devlm/KomaBot/releases/latest/download/KomaBot.dmg"><picture>
    <source media="(max-width: 620px)" srcset=".github/assets/readme/download-macos-compact.svg">
    <img src=".github/assets/readme/download-macos-apple-silicon.svg" alt="Download for macOS — Apple Silicon">
  </picture></a>
  <a href="https://github.com/laith-devlm/KomaBot/releases/latest/download/KomaBot-amd64.deb"><picture>
    <source media="(max-width: 620px)" srcset=".github/assets/readme/download-linux-compact.svg">
    <img src=".github/assets/readme/download-linux-deb.svg" alt="Download for Linux — Ubuntu / Debian">
  </picture></a><br>
  <a href="https://github.com/laith-devlm/KomaBot/releases/latest/download/KomaBot-intel.dmg">macOS Intel</a> ·
  <a href="https://github.com/laith-devlm/KomaBot/releases/latest/download/KomaBot.AppImage">Linux AppImage</a> ·
  <a href="https://github.com/laith-devlm/KomaBot/releases">Releases &amp; changelog</a>
</p>

[Website](https://komabot.com/) · [Documentation](https://docs.komabot.com/docs) · [Community templates](https://komabot.com/teams/) · [Build from source](#build-from-source)

<a href=".github/assets/screenshots/hero.png"><img src=".github/assets/screenshots/hero.png" alt="Three bots in the KomaBot sidebar, with Iris drafting a repair café checklist and shift schedule" width="824"></a>

</div>

## What you can do

- **Work with a team of bots.** Give each bot its own instructions and default
  model. Work one-on-one in threads or bring a project’s bots together in a
  group chat with shared instructions and a working folder.
- **Start from a template.** Download a Bot Template or Team Template from the
  [community catalog](https://komabot.com/teams/) and preview the file before
  adding it. Review and enable any included skills on the bots that need them.
- **See what a bot is doing.** Open the Computer panel to watch a supported
  browser or desktop. Use **Ask for approval** to review supported file edits
  and shell commands before they run.
- **Connect the tools you use.** Give individual bots access to custom MCP
  servers or apps such as GitHub, Linear, Gmail, and Slack through an optional
  connected-apps integration.
- **Automate repeat work.** Run routines on a schedule or trigger them with a
  webhook. App event triggers depend on your connected-apps setup.

<details>
<summary>See the Computer panel in action</summary>
<br>
<img src=".github/assets/screenshots/computer-panel.png" alt="Cove’s Computer panel showing a live preview of the built-in browser" width="760">
</details>

## Get started

Download the desktop app above, [configure a provider](https://docs.komabot.com/docs/providers),
and [create your first bot](https://docs.komabot.com/docs/getting-started/first-bot).
To start with a template, follow the [download and file-import guide](https://docs.komabot.com/docs/use-cases/teams#template-import).

## Build from source

Use **Node.js 24 or newer** and the pnpm version declared in
[`package.json`](package.json). Install and sign in to a supported agent CLI,
or configure a supported API provider.

**Supported agent CLIs:** Claude Code, Codex, and Grok CLI.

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

## Integrate and self-host

- The **KomaBot CLI** (`komabot`) can send work to a running workspace,
  wait for a result, and export outputs for scripts or CI.
- The **KomaBot MCP server** (`scripts/mcp-server.ts`) lets an external client
  work with bots, channels, tasks, and transcripts.
- The [local deployment guide](deploy/local/README.md) covers
  running a workspace on your own server.

## Local data and privacy

The desktop app’s local workspace keeps conversations and configuration under
`~/.komabot` by default. The agents and integrations you configure receive the
data they need to handle your requests.

Usage analytics are optional. Turn them off in **Settings → General → Usage
analytics**. See [Security](SECURITY.md) for the trust model.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development and contribution guidance.
Run `pnpm typecheck` for types, `pnpm test` for the test suites, and `pnpm build`
for the production web build.

KomaBot started as a personal project. This repository marks the beginning of its public development.

[Support KomaBot on GitHub Sponsors](https://github.com/sponsors/laith-devlm) · [@getkomabot on X](https://x.com/getkomabot) · [@laith_devlm on X](https://x.com/laith_devlm)

## License

KomaBot’s open-source code is licensed under the [Apache License 2.0](LICENSE), except for the `enterprise/` directory, which is source-available under a [separate, non-open-source license](enterprise/LICENSE).

See [LICENSING.md](LICENSING.md) for licensing and contribution details, and [NOTICE](NOTICE) for attribution and third-party notices.

Bundled Cua Driver components retain their respective upstream licenses. See [`third_party/cua-driver/`](third_party/cua-driver/) for the applicable license texts, notices, source references, and SBOM.

KomaBot has no affiliation with xAI.
