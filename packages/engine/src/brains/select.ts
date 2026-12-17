import {
  ANTIGRAVITY_PROTOCOL,
  BRAIN_PROTOCOL,
  type BrainEffort,
  CODEX_WINDOWS_PROTOCOL,
  CURSOR_PROTOCOL,
  DEVIN_PROTOCOL,
  GROK_PROTOCOL,
  isBrainEffort,
  KIRO_PROTOCOL,
  OPENCODE_ACP_PROTOCOL,
  OPENCODE_PROTOCOL,
  type PlanUsage,
} from "@dougbot/adapters";
import {
  type AccountRunOrigin,
  type AgentBrainChain,
  and,
  desc,
  type Executor,
  eq,
  isNotNull,
  type MachineAccountPolicy,
  ne,
  or,
  rowsOf,
  schema,
  sql,
} from "@dougbot/db";
import { AUTO_MODEL, isAutoModel, isCustomModel } from "@dougbot/providers";
import {
  autoPlanModel,
  claudeCodeModel,
  geminiAtEffort,
  isOpencodeFreeModel,
  modelLimitOf,
  ownLimitsModel,
  PLAN_FORBIDDEN_TEXT,
  PLAN_INACTIVE_TEXT,
  planOf,
  speedFits,
  standInEfforts,
} from "@dougbot/providers/plans";
import { ownPoolModel, PLAN_CRITICAL, planFull, planState, usageForModel } from "@dougbot/ui/plan-state";
import {
  accountRoleOf,
  type PolicyViolationKind,
  policyViolation,
  readAccountPolicy,
  readAgentBrainChain,
  usedPercentOf,
  windowResetsAtOf,
} from "../account-policy";
import type { Agent } from "../agents";
import { bindSession, boundSession } from "../cli-session/bindings";
import { pieceOf } from "../cli-session/pieces";
import { loadEndpointModels } from "../endpoints";
import { freeTierLimit } from "../free-model-rotation";
import type { ModelGateway } from "../gateway";
import {
  type AiSourceBlockReason,
  type AiSourcesPolicyConfig,
  aiSourceBlockedReason,
  DEFAULT_GUARDRAILS,
  getGuardrailsConfig,
  isFreeApiModel,
  isFreeComputerBrain,
} from "../guardrails";
import { onHouseAi } from "../house-ai";
import type { MachineStatus } from "../machine-hub";
import { pausedMessage } from "../machines";
import { missionTurnFor } from "../missions-engine";
import {
  isRightHand,
  type RightHandStandIn,
  rightHandPerson,
  rightHandPlanRefusal,
  rightHandStandIn,
  thinkingAgent,
} from "../right-hand";
import { runOriginOf, withRoutineBrain } from "../routine-brain";
import { isPanelSession } from "../run-scope";
import { runnerUpdateWay } from "../runner-update";
import type { AgentRun } from "../runs";
import type { TurnFailureCause } from "../turn-failure";
import { accountUnavailable, brainSessionId, claudeCodeAvailability, cliMissingMessage, toolOff } from "./claude-code";
import { compactionModeOf, loadBrainSession } from "./compaction";
import { type CustomFallbackHealth, effectiveFallbackMode, loadAgentFallbacks, pickCustomSlot } from "./fallback-chain";
import { recordSessionStart, type SessionReplacement, type SessionStartReason } from "./session-metrics";
import {
  BRAIN_NAMES,
  BRAIN_PLAN_NAMES,
  type BrainAccount,
  type BrainKind,
  type BrainSession,
  geminiRunnerOld,
} from "./types";

const KINDS: readonly BrainKind[] = [
  "model",
  "claude_code",
  "codex",
  "cursor",
  "opencode",
  "grok",
  "antigravity",
  "devin",
  "kiro",
];
const kindOf = (v: unknown): BrainKind => (KINDS.includes(v as BrainKind) ? (v as BrainKind) : "model");

/** A mission's choice for a run in its thread (`missionTurnFor`). */
export interface MissionTurn {
  missionId: string;
  brain: BrainKind;
  model?: string;
  session?: BrainSession;
}

/**
 * Which brain thinks for this run (ADR 0032 §5), by priority: the mission's
 * brain when the run is its main session (`missionTurnFor`), else the
 * agent's stored brain (`agents.brain`, block 3a). Availability is checked
 * separately (`computerBrainUnavailable`); the engine waits or fails from there.
 */
export function brainFor(
  agent: Pick<Agent, "brain">,
  _run: Pick<AgentRun, "id">,
  mission?: Pick<MissionTurn, "brain"> | null,
): BrainKind {
  return mission?.brain ?? kindOf(agent.brain);
}

/**
 * The brain a run thinks with (ADR 0053 §10): its own (`agent_runs.brain`, stored when the engine resolves
 * it), else the agent's until its first turn. Shared code (steering,
 * the talker, "Continuar") reads this, never the agent's stored brain alone.
 */
export const runBrainOf = (run: { brain?: string | null }, agent?: { brain?: string | null } | null): BrainKind =>
  kindOf(run.brain ?? agent?.brain);

/** Stores the brain a run thinks with now (`agent_runs.brain`). */
export async function recordRunBrain(db: Executor, runId: string, kind: BrainKind) {
  await db.update(schema.agentRuns).set({ brain: kind }).where(eq(schema.agentRuns.id, runId));
}

/**
 * Plan limits seen on this process (`limit` events), by machine, brain and account: a cache in front of the
 * stored usage (`storedPlanLimit`), which a deploy or another replica reads too. `until` null: the reset isn't known.
 */
const planLimits = new Map<string, { until: number | null; seen: number }>();
/** No account: the computer's own sign-in. Each account (ADR 0041) has its own plan, so its own limit. */
export const limitKey = (machineId: string, kind: BrainKind, accountId?: string) =>
  `${machineId}:${kind}:${accountId ?? "own"}`;

/**
 * The limit seen for a turn of `model` (`limitKey`): a model on its group's own pool (Antigravity's Claude and GPT,
 * `ownPoolModel`, ADR 0143) has a limit apart from the account's Gemini one, and never shares its cache entry.
 */
const modelLimitKey = (machineId: string, kind: BrainKind, accountId?: string, model?: string | null) =>
  `${limitKey(machineId, kind, accountId)}${ownPoolModel(kind, model) ? ":pool" : ""}`;

/** How long a limit with no known reset holds after it was seen: then a turn asks the plan again. */
export const UNKNOWN_LIMIT_MS = 30 * 60_000;

/**
 * A computer brain hit its plan limit (until `resetsAt`, or `UNKNOWN_LIMIT_MS` when unknown). A refusal that says no
 * time never erases a reset already seen for the same sign-in and still ahead: a second look at the same limit
 * (a failover noting it again) would otherwise turn a known reset into an unknown one, and the run would wait on
 * another account's time.
 */
export function notePlanLimit(
  machineId: string,
  kind: BrainKind,
  resetsAt?: string,
  now = Date.now(),
  accountId?: string,
  /** The model the plan refused: one on its own pool (`ownPoolModel`) holds back only that pool. */
  model?: string | null,
) {
  const key = modelLimitKey(machineId, kind, accountId, model);
  const given = resetsAt ? Date.parse(resetsAt) : Number.NaN;
  const known = planLimits.get(key)?.until ?? null;
  planLimits.set(key, {
    until: Number.isFinite(given) && given > now ? given : known !== null && known > now ? known : null,
    seen: now,
  });
}

/** When the limit this process holds for the sign-in was seen; undefined: it holds none. */
export function planLimitSeenAt(machineId: string, kind: BrainKind, accountId?: string, model?: string | null) {
  return planLimits.get(modelLimitKey(machineId, kind, accountId, model))?.seen;
}

/** A turn on this plan went through: the limit seen here no longer holds. */
export function forgetPlanLimit(machineId: string, kind: BrainKind, accountId?: string, model?: string | null) {
  planLimits.delete(modelLimitKey(machineId, kind, accountId, model));
}

/** Tests: forget the plan limits seen. */
export function clearPlanLimits() {
  planLimits.clear();
}

/**
 * Temporary in-memory cooldown for accounts and API credentials/models that failed a turn
 * (ADR doug-0094): 10 minutes for transient/provider failures, exponential backoff (5–60 min)
 * for repeated authentication refusals. Cleared immediately when a turn completes successfully.
 */
export const PROVIDER_FAILURE_HOLD_MS = 10 * 60_000;
export const AUTH_REFUSAL_BASE_MS = 5 * 60_000;
export const AUTH_REFUSAL_MAX_MS = 60 * 60_000;

interface ProviderFailureEntry {
  until: number;
  cause: TurnFailureCause;
  authCount: number;
}

const providerFailures = new Map<string, ProviderFailureEntry>();

/** Cooldown key for a computer brain account (or the computer's own sign-in when `accountId` is absent). */
export const accountFailureKey = (machineId: string, kind: BrainKind, accountId?: string | null) =>
  `account:${machineId}:${kind}:${accountId ?? "own"}`;

/** Cooldown key for an API credential and model pair (`credentialId` absent: platform key). */
export const apiFailureKey = (orgId: string, credentialId: string | null | undefined, model: string) =>
  `api:${orgId}:${credentialId ?? "platform"}:${model}`;

/**
 * Records a provider failure cooldown for `key` (ADR doug-0094). Authentication refusals back off
 * exponentially (5 min, 10 min, 20 min, 40 min, capped at 60 min); other causes hold for 10 min.
 */
export function noteProviderFailure(key: string, cause: TurnFailureCause, now = Date.now()): number {
  const prev = providerFailures.get(key);
  let hold: number;
  let authCount = 0;
  if (cause === "authentication") {
    const withinWindow = prev && prev.authCount > 0 && now <= prev.until + AUTH_REFUSAL_MAX_MS;
    // Another failure while already held keeps the same step; a failure after cooldown expired escalates.
    authCount = withinWindow ? (prev.until > now ? prev.authCount : prev.authCount + 1) : 1;
    hold = Math.min(AUTH_REFUSAL_MAX_MS, AUTH_REFUSAL_BASE_MS * 2 ** (authCount - 1));
  } else {
    hold = PROVIDER_FAILURE_HOLD_MS;
  }
  const until = Math.max(prev && prev.until > now ? prev.until : 0, now + hold);
  providerFailures.set(key, { until, cause, authCount });
  return until;
}

/** Returns the active failure hold for `key`, or null when expired or absent (ADR doug-0094). */
export function providerFailureHeld(key: string, now = Date.now()): { until: number; cause: TurnFailureCause } | null {
  const entry = providerFailures.get(key);
  if (!entry) return null;
  if (entry.until > now) return { until: entry.until, cause: entry.cause };
  // Keep auth refusal history inside the backoff window so a repeat refusal right after expiry escalates.
  if (entry.authCount === 0 || now > entry.until + AUTH_REFUSAL_MAX_MS) {
    providerFailures.delete(key);
  }
  return null;
}

/** A turn completed cleanly on `key`: drop any failure cooldown and reset auth backoff (ADR doug-0094). */
export function clearProviderFailure(key: string) {
  providerFailures.delete(key);
}

/** Tests: forget every recorded provider failure cooldown. */
export function clearProviderFailures() {
  providerFailures.clear();
}

/**
 * When the binding window of a stored reading resets (ms): the latest reset of its full windows, else (a refusal
 * known only from its words, no window full) the first window reset after the reading, while it is still ahead.
 * Later windows didn't refuse anything: once that first reset passed, a turn asks the plan again. Null: none known.
 */
export function bindingReset(usage: PlanUsage | null | undefined, now = Date.now()): number | null {
  if (!usage) return null;
  const { until } = planState(usage, now);
  if (until) return Date.parse(until);
  const at = Date.parse(usage.at);
  const first = Math.min(
    ...usage.windows.map((w) => (w.resetsAt ? Date.parse(w.resetsAt) : Number.NaN)).filter((r) => r > at),
  );
  return first > now && Number.isFinite(first) ? first : null;
}

/**
 * Whether a stored reading says the plan is at its limit now (`planState`), and until when (null: unknown).
 * A limit with no known reset holds for `UNKNOWN_LIMIT_MS` after its reading, and never past a window's reset.
 */
