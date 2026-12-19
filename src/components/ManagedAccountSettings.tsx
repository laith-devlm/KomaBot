import { useEffect, useState, type ReactNode } from "react";
import type { CompanionAccountState } from "../types/komabot";
import { AccountEmail } from "./settings/AccountEmail";
import { accountActionMessage, managedAccountLine, managedAccountSignedIn, managedAccountStatus, type ManagedAccount, type ManagedAccountBridge } from "./settings/managed-account";
import { codeDigits, SignInScreen } from "./cloud-buy/SignInScreen";
import { CloudAddSheet } from "./CloudAddDialog";
import { Layer } from "./Layer";
import { productName } from "@/lib/brand";
import type { CloudSignInPhase } from "@/lib/cloud-plan";
import { t } from "@/lib/i18n";
import { SettingRow, SettingsGroup, SettingsRows } from "./SettingsPrimitives";
import { SignOutConfirm } from "./settings/SignOutConfirm";

const EMAIL_STEP: CloudSignInPhase = { step: "email", intent: false, problem: null };
// The official account service refuses another code for 30 seconds.
const RESEND_AFTER_MS = 30_000;

function AccountSignInDialog({ bridge, onClose, onSignedIn }: {
  bridge: ManagedAccountBridge;
  onClose: () => void;
  onSignedIn: (account: CompanionAccountState) => void;
}) {
  const [phase, setPhase] = useState<CloudSignInPhase>(EMAIL_STEP);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [alert, setAlert] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const send = () => {
    if (busy) return;
    const normalized = email.trim().toLowerCase();
    if (!normalized) return;
    setBusy(true);
    setAlert(null);
    void bridge.requestCode(normalized).then((next) => {
      setPhase({
        step: "code",
        intent: false,
        email: next.email ?? normalized,
        resendAt: Date.now() + RESEND_AFTER_MS,
        problem: null,
        triesLeft: null,
      });
      setCode("");
    }, (cause: unknown) => {
      setAlert(accountActionMessage(cause, t("phone.error.sendCode")));
    }).finally(() => setBusy(false));
  };
  const verify = (digits: string) => {
    if (busy || phase.step !== "code" || digits.length !== 8) return;
    setBusy(true);
    setAlert(null);
    void bridge.verifyCode(email.trim().toLowerCase(), digits).then((next) => {
      if (managedAccountSignedIn(next)) onSignedIn(next);
      else {
        setCode("");
        setAlert(next.message || t("phone.error.verifyCode"));
      }
    }, (cause: unknown) => {
      setCode("");
      setAlert(accountActionMessage(cause, t("phone.error.verifyCode")));
    }).finally(() => setBusy(false));
  };
  return <Layer modal>
    <CloudAddSheet kind="sign-in" staging={false} onClose={onClose}>
      <SignInScreen phase={phase} email={email} code={code} profileEmail={null} busy={busy} now={now} alert={alert}
        title={t("settings.account.signInTitle", { app: productName() })} backLabel={t("rail.back")} showBrowser={false}
        onBack={onClose} onEmail={setEmail} onSend={send} onChangeEmail={() => { setPhase(EMAIL_STEP); setAlert(null); setCode(""); }}
        onCode={(value) => { const digits = codeDigits(value); setCode(digits); if (digits.length === 8) verify(digits); }}
        onResend={send} onBrowser={() => {}} />
    </CloudAddSheet>
  </Layer>;
}

/** Who is signed in to the KomaBot account on this computer. Personal Cloud keeps its own card on Plan. */
export function ManagedAccountSettings({ managed, displayName, avatar }: { managed: ManagedAccount; displayName: string; avatar?: ReactNode }) {
  const { bridge, account, error, setAccount, refresh } = managed;
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const status = managedAccountStatus(managed);
  const signedIn = status === "signed-in";
  const line = managedAccountLine(managed);
  const blank = <span aria-hidden="true" />;
  return <>
    <SettingsGroup label={t("settings.account.komabot", { app: productName() })} block="komabot-account">
      <SettingsRows icons>
        {(status === "checking" || status === "unavailable") && <SettingRow title={line} leading={avatar ?? blank}>
          <button type="button" className="ui-button" onClick={refresh}>{t("organization.refresh")}</button>
        </SettingRow>}
        {status === "signed-out" && <SettingRow title={t("settings.account.signInTitle", { app: productName() })} subtitle={t("settings.account.signInBody")} leading={avatar ?? blank}>
          <button type="button" disabled={busy} className="ui-button ui-button-primary" data-account-sign-in="" data-komabot-account="" onClick={() => setOpen(true)}>{t("settings.account.signIn")}</button>
        </SettingRow>}
        {signedIn && <SettingRow title={displayName} leading={avatar ?? blank}
          subtitle={<>{line}{account?.email && <> · <AccountEmail email={account.email} /></>}</>}>{null}</SettingRow>}
        {signedIn && <div data-settings-block="sign-out" className="contents"><SettingRow title={t("settings.account.signOut", { app: productName() })} leading={blank}>
          <button type="button" disabled={busy} data-danger="" className="settings-quiet cursor-pointer" onClick={() => setConfirm(true)}>{t("settings.account.signOutShort")}</button>
        </SettingRow></div>}
      </SettingsRows>
      {(error || account?.message) && <p role={signedIn ? "status" : "alert"} className={signedIn ? "px-4 text-[12px] leading-4 text-ink-secondary" : "px-4 text-[12px] leading-4 text-danger"}>{error || account?.message}</p>}
    </SettingsGroup>
    {open && <AccountSignInDialog bridge={bridge} onClose={() => setOpen(false)} onSignedIn={(next) => { setAccount(next); setOpen(false); }} />}
    {confirm && <SignOutConfirm here={t("rail.thisComputer")} onClose={() => setConfirm(false)} onConfirm={() => {
      setBusy(true);
      return bridge.signOut().then((next) => {
        setAccount(next);
        if (next.status !== "signed-out") throw new Error(next.message || t("phone.error.verifyCode"));
      }).finally(() => setBusy(false));
    }} />}
  </>;
}
