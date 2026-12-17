import { and, asc, type Executor, eq, inArray, isNull, ne, schema } from "@dougbot/db";
import { ensureOpenRouterModels, isAutoModel, routerModelOf } from "@dougbot/providers";
import { policyViolation, readAgentBrainChain, usedPercentOf } from "./account-policy";
import type { Agent } from "./agents";
import { type AutoLine, autoLine, autoModelFor, autoProvider } from "./auto-model";
import { brainOf } from "./brain-settings";
import { effectiveFallbackMode, hasReadyCustomFallback } from "./brains/fallback-chain";
import {
  brainAccountFor,
  brainModelFor,
  chainStandIn,
  computerBrainUnavailable,
  customFallbackHealth,
  locksForRightHand,
  NO_AI_CODES,
  policyUnavailability,
  primaryQueueAccount,
  storedPlanAccountState,
} from "./brains/select";
import { BRAIN_PLAN_NAMES, type BrainKind, type ComputerBrainKind, isComputerBrain } from "./brains/types";
import { labFallsBack } from "./cli-session/lab-fallback";
import type { ModelGateway } from "./gateway";
import type { MachineStatus } from "./machine-hub";
import { TASK_OFFLINE_GRACE_MS } from "./machine-tasks";
import { missionTurnFor } from "./missions-engine";
import {
  isRightHand,
  membersAmong,
  rightHandNoAiReason,
  rightHandPerson,
  rightHandStandIn,
  thinkingAgent,
} from "./right-hand";
import { orgKeyProviders, orgModelProvider, type RoutingSetup } from "./router";
import { planSignInsOf } from "./router-plan";
import { type RoutineBrainSetting, routineThinkerResolved, runOriginOf, withRoutineBrain } from "./routine-brain";
import type { AgentRun } from "./runs";

/**
 * Whether an agent has an AI to think with (ADR 0061), from what the engine already uses: a key for its
 * model brain, or its computer brain's availability (the API never stands in for it). `waiting`:
 * its computer is away for now (offline, paused, a plan limit), which is not "no AI". Computed per
 * request, with no cache and no secrets: no key is decrypted.
 */
export type AiState = "ready" | "no_ai" | "waiting";

/**
 * Why an agent has no AI, as its card and the Connect dialog put it (`cli_missing`: its computer has no such CLI). The
 * team's right hand on a plan also says its computer is away or had a problem, its plan is at its limit (or its model's own limit, or
 * the region that model needs), the plan answers only its owner, the computer's runner needs an update, commands or
 * the CLI are off there, or the plan's CLI there offers tools of its own (`rightHandNoAiReason`).
 */
export const NO_AI_REASONS = [
  "no_key",
  "not_signed_in",
  "no_computer",
  "cli_missing",
  "computer_away",
  "computer_failed",
  "cli_failed",
  "plan_limit",
  "model_limit",
  "model_region",
  "model_off",
  "plan_inactive",
  "commands_off",
  "plan_not_shared",
  "plans_not_yours",
  "runner_outdated",
  "plan_tools",
] as const;
export type NoAiReason = (typeof NO_AI_REASONS)[number];

export interface AgentAi {
  state: AiState;
  /** With `no_ai`. */
  reason?: NoAiReason;
  /**
   * With `not_signed_in`: the CLI whose own sign-in isn't there on the computer, the agent having no account of its
   * own (ADR 0041 §1).
   */
  own?: "claude_code" | "codex" | "cursor" | "opencode" | "grok" | "antigravity" | "devin" | "kiro";
  /**
   * Ready on an API key with Automático: the maker of the key it thinks with, which the apps name it by ("Claude"), as
   * the right hand's panel names its key. Asked with no run only (the apps' question).
   */
  provider?: string;
  /**
   * With `plans_not_yours`: the workspace has plans, but each serves only the person who connected it. `owner` is that
   * person's name and `plan` what the plan is ("Claude"), for "o Claude daqui é só do Walter".
   */
  owner?: string;
  plan?: string;
  /**
   * Ready only through a stand-in (`rightHandStandIn`): the right hand's own plan can't think now (`code`), so `via`
   * answers for it, and its reply carries one line saying so.
   */
  standIn?: { via: string; plan: string; code: string };
}