export function storedPlanLimit(
  usage: PlanUsage | null | undefined,
  now = Date.now(),
): { until: number | null } | null {
  if (!usage || planState(usage, now).state !== "limited") return null;
  const until = bindingReset(usage, now);
  if (until !== null) return { until };
  const at = Date.parse(usage.at);
  const resetSince = usage.windows.some(
    (w) => w.resetsAt && Date.parse(w.resetsAt) > at && Date.parse(w.resetsAt) <= now,
  );
  return Number.isFinite(at) && now - at < UNKNOWN_LIMIT_MS && !resetSince ? { until: null } : null;
}

/** The plan limit of this sign-in now, from this process's cache or the stored reading. */
function planLimitNow(key: string, usage: PlanUsage | null | undefined, now: number) {
  const seen = planLimits.get(key);
  const cached = seen && (seen.until !== null ? seen.until > now : now - seen.seen < UNKNOWN_LIMIT_MS) ? seen : null;
  const stored = storedPlanLimit(usage, now);
  if (!cached && !stored) return null;
  return { until: cached?.until ?? stored?.until ?? null };
}

/**
 * Whether this sign-in's plan is at its limit now (an agent out of office, ADR 0084 §12), and until when (null:
 * unknown): this process's cache, else the stored reading. One of OpenCode's free models has the free models' own
 * limit (`freeTierLimit`), never the account's.
 */
export function planLimitOf(
  machineId: string,
  kind: BrainKind,
  accountId: string | undefined,
  usage: PlanUsage | null | undefined,
  now = Date.now(),
  /** The model its turns run: one on its own pool (`ownPoolModel`) is held back only by that pool's windows. */
  model?: string | null,
): { until: number | null } | null {
  const free = kind === "opencode" ? freeTierLimit(machineId, accountId, model, now) : undefined;
  if (free !== undefined) return free;
  return planLimitNow(
    modelLimitKey(machineId, kind, accountId, model),
    usage ? usageForModel(usage, kind, model) : usage,
    now,
  );
}

/** The account's windows a refusal's words may name that come back on a fixed day for each model too (OpenCode Go's week and month). */
const MODEL_WINDOW_WORDS: readonly [RegExp, "seven_day" | "monthly"][] = [
  [/week/i, "seven_day"],
  [/month/i, "monthly"],
];

export type RefusalScope = { scope: "account" } | { scope: ModelScope; resetsAt?: string };

/**
 * Whose a plan's refusal is when it's one model's: its own limit, the region it needs, switched off for the key, or
 * no active subscription on the key's workspace (`inactive`, kept on the model it refused like the others).
 */
export type ModelScope = "model" | "region" | "off" | "inactive";

/**
 * A plan refused a model that needs its Global region for that, whatever the status it came with. Only those: the
 * models OpenCode sells in "limited regions" are closed by country, which that setting can't open.
 */
export const regionRefusal = (provider: string | null | undefined, model: string | null | undefined, message: string) =>
  ownLimitsModel(provider, model)?.needs === "globalRegion" && /region/i.test(message);

/**
 * A plan whose models are each switched on or off refused this one for the key (a 403 that names no region, which a
 * setting may not open): the model is off in its workspace, or the account. Never the key itself.
 */
export const offRefusal = (provider: string | null | undefined, model: string | null | undefined, message: string) =>
  ownLimitsModel(provider, model) !== null &&
  (PLAN_FORBIDDEN_TEXT.test(message) || PLAN_INACTIVE_TEXT.test(message)) &&
  !/region/i.test(message);

/**
 * Whose limit a plan's refusal (`message`, the CLI's words) is. On a plan whose models have limits of their own, the
 * model's, unless a window of the account is full (`usage`, the last reading): the region the model needs when its words
 * say region, else its own limit, back when the account's window its words name resets (a 5-hour one is the model's own
 * and its reset isn't known). Any other plan: the account's.
 */
export function refusalScope(
  provider: string | null | undefined,
  model: string | null | undefined,
  message: string,
  usage: PlanUsage | null | undefined,
  now = Date.now(),
): RefusalScope {
  const m = ownLimitsModel(provider, model);
  if (!m) return { scope: "account" };
  if (regionRefusal(provider, model, message)) return { scope: "region" };
  if (offRefusal(provider, model, message)) return { scope: PLAN_INACTIVE_TEXT.test(message) ? "inactive" : "off" };
  // A Go plan's full windows never hold OpenCode's free models: their refusal is their own.
  if (usage && planFull(usage, now) && !isOpencodeFreeModel(model ?? "")) return { scope: "account" };
  const kind = MODEL_WINDOW_WORDS.find(([words]) => words.test(message))?.[1];
  const at = kind ? usage?.windows.find((w) => w.kind === kind)?.resetsAt : undefined;
  return { scope: "model", ...(at && Date.parse(at) > now ? { resetsAt: at } : {}) };
}

/** An account's models still at their own limit (`modelLimitOf`), for a reading that replaces the last one. */
export function liveModelLimits(usage: PlanUsage | null | undefined, now = Date.now()) {
  const kept = Object.entries(usage?.models ?? {}).filter(([model]) => modelLimitOf(usage?.models, model, now));
  return kept.length ? Object.fromEntries(kept) : undefined;
}

/** Keeps a model's own limit on its account (`PlanUsage.models`); a reading with none yet starts empty. */
export async function noteModelLimit(
  db: Executor,
  orgId: string,
  accountId: string,
  model: string,
  limit: { until?: string; region?: true; off?: true; inactive?: true },
  now = Date.now(),
) {
  const { machineAccounts } = schema;
  const at = new Date(now).toISOString();
  const entry = JSON.stringify({ [model]: { at, ...limit } });
  const empty = JSON.stringify({ windows: [], source: "turn", at });
  await db
    .update(machineAccounts)
    .set({
      usage: sql`jsonb_set(coalesce(${machineAccounts.usage}, ${empty}::jsonb), '{models}',
        coalesce(${machineAccounts.usage}->'models', '{}'::jsonb) || ${entry}::jsonb)`,
    })
    .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, accountId)));
}

/** A turn on the model went through with the account's key: "Automático" stands in with it (`autoPlanModel`). */
export async function noteAnswered(db: Executor, orgId: string, accountId: string, model: string) {
  const { machineAccounts } = schema;
  const empty = JSON.stringify({ windows: [], source: "turn", at: new Date().toISOString() });
  await db
    .update(machineAccounts)
    .set({
      usage: sql`jsonb_set(coalesce(${machineAccounts.usage}, ${empty}::jsonb), '{answered}', to_jsonb(${model}::text))`,
    })
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        eq(machineAccounts.id, accountId),
        sql`${machineAccounts.usage}->>'answered' is distinct from ${model}`,
      ),
    );
}

/** A turn on the model went through: its own limit no longer holds. True when there was one. */
export async function forgetModelLimit(db: Executor, orgId: string, accountId: string, model: string) {
  const { machineAccounts } = schema;
  const gone = await db
    .update(machineAccounts)
    .set({ usage: sql`${machineAccounts.usage} #- ${`{models,${model}}`}::text[]` })
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        eq(machineAccounts.id, accountId),
        sql`${machineAccounts.usage}->'models' ? ${model}`,
      ),
    )
    .returning({ id: machineAccounts.id });
  return gone.length > 0;
}

/**
 * What the runner last said about the plan and its surgical guardrails (`docs/adr/doug-0171-surgical-plan-control.md`).
 */
export async function storedPlanAccountState(
  db: Executor,
  orgId: string,
  machineId: string,
  kind: BrainKind,
  accountId?: string,
): Promise<{ usage: PlanUsage | null; accountRole: string; policy: MachineAccountPolicy | null }> {
  if (kind === "model") return { usage: null, accountRole: "queue", policy: null };
  const { machineAccounts, machines } = schema;
  if (accountId) {
    const [row] = await db
      .select({
        usage: machineAccounts.usage,
        accountRole: machineAccounts.accountRole,
        policy: machineAccounts.policy,
      })
      .from(machineAccounts)
      .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, accountId)));
    return {
      usage: (row?.usage as PlanUsage | null | undefined) ?? null,
      accountRole: accountRoleOf(row?.accountRole),
      policy: readAccountPolicy(row?.policy),
    };
  }
  const [row] = await db
    .select({ executors: machines.executors })
    .from(machines)
    .where(and(eq(machines.orgId, orgId), eq(machines.id, machineId)));
  return {
    usage: (row?.executors.ownUsage?.[kind] as PlanUsage | undefined) ?? null,
    accountRole: "queue",
    policy: null,
  };
}

export function policyUnavailability(
  violation: PolicyViolationKind,
  account: Pick<BrainAccount, "label">,
  usage: PlanUsage | null | undefined,
  now: number,
  kind: BrainKind,
  model?: string | null,
): BrainUnavailability {
  if (violation === "paused") {
    return { code: "plan_limit", message: `The account "${account.label}" is paused in DougBot.` };
  }
  if (violation === "origin") {
    return { code: "plan_limit", message: `The account "${account.label}" does not allow this run origin.` };
  }
  if (violation === "agent") {
    return { code: "plan_limit", message: `The account "${account.label}" is restricted to other agents.` };
  }
  if (violation === "model") {
    return { code: "plan_limit", message: `The account "${account.label}" does not allow model "${model ?? ""}".` };
  }
  const resetsAt = windowResetsAtOf(usage, now, kind, model);
  return {
    code: "plan_limit",
    message: `The account "${account.label}" reached its DougBot usage ceiling.`,
    ...(resetsAt ? { resetsAt } : {}),
  };
}

/** What the runner last said about the plan this run would think with: the account's usage, or the computer's own sign-in's. */
export async function storedPlanUsage(
  db: Executor,
  orgId: string,
  machineId: string,
  kind: BrainKind,
  accountId?: string,
): Promise<PlanUsage | null> {
  return (await storedPlanAccountState(db, orgId, machineId, kind, accountId)).usage;
}

export interface BrainUnavailability {
  code: string;
  message: string;
  resetsAt?: string;
  /** A `plan_limit` that is one model's (`refusalScope`), not the account's. */
  scope?: ModelScope;
}

/**
 * Why a computer brain can't take the turn now (null: it can): no computer, the computer's own sign-in on a
 * computer nobody connected, someone else's plan, offline, paused by its owner, commands off, a runner older
 * than protocol 8, the CLI missing or not logged in (`hello.executors`), or over the plan limit.
 */
