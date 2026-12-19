import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale, t } from "@/lib/i18n";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn() }));
vi.mock("@/state/store", () => ({ useStore: () => ({ dispatch: fixture.dispatch }) }));

import { AdvancedSettingsRow } from "./AdvancedSettingsRow";

beforeEach(() => {
  vi.clearAllMocks();
  setLocale("en");
});

describe("permissions entry point", () => {
  it("opens bot permissions directly without an Advanced mode row", () => {
    const card = AdvancedSettingsRow();
    const row = card.props.children as ReactElement<{ "data-panel-row": string; title: string; onClick: () => void }>;
    expect(card.props.anchor).toBe("permissions");
    expect(row.props["data-panel-row"]).toBe("permissions");
    expect(row.props.title).toBe(t("botSettings.sections.permissions"));

    row.props.onClick();

    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "toggleSettings", open: true, section: "permissions" });
  });
});
