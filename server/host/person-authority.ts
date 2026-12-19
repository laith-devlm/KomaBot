// A paired session or the desktop capability. An owner usage trigger is not this.
// Guarded, app, press, call, import, synthetic, and plain or service loopback cannot mint it.
import { atLeast, type BotAccessLevel } from "../../shared/bot-access.ts";
import { personKey } from "../person-key.ts";
import type { SessionRecord } from "../sessions.ts";
import type { RequestAuth } from "../request-auth.ts";

export const DESKTOP_PRINCIPAL = "desktop";

declare const personAuthorityBrand: unique symbol;

/** Minted only by `authorityForRequest`. A cast of `{ principal, proof }` is not one. */
export type PersonAuthority = {
  readonly principal: string;
  readonly sessionId?: string;
  readonly proof: "session" | "desktop";
  readonly [personAuthorityBrand]: true;
};

export type AddressSurface = "typed" | "guarded" | "app" | "press" | "call" | "import" | "synthetic";

function mint(principal: string, proof: PersonAuthority["proof"], sessionId?: string): PersonAuthority {
  return { principal, proof, ...(sessionId ? { sessionId } : {}) } as PersonAuthority;
}

/** The typed message route and the typed edit of an addressed line are the only callers. */
export function authorityForRequest(input: {
  surface: AddressSurface;
  auth: RequestAuth;
  desktopManaged: boolean;
}): PersonAuthority | null {
  if (input.surface !== "typed") return null;
  if (input.auth.kind === "session") return mint(personKey(input.auth.session), "session", input.auth.session.id);
  if (input.auth.kind === "loopback" && input.desktopManaged && input.auth.desktopOwner === true) return mint(DESKTOP_PRINCIPAL, "desktop");
  return null;
}

export type AddressActor = Pick<PersonAuthority, "principal" | "proof" | "sessionId">;
export type AddressViewer = { principal?: string; sessionId?: string; desktop?: boolean };

export function addressViewer(auth: RequestAuth): AddressViewer {
  return auth.kind === "session" ? { principal: personKey(auth.session), sessionId: auth.session.id } : { desktop: auth.desktopOwner === true };
}

export function currentAddressAuth(actor: AddressActor, desktop: boolean, lookup: (id: string) => SessionRecord | undefined): RequestAuth | undefined {
  if (actor.proof === "desktop") return desktop && actor.principal === DESKTOP_PRINCIPAL ? { kind: "loopback", desktopOwner: true, scopes: ["admin", "client"] } : undefined;
  if (actor.proof !== "session" || !actor.sessionId) return undefined;
  const session = lookup(actor.sessionId);
  if (!session || session.id !== actor.sessionId || personKey(session) !== actor.principal || !session.scopes.includes("client")) return undefined;
  return { kind: "session", session, via: "bearer", scopes: session.scopes };
}

export function createAddressPermissions(input: {
  auth(actor: AddressActor): RequestAuth | undefined;
  access(auth: RequestAuth, threadId: string): BotAccessLevel;
  writeRefused(auth: RequestAuth, threadId: string): string | null;
}) {
  return (actor: AddressActor & { sourceThread: string; destinationThread: string }): boolean => {
    const auth = input.auth(actor);
    return Boolean(auth && [actor.sourceThread, actor.destinationThread].every((id) =>
      atLeast(input.access(auth, id), "chat") && !input.writeRefused(auth, id)));
  };
}
