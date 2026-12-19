import { createECDH } from "node:crypto";
import { describe, expect, it } from "vitest";
import { phonePairingLink } from "../../shared/pairing-link";
import {
  companionPairingAddressText,
  companionPairingRoute,
  companionPairingRoutePin,
  companionPairingRoutePinAvailable,
} from "./companion-pairing";

describe("companionPairingRoute", () => {
  const token = `komabot_pair_${"a".repeat(43)}`;

  it("uses the relay-only address with an admitted encrypted route and no direct address", () => {
    const descriptor = { v: 1 as const, k: "A".repeat(87), h: "A".repeat(22), r: ["relay1.komabot.com"] };
    const source = { port: 8810, routes: { relay: { on: true } },
      e2e: { enabled: true, relay: "connected" as const, descriptor } };
    const pin = companionPairingRoutePin(source, "local")!;
    expect(pin.route).toMatchObject({ address: "relay-only.invalid", port: 443, relay: descriptor });
    const link = new URL(phonePairingLink({ ...pin.route, token, e2e: pin.route.relay })!);
    expect(link.searchParams.get("address")).toBe("relay-only.invalid:443");
    expect(link.searchParams.has("endpoints")).toBe(false);
    expect(link.searchParams.has("code")).toBe(false);
    expect(JSON.parse(Buffer.from(link.searchParams.get("e2e")!, "base64url").toString("utf8"))).toEqual(descriptor);
    expect(companionPairingRoutePinAvailable({ ...source, routes: { relay: { on: false } } }, pin)).toBe(false);
    expect(companionPairingRoutePin({ ...source, e2e: { ...source.e2e, relay: "connecting" } }, "local")).toBeNull();
    const invalid = { ...source.e2e, descriptor: { ...descriptor, r: ["relay.example.test"] } };
    expect(companionPairingRoutePin({ ...source, e2e: invalid }, "local")).toBeNull();
    expect(companionPairingRoute({ ...source, lan: "192.168.1.42" }, "local")?.address).toBe("192.168.1.42");
  });

  const decodedEndpoints = (link: string) => {
    const encoded = new URL(link).searchParams.get("endpoints");
    if (!encoded) return null;
    const padded = encoded.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(encoded.length / 4) * 4, "=");
    return JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
  };

  it("makes the automatic QR hosted-only even when Tailscale and LAN are advertised", () => {
    const endpoints = [
      { url: "https://device.komabot.com", kind: "hosted" as const, priority: 0 },
      { url: "http://mac.tail1234.ts.net:8810", kind: "tailnet" as const, priority: 100 },
      { url: "http://192.168.1.42:8810", kind: "lan" as const, priority: 200 },
    ];
    const route = companionPairingRoute({
      port: 8810,
      tailnetName: "mac.tail1234.ts.net",
      lan: "192.168.1.42",
      hosts: ["mac.tail1234.ts.net", "192.168.1.42"],
      endpoints,
    }, "automatic");

    expect(route).toEqual({
      address: "device.komabot.com",
      port: 443,
      hosts: ["device.komabot.com"],
      endpoints: [endpoints[0]],
    });
    const link = phonePairingLink({ ...route!, code: "004209", token });
    const url = new URL(link!);
    expect(url.searchParams.get("address")).toBe("device.komabot.com:443");
    expect(url.searchParams.get("hosts")).toBe("device.komabot.com");
    expect(url.searchParams.get("hosts")).not.toContain("192.168.1.42");
    expect(url.searchParams.get("hosts")).not.toContain("tail1234.ts.net");
    expect(decodedEndpoints(link!)).toEqual([endpoints[0]]);
    expect(companionPairingRoutePin({
      port: 8810,
      tailnetName: "mac.tail1234.ts.net",
      lan: "192.168.1.42",
      hosts: ["mac.tail1234.ts.net", "192.168.1.42"],
      endpoints,
    }, "automatic")?.protectedEndpoint?.kind).toBe("hosted");
  });

  it("refuses automatic pairing when hosted HTTPS is not ready", () => {
    const source = {
      port: 8810,
      tailnetName: "mac.tail1234.ts.net",
      lan: "192.168.1.42",
      hosts: ["mac.tail1234.ts.net", "192.168.1.42", "komabot-aa.local"],
      endpoints: [
        { url: "http://mac.tail1234.ts.net:8810", kind: "tailnet" as const, priority: 0 },
        { url: "http://192.168.1.42:8810", kind: "lan" as const, priority: 100 },
      ],
    };

    expect(companionPairingRoute(source, "automatic")).toBeNull();
    expect(companionPairingRoutePin(source, "automatic")).toBeNull();
  });

  it("pins the protected automatic transport instead of downgrading the live QR to LAN", () => {
    const opened = {
      port: 8810,
      lan: "192.168.1.42",
      hosts: ["192.168.1.42"],
      endpoints: [
        { url: "https://device.komabot.com", kind: "hosted" as const, priority: 0 },
        { url: "http://192.168.1.42:8810", kind: "lan" as const, priority: 200 },
      ],
    };
    const pin = companionPairingRoutePin(opened, "automatic");
    expect(pin?.protectedEndpoint).toEqual({
      url: "https://device.komabot.com",
      kind: "hosted",
      priority: 0,
    });
    expect(pin?.route).toMatchObject({
      address: "device.komabot.com",
      port: 443,
      hosts: ["device.komabot.com"],
    });

    const withdrawn = {
      ...opened,
      endpoints: [{ url: "http://192.168.1.42:8810", kind: "lan" as const, priority: 200 }],
    };
    expect(companionPairingRoute(withdrawn, "automatic")).toBeNull();
    expect(companionPairingRoutePinAvailable(withdrawn, pin!)).toBe(false);
    expect(pin?.route.endpoints?.map((endpoint) => endpoint.kind)).toEqual(["hosted"]);
  });

  it("does not substitute a different protected transport for the pinned one", () => {
    const opened = {
      port: 8810,
      tailnetName: "mac.tail1234.ts.net",
      endpoints: [
        { url: "https://device.komabot.com", kind: "hosted" as const, priority: 0 },
        { url: "http://mac.tail1234.ts.net:8810", kind: "tailnet" as const, priority: 100 },
      ],
    };
    const pin = companionPairingRoutePin(opened, "automatic");
    expect(pin?.protectedEndpoint?.kind).toBe("hosted");
    expect(companionPairingRoutePinAvailable({
      endpoints: [opened.endpoints[1]],
    }, pin!)).toBe(false);
  });

  it("selects hosted HTTPS regardless of an unprotected endpoint's priority", () => {
    expect(companionPairingRoutePin({
      port: 8810,
      lan: "192.168.1.42",
      endpoints: [
        { url: "http://192.168.1.42:8810", kind: "lan", priority: 0 },
        { url: "https://device.komabot.com", kind: "hosted", priority: 100 },
      ],
    }, "automatic")?.route).toEqual({
      address: "device.komabot.com",
      port: 443,
      hosts: ["device.komabot.com"],
      endpoints: [
        { url: "https://device.komabot.com", kind: "hosted", priority: 100 },
      ],
    });
  });

  it("makes the explicitly selected LAN route first without losing protected upgrades", () => {
    const route = companionPairingRoute({
      port: 8810,
      tailnetName: "mac.tail1234.ts.net",
      lan: "192.168.1.42",
      hosts: ["mac.tail1234.ts.net", "192.168.1.42", "komabot-aa.local"],
      endpoints: [
        { url: "https://device.komabot.com", kind: "hosted", priority: 0 },
        { url: "http://mac.tail1234.ts.net:8810", kind: "tailnet", priority: 100 },
        { url: "http://192.168.1.42:8810", kind: "lan", priority: 200 },
        { url: "http://komabot-aa.local:8810", kind: "bonjour", priority: 300 },
      ],
    }, "local");

    expect(route?.address).toBe("192.168.1.42");
    expect(route?.port).toBe(8810);
    expect(route?.hosts).toEqual([
      "192.168.1.42",
      "komabot-aa.local",
    ]);
    const link = phonePairingLink({ ...route!, code: "004209", token });
    expect(new URL(link!).searchParams.get("address")).toBe("192.168.1.42:8810");
    expect(decodedEndpoints(link!)).toEqual([
      { url: "http://192.168.1.42:8810", kind: "lan", priority: 0 },
      { url: "https://device.komabot.com", kind: "hosted", priority: 100 },
      { url: "http://komabot-aa.local:8810", kind: "bonjour", priority: 200 },
    ]);
  });

  it("keeps an explicitly selected Tailscale route off cleartext LAN fallbacks", () => {
    const route = companionPairingRoute({
      port: 8810,
      tailnetName: "mac.tail1234.ts.net",
      lan: "192.168.1.42",
      hosts: ["mac.tail1234.ts.net", "192.168.1.42", "komabot-aa.local"],
      endpoints: [
        { url: "https://device.komabot.com", kind: "hosted", priority: 0 },
        { url: "http://mac.tail1234.ts.net:8810", kind: "tailnet", priority: 100 },
        { url: "http://192.168.1.42:8810", kind: "lan", priority: 200 },
        { url: "http://komabot-aa.local:8810", kind: "bonjour", priority: 300 },
      ],
    }, "tailscale");

    expect(route).toMatchObject({
      address: "mac.tail1234.ts.net",
      port: 8810,
      hosts: ["mac.tail1234.ts.net"],
    });
    const link = phonePairingLink({ ...route!, code: "004209", token });
    expect(decodedEndpoints(link!)).toEqual([
      { url: "http://mac.tail1234.ts.net:8810", kind: "tailnet", priority: 0 },
      { url: "https://device.komabot.com", kind: "hosted", priority: 100 },
    ]);
    expect(new URL(link!).searchParams.get("hosts")).toBe("mac.tail1234.ts.net");
  });

  it("refuses a Tailscale label that is not a MagicDNS ts.net name", () => {
    expect(companionPairingRoute({
      port: 8810,
      tailnetName: "attacker.example",
      endpoints: [
        { url: "http://attacker.example:8810", kind: "tailnet", priority: 0 },
      ],
    }, "tailscale")).toBeNull();
  });

  it("uses the enabled Tailscale route name when the sidecar reports no tailnet endpoint or legacy name", () => {
    const source = {
      port: 8810,
      routes: { tailscale: { on: true, name: "mac.tail1234.ts.net" } },
      lan: "192.168.1.42",
      endpoints: [
        { url: "http://192.168.1.42:8810", kind: "lan" as const, priority: 200 },
      ],
    };
    const route = companionPairingRoute(source, "tailscale");
    expect(route?.address).toBe("mac.tail1234.ts.net");
    expect(route?.port).toBe(8810);
    expect(route?.hosts).toEqual(["mac.tail1234.ts.net"]);
    const pin = companionPairingRoutePin(source, "tailscale");
    expect(pin?.protectedEndpoint).toEqual({
      url: "http://mac.tail1234.ts.net:8810",
      kind: "tailnet",
      priority: 0,
    });
    expect(companionPairingRoutePinAvailable(source, pin!)).toBe(true);
  });

  it("prefers the saved Tailscale route name over a stale advertised endpoint", () => {
    const source = {
      port: 8810,
      tailnetName: "old.tail1234.ts.net",
      routes: { tailscale: { on: true, name: "new.tail1234.ts.net" } },
      endpoints: [
        { url: "http://old.tail1234.ts.net:8810", kind: "tailnet" as const, priority: 100 },
      ],
    };
    const route = companionPairingRoute(source, "tailscale");
    expect(route?.address).toBe("new.tail1234.ts.net");
    const pin = companionPairingRoutePin(source, "tailscale");
    expect(pin?.protectedEndpoint).toEqual({
      url: "http://new.tail1234.ts.net:8810",
      kind: "tailnet",
      priority: 0,
    });
    expect(companionPairingRoutePinAvailable(source, pin!)).toBe(true);
  });

  it("falls back to an advertised Tailscale endpoint when the saved name is not a MagicDNS name", () => {
    const source = {
      port: 8810,
      routes: { tailscale: { on: true, name: "attacker.example" } },
      endpoints: [
        { url: "http://mac.tail1234.ts.net:8810", kind: "tailnet" as const, priority: 100 },
      ],
    };
    expect(companionPairingRoute(source, "tailscale")?.address).toBe("mac.tail1234.ts.net");
  });

  it("ignores a Tailscale route name that is switched off", () => {
    expect(companionPairingRoute({
      port: 8810,
      routes: { tailscale: { on: false, name: "mac.tail1234.ts.net" } },
      endpoints: [],
    }, "tailscale")).toBeNull();
  });

  it("refuses an advertised Tailscale endpoint when the switch is off", () => {
    expect(companionPairingRoute({
      port: 8810,
      routes: { tailscale: { on: false, name: "mac.tail1234.ts.net" } },
      endpoints: [
        { url: "http://mac.tail1234.ts.net:8810", kind: "tailnet" as const, priority: 100 },
      ],
    }, "tailscale")).toBeNull();
  });

  it("refuses a legacy Tailscale name when the switch is off", () => {
    expect(companionPairingRoute({
      port: 8810,
      tailnetName: "mac.tail1234.ts.net",
      routes: { tailscale: { on: false, name: "mac.tail1234.ts.net" } },
      endpoints: [],
    }, "tailscale")).toBeNull();
  });

  it("ignores a non-MagicDNS name from the enabled Tailscale route", () => {
    expect(companionPairingRoute({
      port: 8810,
      routes: { tailscale: { on: true, name: "attacker.example" } },
      endpoints: [],
    }, "tailscale")).toBeNull();
  });

  it("does not keep a Tailscale pin when the enabled route name changes", () => {
    const source = {
      port: 8810,
      routes: { tailscale: { on: true, name: "mac.tail1234.ts.net" } },
      endpoints: [],
    };
    const pin = companionPairingRoutePin(source, "tailscale");
    expect(pin).not.toBeNull();
    expect(companionPairingRoutePinAvailable({
      ...source,
      routes: { tailscale: { on: true, name: "other.tail9999.ts.net" } },
    }, pin!)).toBe(false);
    expect(companionPairingRoutePinAvailable({
      ...source,
      routes: { tailscale: { on: false, name: "mac.tail1234.ts.net" } },
    }, pin!)).toBe(false);
    const staleEndpoint = {
      url: "http://mac.tail1234.ts.net:8810",
      kind: "tailnet" as const,
      priority: 100,
    };
    expect(companionPairingRoutePinAvailable({
      ...source,
      routes: { tailscale: { on: true, name: "other.tail9999.ts.net" } },
      endpoints: [staleEndpoint],
    }, pin!)).toBe(false);
    expect(companionPairingRoutePinAvailable({
      ...source,
      routes: { tailscale: { on: false, name: "mac.tail1234.ts.net" } },
      endpoints: [staleEndpoint],
    }, pin!)).toBe(false);
  });

  it("does not keep an advertised Tailscale pin when its endpoint is withdrawn", () => {
    const source = {
      port: 8810,
      routes: { tailscale: { on: true, name: "mac.tail1234.ts.net" } },
      endpoints: [
        { url: "http://mac.tail1234.ts.net:8810", kind: "tailnet" as const, priority: 100 },
      ],
    };
    const pin = companionPairingRoutePin(source, "tailscale");
    expect(pin?.protectedEndpointAdvertised).toBe(true);
    expect(companionPairingRoutePinAvailable(source, pin!)).toBe(true);
    expect(companionPairingRoutePinAvailable({ ...source, endpoints: [] }, pin!)).toBe(false);
  });

  it("keeps a Tailscale pin built from a legacy tailnetName when routes and endpoints are absent", () => {
    const source = { port: 8810, tailnetName: "mac.tail1234.ts.net" };
    const pin = companionPairingRoutePin(source, "tailscale");
    expect(pin).not.toBeNull();
    expect(pin?.protectedEndpointAdvertised).toBe(false);
    expect(companionPairingRoutePinAvailable(source, pin!)).toBe(true);
    expect(companionPairingRoutePinAvailable({ ...source, tailnetName: "other.tail9999.ts.net" }, pin!)).toBe(false);
  });

  it("refuses explicit local pairing when no LAN or Bonjour route exists", () => {
    expect(companionPairingRoute({
      port: 8810,
      tailnetName: "mac.tail1234.ts.net",
      hosts: ["mac.tail1234.ts.net"],
      endpoints: [
        { url: "https://device.komabot.com", kind: "hosted", priority: 0 },
        { url: "http://mac.tail1234.ts.net:8810", kind: "tailnet", priority: 100 },
      ],
    }, "local")).toBeNull();
  });

  it("uses an advertised Bonjour route when no LAN address is available", () => {
    const route = companionPairingRoute({
      port: 8810,
      hosts: ["mac.tail1234.ts.net", "komabot-aa.local"],
      discovery: { advertising: true, name: "komabot-aa.local" },
      endpoints: [
        { url: "https://device.komabot.com", kind: "hosted", priority: 0 },
        { url: "http://komabot-aa.local:8810", kind: "bonjour", priority: 300 },
      ],
    }, "local");

    expect(route?.address).toBe("komabot-aa.local");
    expect(route?.hosts?.[0]).toBe("komabot-aa.local");
    expect(route?.endpoints?.map((endpoint) => endpoint.kind)).toEqual(["bonjour", "hosted"]);
  });

  it("does not treat an inactive synthetic Bonjour name as a reachable local route", () => {
    expect(companionPairingRoute({
      port: 8810,
      hosts: ["mac.tail1234.ts.net", "komabot-aa.local"],
      discovery: { advertising: false, name: "komabot-aa.local" },
      endpoints: [
        { url: "https://device.komabot.com", kind: "hosted", priority: 0 },
        { url: "http://komabot-aa.local:8810", kind: "bonjour", priority: 300 },
      ],
    }, "local")).toBeNull();
  });
});