export function computerBrainUnavailable(
  kind: BrainKind,
  machineId: string | null,
  status: MachineStatus | null,
  now = Date.now(),
  /** The agent's account (ADR 0041): it decides the sign-in instead of the computer's own. */
  account?: BrainAccount,
  /** The plan it would think with is the agent's owner's (`planIsOwners`). */
  ownersPlan = true,
  /** What the runner last said about that plan (`storedPlanUsage`). */
  usage?: PlanUsage | null,
  /** The model the turn would run (`BrainPlan.model`): on a plan whose models have their own limits, its own counts. */
  model?: string,
  /**
   * An agent on the lab path (docs/adr/doug-0109-cheap-models-lab-path.md) with no account: OpenCode's free tier alone,
   * on any computer. The runner takes every sign-in of the computer out of its turn, so none thinks for it.
   */
  labFree = false,
): BrainUnavailability | null {
  if (kind === "model") return null;
  const name = BRAIN_NAMES[kind];
  if (!machineId) return { code: "no_computer", message: `The agent has no computer for ${name}.` };
  // OpenCode's free tier on a computer nobody connected (ADR 0132): no sign-in, nobody's plan, any agent's.
  const freeTier = kind === "opencode" && !account && (status?.pairedByUserId === null || labFree);
  // The computer's own sign-in thinks only for agents of whoever connected the computer (ADR 0059 §3): on one
  // nobody connected, no person signs in at its terminal, so for its agents it isn't signed in.
  if (!account && status?.pairedByUserId === null && !freeTier) {
    const plan = BRAIN_PLAN_NAMES[kind];
    return {
      code: "not_logged_in",
      message: `${name} isn't signed in on ${status.name}. Connect a ${plan} account on the agent's page.`,
    };
  }
  if (!ownersPlan && !freeTier) {
    return {
      code: "plan_not_owner",
      message: `${name}${status ? ` on ${status.name}` : ""} would think with a plan that isn't the agent's owner's.`,
    };
  }
  const limited = planLimitOf(machineId, kind, account?.id, usage, now, model);
  if (limited) {
    return {
      code: "plan_limit",
      message: account
        ? `The ${name} account "${account.label}"${status ? ` on ${status.name}` : ""} reached its plan limit.`
        : `${name}${status ? ` on ${status.name}` : ""} reached its plan limit.`,
      ...(limited.until !== null ? { resetsAt: new Date(limited.until).toISOString() } : {}),
    };
  }
  // One free model at its limit stops no turn: the next free one takes it (`freeTierLimit` above speaks for them all).
  const own = ownLimitsModel(account?.provider, model);
  const found = own ? modelLimitOf(usage?.models, own.id, now) : null;
  const usedUp = found && !found.region && !found.off && !found.inactive;
  const modelLimit = usedUp && isOpencodeFreeModel(model ?? "") ? null : found;
  if (own && modelLimit) {
    return {
      code: "plan_limit",
      scope: modelLimit.region ? "region" : modelLimit.inactive ? "inactive" : modelLimit.off ? "off" : "model",
      message: modelLimit.region
        ? `${own.label} needs the Global region on in OpenCode (Settings › Privacy).`
        : modelLimit.inactive
          ? `OpenCode Go isn't active on the OpenCode account of the key "${account?.label ?? ""}".`
          : modelLimit.off
            ? `OpenCode refused ${own.label} with this key: the model or the account is turned off there.`
            : `${own.label} reached its own limit on the ${name} account "${account?.label ?? ""}".`,
      ...(modelLimit.until !== null ? { resetsAt: new Date(modelLimit.until).toISOString() } : {}),
    };
  }
  // Paused by its owner (ADR 0036 §6): like offline, until the pause ends (a known end: try again then).
  const pausedUntil = status?.online && status.paused?.until ? { resetsAt: status.paused.until } : {};
  if (kind === "claude_code") {
    const e = claudeCodeAvailability(status, account);
    if (e?.type !== "error") return null;
    return { code: e.code, message: e.message, ...(e.code === "machine_paused" ? pausedUntil : {}) };
  }
  if (!status?.online) {
    return { code: "machine_offline", message: `${name}${status ? ` on ${status.name}` : ""} is offline.` };
  }
  if (status.paused) {
    return {
      code: "machine_paused",
      message: pausedMessage(status.name, status.paused.until, status.paused.timezone),
      ...pausedUntil,
    };
  }
  if (
    kind === "cursor" ||
    kind === "opencode" ||
    kind === "grok" ||
    kind === "antigravity" ||
    kind === "devin" ||
    kind === "kiro"
  ) {
    const off = toolOff(status, kind);
    if (off) return off;
    if (
      status.protocol <
      {
        cursor: CURSOR_PROTOCOL,
        opencode: OPENCODE_PROTOCOL,
        grok: GROK_PROTOCOL,
        antigravity: ANTIGRAVITY_PROTOCOL,
        devin: DEVIN_PROTOCOL,
        kiro: KIRO_PROTOCOL,
      }[kind]
    ) {
      return {
        code: "runner_outdated",
        message: `The runner on ${status.name} is too old for ${name} agents. ${runnerUpdateWay(status)}`,
      };
    }
    // On Windows a runner before `OPENCODE_ACP_PROTOCOL` refuses every OpenCode turn.
    if (kind === "opencode" && status.os === "windows" && status.protocol < OPENCODE_ACP_PROTOCOL) {
      return {
        code: "runner_outdated",
        message: `The runner on ${status.name} is too old for ${name} agents on Windows. ${runnerUpdateWay(status)}`,
      };
    }
    // Off Linux a runner before `GEMINI_ANY_OS_PROTOCOL` refuses every Gemini turn.
    if (kind === "antigravity" && geminiRunnerOld(status.os, status.protocol)) {
      return {
        code: "runner_outdated",
        message: `The runner on ${status.name} is too old for ${name} agents on this system. ${runnerUpdateWay(status)}`,
      };
    }
    if (status.executors?.detectedAt && !status.executors[kind]) {
      return { code: `${kind}_missing`, message: cliMissingMessage(`${name}'s CLI`, status, kind) };
    }
    return accountUnavailable(status, account, kind);
  }
  const off = toolOff(status, "codex");
  if (off) return off;
  // On Windows a runner before `CODEX_WINDOWS_PROTOCOL` refuses every Codex turn.
  const windows = status.os === "windows";
  if (status.protocol < BRAIN_PROTOCOL || (windows && status.protocol < CODEX_WINDOWS_PROTOCOL)) {
    return {
      code: "runner_outdated",
      message: `The runner on ${status.name} is too old for Codex agents${windows ? " on Windows" : ""}. ${runnerUpdateWay(status)}`,
    };
  }
  const codex = status.executors?.codex;
  if (status.executors?.detectedAt && !codex) {
    return { code: "codex_missing", message: cliMissingMessage("Codex", status, "codex") };
  }
  return accountUnavailable(status, account, "codex");
}

/**
 * Brain errors that mean "not now on this computer": the message waits. `busy`: the
 * computer had no room for the turn, and the run looks again on a timer (`COMPUTER_BUSY_RETRY_MS`).
 */
export const UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  "busy",
  "no_session",
  "no_computer",
  "machine_offline",
  "machine_paused",
  "exec_disabled",
  "tool_off",
  "runner_outdated",
  "cli_missing",
  "not_logged_in",
  "codex_missing",
  // Only runners from before Codex counted at any version still refuse with it.
  "codex_too_old",
  "cursor_missing",
  "opencode_missing",
  "grok_missing",
  "antigravity_missing",
  "devin_missing",
  "kiro_missing",
  "plan_limit",
  "plan_not_owner",
  "plan_not_shared",
  "plan_unattended",
  "tools_not_locked",
]);

/**
 * Unavailable codes that mean the computer brain has nothing to think with (no computer, its command-line
 * tool missing or signed out), not "later": nothing signals a sign-in, so a wait for them would never end.
 */
export const NO_AI_CODES: ReadonlySet<string> = new Set([
  "no_computer",
  "cli_missing",
  "not_logged_in",
  "codex_missing",
  "cursor_missing",
  "opencode_missing",
  "grok_missing",
  "antigravity_missing",
  "devin_missing",
  "kiro_missing",
]);

/** What the engine runs a turn with. */
export interface BrainPlan {
  kind: BrainKind;
  /** The brain's model (`opus`, `sonnet`, a Codex model); undefined = the brain's default (model brain: the agent's). */
  model?: string;
  /** Optional API credential (`provider_credentials.id`) when an end-of-chain API fallback routes to `kind: "model"`. */
  credentialId?: string | null;
  session?: BrainSession;
  missionId?: string;
  /** Set when the computer brain can't take the turn now. */
  unavailable?: BrainUnavailability;
  /** The agent's account for this brain on this computer (ADR 0041); absent: the computer's own sign-in. */
  account?: BrainAccount;
  /** How hard the computer brain thinks; absent: the CLI's default. */
  effort?: BrainEffort;
  /** What the runner last said about the plan it thinks with (`storedPlanUsage`). */
  usage?: PlanUsage;
  /** A mission's main session goes on although the agent's `promptKey` changed since its last run there. */
  settingsChanged?: boolean;
  /** The right hand's own plan can't think now: this thinks for it (`rightHandStandIn`), and its reply says so. */
  standIn?: RightHandStandIn;
  /** Proactively resolved API fallback slot from `agent_ai_fallbacks` (`custom` mode). */
  customSlot?: {
    key: string;
    from: BrainKind;
    provider: string;
    model: string;
    credentialId: string | null;
    effort?: BrainEffort;
  };
  /** Proactively resolved computer-plan fallback slot key (`custom` mode). */
  customSlotKey?: string;
}

/** What a Claude Code brain's model is when nobody chose one (Codex: its own default). */
const DEFAULT_MODELS: Partial<Record<BrainKind, string>> = { claude_code: "sonnet" };

/**
 * The model a computer brain thinks with: the mission's choice, else the
 * agent's own model when the agent thinks with this same brain (an Opus
 * chosen for Claude Code means nothing to Codex), else the brain's default.
 */
export function brainModelFor(
  kind: BrainKind,
  agent: Pick<Agent, "brain" | "brainModel">,
  mission?: Pick<MissionTurn, "model"> | null,
): string | undefined {
  if (kind === "model") return undefined;
  const agentModel = kindOf(agent.brain) === kind ? (agent.brainModel ?? undefined) : undefined;
  return mission?.model ?? agentModel ?? DEFAULT_MODELS[kind];
}

/**
 * The agent's account and effort apply to its own brain on its own computer:
 * not to a mission that thinks with another brain, nor on the mission's
 * computer when it is another one. A removed account is no account.
 */
export async function brainAccountFor(
  db: Executor,
  agent: Pick<Agent, "orgId" | "brain" | "brainAccountId" | "machineId"> &
    Partial<Pick<Agent, "ownerUserId" | "brainAccountPinned" | "fallbackMode" | "brainModel">>,
  kind: BrainKind,
  machineId: string | null,
): Promise<BrainAccount | undefined> {
  if (!machineId || machineId !== agent.machineId || kindOf(agent.brain) !== kind) return undefined;
  if (!agent.brainAccountId) return ownSignInStandIn(db, agent, kind, machineId).catch(() => undefined);
  const { machineAccounts } = schema;
  const [row] = await db
    .select({
      id: machineAccounts.id,
      label: machineAccounts.label,
      status: machineAccounts.status,
      kind: machineAccounts.kind,
      provider: machineAccounts.provider,
    })
    .from(machineAccounts)
    .where(
      and(
        eq(machineAccounts.orgId, agent.orgId),
        eq(machineAccounts.id, agent.brainAccountId),
        eq(machineAccounts.machineId, machineId),
      ),
    );
  if (!row || row.kind !== kind) return undefined;
  // A sign-in still in progress or an account being removed can't think: as good as signed out.
  const own: BrainAccount = {
    id: row.id,
    label: row.label,
    status: row.status === "active" ? "active" : "signed_out",
    ...(row.provider ? { provider: row.provider } : {}),
  };
  if (effectiveFallbackMode(agent) !== "inherit") return own;
  return (await standInAccount(db, agent.orgId, kind, machineId, own, Date.now(), agent.brainModel)) ?? own;
}

/**
 * Whether the computer said its own sign-in of this CLI thinks: Claude Code's `claude auth status` (a usage read
 * where it said nothing), Codex's `codex login status` and the Antigravity CLI's own models (protocol 81, ADR 0143
 * addendum 2026-12-07), another CLI's own plan usage. Only those are ever reported, so anything else is unproven.
 */
export function ownSignInProven(executors: schema.MachineExecutors | null | undefined, kind: BrainKind): boolean {
  const usage = executors?.ownUsage as Partial<Record<string, unknown>> | undefined;
  if (kind === "claude_code") {
    const loggedIn = executors?.claude?.loggedIn;
    return loggedIn === true || (loggedIn !== false && Boolean(usage?.claude_code));
  }
  if (kind === "codex" || kind === "antigravity") {
    const loggedIn = executors?.[kind]?.loggedIn;
    return loggedIn === true || (loggedIn !== false && Boolean(usage?.[kind]));
  }
  return Boolean(usage?.[kind]);
}

/**
 * The account that thinks for an agent with no account picked (ADR doug-0009): "the computer's own sign-in" means
 * the CLI signed in at that computer's terminal, which a computer whose CLIs think only through connected accounts
 * never has. There every turn failed `not_logged_in`: a person's quietly on the agent's API key, a routine's for
 * good, since background work never falls back (ADR 0053 §6.4). So where the computer never proved that sign-in
 * (`ownSignInProven`) and a signed-in account of the same CLI there may think for the agent (it serves everyone,
 * or it is the agent's owner's), that account thinks: the owner's first, then by its stand-in order and age. None
 * where each agent is its own OS user (the computer hands each worker the one account it was given).
 */
