// Side-effect import that scrubs ambient KomaBot env before a module snapshots it (scripts/mcp-server.ts reads
// KOMABOT_URL / KOMABOT_PORT at evaluation). Import order is the contract: keep it above the module under test.
import { isAmbientKomabotKey } from "./komabot-env.ts";

for (const key of Object.keys(process.env)) {
  if (isAmbientKomabotKey(key)) delete process.env[key];
}
