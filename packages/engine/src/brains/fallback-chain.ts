import { type BrainEffort, isBrainEffort, type PlanUsage } from "@dougbot/adapters";
import { and, asc, type Executor, eq, inArray, schema } from "@dougbot/db";
import {
  AUTO_MODEL,
  type ContentBlock,
  contextWindowOf,
  customModelsOf,
  isAutoModel,
  type ModelMessage,
  type ModelTier,
  modelProvider,
  PROVIDERS,
  type ProviderId,
  parseCustomModel,
  withoutImages,
} from "@dougbot/providers";
import type { Agent } from "../agents";
import { autoLine, autoModelFor, orgAutoModels } from "../auto-model";
import { modelInfoFor, usableCredentialRow } from "../credentials";
import { loadEndpointModels } from "../endpoints";
import type { ModelGateway } from "../gateway";
import {
  type AiSourcesPolicyConfig,
  aiSourceBlockedReason,
  DEFAULT_GUARDRAILS,
  getGuardrailsConfig,
  isFreeApiModel,
  isFreeComputerBrain,
} from "../guardrails";
import type { MachineStatus } from "../machine-hub";
import { modelSpent } from "../model-quota";
import type { BrainUnavailability } from "./select";
import { BRAIN_KINDS, type BrainAccount, type BrainKind, type ComputerBrainKind, isComputerBrain } from "./types";

/**
 * Per-agent multi-LLM priority & fallback mode (`docs/adr/doug-0171-agent-fallback-chain.md`).
 * - `inherit`: follow the owner's `Contas reserva` / workspace order and automatic API swaps.
 * - `custom`: follow the agent's own ordered `agent_ai_fallbacks` list (`#2..#8`) strictly.
 * - `pinned`: stay on the primary AI (`brain_account_pinned = true`).
 */
export const AGENT_FALLBACK_MODES = ["inherit", "custom", "pinned"] as const;
export type AgentFallbackMode = (typeof AGENT_FALLBACK_MODES)[number];

/** Maximum configured fallback entries after primary `#1` (`#2..#8`). */
export const AGENT_FALLBACKS_MAX = 7;

export type FallbackSlotKind = "api" | ComputerBrainKind;

export const FALLBACK_SLOT_KINDS: readonly FallbackSlotKind[] = ["api", ...BRAIN_KINDS.filter(isComputerBrain)];

export const isAgentFallbackMode = (v: unknown): v is AgentFallbackMode =>
  typeof v === "string" && (AGENT_FALLBACK_MODES as readonly string[]).includes(v);

export const isFallbackSlotKind = (v: unknown): v is FallbackSlotKind => v === "api" || isComputerBrain(v);

/** Resolves the effective fallback mode honoring both `fallbackMode` and legacy `brainAccountPinned`. */
export function effectiveFallbackMode(
  agent: { fallbackMode?: string | null; brainAccountPinned?: boolean | null } | null | undefined,
): AgentFallbackMode {
  if (!agent) return "inherit";
  if (agent.fallbackMode === "custom") return "custom";
  if (agent.fallbackMode === "pinned" || agent.brainAccountPinned === true) return "pinned";
  return "inherit";
}

export interface AgentFallbackSlot {
  id: string;
  orgId: string;
  agentId: string;
  position: number;
  kind: FallbackSlotKind;
  provider: string | null;
  credentialId: string | null;
  machineId: string | null;
  machineAccountId: string | null;
  model: string | null;
  effort: string | null;
  createdAt: Date;
}

export interface AgentFallbackInput {
  kind: FallbackSlotKind;
  provider?: string | null;
  credentialId?: string | null;
  machineId?: string | null;
  machineAccountId?: string | null;
  model?: string | null;
  effort?: string | null;
}

export interface ResolvedApiSlot {
  kind: "api";
  key: string;
  provider: ProviderId;
  model: string;
  credentialId: string | null;
  effort?: BrainEffort;
  position: number;
}

export interface ResolvedPlanSlot {
  kind: ComputerBrainKind;
  key: string;
  machineId: string;
  account?: BrainAccount;
  model?: string;
  effort?: BrainEffort;
  usage?: PlanUsage;
  position: number;
}

export type ResolvedFallbackSlot = ResolvedApiSlot | ResolvedPlanSlot;