export interface AiStatusDeps {
  db: Executor;
  gateway: Pick<ModelGateway, "hasModelCredential">;
  /** Computers' status (the machine hub); absent: a computer brain with a computer counts as ready. */
  machines?: { status(machineId: string): Promise<MachineStatus | null> } | null;
}

type AiAgent = Pick<Agent, "orgId" | "model" | "credentialId" | "brain" | "brainAccountId" | "machineId"> &
  Partial<
    Pick<
      Agent,
      | "id"
      | "builtin"
      | "ownerUserId"
      | "planForOthers"
      | "brainAccountPinned"
      | "fallbackMode"
      | "brainModel"
      | "brainAccountLentBy"
      | "labFrom"
      | "routineBrain"
      | "handoffBrain"
      | "brainChain"
    >
  >;

/** The run being checked: a mission's turn thinks with the mission's brain. */
type AiRun = Pick<AgentRun, "id" | "orgId" | "agentId" | "threadRootId" | "triggerMessageId"> &
  Partial<Pick<AgentRun, "background">>;

const READY: AgentAi = { state: "ready" };

/** The model brain can be called. `auto` isn't in the catalog: its line's everyday model stands for it. */
export async function modelReady(deps: AiStatusDeps, agent: AiAgent): Promise<boolean> {
  if (!isAutoModel(agent.model)) return deps.gateway.hasModelCredential(agent);
  const { provider, endpoint } = await autoLine(deps.db, agent).catch((): AutoLine => ({ provider: "anthropic" }));
  // OpenRouter's line is its list.
  if (provider === "openrouter") await ensureOpenRouterModels();
  const model = autoModelFor(provider, "medium", undefined, endpoint);
  // OpenRouter's list not read: `autoLine` found its key, and a run waits the outage out.
  if (!model) return provider === "openrouter";
  return deps.gateway.hasModelCredential({ ...agent, model });
}

/** The card's reason for an unavailable code in `NO_AI_CODES`. */
export const noAiReasonOf = (code: string): NoAiReason =>
  code === "not_logged_in" ? "not_signed_in" : code === "no_computer" ? "no_computer" : "cli_missing";

/** `not_logged_in` with no account of the agent's: the computer's own sign-in of that CLI isn't there (`own`). */
export const ownNotSignedIn = (code: string, kind: BrainKind, account: unknown): Pick<AgentAi, "own"> =>
  code === "not_logged_in" && !account && isComputerBrain(kind) ? { own: kind } : {};

/**
 * One agent (for one run, when given: right after its row is read, before any judge or model call). `viewer`: with no
 * run, whose DM with the right hand it is asked for (its AI is each person's own, §11). `background`: for work no
 * person is behind (`backgroundAiState`).
 */
