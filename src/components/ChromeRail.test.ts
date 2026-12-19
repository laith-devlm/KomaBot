// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ""; });

it("the window's own rail wears the skin of the page beside it, never keeping it as its own choice", async () => {
  let skinOf: (skin: string) => void = () => {};
  const places = { places: [{ id: "local", name: "This computer", color: null, kind: "computer", opens: true, active: true }, { id: "vps", name: "Office", color: null, kind: "server", opens: true }],
    add: { cloud: false, link: true, address: false } };
  const applySkin = vi.fn(async () => true);
  Object.assign(window, { komabot: { applySkin, workspaces: { places: vi.fn(async () => places), open: vi.fn(), add: vi.fn(), onChanged: () => () => {} },
    rail: { expand: vi.fn(async () => {}), onSkin: (callback: (skin: string) => void) => { skinOf = callback; return () => {}; } } } });
  const { ChromeRail } = await import("./ChromeRail");
  const { refreshPlaces } = await import("@/lib/places");
  const host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  await act(async () => { await refreshPlaces(); root!.render(createElement(ChromeRail)); });
  await act(async () => { await Promise.resolve(); });
  expect(host.querySelectorAll("[data-rail-place]")).toHaveLength(2);
  act(() => skinOf("midnight"));
  expect(document.documentElement.dataset.skin).toBe("midnight");
  act(() => skinOf("<b>"));
  expect(document.documentElement.dataset.skin).toBe("midnight");
  expect(applySkin, "the page's choice, never sent back to main as this one's").not.toHaveBeenCalled();
});

it("keeps the rail document on the edge main placed it, so Arabic beside a legacy page still opens inward", async () => {
  let edgeOf: (edge: "left" | "right") => void = () => {};
  Object.assign(window, { komabot: { applySkin: vi.fn(async () => true), workspaces: { places: vi.fn(async () => ({ places: [], add: {} })), open: vi.fn(), add: vi.fn(), onChanged: () => () => {} },
    rail: { expand: vi.fn(async () => {}), onSkin: () => () => {}, onEdge: (callback: (edge: "left" | "right") => void) => { edgeOf = callback; callback("left"); return () => {}; } } } });
  const { ChromeRail } = await import("./ChromeRail");
  const host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  document.documentElement.dir = "rtl";
  await act(async () => { root!.render(createElement(ChromeRail)); });
  expect(document.documentElement.dir).toBe("ltr");
  await act(async () => { edgeOf("right"); });
  expect(document.documentElement.dir).toBe("rtl");
  document.documentElement.dir = "ltr";
  await act(async () => { await Promise.resolve(); });
  expect(document.documentElement.dir).toBe("rtl");
  await act(async () => { edgeOf("left"); });
  document.documentElement.dir = "rtl";
  await act(async () => { await Promise.resolve(); });
  expect(document.documentElement.dir).toBe("ltr");
});