export interface CustomFallbackHealth {
  apiFailureKey(orgId: string, credentialId: string | null | undefined, model: string): string;
  accountFailureKey(machineId: string, kind: BrainKind, accountId?: string | null): string;
  providerFailureHeld(key: string, now?: number): { until: number; cause: string } | null;
  computerBrainUnavailable(
    kind: BrainKind,
    machineId: string | null,
    status: MachineStatus | null,
    now?: number,
    account?: BrainAccount,
    ownersPlan?: boolean,
    usage?: PlanUsage | null,
    model?: string,
  ): BrainUnavailability | null;
  handsOver(
    key: string,
    usage: PlanUsage | null | undefined,
    now: number,
    kind?: BrainKind,
    model?: string | null,
  ): boolean;
  limitKey(machineId: string, kind: BrainKind, accountId?: string): string;
  storedPlanUsage(
    db: Executor,
    orgId: string,
    machineId: string,
    kind: BrainKind,
    accountId?: string,
  ): Promise<PlanUsage | null>;
  locksForRightHand(machineId: string, kind: BrainKind, now?: number): boolean;
  planIsOwners(
    db: Executor,
    agent: Pick<Agent, "orgId" | "ownerUserId"> & Partial<Pick<Agent, "brainAccountId" | "brainAccountLentBy">>,
    machineId: string,
    account: Pick<BrainAccount, "id"> | undefined,
  ): Promise<boolean>;
}

/** Canonical identity string for deduplicating, skipping tried slots, and preserving mid-run stickiness. */
export function slotKey(
  slot: Pick<AgentFallbackInput, "kind" | "provider" | "credentialId" | "machineId" | "machineAccountId" | "model">,
): string {
  if (slot.kind === "api") {
    const provider =
      slot.provider ?? (slot.model && !isAutoModel(slot.model) ? modelProvider(slot.model) : null) ?? "unknown";
    const cred = slot.credentialId ?? "default";
    const model = slot.model && !isAutoModel(slot.model) ? slot.model : AUTO_MODEL;
    return `api:${provider}:${cred}:${model}`;
  }
  const account = slot.machineAccountId ?? "default";
  const model = slot.model && !isAutoModel(slot.model) ? slot.model : AUTO_MODEL;
  return `plan:${slot.kind}:${slot.machineId ?? "none"}:${account}:${model}`;
}

/** Primary slot identity (`#1`) used to reject duplicate entries in the fallback chain. */
export function primarySlotKey(
  agent: Pick<Partial<Agent>, "brain" | "model" | "credentialId" | "machineId" | "brainAccountId" | "brainModel">,
): string {
  const brain = agent.brain ?? "model";
  if (brain === "model") {
    const model = agent.model && !isAutoModel(agent.model) ? agent.model : AUTO_MODEL;
    const provider = model !== AUTO_MODEL ? (modelProvider(model) ?? "unknown") : "auto";
    return `api:${provider}:${agent.credentialId ?? "default"}:${model}`;
  }
  return `plan:${brain}:${agent.machineId ?? "none"}:${agent.brainAccountId ?? "default"}:${
    agent.brainModel && !isAutoModel(agent.brainModel) ? agent.brainModel : AUTO_MODEL
  }`;
}

function rowToSlot(row: typeof schema.agentAiFallbacks.$inferSelect): AgentFallbackSlot | null {
  if (!isFallbackSlotKind(row.kind)) return null;
  return {
    id: row.id,
    orgId: row.orgId,
    agentId: row.agentId,
    position: row.position,
    kind: row.kind,
    provider: row.provider ?? null,
    credentialId: row.credentialId ?? null,
    machineId: row.machineId ?? null,
    machineAccountId: row.machineAccountId ?? null,
    model: row.model ?? null,
    effort: row.effort ?? null,
    createdAt: row.createdAt,
  };
}

/** Loads an agent's ordered fallback slots (`#2..#8`), earliest position first. */
export async function loadAgentFallbacks(db: Executor, orgId: string, agentId: string): Promise<AgentFallbackSlot[]> {
  const rows = await db
    .select()
    .from(schema.agentAiFallbacks)
    .where(and(eq(schema.agentAiFallbacks.orgId, orgId), eq(schema.agentAiFallbacks.agentId, agentId)))
    .orderBy(asc(schema.agentAiFallbacks.position));
  return rows.flatMap((row) => {
    const slot = rowToSlot(row);
    return slot ? [slot] : [];
  });
}

