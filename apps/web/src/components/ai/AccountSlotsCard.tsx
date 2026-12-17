import type {
  AccountPolicyInput,
  AccountRunOrigin,
  AiCockpit,
  MachineAccount,
  MachineAccountRole,
} from "@dougbot/client";
import { keys, useAiAccounts, useApi, useSetAccountPolicy } from "@dougbot/client";
import { breakableEmail, standInLevels, standInLevelText, stuckAtLimit } from "@dougbot/client/lib/ai-accounts";
import {
  canAssignAccount,
  ceilingReservedPercent,
  escalationLadderSteps,
  partitionAccountSlots,
  type SlottedAccount,
} from "@dougbot/client/lib/ai-cockpit";
import { errorText } from "@dougbot/client/lib/errors";
import { namesText } from "@dougbot/client/lib/format";
import {
  ANTIGRAVITY_MODELS,
  DEVIN_CLI_MODELS,
  GROK_BUILD_MODELS,
  KIRO_CLI_MODELS,
  planModelValue,
  planName,
  planOf,
  type StandInEffort,
  standInEfforts,
} from "@dougbot/client/lib/plans";
import { Button, Card, CardHeader, Checkbox, Field, PlanMeter, ProviderLogo, Select } from "@dougbot/ui";
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { Fragment, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useConnectAi, useMayConnectAi } from "@/components/ConnectAi";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { accountName, accountOwner, brandOf, planMeterText } from "@/lib/plan-usage";
import { useToast } from "@/lib/toast";
import { usePlanHold } from "./plan-hold";
import "./account-slots.css";

type SlottedMachineAccount = MachineAccount & { machineId: string; computer: string };

const CEILING_PRESETS = [50, 70, 80, 90, 100] as const;
const ALL_ORIGINS: readonly AccountRunOrigin[] = ["chat", "routine", "handoff"];
const AUTO_VALUE = "__auto__";

export type BrainModelChoiceList = Partial<Record<string, readonly { value: string; label: string }[]>>;

const slotAccountName = (t: TFunction, a: SlottedMachineAccount) => accountName(t, { ...a, machineName: a.computer });

function reserveModelOptions(
  t: TFunction,
  account: SlottedMachineAccount,
  byKind?: BrainModelChoiceList,
): { value: string; label: string }[] {
  const fromBrain = byKind?.[account.kind];
  let list: { value: string; label: string }[] = [];
  if (fromBrain && fromBrain.length > 0) {
    list = fromBrain.map((m) => ({ value: m.value, label: m.label }));
  } else {
    const plan = account.provider ? planOf(account.provider) : undefined;
    if (plan) {
      list = plan.claudeCode.models.map((m) => ({ value: planModelValue(m), label: m.label }));
    } else if (account.kind === "antigravity") {
      list = ANTIGRAVITY_MODELS.map((m) => ({ value: m.id, label: m.label }));
    } else if (account.kind === "grok") {
      list = GROK_BUILD_MODELS.map((m) => ({ value: m.id, label: m.label }));
    } else if (account.kind === "devin") {
      list = DEVIN_CLI_MODELS.map((m) => ({ value: m.id, label: m.label }));
    } else if (account.kind === "kiro") {
      list = KIRO_CLI_MODELS.map((m) => ({ value: m.id, label: m.label }));
    } else if (account.kind === "claude_code") {
      list = [
        { value: "opus", label: "Opus" },
        { value: "sonnet", label: "Sonnet" },
        { value: "haiku", label: "Haiku" },
      ];
    } else if (account.kind === "codex") {
      list = [
        { value: "gpt-6-sol", label: "GPT-6 Sol" },
        { value: "gpt-6-luna", label: "GPT-6 Luna" },
      ];
    }
  }
  const current = account.standInModel;
  if (current && !list.some((m) => m.value === current)) {
    list = [{ value: current, label: current }, ...list];
  }
  return [{ value: AUTO_VALUE, label: t("aiCockpit.modelAutoDefault") }, ...list];
}

