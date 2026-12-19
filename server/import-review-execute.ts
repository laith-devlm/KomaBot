import type { ModelSelection } from "./contracts.ts";
import type { ConfirmDeps, ImportExecutionOutcome, ImportWriteContext, PendingImportReceipt } from "./import-review.ts";
import { importPackageDocument, importTeamManifest, PackageImportError, type PackageImportDeps, type PackageImportResult } from "./package-import.ts";
import { importTeamBackup } from "./team-backup.ts";

export function executePreparedImport(
  receipt: PendingImportReceipt,
  selection: ModelSelection,
  deps: ConfirmDeps,
  context?: ImportWriteContext,
): ImportExecutionOutcome {
  const { store, routines, orgLibrary, broadcast, publicBot, publicGroupState, groupWithThread, packageImportDeps, createdBy } = deps;
  const payload = receipt.payload!;
  const registryPackage = receipt.sourceKind === "registry";
  if (registryPackage && (payload.kind !== "package" || !context?.readClaims)) {
    throw new Error("Registry installation requires a durable package import");
  }
  const references = (imported: { bots: Array<{ id: string }>; groups: Array<{ id: string }>; routines: Array<{ id: string }> }) => context ? {
    afterCommit: () => {
      if (registryPackage) store.notifyInstallSectionRegistered();
      else store.registerAvailableInstallSections();
      for (const { id } of imported.bots) {
        const bot = store.bot(id);
        if (bot?.importOwner?.installId === context.operationId && bot.importOwner.kind === "bot") broadcast({ kind: "bot", bot: publicBot(bot) });
      }
      for (const { id } of imported.groups) {
        const group = store.group(id);
        if (group?.importOwner?.installId === context.operationId && group.importOwner.kind === "group") broadcast({ kind: "group", group: groupWithThread(group) });
      }
    },
    references: [
      ...imported.bots.flatMap(({ id }) => store.bot(id)?.importOwner?.installId === context.operationId && store.bot(id)?.importOwner?.kind === "bot" ? [{ kind: "bot", id }] : []),
      ...imported.groups.flatMap(({ id }) => store.group(id)?.importOwner?.installId === context.operationId && store.group(id)?.importOwner?.kind === "group" ? [{ kind: "group", id }] : []),
      ...(routines?.importedRoutineIds(context.operationId, imported.routines.map(({ id }) => id)) ?? []).map((id) => ({ kind: "routine", id })),
    ],
  } : {};

  if (payload.kind === "org") {
    if (!orgLibrary) {
      return { status: 404, body: { error: "This package is not in your organization's library.", code: "not_listed" } };
    }
    const importDeps: PackageImportDeps = { ...packageImportDeps(selection), ...(createdBy ? { createdBy } : {}) };
    const outcome = orgLibrary.add(payload.packageId, importDeps, payload.expectedRelease);
    if (!outcome.ok) return { status: outcome.status, body: { error: outcome.error, code: outcome.code } };
    if (outcome.value.alreadyAdded) return { status: 200, body: outcome.value };
    const imported = outcome.value.result;
    return {
      status: 201,
      body: {
        alreadyAdded: false,
        installId: imported.installId,
        name: imported.name,
        section: imported.section,
        bots: imported.bots.map((bot) => publicBot(store.bot(bot.id) ?? bot)),
        groups: imported.groups.map((created) => ({ ...publicGroupState(store.group(created.id) ?? created), messages: [] })),
        routines: imported.routines,
        offeredSkills: imported.offeredSkills,
        connections: imported.connections,
        skipped: imported.skipped,
        brief: imported.brief,
        notes: imported.notes,
        presets: imported.presets ?? [],
      },
    };
  }

  const dest = receipt.effectiveDestination;
  const visibilityOption = dest.visibility !== "workspace-default" ? { visibility: dest.visibility } : {};

  if (payload.kind === "backup") {
    if (!routines) {
      return { status: 500, body: { error: "Routines are unavailable for backup import." } };
    }
    const importDeps = packageImportDeps(selection);
    if (importDeps.maxBots !== undefined && store.bots.length + payload.backup.bots.length > importDeps.maxBots) {
      return {
        status: 409,
        body: {
          error: `This adds ${payload.backup.bots.length} bots, and this workspace is limited to ${importDeps.maxBots} bots.`,
          code: "too_many_bots",
        },
      };
    }
    const imported = importTeamBackup(store, routines, payload.backup, selection, {
      ...visibilityOption,
      ...(createdBy ? { createdBy } : {}),
    });
    const bots = imported.bots.map((bot) => publicBot(bot));
    const groups = imported.groups.map((group) => groupWithThread(group));
    for (const bot of bots) broadcast({ kind: "bot", bot });
    for (const group of groups) broadcast({ kind: "group", group });
    return { status: 201, body: { ...imported, bots, groups } };
  }

  const importDeps: PackageImportDeps = { ...packageImportDeps(selection), ...(createdBy ? { createdBy } : {}), ...(context ? { writeContext: context, broadcast: undefined } : {}), ...(registryPackage ? { verifyRegistryEffects: true } : {}) };
  const options = {
    mode: dest.mode,
    cwd: dest.cwd,
    room: dest.room ?? undefined,
    ...visibilityOption,
    sha256: payload.rawSha256,
    ...(payload.github ? { github: payload.github } : {}),
  };

  let imported: PackageImportResult;
  try {
    const result = payload.kind === "package"
      ? importPackageDocument(payload.document, { ...options, trust: "file" }, importDeps)
      : importTeamManifest(payload.manifest, options, importDeps);
    if (result.alreadyAdded) return { status: 200, body: result };
    imported = result;
  } catch (error) {
    if (error instanceof PackageImportError) {
      return { status: error.status, body: { error: error.message, code: error.code } };
    }
    throw error;
  }

  return {
    status: 201,
    ...references(imported),
    body: {
      name: imported.name,
      section: imported.section,
      bots: imported.bots.map((bot) => publicBot(store.bot(bot.id) ?? bot)),
      group: imported.group ? publicGroupState(imported.group) : undefined,
      groups: imported.groups.map((created) => ({ ...publicGroupState(created), messages: [] })),
      routines: imported.routines,
      offeredSkills: imported.offeredSkills,
      connections: imported.connections,
      skipped: imported.skipped,
      brief: imported.brief,
      notes: imported.notes,
      presets: imported.presets ?? [],
    },
  };
}
