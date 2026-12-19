import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { Bot } from "@/state/store";
import { PeerCompactRow, PeerExchangeView, PeerLabel, PeerOpenedActions } from "./PeerExchange";

const peer = { botId: "L", name: "Liaison", delivery: "coordinate_bots" as const, body: "Long request" };

describe("PeerLabel", () => {
  it("names the other bot and how it reached this one", () => {
    const html = renderToStaticMarkup(createElement(PeerLabel, {
      peer, bots: [{ id: "L", name: "Liaison", color: "violet" } as unknown as Bot],
    }));
    expect(html).toContain('data-testid="peer-label"');
    expect(html).toContain("Liaison");
    expect(html).toContain("sent a request");
    expect(html).toContain('data-bot-color="violet"');
  });
});

describe("PeerCompactRow", () => {
  it("is one clickable line with the folded request", () => {
    const html = renderToStaticMarkup(createElement(PeerCompactRow, { preview: "Please check the build and tell me", onOpen: () => {} }));
    expect(html).toContain('data-testid="peer-compact"');
    expect(html).toContain("<button");
    expect(html).toContain("truncate");
    expect(html).toContain("Please check the build and tell me");
    expect(html).toContain('title="Show full message"');
  });

  it("follows the words on the folded line, including Arabic with numbers and punctuation", () => {
    const arabic = "اطلب 3 نسخ، من فضلك.";
    const mixed = "اطلب 3 copies, من فضلك.";
    const placed = (preview: string) => renderToStaticMarkup(createElement("div", { dir: "ltr" },
      createElement(PeerCompactRow, { preview, onOpen: () => {} })));
    for (const preview of ["Please check the build and tell me", arabic, mixed]) {
      const html = placed(preview);
      expect(html.startsWith('<div dir="ltr">')).toBe(true);
      expect(html).toMatch(new RegExp(`<span dir="auto"[^>]*>${preview.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</span>`));
    }
  });
});

describe("PeerOpenedActions", () => {
  it("folds the request again or opens the exchange", () => {
    const html = renderToStaticMarkup(createElement(PeerOpenedActions, { peer, bots: [], botId: "me", botName: "Helper", onFold: () => {} }));
    expect(html).toContain(">Show less<");
    expect(html).toContain('data-testid="peer-view-exchange"');
    expect(html).toContain("View exchange");
  });
});

describe("PeerExchangeView", () => {
  it("lists both bots' lines in order, named, beside the chat", () => {
    const html = renderToStaticMarkup(createElement(PeerExchangeView, {
      lines: [
        { id: "p1", from: "peer", text: "First request", at: 1 },
        { id: "b1", from: "bot", text: "Done with the first", at: 2 },
      ],
      peerName: "Liaison",
      botName: "Helper",
      onClose: () => {},
    }));
    expect(html).toContain('role="dialog"');
    expect(html).toContain('tabindex="-1"');
    expect(html).not.toContain("autofocus");
    expect(html).toContain("Liaison and Helper");
    expect(html).toContain('aria-label="Close"');
    expect(html.indexOf("First request")).toBeLessThan(html.indexOf("Done with the first"));
    expect(html).toContain('data-from="peer"');
    expect(html).toContain('data-from="bot"');
  });
});
