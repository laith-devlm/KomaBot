import { describe, expect, it } from "vitest";

import { defaultSentinelOut, isInside } from "./paths.ts";

describe("sentinel paths", () => {
  it("keeps Sentinel's files in the platform's state folder, outside the data dir", () => {
    expect(defaultSentinelOut("/Users/koma/.komabot", "darwin", "/Users/koma", {})).toBe("/Users/koma/Library/Application Support/komabot-sentinel");
    expect(defaultSentinelOut("/home/komabot/.komabot", "linux", "/home/komabot", {})).toBe("/home/komabot/.local/state/komabot-sentinel");
    expect(defaultSentinelOut("/home/komabot/.komabot", "linux", "/home/komabot", { XDG_STATE_HOME: "/var/state/koma" })).toBe("/var/state/koma/komabot-sentinel");
    // a relative XDG_STATE_HOME is invalid by the spec and ignored
    expect(defaultSentinelOut("/home/komabot/.komabot", "linux", "/home/komabot", { XDG_STATE_HOME: "state" })).toBe("/home/komabot/.local/state/komabot-sentinel");
    expect(defaultSentinelOut("C:\\Users\\koma\\\.komabot", "win32", "C:\\Users\\koma", { LOCALAPPDATA: "D:\\Local" })).toBe("D:\\Local\\komabot-sentinel");
  });

  it("gives any other data dir its own subfolder, the same one every time", () => {
    const other = defaultSentinelOut("/srv/komabot-data", "linux", "/home/komabot", {});
    expect(other).toMatch(/^\/home\/komabot\/\.local\/state\/komabot-sentinel\/data-[0-9a-f]{12}$/);
    expect(defaultSentinelOut("/srv/komabot-data", "linux", "/home/komabot", {})).toBe(other);
    expect(defaultSentinelOut("/srv/komabot-data-2", "linux", "/home/komabot", {})).not.toBe(other);
  });

  it("knows when a folder is inside another", () => {
    expect(isInside("/d/komabot/sentinel", "/d/komabot", "linux")).toBe(true);
    expect(isInside("/d/komabot", "/d/komabot", "linux")).toBe(true);
    expect(isInside("/d/komabot-sentinel", "/d/komabot", "linux")).toBe(false);
    expect(isInside("/d", "/d/komabot", "linux")).toBe(false);
    expect(isInside("C:\\d\\kmb\\x", "C:\\d\\kmb", "win32")).toBe(true);
  });
});
