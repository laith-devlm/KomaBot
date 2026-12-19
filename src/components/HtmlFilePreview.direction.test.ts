// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("./AttachmentPreview", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./AttachmentPreview")>();
  return { ...actual, requestMessageFile: vi.fn(async () => new Response("<h1>Report</h1>")) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ""; });

it("keeps raw HTML source left to right and leaves the rendered frame to its own direction", async () => {
  const { HtmlFileButton } = await import("./HtmlFilePreview");
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(createElement(HtmlFileButton, { path: "/workspace/report.html", name: "report.html", message: { threadId: "t", messageId: "m" } }));
  });
  await act(async () => { host.querySelector("button")!.click(); });
  for (let i = 0; i < 10 && !document.querySelector("iframe"); i++) await act(async () => { await Promise.resolve(); });
  const frame = document.querySelector("iframe");
  expect(frame?.getAttribute("srcdoc")).toContain("<h1>Report</h1>");
  expect(frame?.hasAttribute("dir")).toBe(false);
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="View source"]')!.click(); });
  const source = document.querySelector("pre");
  expect(source?.dir).toBe("ltr");
  expect(source?.textContent).toBe("<h1>Report</h1>");
  expect(document.querySelector("iframe")).toBeNull();
});
