// Reading an engine CLI's `--version` probe and comparing dotted versions.

/** Hermes writes its whole `--version` banner to stderr with an empty stdout. */
export function versionFromProbe(stdout: string | undefined, stderr: string | undefined): string | null {
  const out = (stdout ?? "").trim();
  if (out) return out;
  const err = (stderr ?? "").trim().split(/\r\n|\n|\r/, 1)[0]?.trim() ?? "";
  return err || null;
}

/** A CLI path that runs another program answers --version as that program: an install command pasted as the path
 * (`curl https://cursor.com/install -fsS | bash`) runs curl, whose `--version` wins over its other arguments. The
 * registry drops such a path once the engine's own CLI is installed, so the person never has to. */
export function notThisCli(cli: string, name: string): string {
  return `\`${cli}\` is not ${name}'s CLI: it answered --version as another program.`;
}

export function mapCliVersionProbe(
  cli: string,
  displayName: string,
  cliVersion: RegExp | undefined,
  err: (Error & { code?: number | string | null; killed?: boolean }) | null,
  stdout: string,
  stderr = "",
): { version?: string; reason?: string; other?: true } {
  if (err) {
    const failure = err as NodeJS.ErrnoException & { killed?: boolean };
    const reason = failure.code === "ENOENT"
      ? `\`${cli}\` isn't installed, or isn't on this app's PATH. Install it for the user running KomaBot or use Set CLI, then check again.`
      : failure.code === "EACCES" || failure.code === "EPERM"
        ? `\`${cli}\` isn't executable. Check its file permissions, then check again.`
        : failure.killed && failure.code == null
          ? `\`${cli}\` version check timed out after 8 seconds. Check it in a terminal on the server, then try again.`
          : `\`${cli}\` version check failed. Run it with --version on the server to diagnose the installation, then check again.`;
    // Do not echo arbitrary CLI output or its environment into Settings.
    return { reason };
  }
  const version = versionFromProbe(stdout, stderr);
  return !version ? { reason: `\`${cli}\` returned no version. Check the configured executable with --version, then try again.` } : cliVersion && !cliVersion.test(version) ? { reason: notThisCli(cli, displayName), other: true } : { version };
}

export type VersionTriple = readonly [number, number, number];

export function parseVersionTriple(value: string): VersionTriple | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(value);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function versionAtLeast(installed: VersionTriple, floor: VersionTriple): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (installed[i] !== floor[i]) return installed[i] > floor[i];
  }
  return true;
}
