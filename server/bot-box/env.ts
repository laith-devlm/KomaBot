// The environment a boxed process gets: an allow-list, never the server's whole environment. The drivers already strip
// the workspace credentials and every KOMABOT_CLOUD_ setting before a spawn (server/config.ts stripWorkspaceCredentialEnv);
// this is the second gate, applied at the box boundary, so a name a driver forgot never reaches a bot's shell.

/** Names a bot's engine, its tools and the proxies KomaBot starts inside the box may read. */
export const BOX_ENV_NAMES: ReadonlySet<string> = new Set([
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "HOSTNAME", "PWD",
  "LANG", "LANGUAGE", "TZ", "TERM", "COLORTERM", "TMPDIR", "NO_COLOR", "FORCE_COLOR", "CI", "DEBUG",
  "NODE_ENV", "NODE_OPTIONS", "NODE_EXTRA_CA_CERTS", "NODE_USE_ENV_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR", "CURL_CA_BUNDLE",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR", "DISPLAY", "WAYLAND_DISPLAY",
  "AGENT_BROWSER_EXECUTABLE_PATH", "BROWSER", "BASH_MAX_TIMEOUT_MS", "ELECTRON_RUN_AS_NODE", "PYTHONUNBUFFERED", "PYTHONDONTWRITEBYTECODE",
  "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL",
]);

/** KomaBot's own variables a boxed process reads: what the harness sets for a bot's engine, its hooks and the MCP
 * proxies it starts. Security: no other `KOMABOT_` name passes, whatever the operator set on the server (an SMTP URL, a
 * token); env.test.ts lists every `KOMABOT_` name the server knows, so a new one needs a decision. */
export const BOX_ENV_KOMABOT_NAMES: ReadonlySet<string> = new Set([
  "KOMABOT_HARNESS_URL", "KOMABOT_BOT_ID", "KOMABOT_THREAD_ID", "KOMABOT_COMMS_TOKEN", "KOMABOT_TURN_DEPTH", "KOMABOT_EXTERNAL_RUNTIME",
  "KOMABOT_CHIEF_OF_STAFF", "KOMABOT_KOMABOT", "KOMABOT_SKILL_AUTHORING_ENABLED", "KOMABOT_MEMORY_ENABLED", "KOMABOT_SHARED_COMPUTERS_ENABLED",
  "KOMABOT_VOICE_NOTES", "KOMABOT_X_RESEARCH", "KOMABOT_RESEARCH", "KOMABOT_TEAM_PEOPLE", "KOMABOT_COMPUTER_SELECTION", "KOMABOT_ROOM",
  "KOMABOT_IMAGE_GENERATION", "KOMABOT_MEETINGS", "KOMABOT_APP_HOSTING", "KOMABOT_AGENTS_TOOL_BRIDGE", "KOMABOT_TOOL_LIMIT", "KOMABOT_TOOL_SCHEMA_PROFILE",
  "KOMABOT_MCP_CONFIG", "KOMABOT_MCP_RESTART", "KOMABOT_MCP_RESULT_BUDGET", "KOMABOT_MCP_TIMEOUT_MS",
  "KOMABOT_HOOK_URL", "KOMABOT_HOOK_TOKEN_FILE", "KOMABOT_HOOK_TIMEOUT_MS", "KOMABOT_PERMISSION_TOOL_SCOPE",
  "KOMABOT_CONNECTOR_UPSTREAM_URL", "KOMABOT_CONNECTOR_UPSTREAM_HEADERS", "KOMABOT_CONNECTOR_TOKEN", "KOMABOT_CONNECTOR_ALLOWED_TOOLS",
  "KOMABOT_CONNECTOR_SERVICE_SLUGS", "KOMABOT_CONNECTOR_APP_TOOLS", "KOMABOT_CONNECTOR_APP_TOOL_NAMES",
  "KOMABOT_GATE_NAME", "KOMABOT_GATE_UPSTREAM", "KOMABOT_GATE_BUDGET", "KOMABOT_GATE_SPILL_DIR", "KOMABOT_GATE_SPILL_HINT", "KOMABOT_GATE_TOOL_SCOPE",
  "KOMABOT_GATE_DIRECTORY", "KOMABOT_GATE_APPS", "KOMABOT_REMOTE_MCP_SERVER", "KOMABOT_REMOTE_MCP_DIRECTORY", "KOMABOT_REMOTE_MCP_APPS",
  "KOMABOT_CONTROL_URL", "KOMABOT_CONTROL_TOKEN", "KOMABOT_COMPUTER_JOURNAL", "KOMABOT_CUA_ARGS", "KOMABOT_CUA_COMMAND", "KOMABOT_CUA_PLATFORM",
  "KOMABOT_PHONE_TOKEN", "KOMABOT_ADB_PATH", "KOMABOT_RESOURCES_PATH", "KOMABOT_CODEX_AUTH_SOCKET", "KOMABOT_CODEX_AUTH_SECRET",
  "KOMABOT_COPILOT_MCP_CONFIG", "KOMABOT_BROWSER_PROFILE", "KOMABOT_BOX_PROBE", "KOMABOT_EXTRA_PATH", "KOMABOT_TEST_SEALED_PATH",
  "KOMABOT_COMPANY_API_KEY", "KOMABOT_CODEX_API_KEY", "KOMABOT_CHATGPT_TOKEN", "KOMABOT_TOOL_DEFINITIONS", "KOMABOT_TOOL_NAMES", "KOMABOT_TOOLS",
  "KOMABOT_ADDS", "KOMABOT_INSTANCE", "KOMABOT_MODE", "KOMABOT_PERSONA", "KOMABOT_TRIAL_CREDIT_KEY", "KOMABOT_PROBE_LOCAL_INJECT",
]);
/** Families of the same, one variable per server or kind: a harness MCP server's token, a gated or remote server's config, or engine-scoped keys. */
export const BOX_ENV_KOMABOT_PREFIXES: readonly string[] = [
  "KOMABOT_MCP_TOKEN_", "KOMABOT_GATE_CONFIG_", "KOMABOT_REMOTE_MCP_CONFIG_",
  "KOMABOT_CODEX_", "KOMABOT_LOCAL_", "KOMABOT_QWEN_",
];

