import { useLayoutEffect, useRef, useState } from "react";

import { useStore } from "@/state/store";
import { liveDisclosure, liveKeyCopy } from "@/lib/call-mode";
import { shownKeyEntry } from "./keys/key-catalog";
import { saveKey } from "./keys/key-save";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";

/**
 * The server binds a key to the provider set when the key arrives, so the provider select is held while a save is
 * pending (`onSaving`), and no key is sent while a provider change is (`locked`).
 */
export function LiveKeySetup({ onSaved, onSaving, saveLock, locked = false, compact = false }: {
  onSaved: () => void;
  onSaving?: (saving: boolean) => void;
  saveLock?: { current: boolean };
  locked?: boolean;
  compact?: boolean;
}) {
  const { state, dispatch } = useStore();
  const provider = state.config?.live?.provider;
  const target = shownKeyEntry("liveKey", state.config).target!;
  const copy = liveKeyCopy(provider);
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);
  const pending = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const save = async () => {
    const value = key.trim();
    if (!value || pending.current || locked || saveLock?.current) return;
    pending.current = true;
    if (saveLock) saveLock.current = true;
    setSaving(true);
    onSaving?.(true);
    setError(null);
    try {
      const status = await saveKey(target, value, false);
      if (!mounted.current) return;
      if ((status.live?.provider ?? "openai") !== (provider ?? "openai")) return;
      dispatch({ type: "configStatus", config: status });
      setKey("");
      onSaved();
    } catch (saveError) {
      if (mounted.current) setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      pending.current = false;
      if (saveLock) saveLock.current = false;
      if (mounted.current) setSaving(false);
      onSaving?.(false);
    }
  };
  return (
    <form
      className={cn(
        "flex flex-col gap-2.5 rounded-xl border border-hairline bg-panel p-4 text-left",
        compact ? "w-full" : "w-[420px] max-w-[90vw]",
      )}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="text-[14px] font-medium text-ink">{t(copy.title)}</div>
      <div className="text-[13px] leading-[1.45] text-ink-secondary">{t(copy.explain)}</div>
      <div className="text-[13px] leading-[1.45] text-ink-secondary">{liveDisclosure({ cloudHome: state.config?.cloudHome === true, provider })}</div>
      <input
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={key}
        onChange={(event) => setKey(event.target.value)}
        placeholder={target.placeholder}
        aria-label={t(copy.field)}
        className="rounded-lg border border-hairline bg-inset px-3 py-2 text-[13px] text-ink outline-none focus:border-accent/60"
      />
      {error && <div className="text-[12px] text-danger">{error}</div>}
      <button
        type="submit"
        disabled={!key.trim() || saving || locked}
        className="self-start rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-white hover:brightness-110 disabled:opacity-50"
      >
        {saving ? t("call.live.keySaving") : compact ? t("common.save") : t("call.live.keySaveAndCall")}
      </button>
    </form>
  );
}