/** Batch-loads ordered fallback slots for multiple agents in one query. */
export async function loadAgentFallbacksBatch(
  db: Executor,
  orgId: string,
  agentIds: readonly string[],
): Promise<Map<string, AgentFallbackSlot[]>> {
  const map = new Map<string, AgentFallbackSlot[]>();
  const unique = [...new Set(agentIds)];
  if (unique.length === 0) return map;
  const rows = await db
    .select()
    .from(schema.agentAiFallbacks)
    .where(and(eq(schema.agentAiFallbacks.orgId, orgId), inArray(schema.agentAiFallbacks.agentId, unique)))
    .orderBy(asc(schema.agentAiFallbacks.agentId), asc(schema.agentAiFallbacks.position));
  for (const row of rows) {
    const slot = rowToSlot(row);
    if (!slot) continue;
    const list = map.get(slot.agentId) ?? [];
    list.push(slot);
    map.set(slot.agentId, list);
  }
  return map;
}

const TEXT_ONLY_PROVIDERS = new Set(["deepseek", "moonshot", "zai", "minimax", "openrouter", "custom"]);
const ADAPTED_TOOL_RESULT_MAX_CHARS = 16_000;

function formatToolUseText(block: Extract<ContentBlock, { type: "tool_use" }>): string {
  let args = "";
  try {
    args = JSON.stringify(block.input);
  } catch {
    args = "{}";
  }
  if (args.length > 2000) args = `${args.slice(0, 2000)}…`;
  return `[Previous tool call: ${block.name}(${args})]`;
}

function formatToolResultText(block: Extract<ContentBlock, { type: "tool_result" }>): string {
  const raw =
    block.content.length > ADAPTED_TOOL_RESULT_MAX_CHARS
      ? `${block.content.slice(0, ADAPTED_TOOL_RESULT_MAX_CHARS)}\n…[truncated]`
      : block.content;
  const prefix = block.isError ? "[Previous tool error" : "[Previous tool result";
  return `${prefix}: ${raw}]`;
}

function toBlocks(content: ModelMessage["content"]): ContentBlock[] {
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  return content;
}

function mergeMessageContent(a: ModelMessage["content"], b: ModelMessage["content"]): ContentBlock[] {
  const left = toBlocks(a);
  const right = toBlocks(b);
  if (left.length === 0) return right;
  if (right.length === 0) return left;
  return [...left, ...right];
}

function hasAnyMessageContent(content: ModelMessage["content"]): boolean {
  if (typeof content === "string") return content.trim().length > 0;
  return content.some((b) => (b.type === "text" ? b.text.length > 0 : true));
}

/**
 * Prepares conversation messages when failing over across LLM providers (or retrying after a failed tool loop):
 * 1. For text-only targets (`deepseek`, `moonshot`, `zai`, `minimax`, `openrouter`, `custom`), replaces image/PDF
 *    attachments via `withoutImages` before adapting blocks.
 * 2. Strips trailing unanswered `tool_use` blocks left by aborted/failed turns.
 * 3. Strips foreign `opaque` blocks (thinking signatures/reasoning items) so the target API never rejects them.
 * 4. When `fromProvider !== toProvider` (or switching to `gemini` with unsigned `tool_use`), rewrites foreign
 *    `tool_use`/`tool_result` blocks as neutral text so providers like Gemini Interactions API never throw
 *    HTTP 400 `missing_thought_signature`.
 * 5. Coalesces adjacent same-role messages and guarantees non-empty messages starting with `user`.
 */