export async function agentAiState(
  deps: AiStatusDeps,
  given: AiAgent,
  run?: AiRun,
  viewer?: string,
  background = false,
  routineBrain?: RoutineBrainSetting | null,
): Promise<AgentAi> {
  const person = run ? await rightHandPerson(deps.db, given, run) : (viewer ?? null);
  const thinker = await thinkingAgent(deps.db, given, person);
  // A routine's own AI (or a ronda's model) thinks for its run, in place of the agent's brain (docs/adr/doug-0085-routine-brain.md).
  const agent = run
    ? await withRoutineBrain(deps.db, thinker, run)
    : routineBrain
      ? await routineThinkerResolved(deps.db, thinker, routineBrain)
      : thinker;
  const contextOverridden = agent !== thinker;
  const origin = run ? await runOriginOf(deps.db, run).catch(() => "chat" as const) : background ? "routine" : "chat";
  const chain = readAgentBrainChain(agent.brainChain);
  const pinned = Boolean(agent.brainAccountPinned || chain?.mode === "pinned");
  const mission = run ? await missionTurnFor(deps.db, run).catch(() => null) : null;
  // The Doug never stays without an AI while another can think for it (ADR 0137 §7, amended 2026-11-15): another plan
  // of the person's, else the workspace's key (ADR doug-0003, addendum 2026-11-20, item 7). A mission's turn keeps its
  // session's computer (`resolveBrain`): only the key may take it over.
  const fallbackMode = effectiveFallbackMode(agent);
  const standIn = async (code: string): Promise<AgentAi | null> => {
    if (!isRightHand(agent) || fallbackMode !== "inherit") return null;
    const s = await rightHandStandIn(deps, agent, person, code, { keyOnly: Boolean(mission) }).catch(() => null);
    return s ? { state: "ready", standIn: { via: s.via, plan: s.plan, code: s.code } } : null;
  };
  const customReady = () =>
    fallbackMode === "custom" && !mission && agent.id
      ? hasReadyCustomFallback(
          { db: deps.db, gateway: deps.gateway, machines: deps.machines ?? undefined, health: customFallbackHealth },
          {
            id: agent.id,
            orgId: agent.orgId,
            ownerUserId: agent.ownerUserId ?? null,
            builtin: agent.builtin ?? null,
            brain: agent.brain,
            model: agent.model,
            credentialId: agent.credentialId,
            machineId: agent.machineId,
            brainAccountId: agent.brainAccountId,
            brainModel: agent.brainModel ?? null,
            brainAccountLentBy: agent.brainAccountLentBy ?? null,
          },
          { actingUserId: person ?? agent.ownerUserId ?? null },
        ).catch(() => false)
      : Promise.resolve(false);
  // The workspace's plan while it serves only its owner: it thinks for nobody else, so for no work nobody is behind
  // either (its run refuses that as `plan_unattended`). A person it doesn't serve had no plan that does
  // (`servingPlanFor`): the line names whose the plans are.
  // A plan with no account names no computer: it has no owner to serve, and says so below (`no_computer`).
  if (isRightHand(agent) && brainOf(agent.brain) !== "model" && agent.brainAccountId && !agent.planForOthers) {
    if (person && person !== agent.ownerUserId)
      return (
        (await standIn("plan_not_shared")) ??
        (await plansNotYours(deps.db, agent.orgId, person)) ?? { state: "no_ai", reason: "plan_not_shared" }
      );
    if (!person && background)
      return (await standIn("plan_unattended")) ?? { state: "no_ai", reason: "plan_not_shared" };
  }
  let effKind = mission?.brain ?? brainOf(agent.brain);
  if (effKind === "model") {
    if (!(await modelReady(deps, agent))) {
      if (await customReady()) return READY;
      const notYours = person && isRightHand(agent) ? await plansNotYours(deps.db, agent.orgId, person) : null;
      return notYours ?? { state: "no_ai", reason: "no_key" };
    }
    if (run || !isAutoModel(agent.model)) return READY;
    const provider = await autoProvider(deps.db, agent).catch(() => null);
    return provider ? { state: "ready", provider } : READY;
  }
  const machineId = mission?.session?.machineId ?? agent.machineId ?? null;
  const [status, initialOwn] = await Promise.all([
    machineId && deps.machines ? deps.machines.status(machineId).catch(() => null) : null,
    brainAccountFor(deps.db, agent, effKind, machineId),
  ]);
  let own = initialOwn;
  let initialModel = brainModelFor(effKind, { brain: agent.brain, brainModel: agent.brainModel ?? null }, mission);
  if (
    !mission &&
    !contextOverridden &&
    machineId &&
    !pinned &&
    chain?.mode === "queue" &&
    chain.followPrimary &&
    agent.ownerUserId
  ) {
    const primary = await primaryQueueAccount(deps.db, agent.orgId, agent.ownerUserId, machineId).catch(
      () => undefined,
    );
    const rightHandAllowed =
      !isRightHand(agent) ||
      (primary !== undefined &&
        (primary.serves === "everyone" || primary.ownerId === person) &&
        locksForRightHand(machineId, primary.kind));
    if (primary && rightHandAllowed) {
      if (primary.kind !== effKind) {
        initialModel =
          primary.standInModel ??
          brainModelFor(primary.kind, { brain: agent.brain, brainModel: agent.brainModel ?? null }, null);
      }
      effKind = primary.kind;
      own = primary.account;
    }
  }
  // Its account at 90% or over policy ceiling: the next eligible one in its queue or chain thinks, as `resolveBrain` says.
  const instead =
    !mission && machineId && !pinned && fallbackMode === "inherit"
      ? await chainStandIn(
          deps.db,
          agent.orgId,
          effKind,
          machineId,
          own,
          Date.now(),
          isRightHand(agent) ? { person } : undefined,
          undefined,
          initialModel,
          { origin, ...(agent.id ? { agentId: agent.id } : {}), chain },
        ).catch(() => undefined)
      : undefined;
  const activeKind = instead?.kind ?? effKind;
  const account = instead?.account ?? own;
  const activeModel = instead?.model ?? (instead && instead.kind !== effKind ? undefined : initialModel);
  const accountState =
    machineId && account
      ? await storedPlanAccountState(deps.db, agent.orgId, machineId, activeKind, account.id).catch(() => ({
          usage: null,
          accountRole: "queue",
          policy: null,
        }))
      : null;
  const nowMs = Date.now();
  const violation =
    account && accountState && !mission
      ? policyViolation(
          { accountRole: accountState.accountRole, policy: accountState.policy },
          { origin, ...(agent.id ? { agentId: agent.id } : {}), model: activeModel ?? null },
          usedPercentOf(accountState.usage, nowMs, activeKind, activeModel),
        )
      : null;
  const policyBlock =
    violation && account
      ? policyUnavailability(violation, account, accountState?.usage, nowMs, activeKind, activeModel)
      : null;
  const unavailable =
    policyBlock ??
    (machineId && !deps.machines
      ? null
      : computerBrainUnavailable(activeKind, machineId, status, nowMs, account, true, undefined, activeModel));
  if (!unavailable) return READY;
  if (unavailable.code !== "busy" && (await customReady())) return READY;
  // End-of-chain API fallback (`docs/adr/doug-0171-surgical-plan-control.md`): ready when an API model fallback has credentials.
  if (
    unavailable.code === "plan_limit" &&
    !mission &&
    chain?.end === "api" &&
    chain.apiFallback?.model &&
    (await modelReady(deps, {
      ...agent,
      model: chain.apiFallback.model,
      credentialId: chain.apiFallback.credentialId ?? agent.credentialId,
    }))
  ) {
    return READY;
  }
  // An agent on the lab path whose OpenCode can't think here is answered by its API model when that has a key
  // (docs/adr/doug-0109-cheap-models-lab-path.md): the run starts, never `no_ai`.
  if (
    agent.labFrom &&
    effKind === "opencode" &&
    labFallsBack(
      { labFrom: agent.labFrom },
      { code: unavailable.code },
      { worked: false, again: false, computerGone: false },
    ) &&
    (await modelReady(deps, agent))
  ) {
    return READY;
  }
  if (NO_AI_CODES.has(unavailable.code))
    return (
      (await standIn(unavailable.code)) ?? {
        state: "no_ai",
        reason: noAiReasonOf(unavailable.code),
        ...ownNotSignedIn(unavailable.code, activeKind, account),
      }
    );
  // The right hand never waits for its plan (ADR 0137 §7): its background work has no AI while that plan can't think,
  // unless its run waits for the computer first (`computerBackSoon`): one in standby, which it wakes, or one gone less
  // than the outage grace (its runner dialing again). The codes left here are never `plan_hold` or `plan_unattended`.
  const gone = status?.lastSeenAt ? Date.now() - Date.parse(status.lastSeenAt) : Number.POSITIVE_INFINITY;
  const backSoon = status?.standby || (unavailable.code === "machine_offline" && gone < TASK_OFFLINE_GRACE_MS);
  if (isRightHand(agent) && !backSoon) {
    const stood = await standIn(unavailable.code);
    if (stood) return stood;
    if (background) return { state: "no_ai", reason: rightHandNoAiReason(unavailable.code) as NoAiReason };
  }
  return { state: "waiting" };
}

