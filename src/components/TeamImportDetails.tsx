// The template preview body: what a team, package or backup brings and what stays behind. Shared by Templates and
// the organization shelf.
import { useId, useState } from "react";
import { BookOpen, CalendarClock, Check, ChevronDown, ChevronRight, Crown, MessageSquare, NotebookPen, Plug, Users } from "@/components/icons";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { durationLabel, scheduleLabel } from "@/lib/schedule-label";
import type { PendingTeamImport } from "@/lib/team-import";

export const TEAM_GLYPHS = [
  "bg-purple-500/15 text-purple-300",
  "bg-cyan-500/15 text-cyan-300",
  "bg-orange-500/15 text-orange-300",
  "bg-emerald-500/15 text-emerald-300",
] as const;

export function TeamImportDetails({ pending, importedNames, org = false }: {
  pending: PendingTeamImport;
  importedNames: string[];
  org?: boolean;
}) {
  const [inspectOpen, setInspectOpen] = useState(false);
  const inspectId = useId();
  const review = pending.serverPreview;
  const registry = review?.sourceKind === "registry" ? review : undefined;
  const botNames = new Map(registry?.contents.bots.map((bot, index) => [bot.key, importedNames[index] ?? bot.name]));
  const hasInspectable = Boolean(
    review && (
      review.contents.bots.some((b) => b.soul) ||
      review.contents.skills.length > 0 ||
      review.contents.playbooks.length > 0 ||
      (review.sourceKind === "registry" && review.contents.rooms.length > 0) ||
      review.contents.routines.length > 0
    ),
  );
  return (
    <>
      {review && (
        <div className="mb-4 rounded-xl border border-hairline px-4 py-3 text-[13px] text-ink-secondary">
          <div className="font-medium text-ink">{t("teamImport.provenance")}</div>
          <p className="mt-1 break-words">
            {review.provenance.sourceLabel}
            {review.provenance.sha256 ? ` · SHA-256 ${review.provenance.sha256.slice(0, 12)}` : ""}
            {review.provenance.github ? ` · ${review.provenance.github.path}` : ""}
          </p>
          {review.provenance.assurance === "unsigned-registry-verified" && <p className="mt-1">{t("teamImport.registryVerified")}</p>}
          {registry && <p className="mt-1 break-words">{[registry.provenance.registry?.repository, registry.provenance.registry?.release, registry.contents.author?.name, registry.contents.author?.github, registry.contents.license].filter(Boolean).join(" · ")}</p>}
          {registry && Boolean(registry.contents.requirements.length || registry.contents.requirementCapabilities?.length || registry.contents.requirementPlatforms?.length) && (
            <p className="mt-1 break-words">{t("teamImport.declaredRequirements")} · {[...registry.contents.requirements.map((item) => `${item.label}${item.optional ? ` (${t("teamImport.optional")})` : ""}${item.reason ? ` · ${item.reason}` : ""}`), ...(registry.contents.requirementCapabilities ?? []), ...(registry.contents.requirementPlatforms ?? [])].join(" · ")}</p>
          )}
          <p className="mt-1 text-[12px]">
            {t("teamImport.destination")}: {review.destination.mode}
            {review.destination.cwd ? ` (${review.destination.cwd})` : ""}
            {review.destination.room ? ` · ${review.destination.room}` : ""}
            {` · ${review.destination.visibility}`}
            {" · "}
            {t("teamImport.defaults")}: {review.scopeDefaults.trustAuthority}, {review.scopeDefaults.approvalDefault}
          </p>
          {review.requiredEffects.length > 0 && (
            <p className="mt-1 text-[12px]">{t("teamImport.effects")}: {review.requiredEffects.join(", ")}</p>
          )}
          {review.withheldEffects.length > 0 && (
            <p className="mt-1 text-[12px]">{t("teamImport.withheld")}: {review.withheldEffects.map((w) => `${w.item} (${w.reason})`).join(", ")}</p>
          )}
          {hasInspectable && (
            <div className="mt-2.5">
              <button
                type="button"
                aria-expanded={inspectOpen}
                aria-controls={inspectId}
                onClick={() => setInspectOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink hover:underline"
              >
                {inspectOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                {t("teamImport.inspect")}
              </button>
              <div id={inspectId} hidden={!inspectOpen} className="mt-2.5 space-y-3 border-t border-hairline/40 pt-2.5 text-[12px]">
                {review.contents.bots.filter((b) => b.soul).map((b) => (
                  <div key={`soul-${b.key}`}>
                    <div className="font-medium text-ink">{b.name} · {t("teamImport.prompts")}</div>
                    <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-raised/50 p-2">{b.soul}</pre>
                  </div>
                ))}
                {review.contents.skills.map((skill) => (
                  <div key={`skill-${skill.name}`}>
                    <div className="font-medium text-ink">{skill.name} · {t("teamImport.skillInstructions")} ({skill.source})</div>
                    <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-raised/50 p-2">{skill.instructions}</pre>
                  </div>
                ))}
                {review.contents.playbooks.map((pb) => (
                  <div key={`pb-${pb.key}`}>
                    <div className="font-medium text-ink">{pb.name}</div>
                    <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-raised/50 p-2">{pb.instructions}</pre>
                  </div>
                ))}
                {review.sourceKind === "registry" && review.contents.rooms.map((room) => (
                  <div key={`room-${room.key}`}>
                    <div className="font-medium text-ink">{room.name}</div>
                    <p className="mt-1 break-words">{[room.members.map((key) => botNames.get(key) ?? key).join(", "), botNames.get(room.responder) ?? room.responder, room.bulletin].filter(Boolean).join(" · ")}</p>
                  </div>
                ))}
                {review.contents.routines.map((routine) => (
                  <div key={`routine-${routine.key}`}>
                    <div className="font-medium text-ink">{routine.name} · {t("teamImport.routineInstructions")} ({routine.runOn} · {routine.schedule ? scheduleLabel(routine.schedule) : routine.scheduleSummary})</div>
                    {registry && <p className="mt-1 break-words">{[
                      botNames.get(routine.agent) ?? routine.agent,
                      registry.contents.rooms.find((room) => room.key === routine.room)?.name,
                      routine.durationMinutes != null ? `${t("teamImport.duration")} · ${durationLabel(routine.durationMinutes)}` : null,
                      routine.timeoutMinutes != null ? `${t("teamImport.timeout")} · ${durationLabel(routine.timeoutMinutes)}` : null,
                      routine.overlap ? t(routine.overlap === "skip" ? "routines.overlapSkip" : "routines.overlapQueue") : null,
                      routine.continuity ? t("routines.continuityLabel") : null,
                      routine.runOnStartup ? t("routines.trigger.startup") : null,
                    ].filter(Boolean).join(" · ")}</p>}
                    <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-raised/50 p-2">{routine.prompt}</pre>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {pending.description && (
        <p className="max-w-2xl text-[14px] leading-relaxed text-ink-secondary">{pending.description}</p>
      )}
      {pending.brief && (
        <div className="mt-4 rounded-xl border border-hairline px-4 py-3 text-[13px] text-ink-secondary">
          <div className="font-medium text-ink">{t("teamImport.brief")}</div>
          <p className="mt-1 line-clamp-4 whitespace-pre-wrap break-words">{pending.brief}</p>
        </div>
      )}
      {Boolean(pending.warnings?.length) && <div className="mt-4 rounded-xl border border-hairline px-4 py-3 text-[13px] text-ink-secondary">
        <div className="mb-2 font-medium text-ink">{t("templates.backupNotes")}</div>
        {pending.warnings?.map((warning, index) => <p key={index}>{warning}</p>)}
      </div>}
      {(pending.kind === "package" || pending.kind === "backup") && (
        <div className="mt-5 flex flex-wrap gap-2 text-[12px] text-ink-secondary">
          {pending.chiefOfStaff && <span className="flex items-center gap-1.5 rounded-full bg-raised px-3 py-1.5"><Crown size={13} />{t("templates.leads", { name: pending.chiefOfStaff })}</span>}
          {!pending.library && <span className="flex items-center gap-1.5 rounded-full bg-raised px-3 py-1.5"><MessageSquare size={13} />{t("templates.groupChats", { count: pending.rooms })}</span>}
          {!(pending.library && !pending.playbooks) && <span className="flex items-center gap-1.5 rounded-full bg-raised px-3 py-1.5"><BookOpen size={13} />{t("templates.playbooks", { count: pending.playbooks })}</span>}
          {!pending.library && <span className="flex items-center gap-1.5 rounded-full bg-raised px-3 py-1.5"><CalendarClock size={13} />{pending.version === 2 ? t("teamImport.routinesPaused", { count: pending.routines }) : t("templates.pausedRoutines", { count: pending.routines })}</span>}
          {pending.kind === "package" && pending.version !== 2 && <span className="flex items-center gap-1.5 rounded-full bg-raised px-3 py-1.5"><Plug size={13} />{t("templates.connections", { count: pending.apps.length })}</span>}
          {Boolean(pending.connections?.length) && <span className="flex items-center gap-1.5 rounded-full bg-raised px-3 py-1.5"><Plug size={13} />{t("teamImport.connections", { count: pending.connections?.length ?? 0 })}</span>}
          {Boolean(pending.notes) && <span className="flex items-center gap-1.5 rounded-full bg-raised px-3 py-1.5"><NotebookPen size={13} />{t("teamImport.notes", { count: pending.notes ?? 0 })}</span>}
          {Boolean(pending.presets?.length) && <span className="flex items-center gap-1.5 rounded-full bg-raised px-3 py-1.5"><Users size={13} />{t("teamImport.presets", { count: pending.presets?.length ?? 0 })}</span>}
        </div>
      )}
      {Boolean(pending.skills?.length) && (
        <div className="mt-4 rounded-xl border border-hairline px-4 py-3 text-[13px] text-ink-secondary">
          <div className="font-medium text-ink">{org ? t("orgLibrary.skillsOn") : pending.version === 2 ? t("teamImport.skillsOff") : t("templates.skillsDisabled")}</div>
          <p className="mt-1 break-words">{pending.skills?.join(", ")}</p>
          {!org && <p className="mt-1">{pending.version === 2 ? t("teamImport.skillsReview") : t("templates.skillsReview")}</p>}
        </div>
      )}
      {pending.library && Boolean(pending.presets?.length) && (
        <div className="mt-4 rounded-xl border border-hairline px-4 py-3 text-[13px] text-ink-secondary">
          <div className="font-medium text-ink">{t("teamImport.presetList")}</div>
          <p className="mt-1 break-words">{pending.presets?.join(", ")}</p>
        </div>
      )}
      {Boolean(pending.offeredSkills?.length) && (
        <div className="mt-4 rounded-xl border border-hairline px-4 py-3 text-[13px] text-ink-secondary">
          <div className="font-medium text-ink">{t("teamImport.offeredSkills")}</div>
          <p className="mt-1 break-words">{pending.offeredSkills?.join(", ")}</p>
        </div>
      )}
      {Boolean(pending.connections?.length) && (
        <div className="mt-4 rounded-xl border border-hairline px-4 py-3 text-[13px] text-ink-secondary">
          <div className="font-medium text-ink">{t("teamImport.connections", { count: pending.connections?.length ?? 0 })}</div>
          <ul className="mt-1">
            {pending.connections?.map((connection, index) => (
              <li key={`${connection.label}-${index}`} className="truncate">{connection.label} · {connection.url}</li>
            ))}
          </ul>
        </div>
      )}
      {pending.members.length > 0 && <div className="mt-6 text-[12px] font-medium text-ink-secondary">{t("templates.teamMembers")}</div>}
      <div className="mt-2 grid grid-cols-1 gap-x-10 md:grid-cols-2">
        {pending.members.map((member, index) => (
          <div key={`${member.name}-${index}`} className="flex min-h-[72px] items-center gap-3 border-b border-hairline/35 px-1 py-3">
            {pending.pictures?.[index]
              ? <img src={pending.pictures[index]!} alt="" className="size-9 shrink-0 rounded-lg object-cover" />
              : (
                <div className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg text-[13px] font-semibold", TEAM_GLYPHS[index % TEAM_GLYPHS.length])}>
                  {member.name.slice(0, 1).toUpperCase()}
                </div>
              )}
            <div className="min-w-0">
              <div className="truncate text-[14px] font-medium text-ink">{importedNames[index]}</div>
              {importedNames[index] !== member.name && <div className="text-[12px] text-ink-secondary">{t("templates.newCopyOf", { name: member.name })}</div>}
              <div className="mt-0.5 truncate text-[13px] text-ink-secondary">{member.title || t("templates.generalAssistant")}</div>
              {registry && <div className="mt-1 break-words text-[12px] text-ink-secondary">{[
                registry.contents.bots[index]?.description,
                ...Object.values(registry.contents.bots[index]?.appearance ?? {}),
                registry.contents.bots[index]?.skills.join(", "),
              ].filter(Boolean).join(" · ")}</div>}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-6 flex items-start gap-2.5 rounded-xl bg-raised/45 px-4 py-3 text-[13px] leading-relaxed text-ink-secondary">
        <Check size={15} className="mt-0.5 shrink-0 text-success" />
        <p>
          {pending.kind === "backup"
            ? t("templates.backupSafety", { archived: pending.archivedBots ? t("templates.archivedBots", { count: pending.archivedBots }) : "" })
            : org
            ? pending.members.length ? t("orgLibrary.teamSafety") : t("orgLibrary.librarySafety")
            : pending.library
            ? t("teamImport.librarySafety")
            : pending.version === 2
            ? t("teamImport.sharedTeamSafety")
            : pending.kind === "package"
            ? t("templates.packageSafety")
            : t("templates.legacySafety")}
        </p>
      </div>
    </>
  );
}
