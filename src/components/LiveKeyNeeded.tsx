import { useEffect, useId, useRef, useState } from "react";
import { KeyRound } from "@/components/icons";

import { liveDisclosure, liveKeyCopy } from "@/lib/call-mode";
import { dismissLiveNotice } from "@/lib/live-call-media";
import { t } from "@/lib/i18n";
import { useStore } from "@/state/store";
import { openKeySettings } from "./keys/key-focus";
import { LiveKeySetup } from "./LiveKeySetup";
import { LiveProviderSettings } from "./LiveProviderSettings";

export function LiveKeyNeeded() {
  const { state, dispatch } = useStore();
  const titleId = useId();
  const live = state.config?.live;
  const provider = live?.provider ?? "openai";
  const copy = liveKeyCopy(provider);
  const keySource = provider === "fish" ? "fishAudio" : provider === "azure" ? "live" : provider;
  const keyForm = provider !== "openai" && live?.keySource !== keySource
    && (provider !== "azure" || Boolean(live?.azureEndpoint));
  return <section aria-labelledby={titleId} className="flex flex-col gap-2.5 rounded-xl border border-hairline bg-panel p-4 text-left text-[13px]">
    <div className="flex items-start gap-2.5">
      <KeyRound size={16} className="mt-0.5 shrink-0 text-ink-secondary" aria-hidden="true" />
      <h2 id={titleId} className="text-[14px] font-medium leading-[1.4] text-ink">{t(copy.needs)}</h2>
    </div>
    <ProviderAndKey provider={provider} keyForm={keyForm} />
    {(provider !== "openai") && <DismissWhenReady ready={live?.configured === true} />}
    {provider === "openai" && <button type="button" className="ui-button ui-button-primary self-start" onClick={() => { dismissLiveNotice(); dispatch(openKeySettings("openai", "liveCalls")); }}>{t("call.live.openApiKeys")}</button>}
    <p className="text-[12px] leading-[1.45] text-ink-tertiary">{!keyForm && `${liveDisclosure({ cloudHome: state.config?.cloudHome === true, provider })} `}{t(copy.cost)}</p>
  </section>;
}

function ProviderAndKey({ provider, keyForm }: { provider: string; keyForm: boolean }) {
  const saveLock = useRef(false);
  const [keySaving, setKeySaving] = useState(false);
  const [providerSaving, setProviderSaving] = useState(false);
  return <>
    <LiveProviderSettings locked={keySaving} onSaving={setProviderSaving} saveLock={saveLock} />
    {keyForm && <LiveKeySetup key={provider} compact locked={providerSaving} onSaving={setKeySaving} saveLock={saveLock} onSaved={() => {}} />}
  </>;
}

function DismissWhenReady({ ready }: { ready: boolean }) {
  useEffect(() => {
    if (ready) dismissLiveNotice();
  }, [ready]);
  return null;
}
