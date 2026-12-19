import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { pageIsThisComputer } from "@/lib/companion-bridge";
import { t } from "@/lib/i18n";
import type { CompanionAccountState } from "../../types/komabot";

export type ManagedAccountBridge = NonNullable<NonNullable<Window["komabot"]>["companionAccount"]>;

type AccountRead = { account: CompanionAccountState | null; error: string | null };
export type ManagedAccount = AccountRead & {
  bridge: ManagedAccountBridge;
  setAccount: (account: CompanionAccountState) => void;
  refresh: () => void;
};

const ManagedAccountContext = createContext<ManagedAccount | null>(null);
const IPC_REJECTION = /^Error invoking remote method ['"][^'"\r\n]+['"]:\s*(?:Error:\s*)?/i;

export function accountActionMessage(cause: unknown, fallback: string): string {
  const raw = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
  const message = raw.replace(IPC_REJECTION, "").replace(/^Error:\s*/i, "").trim();
  if (!message || message.length > 500 || /[\r\n]/.test(message)) return fallback;
  return message;
}

/** A persisted managed account. Provisioning a tunnel can fail after the session is stored; that is still signed in. */
export function managedAccountSignedIn(account: CompanionAccountState | null | undefined): boolean {
  return Boolean(account?.email) && account?.status !== "signed-out";
}

export function managedAccountStatus({ account, error }: ManagedAccount) {
  if (error) return "unavailable";
  if (!account || (account.status === "connecting" && !account.endpoint)) return "checking";
  if (managedAccountSignedIn(account)) return "signed-in";
  return account.status === "signed-out" ? "signed-out" : "unavailable";
}

export function managedAccountLine(account: ManagedAccount): string {
  switch (managedAccountStatus(account)) {
    case "signed-in": return t("settings.account.signedIn");
    case "signed-out": return t("settings.account.notSignedIn");
    case "checking": return t("common.checking");
    case "unavailable": return t("vm.main.statusUnavailable");
  }
}

export function ManagedAccountProvider({ children }: { children: ReactNode }) {
  const desktopBridge = typeof window === "undefined" ? undefined : window.komabot;
  const bridge = desktopBridge && !desktopBridge.remoteClient?.active && (pageIsThisComputer() || desktopBridge.home || desktopBridge.cloudAccount) ? desktopBridge.companionAccount : undefined;
  const [{ account, error }, setRead] = useState<AccountRead>({ account: null, error: null });
  const readId = useRef(0);
  useEffect(() => () => { readId.current++; }, [bridge]);

  const setAccount = useCallback((next: CompanionAccountState) => {
    readId.current++;
    setRead({ account: next, error: null });
  }, []);
  const refresh = useCallback(() => {
    if (!bridge) return;
    const id = ++readId.current;
    setRead((previous) => previous.error ? { account: null, error: null } : previous);
    void bridge.state().then((next) => {
      if (id === readId.current) setRead({ account: next, error: null });
    }, (cause: unknown) => {
      if (id === readId.current) setRead({ account: null, error: accountActionMessage(cause, t("vm.main.statusUnavailable")) });
    });
  }, [bridge]);

  return <ManagedAccountContext.Provider value={bridge ? { bridge, account, error, setAccount, refresh } : null}>{children}</ManagedAccountContext.Provider>;
}

export function useManagedAccount() {
  return useContext(ManagedAccountContext);
}
