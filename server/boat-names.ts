import { createHash } from "node:crypto";
import { DATA_DIR } from "./config.ts";
import { loadEnvironmentId } from "./environment.ts";

export const LEGACY_UNSCOPED_BOAT_NAME = /^kmb-[a-z0-9]{1,8}-[a-f0-9]{6}$/;
export const SCOPED_BOAT_NAME = /^(?:komabot|kmb)-[a-f0-9]{12}-[a-z0-9]{1,8}-[a-f0-9]{6}$/;

// Names carry a hash of the local environment id, so another installation on the same account never claims these computers.
let scopedBoatPrefixCache: string | null = null;

/** Call only after startup has migrated the data dir and taken its writer lease. */
export function scopedBoatPrefix(): string {
  if (scopedBoatPrefixCache) return scopedBoatPrefixCache;
  const scope = createHash("sha256")
    .update(loadEnvironmentId(DATA_DIR))
    .digest("hex")
    .slice(0, 12);
  scopedBoatPrefixCache = `komabot-${scope}-`;
  return scopedBoatPrefixCache;
}

export function legacyScopedBoatPrefix(): string {
  return `kmb-${createHash("sha256").update(loadEnvironmentId(DATA_DIR)).digest("hex").slice(0, 12)}-`;
}

function boatBotNameParts(botId: string): { prefix: string; hash: string } {
  const prefix = botId.slice(0, 8).toLowerCase().replace(/[^a-z0-9]/g, "") || "bot";
  const hash = createHash("sha256").update(botId).digest("hex").slice(0, 6);
  return { prefix, hash };
}

export function ownedBoatNames(botId: string): { current: string; legacyScoped: string; legacyUnscoped: string } {
  const { prefix, hash } = boatBotNameParts(botId);
  return {
    current: `${scopedBoatPrefix()}${prefix}-${hash}`,
    legacyScoped: `${legacyScopedBoatPrefix()}${prefix}-${hash}`,
    legacyUnscoped: `kmb-${prefix}-${hash}`,
  };
}

export function nameBelongsToBot(names: { current: string; legacyScoped: string; legacyUnscoped: string }, name: string): boolean {
  return name === names.current || name === names.legacyScoped || name === names.legacyUnscoped;
}