function slotBadgeText(t: TFunction, slot: SlottedAccount<SlottedMachineAccount>): string {
  if (slot.queueSlot === 1) return t("aiCockpit.primaryBadge");
  if (typeof slot.queueSlot === "number" && slot.reserveIndex !== null) {
    return t("aiCockpit.reserveBadge", { n: slot.reserveIndex });
  }
  if (slot.role === "isolated") return t("aiCockpit.isolatedBadge");
  if (slot.role === "paused") return t("aiCockpit.pausedBadge");
  return t("aiCockpit.roleQueue");
}

function originLabel(t: TFunction, origin: AccountRunOrigin): string {
  if (origin === "chat") return t("aiCockpit.originChat");
  if (origin === "routine") return t("aiCockpit.originRoutines");
  return t("aiCockpit.originHandoffs");
}

/**
 * Surgical account slots card (`docs/adr/doug-0171-surgical-plan-control.md`): renders numbered queue slots
 * (`Conta #1 · Titular`, `Reserva #1..#N`), isolated/paused accounts, inline guardrail inspector, and live escalation
 * ladder. Used in both the dedicated `/org/$orgId/ai` cockpit and Settings › Uso.
 */
export function AccountSlotsCard({
  data,
  modelOptionsByKind,
  computerId = "all",
  onComputerChange,
}: {
  data?: Pick<AiCockpit, "accounts" | "computers">;
  modelOptionsByKind?: BrainModelChoiceList;
  computerId?: string;
  onComputerChange: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const headingId = useId();
  const connectAi = useConnectAi();
  const mayConnect = useMayConnectAi();
  const hold = usePlanHold();
  const accountsQuery = useAiAccounts(org.id, !data);
  const policyMutation = useSetAccountPolicy(org.id);

  const [openId, setOpenId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  const resolved = data ?? accountsQuery.data;
  if (!data && accountsQuery.isPending) return <LoadingList count={3} avatar={false} />;
  if (!data && accountsQuery.error) {
    return <ErrorState onRetry={() => void accountsQuery.refetch()} />;
  }

  const allAccounts = resolved?.accounts ?? [];
  const computers = resolved?.computers ?? [];
  const computer = computers.find((item) => item.machineId === computerId);
  const missing = computerId !== "all" && !computer;
  const visible =
    computerId === "all" ? allAccounts : allAccounts.filter((account) => account.machineId === computerId);
  const partition = partitionAccountSlots(visible);
  const allQueuePartition = partitionAccountSlots(allAccounts);
  const myQueueSlots = allQueuePartition.queue.filter((s) => s.account.mine && s.account.movable !== false);
  const myQueueIds = myQueueSlots.map((s) => s.account.id);
  const ladder = escalationLadderSteps(partition.queue);
  const firstActiveIdx = ladder.findIndex((s) => s.state === "active");
  const busy = reordering || policyMutation.isPending;

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: keys.aiCockpit(org.id) });
    void qc.invalidateQueries({ queryKey: keys.aiAccounts(org.id) });
  };

  const handleMove = async (accountId: string, delta: -1 | 1) => {
    const idx = myQueueIds.indexOf(accountId);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= myQueueIds.length) return;
    const nextIds = [...myQueueIds];
    const [moved] = nextIds.splice(idx, 1);
    if (!moved) return;
    nextIds.splice(target, 0, moved);
    setReordering(true);
    try {
      await api.machines.setStandInOrder(org.id, nextIds);
      invalidateAll();
    } catch (err) {
      toast.show(errorText(t, err));
    } finally {
      setReordering(false);
    }
  };

  // An account of the viewer's read as at its limit: asked again without signing in again (`recheckAiAccount`).
  const handleRecheck = async (account: SlottedMachineAccount) => {
    setReordering(true);
    try {
      await api.machines.recheckAccount(org.id, account.id);
      invalidateAll();
      toast.show(t("aiAccounts.page.rechecked", { label: slotAccountName(t, account) }));
    } catch (err) {
      toast.show(errorText(t, err));
    } finally {
      setReordering(false);
    }
  };

  const handleEffortChange = async (accountId: string, nextEffort: StandInEffort | null) => {
    setReordering(true);
    try {
      await api.machines.setStandInOrder(org.id, myQueueIds, { [accountId]: nextEffort });
      invalidateAll();
    } catch (err) {
      toast.show(errorText(t, err));
    } finally {
      setReordering(false);
    }
  };

  const applyPolicy = async (accountId: string, input: AccountPolicyInput) => {
    try {
      await policyMutation.mutateAsync({ accountId, input });
      invalidateAll();
      toast.show(t("aiCockpit.policySaved"));
    } catch (err) {
      toast.show(errorText(t, err));
    }
  };

  const renderSlotRow = (slot: SlottedAccount<SlottedMachineAccount>) => {
    const account = slot.account;
    const label = slotAccountName(t, account);
    const owner = accountOwner(t, account);
    const emailOrOwner = account.email ? breakableEmail(account.email) : owner;
    const isExpanded = openId === account.id;
    const myIdx = myQueueIds.indexOf(account.id);
    const canReorder = account.mine && account.movable !== false && slot.role === "queue" && myIdx >= 0;
    const inlineLevels = canReorder ? standInLevels(account) : [];
    const currentOrigins: AccountRunOrigin[] =
      account.policy?.allowedOrigins && account.policy.allowedOrigins.length > 0
        ? account.policy.allowedOrigins
        : [...ALL_ORIGINS];
    const originRestricted = currentOrigins.length < ALL_ORIGINS.length;
    const currentCeiling = account.policy?.maxWindowPercent ?? null;
    const efforts = standInEfforts(account.kind);
    const modelOpts = reserveModelOptions(t, account, modelOptionsByKind);
    const subParts = [
      brandOf(account),
      emailOrOwner,
      computers.length > 1 ? account.computer : null,
      account.usedBy.length
        ? t("aiCockpit.assignment.usedBy", { names: namesText(t, account.usedBy) })
        : t("aiCockpit.assignment.unassigned"),
    ].filter(Boolean);

    return (
      <li key={account.id} className="slots-item" data-account-id={account.id}>
        <div className="slots-head">
          <ProviderLogo id={account.provider ?? account.kind} size="sm" off={account.status !== "active"} />
          <span className="slots-name">{label}</span>
          {account.plan && <span className="slots-chip">{planName(account.plan)}</span>}
          <span
            className={`slots-badge${slot.queueSlot === 1 ? " slots-badge--primary" : slot.role === "isolated" ? " slots-badge--isolated" : slot.role === "paused" ? " slots-badge--paused" : ""}`}
          >
            {slotBadgeText(t, slot)}
          </span>
        </div>

        {subParts.length > 0 && <div className="slots-sub">{subParts.join(" · ")}</div>}

        {(currentCeiling !== null || originRestricted || account.standInModel) && (
          <div className="slots-tags">
            {currentCeiling !== null && (
              <span className="slots-tag">{t("aiCockpit.ceilingMarker", { pct: currentCeiling })}</span>
            )}
            {originRestricted &&
              currentOrigins.map((origin) => (
                <span key={origin} className="slots-tag">
                  {originLabel(t, origin)}
                </span>
              ))}
            {account.standInModel && <span className="slots-tag">{account.standInModel}</span>}
          </div>
        )}

        {account.usage && (account.usage.windows.length > 0 || account.usage.limited) && (
          <div className="slots-meter">
            <PlanMeter usage={account.usage} text={planMeterText(t, i18n.language)} compact />
          </div>
        )}

        <div className="slots-acts">
          {connectAi && !hold && canAssignAccount(account) && (
            <Button
              size="sm"
              disabled={busy}
              aria-label={t("aiCockpit.assignment.assignLabel", { label })}
              onClick={() => connectAi.open({ addAccount: { machineId: account.machineId, assign: account } })}
            >
              {t("aiCockpit.assignment.assign")}
            </Button>
          )}
          {inlineLevels.length > 0 && (
            <Select
              size="sm"
              aria-label={t("usageViews.standIn.level", { label })}
              value={account.standInEffort ?? "auto"}
              disabled={busy}
              options={[
                { value: "auto", label: standInLevelText(t, null) },
                ...inlineLevels.map((level) => ({
                  value: level,
                  label: standInLevelText(t, level),
                })),
              ]}
              onValueChange={(value) =>
                void handleEffortChange(account.id, value === "auto" ? null : (value as StandInEffort))
              }
            />
          )}
          {canReorder && (
            <>
              <Button
                size="sm"
                variant="ghost"
                icon="arrowUp"
                aria-label={t("usageViews.standIn.up", { label })}
                disabled={busy || myIdx <= 0}
                onClick={() => void handleMove(account.id, -1)}
              />
              <Button
                size="sm"
                variant="ghost"
                icon="arrowDown"
                aria-label={t("usageViews.standIn.down", { label })}
                disabled={busy || myIdx >= myQueueIds.length - 1}
                onClick={() => void handleMove(account.id, 1)}
              />
            </>
          )}
          {account.mine && stuckAtLimit(account) && (
            <Button size="sm" disabled={busy} onClick={() => void handleRecheck(account)}>
              {t("aiAccounts.page.recheck")}
            </Button>
          )}
          {account.mine && (
            <Button
              size="sm"
              variant={isExpanded ? "primary" : "default"}
              aria-expanded={isExpanded}
              onClick={() => setOpenId((cur) => (cur === account.id ? null : account.id))}
            >
              {t("aiCockpit.rulesButton")}
            </Button>
          )}
        </div>

        {isExpanded && account.mine && (
          <div className="slots-inspector" data-testid={`slot-inspector-${account.id}`}>
            <div className="slots-inspector__block">
              <Field label={t("aiCockpit.roleLabel")}>
                <Select<MachineAccountRole>
                  size="sm"
                  value={slot.role}
                  disabled={busy}
                  onValueChange={(nextRole) => {
                    if (nextRole !== slot.role) {
                      void applyPolicy(account.id, {
                        accountRole: nextRole,
                        policy: account.policy ?? null,
                      });
                    }
                  }}
                  options={[
                    { value: "queue", label: t("aiCockpit.roleQueue") },
                    { value: "isolated", label: t("aiCockpit.roleIsolated") },
                    { value: "paused", label: t("aiCockpit.rolePaused") },
                  ]}
                />
              </Field>
              {slot.queueSlot !== 1 && account.movable && (
                <div>
                  <Button size="sm" disabled={busy} onClick={() => void applyPolicy(account.id, { makePrimary: true })}>
                    {t("aiCockpit.makePrimary")}
                  </Button>
                </div>
              )}
            </div>

            <div className="slots-inspector__block">
              <span className="slots-inspector__label">{t("aiCockpit.ceilingLabel")}</span>
              <div className="slots-inspector__presets">
                {CEILING_PRESETS.map((pct) => {
                  const selected = pct === 100 ? currentCeiling === null : currentCeiling === pct;
                  return (
                    <Button
                      key={pct}
                      size="sm"
                      variant={selected ? "primary" : "default"}
                      aria-pressed={selected}
                      disabled={busy}
                      onClick={() =>
                        void applyPolicy(account.id, {
                          policy: {
                            ...(account.policy ?? {}),
                            maxWindowPercent: pct === 100 ? null : pct,
                          },
                        })
                      }
                    >
                      {pct}%
                    </Button>
                  );
                })}
              </div>
              <p className="slots-inspector__hint">
                {currentCeiling === null || currentCeiling >= 100
                  ? t("aiCockpit.ceilingNone")
                  : t("aiCockpit.ceilingReserved", {
                      pct: currentCeiling,
                      reserved: ceilingReservedPercent(currentCeiling),
                    })}
              </p>
            </div>

            <div className="slots-inspector__block">
              <span className="slots-inspector__label">{t("aiCockpit.originsLabel")}</span>
              <div className="slots-inspector__checks">
                {ALL_ORIGINS.map((origin) => {
                  const checked = currentOrigins.includes(origin);
                  const id = `origin-${account.id}-${origin}`;
                  return (
                    <label key={origin} htmlFor={id} className="slots-check">
                      <Checkbox
                        id={id}
                        checked={checked}
                        disabled={busy || (checked && currentOrigins.length <= 1)}
                        onCheckedChange={(nextChecked) => {
                          const updated = nextChecked
                            ? [...new Set([...currentOrigins, origin])]
                            : currentOrigins.filter((x) => x !== origin);
                          if (updated.length === 0) return;
                          void applyPolicy(account.id, {
                            policy: {
                              ...(account.policy ?? {}),
                              allowedOrigins: updated.length === ALL_ORIGINS.length ? null : updated,
                            },
                          });
                        }}
                      />
                      <span>{originLabel(t, origin)}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="slots-inspector__block">
              <Field label={t("aiCockpit.standInModelLabel")}>
                <Select
                  size="sm"
                  value={account.standInModel ?? AUTO_VALUE}
                  disabled={busy}
                  options={modelOpts}
                  onValueChange={(value) =>
                    void applyPolicy(account.id, {
                      standInModel: value === AUTO_VALUE ? null : value,
                    })
                  }
                />
              </Field>
              {efforts.length > 0 && (
                <Field label={t("aiCockpit.standInEffortLabel")}>
                  <Select
                    size="sm"
                    value={account.standInEffort ?? "auto"}
                    disabled={busy}
                    options={[
                      { value: "auto", label: t("aiCockpit.modelAutoDefault") },
                      ...efforts.map((level) => ({
                        value: level,
                        label: standInLevelText(t, level),
                      })),
                    ]}
                    onValueChange={(value) =>
                      void applyPolicy(account.id, {
                        standInEffort: value === "auto" ? null : (value as StandInEffort),
                      })
                    }
                  />
                </Field>
              )}
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <Card padded aria-labelledby={headingId}>
      <CardHeader
        id={headingId}
        title={t("aiCockpit.slotsTitle")}
        action={
          <div className="slots-head-acts">
            {(computers.length > 1 || missing) && (
              <Select
                size="sm"
                aria-label={t("aiCockpit.computerFilter")}
                value={missing ? undefined : computerId}
                placeholder={t("aiCockpit.assignment.chooseComputer")}
                onValueChange={onComputerChange}
                options={[
                  { value: "all", label: t("aiCockpit.allComputers") },
                  ...computers.map((c) => ({ value: c.machineId, label: c.name })),
                ]}
              />
            )}
            {mayConnect && connectAi && (
              <Button
                size="sm"
                icon="plus"
                variant={partition.all.length ? "default" : "primary"}
                disabled={missing}
                onClick={() => connectAi.open({ addAccount: { machineId: computer?.machineId } })}
              >
                {t("aiCockpit.connectAccount")}
              </Button>
            )}
          </div>
        }
      />

      {partition.all.length === 0 ? (
        <p className="slots-empty" role="status">
          {missing
            ? t("aiCockpit.assignment.missingComputer")
            : computer
              ? t("aiCockpit.assignment.emptyHere", { computer: computer.name })
              : t("aiCockpit.ladderEmpty")}
        </p>
      ) : (
        <ul className="slots-list">{partition.all.map(renderSlotRow)}</ul>
      )}

      {ladder.length > 0 && (
        <section className="slots-ladder" aria-label={t("aiCockpit.ladderLabel")}>
          <span className="slots-ladder__label">{t("aiCockpit.ladderLabel")}</span>
          <div className="slots-ladder__track">
            {ladder.map((step, i) => {
              const slotLabel =
                step.queueSlot === 1
                  ? t("aiCockpit.primaryBadge")
                  : t("aiCockpit.reserveBadge", { n: step.reserveIndex ?? i });
              const accountLabel = slotAccountName(t, step.account);
              const isNextActive = i === firstActiveIdx;
              const isBlocked = step.state !== "active";
              return (
                <Fragment key={step.account.id}>
                  {i > 0 && (
                    <span className="slots-ladder__arrow" aria-hidden="true">
                      →
                    </span>
                  )}
                  <span
                    className={`slots-ladder__step${isNextActive ? " slots-ladder__step--active" : isBlocked ? " slots-ladder__step--blocked" : ""}`}
                    data-state={step.state}
                  >
                    {t("aiCockpit.ladderStep", {
                      pos: `#${step.queueSlot}`,
                      slot: slotLabel,
                      label: accountLabel,
                    })}
                    {step.ceilingPercent !== null ? ` · ${step.ceilingPercent}%` : ""}
                  </span>
                </Fragment>
              );
            })}
            <span className="slots-ladder__arrow" aria-hidden="true">
              →
            </span>
            <span className="slots-ladder__end">{t("aiCockpit.ladderEndStop")}</span>
          </div>
        </section>
      )}
    </Card>
  );
}
