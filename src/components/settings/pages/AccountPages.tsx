import { ArrowUpRight } from "@/components/icons";
import { t } from "@/lib/i18n";
import { CLOUD_PLAN_URL } from "@/lib/app-links";
import { productName } from "@/lib/brand";
import { api, useStore } from "@/state/store";
import { useState } from "react";
import { InertRow, useSwitchToComputer } from "../inert";
import { PlaceBadge, YouAvatar } from "../SettingsNav";
import { SignOutConfirm } from "../SignOutConfirm";
import { CloudAccountSettings } from "../../CloudAccountSettings";
import { ManagedAccountSettings } from "../../ManagedAccountSettings";
import { useCloudUsageSettings } from "../../CloudUsageMeter";
import { OrganizationSettings } from "../../OrganizationSettings";
import { SettingRow, SettingsGroup, SettingsLinkRow, SettingsRows } from "../../SettingsPrimitives";
import { UpdatesConsentRow } from "../../UpdatesConsent";
import { accountLine, browserAccountLine, useAccountSummary, useYou } from "../account-summary";
import { useSettingsShell } from "../settings-shell";
import { SpentRow } from "../plan-parts";
import { profileLabel } from "../../SidebarProfileMenu";
import { AccountEmail } from "../AccountEmail";
import { useManagedAccount } from "../managed-account";

export function AccountPage() {
  const { ctx, place, go, accountElsewhere: elsewhere } = useSettingsShell();
  const { state, dispatch } = useStore();
  const { profile, session } = useYou();
  const displayName = profileLabel(profile);
  const managedAccount = useManagedAccount();
  const summary = useAccountSummary(elsewhere);
  const computer = useSwitchToComputer();
  const [signingOut, setSigningOut] = useState(false);
  const bridge = ctx.client ? undefined : window.komabot?.cloudAccount;
  const email = summary.email ?? (summary.plan ? profile?.email ?? null : null);
  const sheet = window.komabot?.accountSheet;
  const elsewhereLine = accountLine({ ...summary, plan: null }, !window.komabot?.cloudPlan);
  const computerBadge = <PlaceBadge place={{ kind: "computer", name: computer.name, color: null }} size={14} />;
  return <>
    <SettingsGroup block="you">
      <SettingsRows>
        {elsewhere && computer.open
          ? <SettingsLinkRow title={t("settings.account.nameRow")} badge={computerBadge} value={t("settings.account.onPlace", { place: computer.name })} external onClick={computer.open} data={{ "data-account-name-row": "" }} />
          : <SettingsLinkRow title={t("settings.account.nameRow")} badge={<PlaceBadge place={place} size={14} />} value={displayName} onClick={() => go("bots", "about-you")} data={{ "data-account-name-row": "" }} />}
      </SettingsRows>
    </SettingsGroup>
    {managedAccount
      ? <ManagedAccountSettings managed={managedAccount} displayName={displayName} avatar={<YouAvatar size={32} />} />
      : bridge && <CloudAccountSettings part="account" displayName={displayName} advanced={ctx.advanced} linkRequest={state.appSettingsCloudLink} avatar={<YouAvatar size={32} />}
        onSignIn={() => dispatch({ type: "openCloudAdd", source: "app_settings", signIn: true })} />}
    {elsewhere && (
      <SettingsGroup label={t("settings.account.komabot", { app: productName() })} block="komabot-account">
        <SettingsRows icons>
          {/* The same card as on This computer: who is signed in (live, it is the person's own), then the way to sign out
              or switch accounts, which happens on This computer, in Sign out's place. Refresh is This computer's only. */}
          <SettingRow title={email ? displayName : elsewhereLine} leading={<YouAvatar size={32} />}
            subtitle={email ? <>{elsewhereLine} · <AccountEmail email={email} /></> : undefined}>{null}</SettingRow>
          {sheet && <SettingsLinkRow title={t("accounts.manage")} leading={<span aria-hidden="true" />} onClick={() => void sheet.open().catch(() => {})} data={{ "data-account-manage": "" }} />}
          {computer.open && <SettingsLinkRow title={t("settings.account.fromHere", { place: computer.name })} leading={<span aria-hidden="true" />} external onClick={computer.open} data={{ "data-account-elsewhere": "" }} />}
        </SettingsRows>
      </SettingsGroup>
    )}
    {!ctx.desktop && (
      <SettingsGroup block="komabot-account">
        <SettingsRows>
          <SettingRow title={profile?.email ? displayName : browserAccountLine(session, place.name)}
            subtitle={profile?.email ? <>{browserAccountLine(session, place.name)} · <AccountEmail key={session?.kind === "session" ? session.id : undefined} email={profile.email} /></> : undefined}>{null}</SettingRow>
          {session?.kind === "session" && (
            <SettingRow title={t("settings.account.signOutBrowser")}>
              <button type="button" data-danger="" className="settings-quiet cursor-pointer" onClick={() => setSigningOut(true)}>{t("settings.account.signOutShort")}</button>
            </SettingRow>
          )}
        </SettingsRows>
        {signingOut && <SignOutConfirm browser here={place.name} onConfirm={() => api("/api/auth/logout", { method: "POST" }).finally(() => location.reload())} onClose={() => setSigningOut(false)} />}
      </SettingsGroup>
    )}
    {ctx.organization ? (
      <SettingsGroup label={t("settings.section.organization")} block="organization">
        <OrganizationSettings simple={!ctx.advanced} />
      </SettingsGroup>
    ) : elsewhere && ctx.advanced && (
      // The organization sign-in is This computer's: it stays in place on a Cloud's page, inert, with the way there.
      <SettingsGroup label={t("settings.section.organization")} block="organization">
        <SettingsRows><InertRow title={t("settings.account.orgSignIn")} control={<button type="button" className="ui-button" tabIndex={-1}>{t("settings.account.signIn")}</button>} /></SettingsRows>
      </SettingsGroup>
    )}
    {ctx.desktop && !ctx.client && window.komabot?.updatesConsent && (
      <SettingsGroup label={t("settings.account.emails", { app: productName() })} block="emails">
        <SettingsRows><UpdatesConsentRow /></SettingsRows>
      </SettingsGroup>
    )}
  </>;
}

