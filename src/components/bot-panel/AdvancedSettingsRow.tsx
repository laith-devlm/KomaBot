import { SlidersHorizontal } from "lucide-react";

import { t } from "@/lib/i18n";
import { useStore } from "@/state/store";
import { Card, NavRow } from "./rows";

export function AdvancedSettingsRow() {
  const { dispatch } = useStore();
  const open = () => dispatch({ type: "toggleSettings", open: true, section: "permissions" });
  return (
    <Card anchor="permissions">
      <NavRow data-panel-row="permissions" icon={SlidersHorizontal} title={t("botSettings.sections.permissions")} onClick={open} />
    </Card>
  );
}