/** Prefixes of the engines' own settings and keys (T0b replaces the keys with per-turn broker tokens). */
export const BOX_ENV_PREFIXES: readonly string[] = [
  "LC_", "NPM_CONFIG_", "npm_config_",
  "ANTHROPIC_", "CLAUDE_", "CODEX_", "OPENAI_", "OPENCODE_", "OPENROUTER_", "GEMINI_", "GOOGLE_", "GROK_", "XAI_",
  "MISTRAL_", "CEREBRAS_", "GROQ_", "GREENFERENCE_", "MODELGO_", "META_", "MINIMAX_", "KIMI_", "MOONSHOT_", "CURSOR_", "FACTORY_", "CLINE_", "HERMES_",
  "MUSE_", "PI_", "DWEB_", "UNSLOTH_", "FAKE_CLAUDE_", "MCP_", "ANTIGRAVITY_", "AGY_",
];

/** Never, whatever the allow-list says: the control plane's settings and secrets, and the server's own placement. The
 * CLI's session token and server address (server/headless/client.ts) too: nothing in a box reads them, and one an
 * operator set on the server would otherwise pass under the engines' KOMABOT_ prefix. */
export const BOX_ENV_NEVER: ReadonlySet<string> = new Set([
  "KOMABOT_LICENSE_KEY", "KOMABOT_INSTALLATION_CREDENTIAL", "KOMABOT_LOOPBACK_TRUST", "KOMABOT_CLOUD_SECRETS_FD",
  "KOMABOT_DATA_DIR", "KOMABOT_STATIC_DIR", "KOMABOT_DUCKDB_DIR", "KOMABOT_PORT", "KOMABOT_WEBHOOK_PORT",
  "KOMABOT_CODEX_LAUNCH_SLOTS", "KOMABOT_LOCAL_VM_UPDATE_WAIT_MS", "KOMABOT_TOKEN", "KOMABOT_URL",
]);
export const BOX_ENV_NEVER_PREFIXES: readonly string[] = ["KOMABOT_CLOUD_"];

/** `allow` is what one spawn vouches for: the keys the person saved for its engine, under whatever name that engine reads
 * (NANO_GPT_API_KEY, OPENCODE_API_KEY). Security: it lifts the allow-list and `deny` for that process only, and never for
 * a name of KomaBot's own (`KOMABOT_`) or one on the never-list. */
export function boxEnvironmentAllows(name: string, deny: ReadonlySet<string> = new Set(), allow: ReadonlySet<string> = new Set()): boolean {
  if (BOX_ENV_NEVER.has(name) || BOX_ENV_NEVER_PREFIXES.some((prefix) => name.startsWith(prefix))) return false;
  if (allow.has(name) && !name.startsWith("KOMABOT_")) return true;
  if (deny.has(name)) return false;
  if (name.startsWith("KOMABOT_")) return BOX_ENV_KOMABOT_NAMES.has(name) || BOX_ENV_KOMABOT_PREFIXES.some((prefix) => name.startsWith(prefix));
  return BOX_ENV_NAMES.has(name) || BOX_ENV_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/** The box's environment: the allowed names of `env` with a value, in a fresh object. `deny` adds names (the workspace
 * credentials) that are refused even when a prefix would allow them. */
export function boxEnvironment(
  env: Record<string, string | undefined>,
  deny: ReadonlySet<string> = new Set(),
  allow: ReadonlySet<string> = new Set(),
): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || !boxEnvironmentAllows(name, deny, allow)) continue;
    kept[name] = value;
  }
  return kept;
}

/** The names of `env` that hold the value `instance` gave them: what the environment configured for one engine instance
 * (its saved keys) put in a spawn, for that spawn's `allowEnv`. */
export function instanceEnvNames(instance: Readonly<Record<string, string>>, env: Record<string, string | undefined>): string[] {
  return Object.keys(instance).filter((name) => env[name] !== undefined && env[name] === instance[name]);
}