/**
 * `plans_not_yours` for `person`: the workspace has a signed-in plan, but each serves only the person who connected it
 * (ADR 0059 §3), named with the oldest one's owner. Null when there is none.
 */
async function plansNotYours(db: Executor, orgId: string, person: string): Promise<AgentAi | null> {
  const { machineAccounts, organizationMembers, users } = schema;
  const [row] = await db
    .select({ kind: machineAccounts.kind, owner: users.name })
    .from(machineAccounts)
    .innerJoin(
      organizationMembers,
      and(
        eq(organizationMembers.orgId, machineAccounts.orgId),
        eq(organizationMembers.userId, machineAccounts.createdBy),
      ),
    )
    .innerJoin(users, eq(users.id, machineAccounts.createdBy))
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        eq(machineAccounts.status, "active"),
        eq(machineAccounts.serves, "owner"),
        ne(machineAccounts.createdBy, person),
      ),
    )
    .orderBy(asc(machineAccounts.createdAt))
    .limit(1);
  if (!row) return null;
  const plan = isComputerBrain(row.kind as BrainKind) ? BRAIN_PLAN_NAMES[row.kind as ComputerBrainKind] : "Claude";
  return { state: "no_ai", reason: "plans_not_yours", owner: row.owner, plan };
}

/**
 * What an agent's background work (a routine, a widget's build) thinks with: for the right hand the workspace's own AI,
 * nobody's (ADR 0137 §11), which
 * neither answers work nobody asked for while it serves only its owner nor waits for its computer. Work a person set
 * up thinks for them first (`rightHandWorkAi`).
 */
