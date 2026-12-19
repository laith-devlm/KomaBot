import { Check, GraduationCap, ListChecks, Paperclip, Plus, Search, Target } from "@/components/icons";
import { approvalModeFor } from "../../shared/approval-mode";
import { approvalModeOptions, approvalModeOptionsFor, approvalModeSelectionRequiresLocalDesktop, shownApprovalMode, simpleApprovalName } from "@/lib/approval-mode-options";
import { useAdvancedMode } from "@/lib/interface-mode";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { usePlaceMenuItem } from "./PlaceChip";
import { SidebarPopoverMenu, type SidebarMenuItem } from "./SidebarPopoverMenu";
import type { ApprovalChoice } from "./thread-approval";
import { SIMPLE_CONTROL } from "./composer-simple";

const check = <Check size={15} className="shrink-0 text-accent" aria-hidden="true" />;

function approvalMenu(choice: ApprovalChoice, simple: boolean) {
  const trusted = choice.trustedModesAvailable ?? true;
  const mode = shownApprovalMode(choice.driverKind, approvalModeFor({ approvalMode: choice.approvalMode, autoApprove: choice.autoApprove }));
  const all = approvalModeOptions();
  const shown = approvalModeOptionsFor(choice.driverKind).find((option) => option.mode === mode)
    ?? all.find((option) => option.mode === mode)
    ?? all[0];
  const name = (option: typeof shown) => simple ? simpleApprovalName(option.mode, choice.driverKind) : option.label;
  const current = simple ? { ...shown, label: name(shown), chip: name(shown) } : shown;
  const localOnly = approvalModeSelectionRequiresLocalDesktop(mode, trusted);
  const hostNotice = !trusted && (choice.trustedModesNotice || choice.driverKind === "codex" || localOnly)
    ? choice.trustedModesNotice ?? t("approvalMode.customLocalOnlyDot") : undefined;
  return {
    current,
    note: [choice.busy ? t("approvalMode.whileWorking") : undefined, hostNotice].filter(Boolean).join(" · ") || undefined,
    items: [
      ...approvalModeOptionsFor(choice.driverKind, trusted).map((option): SidebarMenuItem => {
        const Icon = option.Icon;
        return {
          key: `approval:${option.mode}`,
          label: name(option),
          note: option.description,
          icon: <Icon size={16} />,
          active: option.mode === mode,
          checked: option.mode === mode,
          trailing: option.mode === mode ? check : undefined,
          disabled: localOnly,
          onSelect: () => choice.onSelect(option.mode),
        };
      }),
      ...(choice.onManageCommandAllowlist ? [{
        key: "approval:allowlist",
        separatorBefore: true,
        label: t("commandAllowlist.title"),
        icon: <ListChecks size={16} />,
        onSelect: choice.onManageCommandAllowlist,
      } satisfies SidebarMenuItem] : []),
    ],
  };
}

export function ApprovalChip({ choice, quiet = false }: { choice: ApprovalChoice; quiet?: boolean }) {
  const { current, note, items } = approvalMenu(choice, !useAdvancedMode());
  const CurrentIcon = current.Icon;
  return (
    <SidebarPopoverMenu
      items={items}
      ariaLabel={t("approvalMode.triggerAria", { mode: current.label, provider: choice.providerName })}
      triggerClassName="flex shrink-0 rounded-full"
      triggerTitle={note ? `${current.label} · ${note}` : current.label}
      renderTrigger={({ open }) => (
        <span
          data-approval-chip={current.mode}
          className={cn(
            "flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[13px] transition-colors",
            open ? "bg-ink/[0.11] text-ink" : quiet ? "text-ink-secondary hover:bg-ink/[0.06] hover:text-ink" : "bg-ink/[0.06] text-ink-secondary hover:bg-ink/[0.11] hover:text-ink",
          )}
        >
          <CurrentIcon size={14} aria-hidden="true" />
          {current.chip}
        </span>
      )}
    />
  );
}

type Place = Parameters<typeof usePlaceMenuItem>[0];
interface PlusActions {
  onAttach: () => void;
  onOpenChange?: (open: boolean) => void;
  skills?: { options: readonly { id: string; label: string; description: string }[]; onInsert: (label?: string) => void };
  teach?: () => void;
  goal?: { on: boolean; onToggle: () => void; solo?: boolean };
  approval?: { name: string; choice: ApprovalChoice; changed: boolean };
}

export function ComposerPlusMenu({ place, ...actions }: PlusActions & { place?: Place }) {
  return place ? <PlusWithPlace {...actions} place={place} /> : <PlusMenu {...actions} />;
}

function PlusWithPlace({ place, ...actions }: PlusActions & { place: Place }) {
  return <PlusMenu {...actions} placeItem={usePlaceMenuItem(place)} />;
}

function PlusMenu({ onAttach, onOpenChange, goal, skills, teach, approval, placeItem }: PlusActions & { placeItem?: SidebarMenuItem }) {
  const simple = !useAdvancedMode();
  const permission = approval ? approvalMenu(approval.choice, simple) : null;
  const goalLabel = goal && t(goal.solo ? "composer.goal.soloAria" : "composer.goal.aria");
  const items: SidebarMenuItem[] = [{ key: "attach", label: t("composer.attachFiles"), icon: <Paperclip size={16} />, onSelect: onAttach }];
  if (skills) items.push({ key: "skills", label: t("botSettings.simple.skills"), icon: <GraduationCap size={16} />, onSelect: () => {},
    submenu: [
      { key: "skills:search", label: t("botSettings.search"), icon: <Search size={16} />, onSelect: () => skills.onInsert() },
      ...skills.options.map((skill) => ({ key: `skills:${skill.id}`, label: skill.label, note: skill.description, onSelect: () => skills.onInsert(skill.label) })),
    ],
  });
  if (teach) items.push({ key: "teach", label: t("composer.teachTask"), icon: <GraduationCap size={16} />, onSelect: teach });
  if (goal && goalLabel) items.push({ key: "goal", label: goalLabel, icon: <Target size={16} />, active: goal.on, trailing: goal.on ? check : undefined, onSelect: goal.onToggle });
  if (placeItem) items.push(placeItem);
  if (approval && permission) {
    const Icon = permission.current.Icon;
    items.push({ key: "approval", separatorBefore: true, label: t("botSettings.simple.beforeActs", { name: approval.name }),
      subtitle: permission.current.label, note: permission.note, icon: <Icon size={16} />, submenu: permission.items, onSelect: () => {} });
  }
  const label = [t("common.add"), goal?.on && goalLabel,
    approval && permission && t("approvalMode.triggerAria", { mode: permission.current.label, provider: approval.choice.providerName })].filter(Boolean).join(" · ");
  return <SidebarPopoverMenu items={items} onOpenChange={onOpenChange} placement="above" ariaLabel={t("common.add")} triggerLabel={label} triggerTitle={label} triggerClassName="flex shrink-0 rounded-full"
    renderTrigger={({ open }) => (
      <span data-composer-plus data-composer-goal={goal?.on || undefined} data-composer-permission={approval?.changed ? permission?.current.mode : undefined}
        className={cn("relative flex items-center justify-center transition-colors", SIMPLE_CONTROL, open && "bg-ink/[0.09] text-ink")}>
        <Plus size={16} aria-hidden="true" />
        {(goal?.on || approval?.changed) && <span aria-hidden="true" className={cn("absolute end-0 top-0 size-2 rounded-full ring-2 ring-composer", approval?.changed ? "bg-warning" : "bg-accent")} />}
      </span>
    )} />;
}