export function adaptMessagesForProvider(
  messages: ModelMessage[],
  fromProvider: string | null,
  toProvider: string,
  toModel?: string,
): ModelMessage[] {
  if (messages.length === 0) return [];
  const base = TEXT_ONLY_PROVIDERS.has(toProvider) ? withoutImages(messages, toModel) : messages;

  // Collect tool_use IDs that actually received a tool_result.
  const answeredIds = new Set<string>();
  for (const m of base) {
    if (typeof m.content === "string") continue;
    for (const b of m.content) {
      if (b.type === "tool_result") answeredIds.add(b.toolUseId);
    }
  }

  const switching =
    (fromProvider !== null && fromProvider !== toProvider) || (toProvider === "gemini" && fromProvider !== "gemini");

  const transformed: ModelMessage[] = [];
  for (const m of base) {
    if (typeof m.content === "string") {
      if (m.content.length > 0) transformed.push({ role: m.role, content: m.content });
      continue;
    }
    const nextBlocks: ContentBlock[] = [];
    for (const b of m.content) {
      if (b.type === "opaque") {
        // Never forward another provider's opaque thinking/signature blocks.
        if (b.provider === toProvider && !switching) nextBlocks.push(b);
        continue;
      }
      if (b.type === "tool_use") {
        // Drop trailing/unanswered tool_use blocks when replaying into another turn or provider.
        if (!answeredIds.has(b.id)) continue;
        if (switching) {
          nextBlocks.push({ type: "text", text: formatToolUseText(b) });
        } else {
          nextBlocks.push(b);
        }
        continue;
      }
      if (b.type === "tool_result") {
        if (switching) {
          nextBlocks.push({ type: "text", text: formatToolResultText(b) });
        } else {
          nextBlocks.push(b);
        }
        continue;
      }
      if (b.type === "text") {
        if (b.text.length > 0) nextBlocks.push(b);
      }
    }
    if (nextBlocks.length > 0) {
      transformed.push({ role: m.role, content: nextBlocks });
    }
  }

  // Merge adjacent same-role messages and strip leading assistant messages so sequence always starts with `user`.
  const normalized: ModelMessage[] = [];
  for (const m of transformed) {
    if (!hasAnyMessageContent(m.content)) continue;
    const prev = normalized[normalized.length - 1];
    if (!prev) {
      if (m.role !== "user") continue;
      normalized.push(m);
      continue;
    }
    if (prev.role === m.role) {
      prev.content = mergeMessageContent(prev.content, m.content);
    } else {
      normalized.push(m);
    }
  }

  // Ensure string-only single-text normalization stays tidy without losing cache flags when present.
  return normalized;
}

export const isProviderId = (v: unknown): v is ProviderId => typeof v === "string" && Object.hasOwn(PROVIDERS, v);

/**
 * Resolves an API fallback slot to an executable `(provider, model, credentialId, effort)`.
 * Never inherits another provider's `credentialId` and resolves `"auto"` via `autoModelFor`.
 */
export async function resolveApiSlotTarget(
  db: Executor,
  orgId: string,
  slot: Pick<AgentFallbackSlot, "position" | "kind" | "provider" | "credentialId" | "model" | "effort">,
  tier: ModelTier = "medium",
): Promise<ResolvedApiSlot | null> {
  if (slot.kind !== "api") return null;
  const rawModel = slot.model?.trim() || AUTO_MODEL;
  const inferredProvider = !isAutoModel(rawModel) ? modelProvider(rawModel) : null;
  const provider = (isProviderId(slot.provider) ? slot.provider : inferredProvider) ?? null;
  if (!provider) return null;

  // Verify explicit credential belongs to this org, matches the target provider, and is not revoked/refused.
  let resolvedCredId: string | null = slot.credentialId ?? null;
  if (resolvedCredId) {
    const cred = await usableCredentialRow(db, orgId, resolvedCredId);
    if (!cred || cred.refusedAt || cred.provider !== provider) return null;
  }

  let resolvedModel: string | null = null;
  if (!isAutoModel(rawModel)) {
    if (inferredProvider !== provider) return null;
    const parsedCustom = parseCustomModel(rawModel);
    if (parsedCustom) {
      await loadEndpointModels(db, orgId);
      const customCred = await usableCredentialRow(db, orgId, parsedCustom.credentialId);
      if (!customCred || customCred.refusedAt || customCred.provider !== "custom") return null;
      resolvedCredId = customCred.id;
    }
    const info = await modelInfoFor(db, rawModel, orgId);
    if (!info && !parsedCustom && provider !== "openrouter") return null;
    resolvedModel = rawModel;
  } else if (provider === "custom") {
    await loadEndpointModels(db, orgId);
    if (resolvedCredId) {
      const line = await autoLine(db, { orgId, credentialId: resolvedCredId }).catch(() => null);
      const fromLine = line?.provider === "custom" ? autoModelFor("custom", tier, undefined, line.endpoint) : null;
      if (fromLine) {
        resolvedModel = fromLine;
      } else {
        const match = customModelsOf(orgId).find(([id]) => parseCustomModel(id)?.credentialId === resolvedCredId);
        resolvedModel = match?.[0] ?? null;
      }
    } else {
      const line = await autoLine(db, { orgId, credentialId: null }).catch(() => null);
      if (line?.provider === "custom" && line.endpoint) {
        const picked = autoModelFor("custom", tier, undefined, line.endpoint);
        if (picked) {
          resolvedModel = picked;
          resolvedCredId = parseCustomModel(picked)?.credentialId ?? null;
        }
      }
      if (!resolvedModel) {
        for (const [id] of customModelsOf(orgId)) {
          const parsed = parseCustomModel(id);
          if (!parsed) continue;
          const cred = await usableCredentialRow(db, orgId, parsed.credentialId);
          if (cred && !cred.refusedAt && cred.provider === "custom") {
            resolvedModel = id;
            resolvedCredId = cred.id;
            break;
          }
        }
      }
    }
  } else {
    const tiers = (
      await orgAutoModels(db, orgId).catch(() => ({}) as Record<string, Partial<Record<ModelTier, string>>>)
    )[provider];
    resolvedModel = autoModelFor(provider, tier, tiers);
  }

  if (!resolvedModel) return null;
  const effort = isBrainEffort(slot.effort) ? slot.effort : undefined;
  return {
    kind: "api",
    key: slotKey(slot),
    provider,
    model: resolvedModel,
    credentialId: resolvedCredId,
    ...(effort ? { effort } : {}),
    position: slot.position,
  };
}

