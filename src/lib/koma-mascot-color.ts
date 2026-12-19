import { useSyncExternalStore } from "react";

export const KOMA_MASCOT_COLORS = {
  purple: "#8B5CF6",
  blue: "#2563EB",
  teal: "#0F766E",
  red: "#C02638",
} as const;

export type KomaMascotColor = keyof typeof KOMA_MASCOT_COLORS;

const STORAGE_KEY = "komabot-koma-mascot-color";
const DEFAULT_COLOR: KomaMascotColor = "purple";
let sessionColor: KomaMascotColor | undefined;
const listeners = new Set<() => void>();

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function isKomaMascotColor(value: string | null | undefined): value is KomaMascotColor {
  return typeof value === "string" && Object.hasOwn(KOMA_MASCOT_COLORS, value);
}

function readColor(): KomaMascotColor {
  if (sessionColor !== undefined) return sessionColor;
  try {
    const stored = storage()?.getItem(STORAGE_KEY);
    if (isKomaMascotColor(stored)) return stored;
  } catch {}
  return DEFAULT_COLOR;
}

function notify() {
  for (const listener of listeners) listener();
}

function onStorage(event: StorageEvent) {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  if (event.storageArea && event.storageArea !== storage()) return;
  sessionColor = undefined;
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1 && typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

export function setKomaMascotColor(color: string): void {
  if (!isKomaMascotColor(color)) return;
  sessionColor = color;
  try {
    const local = storage();
    if (local) {
      local.setItem(STORAGE_KEY, color);
      sessionColor = undefined;
    }
  } catch {}
  notify();
}

export function useKomaMascotColor(): KomaMascotColor {
  return useSyncExternalStore(subscribe, readColor, () => DEFAULT_COLOR);
}
