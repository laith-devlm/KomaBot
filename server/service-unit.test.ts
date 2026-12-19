import { describe, expect, it } from "vitest";

import {
  checkSentinelInstall, launchdPlist, sentinelCommand, sentinelLaunchdPlist, sentinelServicePlan, sentinelSystemdService, sentinelSystemdTimer,
  sentinelUnitCommand, serviceCommand, servicePlan, shippedSentinelCli, systemdUnit, unstableInstallWarning, type ServiceSpec,
} from "./service-unit.ts";

const spec: ServiceSpec = {
  node: "/usr/bin/node",
  script: "/usr/lib/node_modules/komabot/cli.js",
  serveArgs: ["--port", "8799", "--data-dir", "/home/komabot/.komabot", "--domain", "komabot.example.com", "--no-pair"],
  dataDir: "/home/komabot/.komabot",
  user: "koma",
  home: "/home/komabot",
  bindsLowPorts: true,
  label: "agentada",
};

describe("service units", () => {
  it("runs the same serve command, with strip-types only for a checkout", () => {
    expect(serviceCommand(spec)).toEqual(["/usr/bin/node", "/usr/lib/node_modules/komabot/cli.js", "serve", ...spec.serveArgs]);
    expect(serviceCommand({ ...spec, script: "/srv/KomaBot/server/komabot.ts" })[1]).toBe("--experimental-strip-types");
  });

  it("renders a systemd unit that restarts, runs as the user, and grants low ports only for --domain", () => {
    const unit = systemdUnit(spec);
    expect(unit).toContain("Description=KomaBot (agentada)");
    expect(unit).toContain("User=koma");
    expect(unit).toContain("Environment=KOMABOT_DATA_DIR=/home/komabot/.komabot");
    expect(unit).toContain("ExecStart=/usr/bin/node /usr/lib/node_modules/komabot/cli.js serve --port 8799 --data-dir /home/komabot/.komabot --domain komabot.example.com --no-pair");
    expect(unit).toContain("Restart=always");
    expect(unit).toContain("AmbientCapabilities=CAP_NET_BIND_SERVICE");
    expect(unit).toContain("WantedBy=multi-user.target");
    const local = systemdUnit({ ...spec, bindsLowPorts: false, serveArgs: ["--port", "8799", "--data-dir", "/home/komabot/.komabot"] });
    expect(local).not.toContain("CAP_NET_BIND_SERVICE");
    expect(systemdUnit({ ...spec, dataDir: "/home/komabot/My Data", serveArgs: ["--data-dir", "/home/komabot/My Data"] })).toContain('ExecStart=/usr/bin/node /usr/lib/node_modules/komabot/cli.js serve --data-dir "/home/komabot/My Data"');
  });

  it("renders a launchd agent that keeps the server alive and logs under the data dir", () => {
    const plist = launchdPlist({ ...spec, home: "/Users/koma", dataDir: "/Users/koma/.komabot" });
    expect(plist).toContain("<string>com.komabot.serve</string>");
    expect(plist).toContain("<string>/usr/bin/node</string>");
    expect(plist).toContain("<string>serve</string>");
    expect(plist).toContain("<string>komabot.example.com</string>");
    expect(plist).toContain("<key>KeepAlive</key>");
    expect(plist).toContain("/Users/koma/.komabot/logs/service.log");
    expect(launchdPlist({ ...spec, serveArgs: ["--label", "a & b <c>"] })).toContain("<string>a &amp; b &lt;c&gt;</string>");
  });

  it("refuses to point a service at an npx cache, and knows where each platform's file goes", () => {
    expect(unstableInstallWarning("/home/komabot/.npm/_npx/abc123/node_modules/komabot/cli.js")).toMatch(/npm install -g komabot/);
    expect(unstableInstallWarning("/usr/lib/node_modules/komabot/cli.js")).toBeNull();
    const linux = servicePlan("linux", "/home/komabot/.komabot");
    expect(linux?.installed).toBe("/etc/systemd/system/komabot.service");
    expect(linux?.activate.join("\n")).toContain("systemctl enable --now komabot");
    const mac = servicePlan("darwin", "/Users/koma/.komabot", "/Users/koma");
    expect(mac?.installed).toBe("/Users/koma/Library/LaunchAgents/com.komabot.serve.plist");
    expect(mac?.activate.join("\n")).toContain("launchctl bootstrap gui/$(id -u)");
    expect(servicePlan("win32", "C:\\x")).toBeNull();
  });

  it("renders Sentinel as a launchd agent on an interval, under its own label, logging outside the data dir", () => {
    const out = "/Users/koma/Library/Application Support/komabot-sentinel";
    const sentinel = { node: "/usr/bin/node", script: "/usr/lib/node_modules/komabot/cli.js", dataDir: "/Users/koma/.komabot", home: "/Users/koma", out };
    expect(sentinelCommand(sentinel)).toEqual(["/usr/bin/node", "/usr/lib/node_modules/komabot/cli.js", "sentinel", "--once", "--data-dir", "/Users/koma/.komabot", "--out", out]);
    expect(sentinelCommand({ ...sentinel, script: "/srv/KomaBot/server/komabot.ts" })[1]).toBe("--experimental-strip-types");
    const plist = sentinelLaunchdPlist(sentinel);
    expect(plist).toContain("<string>com.komabot.sentinel</string>");
    expect(plist).toContain("<key>StartInterval</key>\n\t<integer>120</integer>");
    expect(plist).toContain("<string>sentinel</string>");
    expect(plist).not.toContain("KeepAlive");
    expect(plist).toContain(`<string>${out}/sentinel.log</string>`);
    expect(plist).not.toContain(".komabot/logs");
    const mac = sentinelServicePlan("darwin", out, "/Users/koma");
    expect(mac?.files).toEqual([{ name: "com.komabot.sentinel.plist", installed: "/Users/koma/Library/LaunchAgents/com.komabot.sentinel.plist" }]);
    // a path with a space is one argument in the printed commands
    expect(mac?.activate[0]).toBe("mkdir -p /Users/koma/Library/LaunchAgents && cp '/Users/koma/Library/Application Support/komabot-sentinel/com.komabot.sentinel.plist' /Users/koma/Library/LaunchAgents/com.komabot.sentinel.plist");
    expect(mac?.deactivate[0]).toBe("launchctl bootout gui/$(id -u)/com.komabot.sentinel");
  });

  it("renders Sentinel as a systemd user timer, with no root", () => {
    const sentinel = { node: "/usr/bin/node", script: "/usr/lib/node_modules/komabot/cli.js", dataDir: "/home/komabot/My Data", home: "/home/komabot", out: "/home/komabot/.local/state/komabot-sentinel" };
    const unit = sentinelSystemdService(sentinel);
    expect(unit).toContain("Type=oneshot");
    expect(unit).toContain('ExecStart=/usr/bin/node /usr/lib/node_modules/komabot/cli.js sentinel --once --data-dir "/home/komabot/My Data" --out /home/komabot/.local/state/komabot-sentinel');
    expect(unit).not.toContain("User=");
    expect(sentinelSystemdTimer()).toContain("OnUnitActiveSec=120s");
    expect(sentinelSystemdTimer()).toContain("WantedBy=timers.target");
    const linux = sentinelServicePlan("linux", sentinel.out, "/home/komabot");
    expect(linux?.files.map((file) => file.installed)).toEqual(["/home/komabot/.config/systemd/user/komabot-sentinel.service", "/home/komabot/.config/systemd/user/komabot-sentinel.timer"]);
    expect(linux?.activate[0]).toContain("cp /home/komabot/.local/state/komabot-sentinel/komabot-sentinel.service");
    expect(linux?.activate.join("\n")).toContain("systemctl --user enable --now komabot-sentinel.timer");
    expect(linux?.activate.join("\n")).not.toContain("sudo");
    expect(sentinelServicePlan("win32", "C:\\x")).toBeNull();
  });

  it("finds the CLI the installed desktop app ships, and runs it as Node", () => {
    const app = "/Applications/KomaBot.app/Contents";
    const present = new Set([`${app}/MacOS/KomaBot`, `${app}/Resources/server/komabot.js`]);
    expect(shippedSentinelCli("darwin", "/Users/koma", (path) => present.has(path))).toEqual({ node: `${app}/MacOS/KomaBot`, script: `${app}/Resources/server/komabot.js` });
    const user = "/Users/koma/Applications/KomaBot.app/Contents";
    expect(shippedSentinelCli("darwin", "/Users/koma", (path) => path.startsWith(user))?.script).toBe(`${user}/Resources/server/komabot.js`);
    expect(shippedSentinelCli("linux", "/home/komabot", (path) => path.startsWith("/opt/KomaBot/"))).toEqual({ node: "/opt/KomaBot/komabot", script: "/opt/KomaBot/resources/server/komabot.js" });
    // an app with its script missing, or one released before Sentinel, is no CLI for it
    expect(shippedSentinelCli("darwin", "/Users/koma", (path) => path.endsWith("MacOS/KomaBot"))).toBeNull();
    expect(shippedSentinelCli("darwin", "/Users/koma", (path) => present.has(path), () => false)).toBeNull();
    expect(shippedSentinelCli("win32", "C:\\Users\\koma", () => true)).toBeNull();

    const spec = { node: `${app}/MacOS/KomaBot`, script: `${app}/Resources/server/komabot.js`, dataDir: "/Users/koma/.komabot", home: "/Users/koma", out: "/tmp/s", electronRunAsNode: true };
    expect(sentinelLaunchdPlist(spec)).toContain("<key>ELECTRON_RUN_AS_NODE</key>\n\t\t<string>1</string>");
    expect(sentinelSystemdService(spec)).toContain("Environment=ELECTRON_RUN_AS_NODE=1");
    expect(sentinelLaunchdPlist({ ...spec, electronRunAsNode: false })).not.toContain("ELECTRON_RUN_AS_NODE");
  });

  it("keeps every path one quoted value in the systemd unit, and refuses one no unit can hold", () => {
    const spec = { node: "/usr/bin/node", script: "/srv/komabot/cli.js", dataDir: "/home/komabot/100% $HOME\\", home: "/home/my koma", out: "/home/my koma/.local/state/komabot-sentinel" };
    const unit = sentinelSystemdService(spec);
    expect(unit).toContain('Environment="HOME=/home/my koma"');
    // % is no specifier, $ no variable, and the trailing backslash no continuation
    expect(unit).toContain('"/home/komabot/100%% $$HOME\\\\"');
    expect(sentinelUnitCommand(unit)).toEqual({ node: "/usr/bin/node", script: "/srv/komabot/cli.js" });
    expect(sentinelUnitCommand(sentinelSystemdService({ ...spec, script: "/srv/100% $x/cli.js" }))?.script).toBe("/srv/100% $x/cli.js");
    for (const bad of ["/home/komabot\n[Service]\nExecStartPre=/bin/true", "/home/komabot\r", "/home/\0koma"]) {
      expect(() => sentinelSystemdService({ ...spec, home: bad })).toThrow(/line break or NUL/);
      expect(() => sentinelLaunchdPlist({ ...spec, dataDir: bad })).toThrow(/line break or NUL/);
    }
  });

  it("reads back what an installed unit runs, and calls it stale when either path is gone", () => {
    const spec = { node: "/opt/node & co/bin/node", script: "/srv/komabot/cli.js", dataDir: "/home/komabot/My Data", home: "/home/komabot", out: "/home/komabot/.local/state/komabot-sentinel" };
    expect(sentinelUnitCommand(sentinelLaunchdPlist(spec))).toEqual({ node: "/opt/node & co/bin/node", script: "/srv/komabot/cli.js" });
    expect(sentinelUnitCommand(sentinelSystemdService(spec))).toEqual({ node: "/opt/node & co/bin/node", script: "/srv/komabot/cli.js" });
    expect(sentinelUnitCommand("[Service]\nType=oneshot\n")).toBeNull();

    const unit = "/home/komabot/.config/systemd/user/komabot-sentinel.service";
    const timer = "/home/komabot/.config/systemd/user/komabot-sentinel.timer";
    const files = new Map([[unit, sentinelSystemdService(spec)]]);
    const fs = (present: string[]) => ({ exists: (path: string) => files.has(path) || present.includes(path), read: (path: string) => files.get(path)! });
    expect(checkSentinelInstall("linux", "/home/komabot", fs([spec.node, spec.script, timer]))).toMatchObject({ status: "ok", unit });
    expect(checkSentinelInstall("linux", "/home/komabot", fs([spec.node, timer]))).toMatchObject({ status: "stale", missing: ["/srv/komabot/cli.js"] });
    // the service without its timer never runs
    expect(checkSentinelInstall("linux", "/home/komabot", fs([spec.node, spec.script]))).toMatchObject({ status: "stale", missing: [timer] });
    expect(checkSentinelInstall("darwin", "/Users/koma", fs([]))).toEqual({ status: "not_installed", unit: "/Users/koma/Library/LaunchAgents/com.komabot.sentinel.plist" });
    files.set(unit, "garbage");
    expect(checkSentinelInstall("linux", "/home/komabot", fs([]))).toEqual({ status: "unreadable", unit });
    expect(checkSentinelInstall("win32", "C:\\Users\\koma", fs([]))).toEqual({ status: "unsupported" });
  });
});
