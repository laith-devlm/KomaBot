# Other model providers

This page covers what works today in each engine and version-specific
differences with OpenCode 2.x.

### OpenCode

OpenCode already supports OpenRouter, Fireworks AI, DeepSeek and ClinePass. It
just needs your key.

1. In a terminal, run `opencode auth login`.
2. Pick **OpenRouter**, **Fireworks AI**, **DeepSeek** or **ClinePass** and
   paste your key.
3. In KomaBot, open a bot's model picker, choose OpenCode and press the
   refresh button (**Refresh models**). The provider's models appear in the
   list. KomaBot reads the model list from an ACP session on both
   OpenCode 1.x and 2.x, and each model's effort levels the same way: a model
   that has them, such as GitHub Copilot's GPT and Claude models, shows them
   under **Reasoning** in the picker.

KomaBot uses your normal OpenCode sign-ins and settings, so there is
nothing to set up inside the app. Sign in with the same OpenCode version that
your bots use (see [OpenCode 2.x](#opencode-2x)).

**Your own OpenAI-compatible address** (this includes Cline credits, at
`https://api.cline.bot/api/v1`):

1. Run `opencode auth login`, pick **Other**, type a short ID such as
   `myrouter`, and paste your key.
2. Add the provider to `~/.config/opencode/opencode.json`
   (`%USERPROFILE%\.config\opencode\opencode.json` on Windows):

   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "provider": {
       "myrouter": {
         "npm": "@ai-sdk/openai-compatible",
         "name": "My router",
         "options": { "baseURL": "https://router.example.com/v1" },
         "models": { "model-id": { "name": "Model name" } }
       }
     }
   }
   ```

   Keep this file plain JSON, with no comments or trailing commas.
   KomaBot edits it when an OpenCode bot uses a model running on this
   computer.

3. Refresh OpenCode's models in KomaBot.

[OpenCode's provider guide](https://opencode.ai/docs/providers/) has more
examples. OpenCode can also use Anthropic-compatible addresses, but we haven't
tested that with KomaBot.

On a self-hosted server that you start from a terminal, OpenCode also reads
provider keys exported in that terminal, such as `OPENROUTER_API_KEY`,
`FIREWORKS_API_KEY` or `TOGETHER_API_KEY`. Keys exported
this way reach every engine on that server, and any bot that can run commands
can read them. On OpenCode 2.x this also has a side effect; see below.

`CLINE_API_KEY` is scoped to the Cline and OpenCode engines. For ClinePass in
OpenCode, `opencode auth login` also keeps its sign-in in OpenCode's own settings.

### Free OpenRouter models

A new OpenRouter account with no credit can only use free models. Paid models
stop with "This model needs OpenRouter credit".

- **Picking one:** the model picker marks free models **(free)**. When the key
  belongs to a free account, free models that can use tools come first and
  one of them is the default. Pressing **Test** on the key says so. A model
  you chose yourself is never changed.
- **Privacy setting:** if OpenRouter's privacy settings block free models,
  turns stop with "OpenRouter's privacy settings block this free model". Allow
  free model endpoints at
  [openrouter.ai/settings/privacy](https://openrouter.ai/settings/privacy), or
  pick another model.
- **Daily limit:** OpenRouter limits how many requests free models take each
  day, and every step of a bot's turn counts as one. When the limit is used
  up, wait for it to reset or add credit at
  [openrouter.ai/credits](https://openrouter.ai/credits) to raise it.

### Cline engine

1. Install the standalone CLI with `npm install -g cline`.
2. Run `cline auth` in a terminal to choose its provider, model and account.
3. In KomaBot's bot model picker, select **Cline** and
   **Cline default (configured)**.

KomaBot uses Cline's selected provider and saved credentials. Change the
provider or model through `cline auth`; the configured model is pinned before
each prompt. An unconfigured account remains unavailable. **Set CLI** can
select a wrapper with `--config` or `--data-dir` for a separate Cline home.

Cline receives the bot's scoped MCP tools and uses KomaBot's approval
broker, including Full Access. Native Cline tool selection is not supported.

### Claude Code

The **Anthropic API key** in Connections is for Anthropic only.

To run Claude bots on DeepSeek, GLM or another host that speaks Claude
Code's API, add a **custom endpoint** in Settings → Engines, in the Claude
card:

- **Add endpoint** takes a name, the host's base URL, its API key and,
  optionally, a model. Leave **Model** empty and KomaBot reads the host's
  model list at `/v1/models`; type the model id (such as `deepseek-chat`)
  when the host doesn't list its models.
- Each endpoint is its own engine with its own directory, so a bot chooses
  it like any other AI. It never reads or writes this computer's
  `~/.claude`, and the Claude Code on this computer keeps its own sign-in.
- Each bot can choose a different model from the endpoint's catalog.
- Another gateway must support streaming Messages (`POST /v1/messages`) with
  tool use. Enter its root URL without `/v1/messages`, such as
  `https://gateway.example.com`.
- The token is saved in KomaBot's own `config.json` and sent only to the
  base URL you enter. Removing an endpoint removes only that entry.

You can also point Claude Code itself at OpenRouter, Fireworks AI or
DeepSeek, and your Claude bots follow it:

- Put `ANTHROPIC_BASE_URL` and your key in the `env` block of
  `~/.claude/settings.json`. Fireworks' FireConnect does this for you.
  OpenRouter's and DeepSeek's guides use shell exports, which the desktop app
  doesn't see, so copy those lines into the `env` block.
- If you also set `ANTHROPIC_MODEL` there, that model appears under **Use a
  local model** in the Claude model picker; pick it. So do
  `ANTHROPIC_CUSTOM_MODEL_OPTION` and each `ANTHROPIC_DEFAULT_*_MODEL` that
  isn't a Claude model. Otherwise bots ask for Claude models, which
  OpenRouter bills as Claude and DeepSeek replaces with its own model.
  FireConnect's model list doesn't show up in KomaBot, so add
  `ANTHROPIC_MODEL` yourself. A bot runs only the model you pick:
  `ANTHROPIC_DEFAULT_*_MODEL` and `CLAUDE_CODE_SUBAGENT_MODEL` aren't carried
  over.
- It applies only while no Anthropic API key is saved in Connections.
- It changes Claude Code everywhere on this computer, not just in
  KomaBot.
- On a server, use the `env` block too, not exports in the terminal that
  starts the server. Otherwise an Anthropic key saved in Connections can be
  sent to that provider.

## OpenCode 2.x

KomaBot installs and tests OpenCode 2.x (the `@opencode/cli` npm package).
The older 1.x line shipped as `opencode-ai`; both packages install a command
called `opencode`.

- If you installed OpenCode from KomaBot's Settings, bots use that copy.
  Otherwise they use the first `opencode` on your PATH, which is 2.x if you
  installed `@opencode/cli`. **Settings → Engines** shows the version in use.
- Differences from 1.x:
  - Some 2.x releases have reported missing configured providers in new
    ACP sessions ([upstream report #50236](https://github.com/anomalyco/opencode/issues/50236)).
    If a provider is missing, check the installed version and upstream
    updates before changing your credentials.
  - When a provider key is set in the environment (for example
    `OPENROUTER_API_KEY` on a server), 2.x hides OpenCode's free models and
    makes a paid model the default.
  - 2.x keeps its sign-ins apart from 1.x, so a sign-in made with one may not
    be seen by the other. Run `opencode auth login` with the version your bots
    use.