async function ownSignInStandIn(
  db: Executor,
  agent: Pick<Agent, "orgId"> & Partial<Pick<Agent, "ownerUserId">>,
  kind: BrainKind,
  machineId: string,
): Promise<BrainAccount | undefined> {
  if (kind === "model") return undefined;
  const { machineAccounts, machines, organizationMembers: members } = schema;
  const [machine] = await db
    .select({ executors: machines.executors })
    .from(machines)
    .where(and(eq(machines.orgId, agent.orgId), eq(machines.id, machineId)));
  if (!machine || machine.executors?.mode === "system" || ownSignInProven(machine.executors, kind)) return undefined;
  const owner = agent.ownerUserId ?? null;
  const rows = await db
    .select({
      id: machineAccounts.id,
      label: machineAccounts.label,
      provider: machineAccounts.provider,
      createdBy: machineAccounts.createdBy,
      rank: machineAccounts.useOrder,
    })
    .from(machineAccounts)
    .innerJoin(members, and(eq(members.orgId, machineAccounts.orgId), eq(members.userId, machineAccounts.createdBy)))
    .where(
      and(
        eq(machineAccounts.orgId, agent.orgId),
        eq(machineAccounts.machineId, machineId),
        eq(machineAccounts.kind, kind),
        eq(machineAccounts.status, "active"),
        owner
          ? or(eq(machineAccounts.serves, "everyone"), eq(machineAccounts.createdBy, owner))
          : eq(machineAccounts.serves, "everyone"),
      ),
    )
    .orderBy(machineAccounts.createdAt, machineAccounts.id);
  const pick = pickOwnSignInStandIn(rows, owner);
  if (!pick) return undefined;
  return { id: pick.id, label: pick.label, status: "active", ...(pick.provider ? { provider: pick.provider } : {}) };
}

/**
 * Of the accounts that may stand in for the computer's own sign-in (`ownSignInStandIn`'s rows, oldest first), the one
 * that does: the agent owner's first, then by stand-in order. The usage views read the same (`currentKey` in
 * `plan-usage.ts`), so an agent is counted on the account that thinks for it.
 */
export function pickOwnSignInStandIn<T extends { createdBy: string | null; rank: number | null }>(
  rows: readonly T[],
  owner: string | null,
): T | undefined {
  return [...rows].sort(
    (a, b) =>
      Number(b.createdBy === owner) - Number(a.createdBy === owner) ||
      (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER),
  )[0];
}

let accountStandIns = false;

/**
 * Accounts standing in for each other (ADR doug-0003, `AI_ACCOUNT_STAND_IN`): off unless the server turns it on.
 * A provider may forbid it for its consumer plans (Google does for Gemini's: ADR 0143), so it is the operator's call.
 */
export function enableAccountStandIns(on = true) {
  accountStandIns = on;
}

/**
 * From this share of a window (90%, where its bar turns red) an account hands over to the next one (ADR doug-0003,
 * addendum 2026-11-14): before long work pauses at 95% (`PLAN_PAUSE`) and before the plan refuses a turn.
 */
export const STAND_IN_AT = PLAN_CRITICAL;

/**
 * This sign-in's plan limit now for a turn of `model` (`planLimitNow`): a model on Antigravity's other group's pool
 * (`ownPoolModel`, ADR 0143) by that pool's windows and refusals alone, never Gemini's.
 */
function limitFor(
  key: string,
  usage: PlanUsage | null | undefined,
  now: number,
  kind?: BrainKind,
  model?: string | null,
) {
  if (kind === "opencode") {
    const [machineId = "", , accountId] = key.split(":");
    const free = freeTierLimit(machineId, accountId === "own" ? null : accountId, model, now);
    if (free !== undefined) return free;
  }
  const pooled = ownPoolModel(kind, model);
  return planLimitNow(pooled ? `${key}:pool` : key, usage && pooled ? usageForModel(usage, kind, model) : usage, now);
}

/**
 * Whether this sign-in hands over: at its plan's limit, or a window at `STAND_IN_AT` or more. With `kind` and `model`,
 * as they bind that model's turns (`limitFor`): Gemini's week used up never moves a Claude model off its account.
 */
export function handsOver(
  key: string,
  usage: PlanUsage | null | undefined,
  now: number,
  kind?: BrainKind,
  model?: string | null,
) {
  if (limitFor(key, usage, now, kind, model)) return true;
  if (kind === "opencode" && isOpencodeFreeModel(model ?? "")) return false;
  const bound = usage && ownPoolModel(kind, model) ? usageForModel(usage, kind, model) : usage;
  return bound ? planState(bound, now).used >= STAND_IN_AT : false;
}

/**
 * The account that thinks while `own` is near its plan's limit (`handsOver`, ADR doug-0003): another signed-in account
 * of the same person, plan and audience on the same computer, the oldest under `STAND_IN_AT`; with none and `own` at its
 * very limit, the oldest that still has room. None where they are off, where `own` is under the line or isn't signed in
 * (that is fixed by signing in, not by spending another plan), or where each agent is its own OS user (the computer
 * tells each agent's worker the one account it thinks with). `own` thinks again by itself once its window resets: this
 * is asked on every turn.
 */
export async function standInAccount(
  db: Executor,
  orgId: string,
  kind: BrainKind,
  machineId: string,
  own: BrainAccount,
  now = Date.now(),
  /** The model its turns run (`handsOver`): one on Antigravity's other pool is judged by that pool alone. */
  model?: string | null,
): Promise<BrainAccount | undefined> {
  if (!accountStandIns || kind === "model" || own.status !== "active") return undefined;
  const { machineAccounts, machines } = schema;
  const rows = await db
    .select({
      id: machineAccounts.id,
      label: machineAccounts.label,
      provider: machineAccounts.provider,
      usage: machineAccounts.usage,
      createdBy: machineAccounts.createdBy,
      serves: machineAccounts.serves,
      useOrder: machineAccounts.useOrder,
      standInEffort: machineAccounts.standInEffort,
      shared: machineAccounts.shared,
      accountRole: machineAccounts.accountRole,
      policy: machineAccounts.policy,
    })
    .from(machineAccounts)
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        eq(machineAccounts.machineId, machineId),
        eq(machineAccounts.kind, kind),
        eq(machineAccounts.status, "active"),
      ),
    )
    .orderBy(machineAccounts.createdAt, machineAccounts.id);
  const mine = rows.find((r) => r.id === own.id);
  if (!mine?.createdBy) return undefined;
  const key = (id: string) => limitKey(machineId, kind, id);
  const failed = (id: string) => Boolean(providerFailureHeld(accountFailureKey(machineId, kind, id), now));
  const usage = (r: (typeof rows)[number]) => r.usage as PlanUsage | null;
  const mineViolates =
    policyViolation(mine, { model: model ?? null }, usedPercentOf(usage(mine), now, kind, model)) !== null;
  if (!handsOver(key(own.id), usage(mine), now, kind, model) && !failed(own.id) && !mineViolates) return undefined;
  const others = rows.filter(
    (r) =>
      r.id !== own.id &&
      r.createdBy === mine.createdBy &&
      r.serves === mine.serves &&
      (r.provider ?? null) === (mine.provider ?? null) &&
      accountRoleOf(r.accountRole) === "queue" &&
      policyViolation(r, { model: model ?? null }, usedPercentOf(usage(r), now, kind, model)) === null &&
      !failed(r.id),
  );
  // One under the line first; with none, and `own` at its very limit (or failed), one that still has any room.
  const other =
    others.find((r) => !handsOver(key(r.id), usage(r), now, kind, model)) ??
    (limitFor(key(own.id), usage(mine), now, kind, model) || failed(own.id) || mineViolates
      ? others.find((r) => !limitFor(key(r.id), usage(r), now, kind, model))
      : undefined);
  if (!other) return undefined;
  const [machine] = await db
    .select({ mode: sql<string | null>`${machines.executors}->>'mode'` })
    .from(machines)
    .where(and(eq(machines.orgId, orgId), eq(machines.id, machineId)));
  // Non-shared logins hold a single OS user folder and cannot be lent across system-mode workers (ADR doug-0003).
  if (machine?.mode === "system" && !other.shared) return undefined;
  return {
    id: other.id,
    label: other.label,
    status: "active",
    ...(other.provider ? { provider: other.provider } : {}),
    ...standInEffortOf({ ...other, kind }),
    standsInFor: { id: own.id, label: own.label },
  };
}

/**
 * The model each brain runs when it thinks in another brain's place (ADR doug-0003, addendum 2026-11-14): ChatGPT's
 * GPT-6.2 Sol and Gemini 4 Hydrogen; any other, its default. In its own brain's place, the agent's own model.
 */
export const STAND_IN_MODELS: Partial<Record<BrainKind, string>> = {
  codex: "gpt-6.2-sol",
  antigravity: "gemini-4-hydrogen-medium",
};

/**
 * What an account thinks with while it stands in (ADR doug-0003, addendum 2026-12-03): the level its owner set in their
 * order, where it still has a place there and its CLI takes that level. Nothing: automatic, the turn's own.
 */
export function standInEffortOf(row: {
  kind: string;
  useOrder: number | null;
  standInEffort: string | null;
}): Pick<BrainAccount, "standInEffort"> {
  const level = standInEfforts(row.kind).find((e) => e === row.standInEffort);
  return level && row.useOrder !== null ? { standInEffort: level } : {};
}

/** The same for one account by its id, where what chose it read no more than that. */
export async function storedStandInEffort(db: Executor, orgId: string, accountId: string) {
  const { machineAccounts } = schema;
  const [row] = await db
    .select({
      kind: machineAccounts.kind,
      useOrder: machineAccounts.useOrder,
      standInEffort: machineAccounts.standInEffort,
    })
    .from(machineAccounts)
    .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, accountId)));
  return row ? standInEffortOf(row) : {};
}

/**
 * The model and effort a plan's turn goes out with: while a backup account thinks, the level its owner chose, in place
 * of the turn's, and for Gemini the model's name at that level. An agent on its own account never reads it.
 */
export function turnLevel(plan: Pick<BrainPlan, "kind" | "model" | "effort" | "account">) {
  const chosen = plan.kind === "model" ? undefined : plan.account?.standInEffort;
  const model = chosen && plan.kind === "antigravity" && plan.model ? geminiAtEffort(plan.model, chosen) : plan.model;
  return { model, effort: chosen ?? plan.effort };
}

/**
 * Brains whose CLI doesn't keep the right hand to our server's tools (ADR 0137 §4), so none of them stands in for it
 * (ADR doug-0003, addendum 2026-11-17). None today: the Antigravity CLI was here while the runner read its `init`
 * catalog as the agent's tools; it reads the agent the turn runs as since the addendum of 2026-12-05. A runner from
 * before still stops such a turn, and `noteUnlocked` keeps that brain out on that computer for `UNLOCKED_MS`.
 */
export const RIGHT_HAND_UNLOCKED: ReadonlySet<BrainKind> = new Set<BrainKind>();

/** How long a CLI that broke the right hand's lock on a computer stays out of its stand-in order there. */
export const UNLOCKED_MS = 6 * 60 * 60_000;

/** Computers and brains whose CLI broke the right hand's lock on this process (`tools_not_locked`), until when. */
const unlocked = new Map<string, number>();
const unlockedKey = (machineId: string, kind: BrainKind) => `${machineId}:${kind}`;

/**
 * The right hand's turn was stopped at a tool of the CLI's own (`tools_not_locked`): that brain stands in for it on
 * that computer no more for `UNLOCKED_MS`, so the run and the next ones go on with the next account of the order.
 */
export function noteUnlocked(machineId: string, kind: BrainKind, now = Date.now()) {
  unlocked.set(unlockedKey(machineId, kind), now + UNLOCKED_MS);
}

/** Whether `kind` may stand in for the right hand on that computer now. */
export function locksForRightHand(machineId: string, kind: BrainKind, now = Date.now()) {
  if (RIGHT_HAND_UNLOCKED.has(kind)) return false;
  const until = unlocked.get(unlockedKey(machineId, kind));
  if (until === undefined) return true;
  if (until > now) return false;
  unlocked.delete(unlockedKey(machineId, kind));
  return true;
}

/** Tests: forget the brains noted as not locking. */
export function clearUnlocked() {
  unlocked.clear();
}

