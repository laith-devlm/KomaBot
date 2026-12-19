// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PANEL_MAX_WIDTH, useComputerPanelResize } from "./computer-panel-resize";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
let width = 0;

function Panel() {
  const { panelWidth, separatorRef, onSeparatorKeyDown, onResizeStart, onResizeMove, onResizeEnd } = useComputerPanelResize();
  width = panelWidth;
  return createElement("aside", null, createElement("div", {
    ref: separatorRef, role: "separator", tabIndex: 0, onKeyDown: onSeparatorKeyDown,
    onPointerDown: onResizeStart, onPointerMove: onResizeMove, onPointerUp: onResizeEnd,
  }));
}

const press = (key: string) => act(() => {
  host.querySelector("[role=separator]")!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
});

const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("the computer panel's resize edge", () => {
  it("widens toward the right with a pointer and the right arrow in RTL", () => {
    act(() => root.render(createElement(Panel)));
    const separator = host.querySelector<HTMLElement>("[role=separator]")!;
    separator.style.direction = "rtl";
    separator.setPointerCapture = vi.fn();
    separator.releasePointerCapture = vi.fn();
    const pointer = (type: string, clientX: number) => act(() => {
      separator.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX }));
    });
    pointer("pointerdown", 400);
    pointer("pointermove", 425);
    pointer("pointerup", 425);
    expect(width).toBe(425);
    expect(localStorage.getItem("komabot-computer-panel-width")).toBe("425");
    press("ArrowRight");
    expect(width).toBe(465);
    press("ArrowLeft");
    expect(width).toBe(425);
  });

  it("widens with the arrow keys, stops at the maximum, and remembers the width", () => {
    localStorage.setItem("komabot-computer-panel-width", String(PANEL_MAX_WIDTH - 40));
    act(() => root.render(createElement(Panel)));
    expect(width).toBe(PANEL_MAX_WIDTH - 40);
    press("ArrowLeft");
    press("ArrowLeft");
    expect(width).toBe(PANEL_MAX_WIDTH);
    press("ArrowRight");
    expect(width).toBe(PANEL_MAX_WIDTH - 40);
    expect(localStorage.getItem("komabot-computer-panel-width")).toBe(String(PANEL_MAX_WIDTH - 40));
  });

  it("ignores a stored width outside the bounds", () => {
    localStorage.setItem("komabot-computer-panel-width", "5000");
    act(() => root.render(createElement(Panel)));
    expect(width).toBe(400);
  });
});