/**
 * Resolves a computer plan fallback slot if the machine, sign-in account, and usage are healthy and authorized.
 */
export async function resolvePlanSlotTarget(
  deps: {
    db: Executor;
    machines?: { status(machineId: string): Promise<MachineStatus | null> };
    health: CustomFallbackHealth;
  },
  agent: Pick<Agent, "orgId" | "ownerUserId" | "builtin"> &
    Partial<Pick<Agent, "brainAccountId" | "brainAccountLentBy">>,
  slot: Pick<
    AgentFallbackSlot,
    "position" | "kind" | "machineId" | "machineAccountId" | "model" | "effort" | "provider" | "credentialId"
  >,
  options: {
    now?: number;
    actingUserId?: string | null;
    skipOfflineCheck?: boolean;
  } = {},
): Promise<ResolvedPlanSlot | null> {
  if (!isComputerBrain(slot.kind) || !slot.machineId) return null;
  const now = options.now ?? Date.now();
  const [machine] = await deps.db
    .select()
    .from(schema.machines)
    .where(and(eq(schema.machines.orgId, agent.orgId), eq(schema.machines.id, slot.machineId)));
  if (!machine || machine.executors?.mode === "system") return null;

  const status = deps.machines ? await deps.machines.status(slot.machineId) : null;
  if (status?.mode === "system" || status?.executors?.mode === "system") return null;

  const rightHand = agent.builtin === "right_hand";
  if (rightHand && !deps.health.locksForRightHand(slot.machineId, slot.kind, now)) return null;

  let account: BrainAccount | undefined;
  if ((slot.kind === "devin" || slot.kind === "kiro") && !slot.machineAccountId) return null;
  if (slot.machineAccountId) {
    const [acc] = await deps.db
      .select()
      .from(schema.machineAccounts)
      .where(and(eq(schema.machineAccounts.orgId, agent.orgId), eq(schema.machineAccounts.id, slot.machineAccountId)));
    if (!acc || acc.machineId !== slot.machineId || acc.kind !== slot.kind) return null;
    if (rightHand) {
      if (acc.serves !== "everyone" && (!options.actingUserId || acc.createdBy !== options.actingUserId)) {
        return null;
      }
    } else if (agent.ownerUserId && acc.createdBy && acc.createdBy !== agent.ownerUserId) {
      const lent = await deps.health.planIsOwners(deps.db, agent, slot.machineId, { id: acc.id });
      if (!lent && acc.serves !== "everyone") return null;
    }
    account = {
      id: acc.id,
      label: acc.label,
      status: acc.status === "signed_out" ? "signed_out" : "active",
      ...(acc.provider ? { provider: acc.provider } : {}),
    };
  } else {
    const owns = await deps.health.planIsOwners(deps.db, agent, slot.machineId, undefined);
    if (!owns && !rightHand) return null;
  }

  const targetModel = slot.model && !isAutoModel(slot.model) ? slot.model : undefined;
  const usage = await deps.health.storedPlanUsage(deps.db, agent.orgId, slot.machineId, slot.kind, account?.id);

  if (!options.skipOfflineCheck || deps.machines) {
    const unavail = deps.health.computerBrainUnavailable(
      slot.kind,
      slot.machineId,
      status,
      now,
      account,
      true,
      usage,
      targetModel,
    );
    if (unavail) return null;
  }

  if (deps.health.providerFailureHeld(deps.health.accountFailureKey(slot.machineId, slot.kind, account?.id), now)) {
    return null;
  }

  const key = deps.health.limitKey(slot.machineId, slot.kind, account?.id);
  if (deps.health.handsOver(key, usage, now, slot.kind, targetModel)) return null;

  const effort = isBrainEffort(slot.effort) ? slot.effort : undefined;
  return {
    kind: slot.kind,
    key: slotKey(slot),
    machineId: slot.machineId,
    ...(account ? { account } : {}),
    ...(targetModel ? { model: targetModel } : {}),
    ...(effort ? { effort } : {}),
    ...(usage ? { usage } : {}),
    position: slot.position,
  };
}

