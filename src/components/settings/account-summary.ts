import { useEffect, useState } from "react";
import type { CloudAccountState, CloudPlanSnapshot } from "../../../electron/cloud-account.mjs";
import { cloudPlanLabel, cloudPlanView } from "@/lib/cloud-plan";
import { t } from "@/lib/i18n";
import { profileForSession, readSessionState, type SessionState } from "@/lib/session";
import { useStore } from "@/state/store";

export interface AccountSummary {
  /** Read from the Cloud account or plan bridge; null when no status is known. */
  signedIn: boolean | null;
  email: string | null;
  /** "Pro", "Free"; null where this page can't read the plan */
  plan: string | null;
  paid: boolean;
  statusLine?: string;
}

function fromAccount(account: CloudAccountState | null): AccountSummary {
  const view = cloudPlanView(account);
  if (!account || view.kind === "unknown") return { signedIn: null, email: null, plan: null, paid: false };
  const signedIn = ["connected", "unavailable", "reauth-required"].includes(account.status);
  const email = signedIn && "account" in account ? account.account?.email ?? null : null;
  const plan = view.kind === "paid" ? view.label : view.kind === "free" ? t("settings.account.free") : null;
  const statusLine = view.kind === "reauth" ? t("cloudAccount.signInAgain")
    : view.kind === "unverified" || account.message === "restore-failed" ? t("vm.main.statusUnavailable")
    : view.kind === "connecting" ? t("common.checking")
    : undefined;
  return { signedIn, email, plan, paid: view.kind === "paid", statusLine };
}

function fromPlan(plan: CloudPlanSnapshot | null): AccountSummary {
  if (!plan) return { signedIn: null, email: null, plan: null, paid: false };
  const paid = plan.status === "paid";
  const statusLine = plan.status === "signin" ? t("cloudAccount.signInAgain")
    : plan.status === "checking" ? t("common.checking")
    : plan.status === "none" ? t("vm.main.statusUnavailable") : undefined;
  return { signedIn: plan.status !== "none" && plan.status !== "signin", email: null, plan: paid ? cloudPlanLabel(plan.tier) : null, paid, statusLine };
}

/** Who is signed in to KomaBot on this device, as far as this page may know. */
export function useAccountSummary(enabled = true): AccountSummary {
  const desktopBridge = enabled && typeof window !== "undefined" ? window.komabot : undefined;
  const account = desktopBridge?.remoteClient?.active ? undefined : desktopBridge?.cloudAccount;
  const planBridge = account ? undefined : desktopBridge?.cloudPlan;
  const [summary, setSummary] = useState<AccountSummary>({ signedIn: null, email: null, plan: null, paid: false });
  useEffect(() => {
    let alive = true;
    let receivedState = false;
    const unavailable = () => {
      if (alive && !receivedState) setSummary({ signedIn: null, email: null, plan: null, paid: false, statusLine: t("vm.main.statusUnavailable") });
    };
    if (account) {
      const off = account.onState((next) => {
        if (alive) { receivedState = true; setSummary(fromAccount(next)); }
      });
      void account.state().then((next) => { if (alive && !receivedState) setSummary(fromAccount(next)); }, unavailable);
      return () => { alive = false; off(); };
    }
    if (planBridge) {
      void planBridge.state().then((next) => { if (alive) setSummary(fromPlan(next)); }, unavailable);
      return () => { alive = false; };
    }
    return () => { alive = false; };
  }, [account, planBridge]);
  return summary;
}

/** The name and photo the chrome shows for you, and the server session they came from. */
export function useYou(): { profile: { name?: string; email?: string; avatarUrl?: string } | undefined; session: SessionState | null } {
  const { state } = useStore();
  const [session, setSession] = useState<SessionState | null>(null);
  useEffect(() => {
    let alive = true;
    void readSessionState().then((next) => { if (alive) setSession(next); });
    return () => { alive = false; };
  }, []);
  return { profile: profileForSession(state.config?.profile, session), session };
}

export function accountLine(summary: AccountSummary, openSource: boolean): string {
  if (openSource) return t("settings.account.onThisDevice");
  if (summary.statusLine) return summary.statusLine;
  if (summary.signedIn === null) return t("common.checking");
  if (!summary.signedIn) return t("settings.account.notSignedIn");
  return summary.plan ?? t("settings.account.signedIn");
}

export function browserAccountLine(session: SessionState | null, place: string): string {
  if (!session) return t("common.checking");
  switch (session.kind) {
    case "session": return t("settings.account.signedInTo", { place });
    case "loopback": return t(session.trust === "service" ? "vm.main.statusUnavailable" : "settings.account.onThisDevice");
    case "unauthenticated": return t("settings.account.notSignedIn");
    case "unreachable": return t("vm.main.statusUnavailable");
  }
}