describe("pairing relay hosts", () => {
  const token = `komabot_pair_${"a".repeat(43)}`;

  const decodedEndpoints = (link: string) => {
    const encoded = new URL(link).searchParams.get("endpoints");
    if (!encoded) return null;
    const padded = encoded.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(encoded.length / 4) * 4, "=");
    return JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
  };

  const decodedE2E = (link: string) => {
    const encoded = new URL(link).searchParams.get("e2e");
    if (!encoded) return null;
    const padded = encoded.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(encoded.length / 4) * 4, "=");
    return JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as { v: number; k: string; r?: string[] };
  };

  it("returns relay1 and relay2 and a normalized endpoint, and drops a host outside that name", () => {
    const k = createECDH("prime256v1").generateKeys().toString("base64url");
    const link = phonePairingLink({
      address: "https://Device.Example.test/",
      token,
      endpoints: [{ url: "https://Device.Example.test/", kind: "hosted", priority: 0 }],
      e2e: { v: 1, k, h: "lz81isB3BuNV6rHgYgG3Wg", r: ["relay1.komabot.com", "relay2.komabot.com"] },
    })!;
    expect(decodedE2E(link)?.r).toEqual(["relay1.komabot.com", "relay2.komabot.com"]);
    expect(decodedEndpoints(link)).toEqual([{ url: "https://device.example.test", kind: "hosted", priority: 0 }]);
    for (const node of ["relay0.komabot.com", "relay01.komabot.com", "relay100.komabot.com", "relay.example.com", "relay1.komabot.com.example.test"]) {
      const dropped = phonePairingLink({
        address: "192.168.1.5",
        port: 8810,
        token,
        e2e: { v: 1, k, h: "lz81isB3BuNV6rHgYgG3Wg", r: [node] },
      })!;
      expect(decodedE2E(dropped), node).toEqual({ v: 1, k });
    }
  });
});

describe("companionPairingAddressText", () => {
  it("writes a hosted route with its scheme, so a phone does not send the code as HTTP to port 443", () => {
    const hosted = { url: "https://device.komabot.com", kind: "hosted" as const, priority: 0 };
    const route = companionPairingRoute({ port: 8810, endpoints: [hosted] }, "automatic");

    expect(companionPairingAddressText(route!)).toBe("https://device.komabot.com");
  });

  it("keeps a hosted route's non-default port", () => {
    expect(companionPairingAddressText({
      address: "box.example.com",
      port: 8443,
      endpoints: [{ url: "https://box.example.com:8443", kind: "hosted", priority: 0 }],
    })).toBe("https://box.example.com:8443");
  });

  it("leaves direct routes as host:port", () => {
    const route = companionPairingRoute({
      port: 8810,
      tailnetName: "mac.tail1234.ts.net",
      endpoints: [{ url: "http://mac.tail1234.ts.net:8810", kind: "tailnet", priority: 100 }],
    }, "tailscale");

    expect(companionPairingAddressText(route!)).toBe("mac.tail1234.ts.net:8810");
    expect(companionPairingAddressText({ address: "192.168.1.42", port: 8810 })).toBe("192.168.1.42:8810");
  });
});