/**
 * Walks an agent's configured `agent_ai_fallbacks` list in strict priority (`position`) order and
 * returns the first ready API or computer-plan slot, skipping already-tried slots and primary duplicates.
 */
export async function pickCustomSlot(
  deps: {
    db: Executor;
    gateway?: Pick<ModelGateway, "hasModelCredential">;
    machines?: { status(machineId: string): Promise<MachineStatus | null> };
    health: CustomFallbackHealth;
  },
  agent: Pick<
    Agent,
    | "id"
    | "orgId"
    | "ownerUserId"
    | "builtin"
    | "brain"
    | "model"
    | "credentialId"
    | "machineId"
    | "brainAccountId"
    | "brainModel"
  > &
    Partial<Pick<Agent, "brainAccountLentBy">>,
  slots: readonly AgentFallbackSlot[],
  options: {
    tried?: ReadonlySet<string>;
    now?: number;
    tier?: ModelTier;
    actingUserId?: string | null;
    apiOnly?: boolean;
    promptChars?: number;
    aiSources?: AiSourcesPolicyConfig;
  } = {},
): Promise<ResolvedFallbackSlot | null> {
  const now = options.now ?? Date.now();
  const aiSources =
    options.aiSources ?? (await getGuardrailsConfig(deps.db, agent.orgId).catch(() => DEFAULT_GUARDRAILS)).aiSources;
  const primary = primarySlotKey(agent);
  for (const slot of slots) {
    const key = slotKey(slot);
    if (key === primary || options.tried?.has(key)) continue;

    if (slot.kind === "api") {
      const api = await resolveApiSlotTarget(deps.db, agent.orgId, slot, options.tier ?? "medium");
      if (!api) continue;
      const free = isFreeApiModel(agent.orgId, api.model);
      if (aiSourceBlockedReason(aiSources, free ? "free_model" : "paid_api") !== null) {
        continue;
      }
      if (deps.health.providerFailureHeld(deps.health.apiFailureKey(agent.orgId, api.credentialId, api.model), now)) {
        continue;
      }
      if (modelSpent(deps.health.apiFailureKey(agent.orgId, api.credentialId, api.model), now)) {
        continue;
      }
      if (options.promptChars !== undefined) {
        const info = await modelInfoFor(deps.db, api.model, agent.orgId);
        const window = info?.contextWindow ?? contextWindowOf(api.model);
        if (window && Math.ceil(options.promptChars / 3) > window * 1.1) {
          continue;
        }
      }
      if (deps.gateway) {
        const ok = await deps.gateway
          .hasModelCredential({ orgId: agent.orgId, model: api.model, credentialId: api.credentialId })
          .catch(() => false);
        if (!ok) continue;
      }
      return api;
    }

    if (options.apiOnly) continue;
    const plan = await resolvePlanSlotTarget(deps, agent, slot, {
      now,
      actingUserId: options.actingUserId,
    });
    if (plan) {
      const free = isFreeComputerBrain(plan.kind, { account: plan.account, model: plan.model });
      if (aiSourceBlockedReason(aiSources, free ? "free_model" : "subscription") !== null) continue;
      return plan;
    }
  }
  return null;
}

/** True when an agent in `custom` mode has at least one ready fallback slot in `agent_ai_fallbacks`. */
export async function hasReadyCustomFallback(
  deps: {
    db: Executor;
    gateway?: Pick<ModelGateway, "hasModelCredential">;
    machines?: { status(machineId: string): Promise<MachineStatus | null> };
    health: CustomFallbackHealth;
  },
  agent: Pick<
    Agent,
    | "id"
    | "orgId"
    | "ownerUserId"
    | "builtin"
    | "brain"
    | "model"
    | "credentialId"
    | "machineId"
    | "brainAccountId"
    | "brainModel"
  > &
    Partial<Pick<Agent, "brainAccountLentBy">>,
  options: { now?: number; actingUserId?: string | null } = {},
): Promise<boolean> {
  const slots = await loadAgentFallbacks(deps.db, agent.orgId, agent.id);
  if (slots.length === 0) return false;
  return (await pickCustomSlot(deps, agent, slots, options)) !== null;
}
