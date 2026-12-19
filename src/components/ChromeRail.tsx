import { useEffect, useState } from "react";
import { effectiveLanguage, useLanguageChoice, usePageLanguage } from "@/lib/language-preference";
import { wearSkin } from "@/lib/skins";
import { AccountsSheet, useAccountsSheet } from "./AccountMenu";
import { DesktopCapabilitiesProvider } from "./DesktopCapabilities";
import { PlacesRail } from "./PlacesRail";

/** The window's own rail of places (main's chrome-rail.mjs): this app's page in a narrow view at the window's edge,
 * beside whichever place's page the window shows, in the skin and language of the app. Its sheets cover the window
 * while open (main widens the view for them). */
export function ChromeRail() {
  usePageLanguage(effectiveLanguage(useLanguageChoice(), undefined));
  const [edge, setEdge] = useState<"left" | "right">("left");
  // The page beside the rail chose its skin: the rail wears the same one.
  useEffect(() => window.komabot?.rail?.onSkin?.(wearSkin), []);
  useEffect(() => window.komabot?.rail?.onEdge?.(setEdge), []);
  // loadLocale sets dir from the language after this commit. Sheets open from the edge main placed the rail on.
  useEffect(() => {
    const root = document.documentElement;
    const place = () => {
      const next = edge === "right" ? "rtl" : "ltr";
      if (root.dir !== next) root.dir = next;
    };
    place();
    if (typeof MutationObserver !== "function") return;
    const watcher = new MutationObserver(place);
    watcher.observe(root, { attributes: true, attributeFilter: ["dir"] });
    return () => watcher.disconnect();
  }, [edge]);
  const accounts = useAccountsSheet();
  return <DesktopCapabilitiesProvider><div data-chrome-rail className="h-full"><PlacesRail chrome /></div>{accounts.open && <AccountsSheet onClose={accounts.close} />}</DesktopCapabilitiesProvider>;
}