export const backgroundAiState = (deps: AiStatusDeps, agent: AiAgent, routineBrain?: RoutineBrainSetting | null) =>
  agentAiState(deps, agent, undefined, undefined, true, routineBrain);

/**
 * Whose AI the right hand's work nobody is behind thinks with (ADR 0137 §11): of the people who set it up, first to
 * last, the first still in the workspace for whom it can think (their own AI, else the workspace's as it answers
 * them), else the workspace's for nobody (`person` null). No AI at all: the first person's state, who it is for.
 */
export async function rightHandWorkAi(
  deps: AiStatusDeps,
  agent: AiAgent,
  people: readonly (string | null | undefined)[],
  routineBrain?: RoutineBrainSetting | null,
): Promise<{ person: string | null; ai: AgentAi }> {
  const named = await membersAmong(deps.db, agent.orgId, people);
  let first: { person: string | null; ai: AgentAi } | null = null;
  for (const person of [...named, null]) {
    const ai = await agentAiState(deps, agent, undefined, person ?? undefined, true, routineBrain);
    if (ai.state !== "no_ai") return { person, ai };
    first ??= { person, ai };
  }
  return first as { person: string | null; ai: AgentAi };
}

const agentFields = {
  id: schema.agents.id,
  orgId: schema.agents.orgId,
  model: schema.agents.model,
  credentialId: schema.agents.credentialId,
  brain: schema.agents.brain,
  brainModel: schema.agents.brainModel,
  brainAccountId: schema.agents.brainAccountId,
  brainAccountPinned: schema.agents.brainAccountPinned,
  fallbackMode: schema.agents.fallbackMode,
  routineBrain: schema.agents.routineBrain,
  handoffBrain: schema.agents.handoffBrain,
  brainChain: schema.agents.brainChain,
  machineId: schema.agents.machineId,
  builtin: schema.agents.builtin,
  planForOthers: schema.agents.planForOthers,
  ownerUserId: schema.agents.ownerUserId,
  labFrom: schema.agents.labFrom,
};

const activeAgents = (db: Executor, orgId: string) =>
  db
    .select(agentFields)
    .from(schema.agents)
    .where(and(eq(schema.agents.orgId, orgId), isNull(schema.agents.archivedAt)))
    .orderBy(asc(schema.agents.createdAt));

/**
 * Every agent that isn't archived, and `any`: at least one of them is ready or waiting for its computer. `background`:
 * its state for background work (`backgroundAiState`) where that differs from the one shown: the right hand's, shown
 * with `viewer`'s own AI.
 */
