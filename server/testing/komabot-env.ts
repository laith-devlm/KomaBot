// A shell exporting KOMABOT_* leaks them into every child and import-time env snapshot.

const AMBIENT_PREFIXES = ["KOMABOT_"] as const;

export function isAmbientKomabotKey(key: string): boolean {
  return AMBIENT_PREFIXES.some((prefix) => key.startsWith(prefix));
}

export function stripKomabotEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (!isAmbientKomabotKey(key)) clean[key] = value;
  }
  return clean;
}

export function childEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { ...stripKomabotEnv(process.env), ...overrides };
}