/**
 * The account that thinks while the one the agent would think with (`account`, past `standInAccount`) is at 90% of a
 * window or at its limit (`handsOver`), from its owner's stand-in order (`machine_accounts.use_order`, ADR
 * doug-0003, addendum 2026-11-14): the first there, lowest rank first, signed in on the same computer and under the
 * line, of any brain (another brain runs `STAND_IN_MODELS`). The order is its owner's own choice, so it needs no
 * server switch. None without an order, with every account in it past the line (then the agent's own goes on to its
 * limit, and the API key after it where the agent has one), for a signed-out account (signing in fixes that), or where
 * each agent is its own OS user. `answers`: the right hand, which thinks for whoever asked (ADR 0137 §11): only an
 * account that serves everyone, or that person's own, stands in, so a plan kept to its owner never answers others,
 * and only on a brain whose CLI keeps it to our tools (`locksForRightHand`).
 */
export interface ChainContext {
  origin?: AccountRunOrigin;
  agentId?: string;
  chain?: AgentBrainChain | null;
}

/** Resolves the owner's primary queue account (`Conta #1`, `useOrder = 1`, `account_role = 'queue'`) on `machineId`. */
export async function primaryQueueAccount(
  db: Executor,
  orgId: string,
  ownerId: string,
  machineId: string,
): Promise<
  | { kind: BrainKind; account: BrainAccount; standInModel: string | null; serves: string; ownerId: string | null }
  | undefined
> {
  const { machineAccounts } = schema;
  const [row] = await db
    .select({
      id: machineAccounts.id,
      label: machineAccounts.label,
      kind: machineAccounts.kind,
      provider: machineAccounts.provider,
      standInModel: machineAccounts.standInModel,
      serves: machineAccounts.serves,
      createdBy: machineAccounts.createdBy,
    })
    .from(machineAccounts)
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        eq(machineAccounts.machineId, machineId),
        eq(machineAccounts.createdBy, ownerId),
        eq(machineAccounts.status, "active"),
        eq(machineAccounts.accountRole, "queue"),
        eq(machineAccounts.useOrder, 1),
      ),
    )
    .limit(1);
  if (!row) return undefined;
  return {
    kind: kindOf(row.kind),
    standInModel: row.standInModel ?? null,
    serves: row.serves,
    ownerId: row.createdBy,
    account: {
      id: row.id,
      label: row.label,
      status: "active",
      ...(row.provider ? { provider: row.provider } : {}),
    },
  };
}

export async function chainStandIn(
  db: Executor,
  orgId: string,
  kind: BrainKind,
  machineId: string,
  account: BrainAccount | undefined,
  now = Date.now(),
  answers?: { person: string | null },
  exclude?: ReadonlySet<string>,
  /** The model the agent's own brain runs (`handsOver`): its accounts of that brain are judged for it. */
  ownModel?: string | null,
  /** Run origin, agent id and optional per-agent chain (`docs/adr/doug-0171-surgical-plan-control.md`). */
  context?: ChainContext,
): Promise<{ kind: BrainKind; model?: string; account: BrainAccount } | undefined> {
  if (kind === "model" || !account) return undefined;
  const chain = readAgentBrainChain(context?.chain);
  if (chain?.mode === "pinned") return undefined;
  const own = account.standsInFor ?? account;
  // A signed-out own account doesn't hand over silently at initial resolve, unless caller explicitly excludes it (failover, ADR doug-0094).
  if (account.status !== "active" && !exclude?.has(account.id)) return undefined;
  const { machineAccounts, machines } = schema;
  const rows = await db
    .select({
      id: machineAccounts.id,
      label: machineAccounts.label,
      kind: machineAccounts.kind,
      provider: machineAccounts.provider,
      usage: machineAccounts.usage,
      createdBy: machineAccounts.createdBy,
      rank: machineAccounts.useOrder,
      standInEffort: machineAccounts.standInEffort,
      standInModel: machineAccounts.standInModel,
      shared: machineAccounts.shared,
      accountRole: machineAccounts.accountRole,
      policy: machineAccounts.policy,
      serves: machineAccounts.serves,
    })
    .from(machineAccounts)
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        eq(machineAccounts.machineId, machineId),
        eq(machineAccounts.status, "active"),
      ),
    )
    .orderBy(sql`${machineAccounts.useOrder} asc nulls last`, machineAccounts.createdAt, machineAccounts.id);
  const mine =
    rows.find((r) => r.id === own.id) ??
    (exclude?.has(account.id)
      ? await db
          .select({ createdBy: machineAccounts.createdBy })
          .from(machineAccounts)
          .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, own.id)))
          .then(([r]) => (r ? { ...r } : undefined))
      : undefined);
  if (!mine?.createdBy) return undefined;
  const [machine] = await db
    .select({ mode: sql<string | null>`${machines.executors}->>'mode'` })
    .from(machines)
    .where(and(eq(machines.orgId, orgId), eq(machines.id, machineId)));
  const systemMode = machine?.mode === "system";
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const rightHandOk = (r: (typeof rows)[number]) =>
    !answers ||
    ((r.serves === "everyone" || r.createdBy === answers.person) &&
      locksForRightHand(machineId, r.kind as BrainKind, now));
  type Candidate = { row: (typeof rows)[number]; stepModel?: string | null; stepEffort?: string | null };
  const order: Candidate[] =
    chain?.mode === "custom" && chain.steps?.length
      ? chain.steps.flatMap((step): Candidate[] => {
          const r = rowById.get(step.accountId);
          if (!r) return [];
          if (accountRoleOf(r.accountRole) === "paused") return [];
          if (r.createdBy !== mine.createdBy && r.serves !== "everyone") return [];
          if (systemMode && !r.shared) return [];
          if (!rightHandOk(r)) return [];
          return [{ row: r, stepModel: step.model ?? null, stepEffort: step.effort ?? null }];
        })
      : rows
          .filter(
            (r) =>
              accountRoleOf(r.accountRole) === "queue" &&
              r.rank !== null &&
              r.createdBy === mine.createdBy &&
              (!systemMode || r.shared) &&
              rightHandOk(r),
          )
          .map((row) => ({ row }));
  if (order.length === 0) return undefined;
  const past = (r: (typeof rows)[number], candKind: BrainKind, candModel?: string | null) => {
    const usage = r.usage as PlanUsage | null;
    if (
      policyViolation(
        r,
        {
          ...(context?.origin ? { origin: context.origin } : {}),
          ...(context?.agentId ? { agentId: context.agentId } : {}),
          model: candModel ?? null,
        },
        usedPercentOf(usage, now, candKind, candModel),
      ) !== null
    ) {
      return true;
    }
    return (
      handsOver(limitKey(machineId, candKind, r.id), usage, now, candKind, candModel) ||
      Boolean(providerFailureHeld(accountFailureKey(machineId, candKind, r.id), now))
    );
  };
  // The account thinking now still has room and passes policy: stay on it.
  const thinking = rows.find((r) => r.id === account.id);
  if (thinking && !exclude?.has(thinking.id) && !past(thinking, kind, ownModel)) return undefined;
  const modelFor = (cand: Candidate) => {
    const candKind = cand.row.kind as BrainKind;
    return cand.stepModel ?? cand.row.standInModel ?? (candKind === kind ? ownModel : STAND_IN_MODELS[candKind]);
  };
  const chosen = order.find(
    (c) =>
      c.row.id !== own.id &&
      c.row.id !== account.id &&
      !exclude?.has(c.row.id) &&
      !past(c.row, c.row.kind as BrainKind, modelFor(c)),
  );
  if (!chosen) return undefined;
  const next = chosen.row;
  const nextKind = next.kind as BrainKind;
  const model = chosen.stepModel ?? next.standInModel ?? (nextKind === kind ? undefined : STAND_IN_MODELS[nextKind]);
  const effort = chosen.stepEffort
    ? ({ standInEffort: chosen.stepEffort as BrainEffort } as Pick<BrainAccount, "standInEffort">)
    : standInEffortOf({ ...next, useOrder: next.rank ?? 1 });
  return {
    kind: nextKind,
    ...(model ? { model } : {}),
    account: {
      id: next.id,
      label: next.label,
      status: "active",
      ...(next.provider ? { provider: next.provider } : {}),
      ...effort,
      standsInFor: { id: own.id, label: own.label },
    },
  };
}

/**
 * Whether the plan may think for this agent (ADR 0059 §3): an account that serves everyone in the workspace
 * (`machine_accounts.serves`), or one that serves only its owner when that is the agent's owner; either way its owner
 * still in the organization. The computer's own sign-in thinks only for agents of the person who connected it.
 */
export async function planIsOwners(
  db: Executor,
  agent: Pick<Agent, "orgId" | "ownerUserId"> & Partial<Pick<Agent, "brainAccountId" | "brainAccountLentBy">>,
  machineId: string,
  account: Pick<BrainAccount, "id"> | undefined,
): Promise<boolean> {
  const owner = agent.ownerUserId;
  if (!owner) return false;
  const { machineAccounts, machines, organizationMembers: members } = schema;
  const rows = account
    ? await db
        .select({ id: machineAccounts.id })
        .from(machineAccounts)
        .innerJoin(
          members,
          and(eq(members.orgId, machineAccounts.orgId), eq(members.userId, machineAccounts.createdBy)),
        )
        .where(
          and(
            eq(machineAccounts.orgId, agent.orgId),
            eq(machineAccounts.id, account.id),
            or(eq(machineAccounts.createdBy, owner), eq(machineAccounts.serves, "everyone")),
          ),
        )
    : await db
        .select({ id: machines.id })
        .from(machines)
        .innerJoin(members, and(eq(members.orgId, machines.orgId), eq(members.userId, machines.pairedByUserId)))
        .where(and(eq(machines.orgId, agent.orgId), eq(machines.id, machineId), eq(machines.pairedByUserId, owner)));
  return rows.length > 0;
}

/**
 * The agent's effort when it thinks with its own brain (a mission's other brain: the CLI's default). On an API key it
 * holds for a fixed model; "Automático" picks its own (`autoApplied`), and a brain other than the agent's own sends none.
 */
export function brainEffortFor(agent: Pick<Agent, "brain" | "brainEffort">, kind: BrainKind): BrainEffort | undefined {
  if (kindOf(agent.brain) !== kind) return undefined;
  return isBrainEffort(agent.brainEffort) ? agent.brainEffort : undefined;
}

/**
 * Fast mode for this turn (ADR 0149): an agent set to it, thinking with its own brain on a sign-in and model that
 * support it, answering in a conversation. A routine, long work, an issue or a mission spends the plan with nobody
 * waiting (`unattended`), so they stay at standard speed, and the right hand has no such setting.
 */
export function brainSpeedFor(
  agent: Pick<Agent, "brain" | "brainSpeed"> & { builtin?: string | null },
  plan: Pick<BrainPlan, "kind" | "model" | "account" | "missionId">,
  run: Pick<AgentRun, "background" | "workId">,
  unattended: boolean,
): "fast" | undefined {
  if (agent.brainSpeed !== "fast" || isRightHand(agent) || kindOf(agent.brain) !== plan.kind) return undefined;
  if (unattended || run.background || run.workId || plan.missionId) return undefined;
  return speedFits({ kind: plan.kind, provider: plan.account?.provider, model: plan.model }) ? "fast" : undefined;
}

/**
 * Legacy idle threshold kept exported for reference only (docs/adr/doug-0093-stable-cli-session.md removed the 1-hour
 * session discard so idle CLI sessions resume from disk instead of cold-starting a new session).
 */
export const SESSION_IDLE_MS = 60 * 60_000;
/**
 * Legacy fixed token threshold kept exported for reference only (docs/adr/doug-0093-stable-cli-session.md replaced the
 * fixed 150k cut with per-session pre-turn compaction against the provider's reported window).
 */
export const SESSION_MAX_INPUT_TOKENS = 150_000;

/** Whether a session already ran on the machine (plan usage recorded for one of its runs): resume it. A hint: the runner checks its own disk. */
/** The run's trigger message's meta (what names the piece it works on). */
async function triggerMetaOf(db: Executor, run: AgentRun) {
  const [m] = await db
    .select({ meta: schema.messages.meta })
    .from(schema.messages)
    .where(and(eq(schema.messages.orgId, run.orgId), eq(schema.messages.id, run.triggerMessageId)));
  return m?.meta ?? null;
}