export async function orgAiStatus(deps: AiStatusDeps, orgId: string, viewer?: string) {
  const states = await Promise.all(
    (await activeAgents(deps.db, orgId)).map(async (a) => {
      const shown = await agentAiState(deps, a, undefined, viewer);
      const background = isRightHand(a) ? (await backgroundAiState(deps, a)).state : shown.state;
      return { agentId: a.id, ...shown, ...(background === shown.state ? {} : { background }) };
    }),
  );
  return { any: states.some((s) => s.state !== "no_ai"), agents: states };
}

/** These agents' states (`agentAiState`) by id; archived agents and other organizations' are left out. */
export async function agentAiStates(deps: AiStatusDeps, orgId: string, agentIds: string[]) {
  const rows =
    agentIds.length === 0
      ? []
      : await deps.db
          .select(agentFields)
          .from(schema.agents)
          .where(
            and(eq(schema.agents.orgId, orgId), inArray(schema.agents.id, agentIds), isNull(schema.agents.archivedAt)),
          );
  return new Map(await Promise.all(rows.map(async (a) => [a.id, await agentAiState(deps, a)] as const)));
}

/** `orgAiStatus(…).any`, stopping at the first agent that has an AI (it runs before routing every message). */
export async function orgHasAi(deps: AiStatusDeps, orgId: string): Promise<boolean> {
  const agents = await activeAgents(deps.db, orgId);
  for (const agent of agents) {
    if ((await agentAiState(deps, agent)).state !== "no_ai") return true;
  }
  // A person's own AI for the right hand (§11) may be the only one: connecting a plan for it leaves its row on no AI.
  const rightHand = agents.find(isRightHand);
  if (!rightHand) return false;
  const people = await deps.db
    .select({ userId: schema.rightHandBrains.userId })
    .from(schema.rightHandBrains)
    .where(eq(schema.rightHandBrains.orgId, orgId));
  for (const { userId } of people) {
    if ((await agentAiState(deps, rightHand, undefined, userId)).state !== "no_ai") return true;
  }
  return false;
}

/**
 * Who picks the agents for a message nobody mentioned (ADR 0074), as Settings and the members menu say it:
 * `by` for the workspace, `mine` for the person asking (a plan picks only for its owner's own messages).
 */
export interface AiRouting {
  by: "jev" | "model" | "plans" | "rules" | "off";
  mine: "jev" | "model" | "plan" | "rules" | "off";
  /** The small model, while it picks. */
  model: string | null;
  /** With `rules`: the default key's provider, which has no small model (Kimi alone). */
  noSmallModel: string | null;
}

/**
 * The first step of the chain that can pick for this workspace now, without asking any. `off`: the router is
 * off. `apiKey`: a key of its own, or the server's own Claude key. No key is decrypted.
 */
export async function orgRouting(
  deps: AiStatusDeps,
  routing: RoutingSetup | null,
  orgId: string,
  userId: string,
): Promise<{ routing: AiRouting; apiKey: boolean }> {
  const keys = await orgKeyProviders(deps.db, orgId);
  const claude = routerModelOf("anthropic");
  const apiKey =
    keys.size > 0 ||
    (claude !== null && (await deps.gateway.hasModelCredential({ orgId, model: claude, credentialId: null })));
  const of = (by: AiRouting["by"], mine: AiRouting["mine"], model: string | null, noSmallModel: string | null) => ({
    routing: { by, mine, model, noSmallModel },
    apiKey,
  });
  if (!routing) return of("off", "off", null, null);
  if (await routing.jev(orgId)) return of("jev", "jev", null, null);
  const model = await routing.smallModel(orgId);
  if (model) return of("model", "model", model, null);
  const plans = routing.plans ? await planSignInsOf(deps.db, routing.plans, orgId) : [];
  const mine = plans.some((p) => p.ownerId === userId) ? "plan" : "rules";
  if (plans.length > 0) return of("plans", mine, null, null);
  return of("rules", mine, null, keys.size > 0 ? await orgModelProvider(deps.db, orgId) : null);
}