export function PlanPage() {
  const { ctx, place } = useSettingsShell();
  const { state, dispatch } = useStore();
  const { usage, upgrade, dialog } = useCloudUsageSettings();
  if (!ctx.desktop) {
    return (
      <SettingsGroup block="plan">
        <SettingsRows>
          <SettingRow title={t("settings.plan.browserTitle")} subtitle={t("settings.plan.browserLine", { app: productName() })}>
            <a className="ui-button ui-button-primary inline-flex items-center gap-1" href={CLOUD_PLAN_URL} target="_blank" rel="noreferrer">{t("settings.plan.openBilling")}<ArrowUpRight size={12} aria-hidden="true" /></a>
          </SettingRow>
        </SettingsRows>
      </SettingsGroup>
    );
  }
  return <>
    <CloudAccountSettings part="plan" advanced={ctx.advanced} cloudHome={ctx.cloud} teamHome={state.config?.team} linkRequest={state.appSettingsCloudLink}
      usage={usage} upgrade={upgrade}
      // A Cloud's own cost stays off its paid plan's card (§1.3: it must never read as a second bill).
      extra={!ctx.advanced && !ctx.client && !(ctx.team && !ctx.admin) && (place.kind === "computer" || place.kind === "server") ? <SpentRow place={place.name} /> : undefined}
      onAddCloud={() => dispatch({ type: "openCloudAdd", source: "app_settings" })}
      onSignIn={() => dispatch({ type: "openCloudAdd", source: "app_settings", signIn: true })} />
    {dialog}
  </>;
}