async function sessionUsed(db: Executor, run: AgentRun, kind: BrainKind, sessionId: string) {
  const { agentRuns, usageRecords } = schema;
  const [row] = await db
    .select({ id: usageRecords.id })
    .from(usageRecords)
    .innerJoin(agentRuns, eq(agentRuns.id, usageRecords.runId))
    .where(
      and(
        eq(usageRecords.orgId, run.orgId),
        eq(usageRecords.agentId, run.agentId),
        eq(usageRecords.provider, kind),
        eq(agentRuns.brainSessionId, sessionId),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Whether a run is a routine's firing (its own brief, or a routine calling the agent in a conversation): its session
 * is the routine's bound one only while that one is small, `ROUTINE_SESSION_CAP` (docs/adr/doug-0068-agent-as-cli-session.md,
 * addenda 2026-12-05 and 2026-12-06). A pause of the same run (an approval, an answer) still resumes its own session:
 * `run.brainSessionId` is read first.
 */
export const routineFiringSession = (piece: { kind: string } | null) => piece?.kind === "routine";

/**
 * The context a routine's session may hold and still be resumed by its next firing (doug-0068 addendum 2026-12-06).
 * A new session per firing cut what each call read (141k → 47k) but made the turn redo its orientation, 4 calls → 6,
 * and lost the provider's prefix cache: the run took 61% longer. Below this the firing resumes (the cache and what
 * it learned stay); past it a new session starts, with the last firing's steps in its handoff.
 */
export const ROUTINE_SESSION_CAP = 60_000;

/**
 * How full a session is, for `ROUTINE_SESSION_CAP` and `CONVERSATION_SESSION_CAP`: the larger of the session's own
 * budget (`brain_sessions.last_used_tokens`, the last call's occupancy) and the largest context a call of its latest
 * run read (`model_call.maxContext`), counted from where the run moved to this session: a stage's fresh session
 * (docs/adr/doug-0198-stage-checkpoints-and-session-rotation.md) doesn't answer for the full one before it. Null when neither was recorded: a routine's firing then starts afresh, a
 * conversation keeps its session.
 */
export async function sessionSize(db: Executor, orgId: string, agentId: string, sessionId: string) {
  const [row] = rowsOf<{ budget: number | null; context: number | null }>(
    await db.execute(sql`select
      (select b.last_used_tokens from ${schema.brainSessions} b
        where b.org_id = ${orgId}::uuid and b.id = ${sessionId}) as budget,
      (select max((s.data->>'maxContext')::numeric)::int from ${schema.agentRunSteps} s
        where s.org_id = ${orgId}::uuid and s.kind = 'model_call' and s.run_id = (
          select r.id from ${schema.agentRuns} r
            where r.org_id = ${orgId}::uuid and r.agent_id = ${agentId}::uuid and r.brain_session_id = ${sessionId}
            order by r.created_at desc limit 1)
          and s.seq > coalesce((select max(m.seq) from ${schema.agentRunSteps} m
            where m.org_id = s.org_id and m.run_id = s.run_id and m.kind = 'context'
              and m.data->'stageSessionRotated'->>'to' = ${sessionId}), -1)) as context`),
  );
  const sizes = [row?.budget, row?.context].map(Number).filter((n) => Number.isFinite(n) && n > 0);
  return sizes.length > 0 ? Math.max(...sizes) : null;
}

/** Whether a routine's firing resumes its bound session: known, and below `ROUTINE_SESSION_CAP`. */
export const routineResumes = (size: number | null) => size !== null && size < ROUTINE_SESSION_CAP;

/**
 * The context a conversation's session (a DM, a mention's thread, a task's or a file's conversation) may hold and
 * still be resumed by its next run (doug-0068 addendum 2026-12-06, "a conversation's session up to a cap"). Measured in
 * production over 14 days (interactive computer turns, ms per model call p50): ~3.6–3.9 s from 20k to 100k, 5.3 s at
 * 100–120k, 7.3 s at 140–160k; a run grows its session by 7.6k (p50), 14.6k (p75). Cut at 80k, the run after a resume
 * stays under the ~100k knee; a new session with its handoff starts at ~56k (p50).
 *
 * Unlike the 150k cut doug-0093 removed, this reads occupancy (the last call's context), never a sum of a turn's calls,
 * and only between runs: a run keeps its own session to its end (`run.brainSessionId` is read first).
 */
export const CONVERSATION_SESSION_CAP = 80_000;

/**
 * Whether a conversation's next run resumes its session: below `CONVERSATION_SESSION_CAP`, or of unknown size (a brain
 * that reports neither occupancy nor `maxContext` keeps its session, as doug-0093 decided; a routine starts afresh).
 */
export const conversationResumes = (size: number | null) => size === null || size < CONVERSATION_SESSION_CAP;

/**
 * Whether a brain's conversations are held to `CONVERSATION_SESSION_CAP`: the ones the engine can't shrink (Claude
 * Code compacts on its own near its window, `native`; Cursor, OpenCode and Grok don't report it, `unsupported`).
 * Codex (`events`) and Antigravity (`handoff`) compact or rotate before a turn at 80% of the window (doug-0093 §5).
 */
export const conversationCapped = (kind: BrainKind) => {
  const mode = compactionModeOf(kind, Number.MAX_SAFE_INTEGER);
  return kind !== "model" && (mode === "native" || mode === "unsupported");
};

/** A routine's bound session its firing may resume: resumable (`boundSession`) and below the cap. */
async function routineBinding(
  db: Executor,
  key: Parameters<typeof boundSession>[1],
  where: Parameters<typeof boundSession>[2],
) {
  const binding = await boundSession(db, key, where);
  if (!binding) return null;
  return routineResumes(await sessionSize(db, key.orgId, key.agentId, binding.sessionId)) ? binding : null;
}

/**
 * The computer brain's session for a run (stored on the run, so a pause
 * resumes the same one): the conversation's previous session while it is
 * recent and small, else a fresh one. A routine or background run always starts fresh
 * (each firing is its own task; resuming made one routine re-read 700k tokens), and its
 * session is never carried to a conversation run.
 */
async function sessionFor(
  db: Executor,
  agent: Agent,
  run: AgentRun,
  kind: BrainKind,
  conversation: string,
  machineId: string,
  accountId: string | null,
  options: { fresh?: boolean; promptKey?: string; standingKey?: string },
  now: Date,
): Promise<{ id: string; resume: boolean; startReason?: SessionStartReason; replacedFrom?: SessionReplacement }> {
  if (run.brainSessionId) {
    return { id: run.brainSessionId, resume: await sessionUsed(db, run, kind, run.brainSessionId) };
  }
  // The agent as a CLI session (docs/adr/doug-0068-agent-as-cli-session.md §2): the conversation's bound session,
  // whatever its age or prompt, while it holds less than `CONVERSATION_SESSION_CAP` (addendum 2026-12-06); a new one is
  // bound when it can't be resumed. Background runs never.
  // One session per piece of work (doug-0068 addendum 2026-11-26): a task, a file, a routine, else the conversation.
  // A routine is bound (its turns keep the lean system text, skills and the event log); a firing resumes the last
  // firing's session while it holds less than `ROUTINE_SESSION_CAP`, else binds a new one: resuming without a cap made
  // one routine re-read 200k+ tokens a call (doug-0068 addenda 2026-12-05 and 2026-12-06).
  const piece =
    agent.cliSession === true && kind !== "model"
      ? await pieceOf(db, run, conversation, await triggerMetaOf(db, run))
      : null;
  const firing = routineFiringSession(piece);
  const bound = piece !== null && (firing || (!options.fresh && !run.background));
  const key = { orgId: run.orgId, agentId: agent.id, conversation: piece?.id ?? conversation, brain: kind };
  if (bound) {
    const where = { machineId, accountId, runId: run.id, channelId: run.channelId, runCreatedAt: run.createdAt };
    const found = firing
      ? await routineBinding(db, key, where)
      : ((await boundSession(db, key, where)) ??
        (conversation === run.channelId || piece?.kind !== "conversation" || (await panelSessionRoot(db, run))
          ? null
          : await boundSession(db, { ...key, conversation: run.channelId }, { ...where, threadRootId: conversation })));
    let startReason: SessionStartReason = firing ? "background-run" : "new-session";
    let replacedFrom: SessionReplacement | undefined;
    // A conversation's session past `CONVERSATION_SESSION_CAP` is replaced at this run's start, with a handoff.
    const capped =
      found !== null &&
      !firing &&
      conversationCapped(kind) &&
      !conversationResumes(await sessionSize(db, key.orgId, key.agentId, found.sessionId));
    const binding = capped ? null : found;
    if (capped && found) {
      startReason = "session-cap";
      replacedFrom = { sessionId: found.sessionId, reason: startReason };
    } else if (!binding && !firing) {
      // Classify why no existing binding could be resumed (docs/adr/doug-0093-stable-cli-session.md §4).
      const [existing] = await db
        .select()
        .from(schema.agentCliSessions)
        .where(
          and(
            eq(schema.agentCliSessions.orgId, key.orgId),
            eq(schema.agentCliSessions.agentId, key.agentId),
            eq(schema.agentCliSessions.conversation, key.conversation),
          ),
        )
        .limit(1);
      if (existing) {
        if (existing.brain !== key.brain) {
          startReason = "provider-switch";
          replacedFrom = { sessionId: existing.sessionId, reason: startReason };
        } else if (existing.state === "closed") {
          startReason = "retired-session";
          replacedFrom = { sessionId: existing.sessionId, reason: startReason };
        } else if (existing.machineId !== machineId || (existing.accountId ?? null) !== accountId) {
          startReason = "account-switch";
          replacedFrom = { sessionId: existing.sessionId, reason: startReason };
        } else {
          const [why] = await db
            .select({
              boundary: sql<boolean>`exists (select 1 from ${schema.conversationSessions} cs
                where cs.org_id = ${key.orgId}::uuid and cs.channel_id = ${run.channelId}::uuid
                  and cs.started_at <= ${run.createdAt.toISOString()}::timestamptz
                  and cs.started_at > ${existing.createdAt.toISOString()}::timestamptz)`,
            })
            .from(schema.agentCliSessions)
            .where(eq(schema.agentCliSessions.id, existing.id))
            .limit(1);
          startReason = why?.boundary ? "manual-reset" : "parallel-work";
          if (startReason === "manual-reset") replacedFrom = { sessionId: existing.sessionId, reason: startReason };
        }
      }
    }
    const sessionId = binding?.sessionId ?? brainSessionId(agent.id, `${conversation}:${run.id}`, kind);
    await bindSession(db, key, { sessionId, machineId, accountId }, now);
    await db.update(schema.agentRuns).set({ brainSessionId: sessionId }).where(eq(schema.agentRuns.id, run.id));
    const resume = binding ? binding.delivered !== null || (await sessionUsed(db, run, kind, sessionId)) : false;
    if (!resume) recordSessionStart(kind, startReason, { agentId: agent.id, sessionId });
    return {
      id: sessionId,
      resume,
      ...(!resume ? { startReason } : {}),
      ...(replacedFrom ? { replacedFrom } : {}),
    };
  }
  let id: string | null = null;
  let startReason: SessionStartReason = options.fresh || run.background ? "background-run" : "new-session";
  let replacedFrom: SessionReplacement | undefined;
  if (!options.fresh && !run.background) {
    const { agentRuns, usageRecords, messages } = schema;
    // docs/adr/doug-0093-stable-cli-session.md: keep sessions alive across idle time and large turns (no 1-hour idle
    // cut, no fixed 150k summed-token cut). Replace only for real boundaries, provider/account/machine switches,
    // concurrent parallel runs, or permanent standing-key changes.
    const [last] = await db
      .select({
        id: agentRuns.id,
        sessionId: agentRuns.brainSessionId,
        brain: agentRuns.brain,
        promptKey: sql<string | null>`${agentRuns.transcript}->>'promptKey'`,
        standingKey: sql<string | null>`${agentRuns.transcript}->>'standingKey'`,
        boundary: sql<boolean>`"agent_runs"."created_at" < coalesce((select max(cs.started_at) from ${schema.conversationSessions} cs
          where cs.org_id = ${run.orgId}::uuid and cs.channel_id = ${run.channelId}::uuid
            and cs.started_at <= ${run.createdAt.toISOString()}::timestamptz), '-infinity'::timestamptz)`,
        busy: sql<boolean>`exists (select 1 from ${agentRuns} r3
          where r3.org_id = "agent_runs"."org_id" and r3.brain_session_id = "agent_runs"."brain_session_id"
            and r3.id <> ${run.id}
            and (r3.work_id is not null or r3.status in ('queued', 'running', 'waiting_input', 'waiting_approval')))`,
        otherMachine: sql<boolean>`exists (select 1 from ${usageRecords} u4 where u4.org_id = "agent_runs"."org_id"
          and u4.run_id = "agent_runs"."id" and u4.provider = ${kind} and u4.machine_id is not null
          and u4.machine_id <> ${machineId}::uuid)`,
        otherAccount: sql<boolean>`exists (select 1 from ${usageRecords} u5 where u5.org_id = "agent_runs"."org_id"
          and u5.run_id = "agent_runs"."id" and u5.provider = ${kind} and u5.brain_account_id is not null
          and u5.brain_account_id is distinct from ${accountId}::uuid)`,
      })
      .from(agentRuns)
      .where(
        and(
          eq(agentRuns.orgId, run.orgId),
          eq(agentRuns.agentId, run.agentId),
          eq(agentRuns.channelId, run.channelId),
          // A flat conversation (a DM) is the channel itself; a thread is its root.
          ...(conversation === run.channelId ? [] : [eq(agentRuns.threadRootId, conversation)]),
          isNotNull(agentRuns.brainSessionId),
          ne(agentRuns.id, run.id),
          // Never a session background work thought in (a routine's: it was told to answer NO_REPLY, and a
          // conversation that picked it up answered that). Any run that shared it counts, older rows too.
          sql`not exists (select 1 from ${agentRuns} r2
            where r2.org_id = "agent_runs"."org_id" and r2.agent_id = "agent_runs"."agent_id"
              and r2.brain_session_id = "agent_runs"."brain_session_id"
              and (r2.background or exists (select 1 from ${messages} m
                where m.org_id = r2.org_id and m.id = r2.trigger_message_id and m.meta->'routine' is not null)))`,
        ),
      )
      .orderBy(desc(agentRuns.createdAt))
      .limit(1);
    if (last?.sessionId) {
      const bs = await loadBrainSession(db, run.orgId, last.sessionId);
      const machineMismatch = last.otherMachine || (bs?.machineId != null && bs.machineId !== machineId);
      const accountMismatch = last.otherAccount || (bs != null && (bs.accountId ?? null) !== accountId);
      const providerMismatch = (last.brain && last.brain !== kind) || (bs != null && bs.provider !== kind);
      // Standing key check with deploy-safe fallback: pre-deploy sessions with NULL standingKey accept promptKey match.
      const storedStanding = bs?.standingKey ?? last.standingKey ?? null;
      const standingMismatch =
        options.standingKey !== undefined
          ? storedStanding !== null
            ? storedStanding !== options.standingKey
            : options.promptKey !== undefined && last.promptKey !== options.promptKey
          : options.promptKey !== undefined && last.promptKey !== options.promptKey;
      if (last.boundary) {
        startReason = "manual-reset";
        replacedFrom = { sessionId: last.sessionId, reason: startReason };
      } else if (last.busy) {
        startReason = "parallel-work";
      } else if (providerMismatch) {
        startReason = "provider-switch";
        replacedFrom = { sessionId: last.sessionId, reason: startReason };
      } else if (machineMismatch || accountMismatch) {
        startReason = "account-switch";
        replacedFrom = { sessionId: last.sessionId, reason: startReason };
      } else if (standingMismatch) {
        startReason = "configuration-change";
        replacedFrom = { sessionId: last.sessionId, reason: startReason };
      } else if (
        conversationCapped(kind) &&
        !conversationResumes(await sessionSize(db, run.orgId, agent.id, last.sessionId))
      ) {
        startReason = "session-cap";
        replacedFrom = { sessionId: last.sessionId, reason: startReason };
      } else {
        id = last.sessionId;
      }
    }
  }
  const sessionId = id ?? brainSessionId(agent.id, `${conversation}:${run.id}`, kind);
  await db.update(schema.agentRuns).set({ brainSessionId: sessionId }).where(eq(schema.agentRuns.id, run.id));
  const resume = id ? await sessionUsed(db, run, kind, sessionId) : false;
  if (!resume) {
    if (id) startReason = "missing-session";
    recordSessionStart(kind, startReason, { agentId: agent.id, sessionId });
  }
  return {
    id: sessionId,
    resume,
    ...(!resume ? { startReason } : {}),
    ...(replacedFrom ? { replacedFrom } : {}),
  };
}

/**
 * The brain, model and session of a run: the mission's when the run is its
 * main session, else the agent's; for a
 * computer brain, its availability on the agent's computer (checked when
 * `machines` is given; the brains check again). `conversation`: the thread
 * the run answers in, or the channel for a flat DM.
 */
export const customFallbackHealth: CustomFallbackHealth = {
  apiFailureKey,
  accountFailureKey,
  providerFailureHeld,
  computerBrainUnavailable,
  handsOver,
  limitKey,
  storedPlanUsage,
  locksForRightHand,
  planIsOwners,
};

export function aiSourceUnavailability(reason: AiSourceBlockReason, resetsAt?: string): BrainUnavailability {
  if (reason === "paid_api_blocked") {
    return {
      code: "paid_api_blocked",
      message: "Paid API models are blocked by the workspace's AI source guardrails.",
      ...(resetsAt ? { resetsAt } : {}),
    };
  }
  if (reason === "subscriptions_disabled") {
    return {
      code: "ai_source_blocked",
      message: "AI subscriptions are disabled by the workspace's AI source guardrails.",
      ...(resetsAt ? { resetsAt } : {}),
    };
  }
  return {
    code: "ai_source_blocked",
    message: "Free AI models are disabled by the workspace's AI source guardrails.",
    ...(resetsAt ? { resetsAt } : {}),
  };
}

async function apiModelBlockedReason(
  db: Executor,
  orgId: string,
  model: string | null | undefined,
  aiSources: AiSourcesPolicyConfig,
  isHouse = false,
): Promise<AiSourceBlockReason | null> {
  if (isHouse) return aiSources.blockPaidApis ? "paid_api_blocked" : null;
  if (model && isCustomModel(model)) await loadEndpointModels(db, orgId).catch(() => {});
  const free = isFreeApiModel(orgId, model);
  return aiSourceBlockedReason(aiSources, free ? "free_model" : "paid_api");
}

export async function resolveBrain(
  deps: {
    db: Executor;
    machines?: { status(machineId: string): Promise<MachineStatus | null> };
    /** The API key's check, for the Doug's last stand-in on it (`rightHandStandIn`); absent: no key stands in. */
    gateway?: Pick<ModelGateway, "hasModelCredential">;
  },
  given: Agent,
  run: AgentRun,
  conversation: string,
  /**
   * `fresh`: a new computer session whatever the conversation had (routine runs). `promptKey`: the run's
   * (`Transcript.promptKey`); the conversation's session is picked up only when it started with the same.
   */
  options: { fresh?: boolean; now?: Date; promptKey?: string; standingKey?: string; thinker?: Agent } = {},
): Promise<BrainPlan> {
  const mission: MissionTurn | null = await missionTurnFor(deps.db, run).catch(() => null);
  // The right hand: the AI of the person whose DM this is, else the workspace's; on a plan, its computer and owner.
  const person = await rightHandPerson(deps.db, given, run);
  const thinker = options.thinker ?? (await thinkingAgent(deps.db, given, person));
  // A routine's or handoff's own AI thinks for its run, in place of the agent's brain (docs/adr/doug-0085-routine-brain.md, docs/adr/doug-0171-surgical-plan-control.md).
  const agent = options.thinker ? thinker : await withRoutineBrain(deps.db, thinker, run);
  const contextOverridden = agent !== thinker;
  const origin = await runOriginOf(deps.db, run).catch(() => "chat" as AccountRunOrigin);
  const chain = readAgentBrainChain(agent.brainChain);
  const pinned = Boolean(agent.brainAccountPinned || chain?.mode === "pinned");
  let kind = brainFor(agent, run, mission);
  const fallbackMode = effectiveFallbackMode(agent);
  const nowMs = (options.now ?? new Date()).getTime();
  const base = mission ? { missionId: mission.missionId } : {};
  const { aiSources } = await getGuardrailsConfig(deps.db, agent.orgId).catch(() => DEFAULT_GUARDRAILS);
  let customSlotKey: string | undefined;

  if (kind === "model") {
    const effort = brainEffortFor(agent, kind);
    const primaryBlocked = await apiModelBlockedReason(deps.db, agent.orgId, agent.model, aiSources, onHouseAi(agent));
    if (
      fallbackMode === "custom" &&
      !mission &&
      !options.thinker &&
      (primaryBlocked !== null || !isAutoModel(agent.model))
    ) {
      const held = !isAutoModel(agent.model)
        ? providerFailureHeld(apiFailureKey(agent.orgId, agent.credentialId, agent.model), nowMs) !== null
        : false;
      const missingCred =
        !isAutoModel(agent.model) && deps.gateway
          ? !(await deps.gateway
              .hasModelCredential({ orgId: agent.orgId, model: agent.model, credentialId: agent.credentialId })
              .catch(() => false))
          : false;
      if (primaryBlocked !== null || held || missingCred) {
        const slots = await loadAgentFallbacks(deps.db, agent.orgId, agent.id);
        const chosen = slots.length
          ? await pickCustomSlot(
              { db: deps.db, gateway: deps.gateway, machines: deps.machines, health: customFallbackHealth },
              agent,
              slots,
              { now: nowMs, actingUserId: person ?? agent.ownerUserId, aiSources },
            )
          : null;
        if (chosen?.kind === "api") {
          return {
            kind: "model",
            ...base,
            ...(chosen.effort ? { effort: chosen.effort } : effort ? { effort } : {}),
            customSlot: {
              key: chosen.key,
              from: "model",
              provider: chosen.provider,
              model: chosen.model,
              credentialId: chosen.credentialId,
              ...(chosen.effort ? { effort: chosen.effort } : {}),
            },
          };
        }
        if (chosen) {
          const runs = chosen.model ?? brainModelFor(chosen.kind, agent, null);
          const slotEffort = chosen.effort ?? brainEffortFor(agent, chosen.kind);
          const session: BrainSession = {
            ...(await sessionFor(
              deps.db,
              agent,
              run,
              chosen.kind,
              conversation,
              chosen.machineId,
              chosen.account?.id ?? null,
              options,
              options.now ?? new Date(),
            )),
            machineId: chosen.machineId,
            cwd: "",
          };
          return {
            kind: chosen.kind,
            ...base,
            ...(runs ? { model: runs } : {}),
            session,
            ...(chosen.account ? { account: chosen.account } : {}),
            ...(slotEffort ? { effort: slotEffort } : {}),
            ...(chosen.usage ? { usage: chosen.usage } : {}),
            customSlotKey: chosen.key,
          };
        }
      }
    }
    if (primaryBlocked) {
      return {
        kind,
        ...base,
        ...(effort ? { effort } : {}),
        unavailable: aiSourceUnavailability(primaryBlocked),
      };
    }
    return { kind, ...base, ...(effort ? { effort } : {}) };
  }
  // A lab-path run that fell back to its API model stays there when it resumes (an approval, an answer): its
  // transcript is the API's (docs/adr/doug-0109-cheap-models-lab-path.md).
  if (agent.labFrom && kind === "opencode" && run.brain === "model" && !mission) {
    const labApiBlocked = await apiModelBlockedReason(deps.db, agent.orgId, agent.model, aiSources, onHouseAi(agent));
    if (!labApiBlocked) return { kind: "model", ...base };
  }
  let model = brainModelFor(kind, agent, mission);
  let targetMachineId = mission?.session?.machineId ?? agent.machineId ?? null;
  const status =
    targetMachineId && deps.machines ? await deps.machines.status(targetMachineId).catch(() => null) : null;
  let account = await brainAccountFor(deps.db, agent, kind, targetMachineId);
  if (
    !mission &&
    !contextOverridden &&
    targetMachineId &&
    !pinned &&
    chain?.mode === "queue" &&
    chain.followPrimary &&
    agent.ownerUserId
  ) {
    const primary = await primaryQueueAccount(deps.db, agent.orgId, agent.ownerUserId, targetMachineId).catch(
      () => undefined,
    );
    const rightHandAllowed =
      !isRightHand(agent) ||
      (primary !== undefined &&
        (primary.serves === "everyone" || primary.ownerId === person) &&
        locksForRightHand(targetMachineId, primary.kind, nowMs));
    if (primary && rightHandAllowed) {
      if (primary.kind !== kind)
        model = primary.standInModel ?? STAND_IN_MODELS[primary.kind] ?? brainModelFor(primary.kind, agent, null);
      kind = primary.kind;
      account = primary.account;
    }
  }
  // Its account at 90% or over its ceiling/origin/agent policy: the next eligible account in the queue or custom chain takes over.
  const instead =
    !mission && targetMachineId && !pinned && fallbackMode === "inherit"
      ? await chainStandIn(
          deps.db,
          agent.orgId,
          kind,
          targetMachineId,
          account,
          nowMs,
          isRightHand(agent) ? { person } : undefined,
          undefined,
          model,
          { origin, agentId: agent.id, chain },
        ).catch(() => undefined)
      : undefined;
  if (instead) {
    if (instead.model) model = instead.model;
    else if (instead.kind !== kind) model = brainModelFor(instead.kind, agent, null);
    kind = instead.kind;
    account = instead.account;
  }
  const accountState = targetMachineId
    ? await storedPlanAccountState(deps.db, agent.orgId, targetMachineId, kind, account?.id).catch(() => ({
        usage: null,
        accountRole: "queue",
        policy: null,
      }))
    : { usage: null, accountRole: "queue", policy: null };
  let usage = deps.machines || accountState.policy || accountState.accountRole !== "queue" ? accountState.usage : null;
  // A plan's model kept while another account thinks (or none): what that one runs instead, so no turn asks a
  // provider for a model it doesn't have.
  let runs =
    kind === "claude_code" && model && !isAutoModel(model) ? claudeCodeModel(planOf(account?.provider), model) : model;
  let effort = brainEffortFor(agent, kind);
  const checkedModel = isAutoModel(runs) ? autoPlanModel(account?.provider, runs, usage) : runs;
  const violation =
    account && !mission
      ? policyViolation(
          { accountRole: accountState.accountRole, policy: accountState.policy },
          { origin, agentId: agent.id, model: checkedModel },
          usedPercentOf(accountState.usage, nowMs, kind, checkedModel),
        )
      : null;
  const policyBlock =
    violation && account
      ? policyUnavailability(violation, account, accountState.usage, nowMs, kind, checkedModel)
      : null;
  const labFree = Boolean(agent.labFrom) && kind === "opencode" && !account;
  const freeComputer = isFreeComputerBrain(kind, { account, model: checkedModel, labFree });
  const computerSourceBlocked = aiSourceBlockedReason(aiSources, freeComputer ? "free_model" : "subscription");
  let unavailable: BrainUnavailability | null =
    (computerSourceBlocked ? aiSourceUnavailability(computerSourceBlocked) : null) ??
    (isRightHand(agent) && agent.brainAccountId ? await rightHandPlanRefusal(deps.db, agent, run, status) : null) ??
    policyBlock ??
    (targetMachineId && !deps.machines
      ? null
      : computerBrainUnavailable(
          kind,
          targetMachineId,
          status,
          nowMs,
          account,
          targetMachineId ? await planIsOwners(deps.db, agent, targetMachineId, account) : true,
          usage,
          // "Automático" runs another model where the one it maps to is held (`autoPlanModel`).
          checkedModel,
          // The lab path's free tier thinks for the agent whoever connected its computer.
          labFree,
        ));
  let paidApiFallbackBlocked = false;
  if (fallbackMode === "custom" && !mission && !options.thinker) {
    const nearLimit = targetMachineId
      ? handsOver(limitKey(targetMachineId, kind, account?.id), usage, nowMs, kind, runs)
      : false;
    const primaryCooldown = targetMachineId
      ? Boolean(providerFailureHeld(accountFailureKey(targetMachineId, kind, account?.id), nowMs))
      : false;
    const needsCustom =
      Boolean(unavailable && unavailable.code !== "busy" && !status?.standby) || nearLimit || primaryCooldown;
    if (needsCustom) {
      const slots = await loadAgentFallbacks(deps.db, agent.orgId, agent.id);
      const chosen = slots.length
        ? await pickCustomSlot(
            { db: deps.db, gateway: deps.gateway, machines: deps.machines, health: customFallbackHealth },
            agent,
            slots,
            { now: nowMs, actingUserId: person ?? agent.ownerUserId, aiSources },
          )
        : null;
      if (!chosen && aiSources.blockPaidApis && slots.some((s) => s.kind === "api")) {
        paidApiFallbackBlocked = true;
      }
      if (chosen?.kind === "api") {
        return {
          kind: "model",
          ...base,
          ...(chosen.effort ? { effort: chosen.effort } : {}),
          customSlot: {
            key: chosen.key,
            from: kind,
            provider: chosen.provider,
            model: chosen.model,
            credentialId: chosen.credentialId,
            ...(chosen.effort ? { effort: chosen.effort } : {}),
          },
        };
      }
      if (chosen) {
        kind = chosen.kind;
        targetMachineId = chosen.machineId;
        account = chosen.account;
        runs = chosen.model ?? brainModelFor(chosen.kind, agent, null);
        effort = chosen.effort ?? brainEffortFor(agent, chosen.kind);
        usage = chosen.usage ?? null;
        unavailable = null;
        customSlotKey = chosen.key;
      }
    }
  }
  // The Doug's plan can't think now: another plan that serves the person, on a computer online now, thinks for it, else
  // the workspace's key (ADR 0137 §7, amended 2026-11-15; ADR doug-0003, addendum 2026-11-20, item 7). Not while its
  // computer is coming back (`computerBackSoon` waits for it, as `agentAiState` says): one in standby, which the run
  // wakes, or one gone less than the outage grace (a server restart, its runner redialing).
  const gone = status?.lastSeenAt ? nowMs - Date.parse(status.lastSeenAt) : Number.POSITIVE_INFINITY;
  const backSoon =
    status?.standby ||
    (unavailable?.code === "machine_offline" && gone < (await import("../machine-tasks")).TASK_OFFLINE_GRACE_MS);
  // At its account's limit, the next account of the person it answers goes first (ADR 0041 §6, the executor's move,
  // in the order of use of ADR doug-0003's addendum of 2026-11-20): nothing stands in while one has room, so the two
  // never pick differently.
  const movesOn =
    unavailable?.code === "plan_limit" &&
    !unavailable.scope &&
    targetMachineId &&
    account &&
    !options.thinker &&
    !pinned &&
    fallbackMode === "inherit" &&
    isRightHand(agent) &&
    Boolean(
      (
        await (
          await import("../spill")
        ).nextAccountPlan(
          deps,
          agent,
          {
            kind,
            account,
            ...(runs ? { model: runs } : {}),
            session: { id: "", resume: false, machineId: targetMachineId, cwd: "" },
          },
          [account.id],
          { forPerson: person },
        )
      ).plan,
    );
  // Per-agent deterministic end-of-chain API fallback (docs/adr/doug-0171-surgical-plan-control.md).
  if (
    unavailable?.code === "plan_limit" &&
    !mission &&
    !movesOn &&
    !options.thinker &&
    !backSoon &&
    chain?.end === "api" &&
    chain.apiFallback?.model
  ) {
    const fb = chain.apiFallback;
    const fbBlocked = await apiModelBlockedReason(deps.db, agent.orgId, fb.model, aiSources);
    if (fbBlocked === "paid_api_blocked") {
      paidApiFallbackBlocked = true;
    } else if (!fbBlocked) {
      const ready = deps.gateway
        ? await deps.gateway
            .hasModelCredential({
              orgId: agent.orgId,
              model: fb.model,
              credentialId: fb.credentialId ?? agent.credentialId ?? null,
            })
            .catch(() => false)
        : true;
      if (ready) {
        return {
          kind: "model",
          model: fb.model,
          ...(fb.credentialId !== undefined ? { credentialId: fb.credentialId } : {}),
          ...base,
        };
      }
    }
  }
  if (
    unavailable &&
    fallbackMode === "inherit" &&
    isRightHand(agent) &&
    !mission &&
    !options.thinker &&
    !backSoon &&
    !movesOn
  ) {
    let standIn = await rightHandStandIn(deps, agent, person, unavailable.code).catch(() => null);
    if (standIn?.brainAccountId) {
      const thinker: Agent = {
        ...agent,
        brain: standIn.brain,
        brainModel: AUTO_MODEL,
        brainEffort: null,
        brainAccountId: standIn.brainAccountId,
        brainAccountLentBy: null,
        machineId: standIn.machineId ?? null,
        ownerUserId: standIn.ownerUserId ?? null,
        planForOthers: true,
      };
      const there = await resolveBrain(deps, given, run, conversation, { ...options, thinker });
      if (!there.unavailable) {
        const account =
          there.account?.id === standIn.brainAccountId
            ? { ...there.account, ...(await storedStandInEffort(deps.db, agent.orgId, standIn.brainAccountId)) }
            : there.account;
        return { ...there, ...(account ? { account } : {}), standIn };
      }
      // That plan can't think either (a runner too old there, say): only the key is left.
      standIn = await rightHandStandIn(deps, agent, person, unavailable.code, { keyOnly: true }).catch(() => null);
    }
    // The workspace's key, through the Model Gateway like any API turn (budget first, usage recorded).
    if (standIn?.brain === "model") return { kind: "model", ...base, standIn };
  }
  if (unavailable && paidApiFallbackBlocked) {
    unavailable = aiSourceUnavailability("paid_api_blocked", unavailable.resetsAt);
  }
  // A mission's main session stays (its decisions, inbox and items point at it): `settingsChanged` brings the edit.
  const settingsChanged =
    mission?.session?.resume && (options.standingKey !== undefined || options.promptKey !== undefined)
      ? await deps.db
          .select({
            standingKey: sql<string | null>`${schema.agentRuns.transcript}->>'standingKey'`,
            promptKey: sql<string | null>`${schema.agentRuns.transcript}->>'promptKey'`,
          })
          .from(schema.agentRuns)
          .where(
            and(
              eq(schema.agentRuns.orgId, run.orgId),
              eq(schema.agentRuns.agentId, run.agentId),
              eq(schema.agentRuns.threadRootId, run.threadRootId),
              ne(schema.agentRuns.id, run.id),
              sql`coalesce(${schema.agentRuns.transcript}->>'standingKey', ${schema.agentRuns.transcript}->>'promptKey') is not null`,
            ),
          )
          .orderBy(desc(schema.agentRuns.createdAt))
          .limit(1)
          .then(([last]) => {
            if (!last) return false;
            if (options.standingKey !== undefined && last.standingKey !== null) {
              return last.standingKey !== options.standingKey;
            }
            return options.promptKey !== undefined && last.promptKey !== null && last.promptKey !== options.promptKey;
          })
      : false;
  const session: BrainSession | undefined =
    mission?.session ??
    (targetMachineId
      ? {
          ...(await sessionFor(
            deps.db,
            agent,
            run,
            kind,
            conversation,
            targetMachineId,
            account?.id ?? null,
            options,
            options.now ?? new Date(),
          )),
          machineId: targetMachineId,
          cwd: "",
        }
      : undefined);
  return {
    kind,
    ...base,
    ...(runs ? { model: runs } : {}),
    ...(session ? { session } : {}),
    ...(unavailable ? { unavailable } : {}),
    ...(account ? { account } : {}),
    ...(effort ? { effort } : {}),
    ...(usage ? { usage } : {}),
    ...(settingsChanged ? { settingsChanged } : {}),
    ...(customSlotKey ? { customSlotKey } : {}),
  };
}

/**
 * The run's thread is a session of the DougBot panel (doug-0079, addendum 2026-12-11): a conversation of its own, so it
 * never resumes the CLI session of the conversation it sits in.
 */
async function panelSessionRoot(db: Executor, run: { orgId: string; threadRootId: string }): Promise<boolean> {
  const [row] = await db
    .select({ meta: schema.messages.meta })
    .from(schema.messages)
    .where(and(eq(schema.messages.orgId, run.orgId), eq(schema.messages.id, run.threadRootId)))
    .limit(1);
  return isPanelSession(row?.meta as Record<string, unknown> | null | undefined);
}
