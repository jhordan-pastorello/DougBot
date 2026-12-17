/**
 * The AI inventory (docs/adr/doug-0152-auditable-ai-governance.md, part 2): one card per agent, derived from the
 * tables that run it and never typed: its model and provider, who thinks for it, whose key pays, the connections and
 * scopes it holds and the data classes they reach, its owner, how much it asks, its risk tier, its last review and the
 * changes the audit trail names it in.
 */

import { createHash } from "node:crypto";
import { and, asc, type Database, desc, type Executor, eq, inArray, isNull, schema } from "@dougbot/db";
import { isAutoModel, modelInfo } from "@dougbot/providers";
import { auditRowsShown } from "../agent-audit";
import { ACCESS_COLUMNS, listsAgentTo } from "../audience";
import { providerKeyOf } from "../credentials";
import { NotFoundError } from "../errors";
import type { Membership } from "../organizations";
import { isRightHand, personalBrain, personalModel, servingPlanFor } from "../right-hand";
import { orgModelProvider } from "../router";
import { type ApprovalsLevel, DEFAULT_APPROVALS_LEVEL } from "../tools/run-policy";
import { requireGovernanceReader } from "./access";
import {
  builtinClasses,
  type ConnectionKind,
  connectionClasses,
  type DataClass,
  SENSITIVE_BUILTIN_SCOPES,
  sortedClasses,
} from "./data-classes";

const {
  agents,
  agentScopes,
  aiImpactAssessments,
  accessReviewItems,
  auditLog,
  connectorConnections,
  dbConnections,
  machineAccounts,
  mailAccounts,
  organizationSettings,
  providerCredentials,
  users,
} = schema;

export type AiBrain = "api" | "computer" | "plan";
export type AiCredentialSource = "own_key" | "platform" | "plan" | "computer_sign_in";
export type AiRiskTierShown = schema.AiRiskTier | "unassessed";

/** One connection an agent holds, with the scopes of it it was given and what data they reach. */
export interface AiConnectionGrant {
  connectionId: string;
  kind: ConnectionKind["type"];
  /** A catalog connector's id (`stripe`); null for a mailbox or a database. */
  connector: string | null;
  label: string;
  scopes: string[];
  classes: DataClass[];
  /** The connection was removed while the grant stayed: it reaches nothing now. */
  revoked: boolean;
}

/** What an agent reaches: a fingerprint, so a reach that grew since its assessment shows. */
export interface AiReach {
  hash: string;
  classes: DataClass[];
  /** Connection ids and sensitive built-in scopes, sorted: what the hash is over. */
  connections: string[];
}

export interface AiAssessmentSummary {
  id: string;
  riskTier: schema.AiRiskTier;
  reviewEveryDays: number;
  assessedAt: string;
  assessedBy: string;
  reviewDueAt: string;
  overdue: boolean;
  /** Its reach grew since: new connections or sensitive tools the assessment didn't see. */
  reachGrew: boolean;
}

export interface AiSystemSummary {
  agentId: string;
  name: string;
  handle: string;
  role: string;
  model: string | null;
  provider: string | null;
  brain: AiBrain;
  /** `agents.brain` as stored: `model`, `claude_code`, `codex`… */
  brainKind: string;
  credentialSource: AiCredentialSource;
  credentialLabel: string | null;
  connections: AiConnectionGrant[];
  builtinScopes: string[];
  dataClasses: DataClass[];
  owner: { userId: string; name: string } | null;
  approvals: { level: ApprovalsLevel; own: boolean; neverAskReason: string | null };
  riskTier: AiRiskTierShown;
  assessment: AiAssessmentSummary | null;
  /** The latest of its assessment and its last access-review decision. */
  lastReviewAt: string | null;
  reach: AiReach;
}

export interface AiHistoryEntry {
  id: string;
  at: string;
  action: string;
  actorType: string;
  actorId: string | null;
  actorName: string | null;
  details: Record<string, unknown>;
}

export interface AiSystemCard extends AiSystemSummary {
  /** The trail's rows about this agent, newest first, at most `AI_HISTORY_LIMIT`. */
  history: AiHistoryEntry[];
}

export const AI_HISTORY_LIMIT = 50;

/** Who answers through a computer brain, by its kind: the provider the agent's words reach. */
const COMPUTER_PROVIDERS: Record<string, string> = {
  claude_code: "anthropic",
  codex: "openai",
  grok: "xai",
  antigravity: "google",
  cursor: "cursor",
  opencode: "opencode",
  devin: "cognition",
  kiro: "amazon",
};

const DAY_MS = 24 * 3600_000;

/** Every live agent's reach in a workspace, from its grants and the connections they name. */
export async function loadAgentReach(
  db: Executor,
  orgId: string,
  agentIds?: string[],
): Promise<Map<string, { connections: AiConnectionGrant[]; builtinScopes: string[]; reach: AiReach }>> {
  const grants = await db
    .select({ agentId: agentScopes.agentId, connectionId: agentScopes.connectionId, scope: agentScopes.scope })
    .from(agentScopes)
    .where(and(eq(agentScopes.orgId, orgId), agentIds ? inArray(agentScopes.agentId, agentIds) : undefined));
  const ids = [...new Set(grants.flatMap((g) => g.connectionId ?? []))];
  const known = new Map<string, { kind: ConnectionKind; label: string; revoked: boolean }>();
  if (ids.length > 0) {
    const [connectors, mail, databases] = await Promise.all([
      db
        .select({
          id: connectorConnections.id,
          connector: connectorConnections.connector,
          label: connectorConnections.label,
          revokedAt: connectorConnections.revokedAt,
        })
        .from(connectorConnections)
        .where(and(eq(connectorConnections.orgId, orgId), inArray(connectorConnections.id, ids))),
      db
        .select({ id: mailAccounts.id, label: mailAccounts.label, address: mailAccounts.address })
        .from(mailAccounts)
        .where(and(eq(mailAccounts.orgId, orgId), inArray(mailAccounts.id, ids))),
      db
        .select({ id: dbConnections.id, label: dbConnections.label })
        .from(dbConnections)
        .where(and(eq(dbConnections.orgId, orgId), inArray(dbConnections.id, ids))),
    ]);
    for (const c of connectors)
      known.set(c.id, {
        kind: { type: "connector", connector: c.connector },
        label: c.label,
        revoked: c.revokedAt !== null,
      });
    for (const m of mail) known.set(m.id, { kind: { type: "mail" }, label: m.label || m.address, revoked: false });
    for (const d of databases) known.set(d.id, { kind: { type: "database" }, label: d.label, revoked: false });
  }
  const out = new Map<string, { connections: AiConnectionGrant[]; builtinScopes: string[]; reach: AiReach }>();
  const byAgent = new Map<string, typeof grants>();
  for (const g of grants) byAgent.set(g.agentId, [...(byAgent.get(g.agentId) ?? []), g]);
  for (const agentId of agentIds ?? byAgent.keys()) {
    const rows = byAgent.get(agentId) ?? [];
    const builtinScopes = [...new Set(rows.filter((r) => !r.connectionId).map((r) => r.scope))].sort();
    const byConnection = new Map<string, string[]>();
    for (const r of rows)
      if (r.connectionId) byConnection.set(r.connectionId, [...(byConnection.get(r.connectionId) ?? []), r.scope]);
    const connections: AiConnectionGrant[] = [...byConnection.entries()].map(([connectionId, scopes]) => {
      const c = known.get(connectionId);
      const kind: ConnectionKind = c?.kind ?? { type: "connector", connector: "" };
      return {
        connectionId,
        kind: kind.type,
        connector: kind.type === "connector" ? kind.connector || null : null,
        label: c?.label ?? "",
        scopes: [...new Set(scopes)].sort(),
        classes: c && !c.revoked ? connectionClasses(kind) : [],
        revoked: !c || c.revoked,
      };
    });
    connections.sort((a, b) => a.label.localeCompare(b.label) || a.connectionId.localeCompare(b.connectionId));
    const classes = sortedClasses([...builtinScopes.flatMap(builtinClasses), ...connections.flatMap((c) => c.classes)]);
    const live = connections.filter((c) => !c.revoked).map((c) => c.connectionId);
    const sensitive = builtinScopes.filter((s) => SENSITIVE_BUILTIN_SCOPES.has(s)).map((s) => `scope:${s}`);
    const keys = [...live, ...sensitive].sort();
    const hash = createHash("sha256").update(JSON.stringify(keys)).digest("hex").slice(0, 32);
    out.set(agentId, { connections, builtinScopes, reach: { hash, classes, connections: keys } });
  }
  return out;
}

/** Whether `now` reaches past what `assessed` saw: a connection or a sensitive tool it didn't have then. */
export const reachGrew = (assessed: Pick<AiReach, "connections">, now: Pick<AiReach, "connections">): boolean => {
  const seen = new Set(assessed.connections);
  return now.connections.some((k) => !seen.has(k));
};

/** The latest assessment of each agent of a workspace. */
export async function latestAssessments(db: Executor, orgId: string, agentIds?: string[]) {
  const rows = await db
    .select()
    .from(aiImpactAssessments)
    .where(
      and(eq(aiImpactAssessments.orgId, orgId), agentIds ? inArray(aiImpactAssessments.agentId, agentIds) : undefined),
    )
    .orderBy(desc(aiImpactAssessments.assessedAt), desc(aiImpactAssessments.id));
  const out = new Map<string, typeof aiImpactAssessments.$inferSelect>();
  for (const r of rows) if (!out.has(r.agentId)) out.set(r.agentId, r);
  return out;
}

/** When an assessment's review falls due. */
export const reviewDueAt = (a: { assessedAt: Date; reviewEveryDays: number }) =>
  new Date(a.assessedAt.getTime() + a.reviewEveryDays * DAY_MS);

type AgentRow = Awaited<ReturnType<typeof agentRowsOf>>[number];

function agentRowsOf(db: Executor, orgId: string, agentId?: string) {
  return db
    .select({
      id: agents.id,
      builtin: agents.builtin,
      name: agents.name,
      handle: agents.handle,
      role: agents.role,
      model: agents.model,
      credentialId: agents.credentialId,
      brainModel: agents.brainModel,
      brainAccountId: agents.brainAccountId,
      approvalsLevel: agents.approvalsLevel,
      approvalsLevelOwn: agents.approvalsLevelOwn,
      neverAskReason: agents.neverAskReason,
      createdAt: agents.createdAt,
      brain: agents.brain,
      ...ACCESS_COLUMNS,
    })
    .from(agents)
    .where(
      and(
        eq(agents.orgId, orgId),
        isNull(agents.deletedAt),
        isNull(agents.archivedAt),
        agentId ? eq(agents.id, agentId) : undefined,
      ),
    )
    .orderBy(agents.name);
}

interface EffectiveRightHandPlan {
  brain: string;
  brainModel: string | null;
  brainAccountId: string;
}

/**
 * Resolves the active subscription plan for the workspace's right hand when its `agents` row is still on the default
 * model/auto (with no explicit workspace credential) or has no account bound: checks the viewer's personal brain
 * (`right_hand_brains`), then the right hand's owner's personal brain, then `servingPlanFor`.
 */
async function resolveRightHandPlan(
  db: Executor,
  orgId: string,
  row: AgentRow,
  actorId?: string,
): Promise<EffectiveRightHandPlan | null> {
  if (!isRightHand(row)) return null;
  const needsFallback = (row.brain === "model" && !row.credentialId) || (row.brain !== "model" && !row.brainAccountId);
  if (!needsFallback) return null;
  const people = [...new Set([actorId, row.ownerUserId].filter((id): id is string => Boolean(id)))];
  for (const personId of people) {
    const own = await personalBrain(db, orgId, personId);
    if (!own || own.brain === "model" || !own.brainAccountId) continue;
    const [active] = await db
      .select({ id: machineAccounts.id })
      .from(machineAccounts)
      .where(
        and(
          eq(machineAccounts.orgId, orgId),
          eq(machineAccounts.id, own.brainAccountId),
          eq(machineAccounts.status, "active"),
        ),
      );
    if (active) {
      return {
        brain: own.brain,
        brainModel: personalModel(own, row),
        brainAccountId: own.brainAccountId,
      };
    }
  }
  const serving = await servingPlanFor(
    db,
    { orgId, brain: row.brain, credentialId: row.credentialId, brainAccountId: row.brainAccountId },
    actorId ?? row.ownerUserId ?? null,
  );
  if (serving?.brainAccountId && serving.brain !== "model") {
    return {
      brain: serving.brain,
      brainModel: serving.brainModel,
      brainAccountId: serving.brainAccountId,
    };
  }
  return null;
}

async function summaries(
  db: Executor,
  orgId: string,
  rows: AgentRow[],
  now: Date,
  actorId?: string,
): Promise<AiSystemSummary[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const rightHandPlans = new Map<string, EffectiveRightHandPlan>();
  for (const row of rows) {
    if (!isRightHand(row)) continue;
    const resolved = await resolveRightHandPlan(db, orgId, row, actorId);
    if (resolved) rightHandPlans.set(row.id, resolved);
  }
  const rightHandNeedsWorkspaceKey = rows.some(
    (r) => isRightHand(r) && !rightHandPlans.has(r.id) && r.brain === "model" && !r.credentialId,
  );
  const credentialIds = [...new Set(rows.flatMap((r) => r.credentialId ?? []))];
  const accountIds = [
    ...new Set(rows.flatMap((r) => rightHandPlans.get(r.id)?.brainAccountId ?? r.brainAccountId ?? [])),
  ];
  const ownerIds = [...new Set(rows.flatMap((r) => r.ownerUserId ?? []))];
  const [settings, credentials, orgCredentials, accounts, owners, reach, assessed, decided, orgAutoProvider] =
    await Promise.all([
      db
        .select({
          level: organizationSettings.approvalsLevel,
          defaultCredentialId: organizationSettings.defaultCredentialId,
          defaultCredentialIds: organizationSettings.defaultCredentialIds,
        })
        .from(organizationSettings)
        .where(eq(organizationSettings.orgId, orgId)),
      credentialIds.length
        ? db
            .select({
              id: providerCredentials.id,
              provider: providerCredentials.provider,
              label: providerCredentials.label,
            })
            .from(providerCredentials)
            .where(inArray(providerCredentials.id, credentialIds))
        : [],
      rightHandNeedsWorkspaceKey
        ? db
            .select({
              id: providerCredentials.id,
              provider: providerCredentials.provider,
              label: providerCredentials.label,
              revokedAt: providerCredentials.revokedAt,
            })
            .from(providerCredentials)
            .where(eq(providerCredentials.orgId, orgId))
            .orderBy(asc(providerCredentials.createdAt))
        : [],
      accountIds.length
        ? db
            .select({
              id: machineAccounts.id,
              label: machineAccounts.label,
              provider: machineAccounts.provider,
            })
            .from(machineAccounts)
            .where(and(eq(machineAccounts.orgId, orgId), inArray(machineAccounts.id, accountIds)))
        : [],
      ownerIds.length
        ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ownerIds))
        : [],
      loadAgentReach(db, orgId, ids),
      latestAssessments(db, orgId, ids),
      db
        .select({ agentId: accessReviewItems.agentId, decidedAt: accessReviewItems.decidedAt })
        .from(accessReviewItems)
        .where(and(eq(accessReviewItems.orgId, orgId), inArray(accessReviewItems.agentId, ids))),
      rightHandNeedsWorkspaceKey ? orgModelProvider(db, orgId) : Promise.resolve<string | null>(null),
    ]);
  const workspaceLevel = settings[0]?.level ?? DEFAULT_APPROVALS_LEVEL;
  const keyDefaults = {
    legacy: settings[0]?.defaultCredentialId ?? null,
    perProvider: (settings[0]?.defaultCredentialIds ?? {}) as Partial<Record<string, string>>,
  };
  const credential = new Map(credentials.map((c) => [c.id, c]));
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const ownerName = new Map(owners.map((o) => [o.id, o.name]));
  const lastDecision = new Map<string, Date>();
  for (const d of decided) {
    if (!d.decidedAt) continue;
    const was = lastDecision.get(d.agentId);
    if (!was || was < d.decidedAt) lastDecision.set(d.agentId, d.decidedAt);
  }
  return rows.map((a) => {
    const rhPlan = rightHandPlans.get(a.id);
    const effBrainKind = rhPlan?.brain ?? a.brain;
    const effAccountId = rhPlan?.brainAccountId ?? a.brainAccountId;
    const effBrainModel = rhPlan ? rhPlan.brainModel : a.brainModel;
    const api = effBrainKind === "model";
    const brain: AiBrain = api ? "api" : effAccountId ? "plan" : "computer";
    const pinnedKey = a.credentialId ? credential.get(a.credentialId) : undefined;
    const inferredOrgKey =
      api && !pinnedKey && isRightHand(a)
        ? (() => {
            const targetProvider = isAutoModel(a.model) ? orgAutoProvider : (modelInfo(a.model)?.provider ?? null);
            return targetProvider ? providerKeyOf(orgCredentials, keyDefaults, targetProvider) : undefined;
          })()
        : undefined;
    const key = pinnedKey ?? inferredOrgKey;
    const planAccount = !api && effAccountId ? accountById.get(effAccountId) : undefined;
    const credentialSource: AiCredentialSource = api
      ? key
        ? "own_key"
        : "platform"
      : brain === "plan"
        ? "plan"
        : "computer_sign_in";
    const model = api ? a.model : (effBrainModel ?? null);
    const provider = api
      ? (key?.provider ?? modelInfo(a.model)?.provider ?? null)
      : (planAccount?.provider ?? COMPUTER_PROVIDERS[effBrainKind] ?? effBrainKind);
    const r = reach.get(a.id) ?? {
      connections: [],
      builtinScopes: [],
      reach: { hash: "", classes: [], connections: [] },
    };
    const last = assessed.get(a.id);
    const assessment: AiAssessmentSummary | null = last
      ? {
          id: last.id,
          riskTier: last.riskTier,
          reviewEveryDays: last.reviewEveryDays,
          assessedAt: last.assessedAt.toISOString(),
          assessedBy: last.assessedBy,
          reviewDueAt: reviewDueAt(last).toISOString(),
          overdue: reviewDueAt(last) <= now,
          reachGrew: reachGrew(last.reach, r.reach),
        }
      : null;
    const reviewed = [last?.assessedAt, lastDecision.get(a.id)].filter((d): d is Date => !!d);
    const lastReviewAt = reviewed.length ? new Date(Math.max(...reviewed.map((d) => d.getTime()))).toISOString() : null;
    const level = a.approvalsLevelOwn ? a.approvalsLevel : workspaceLevel;
    return {
      agentId: a.id,
      name: a.name,
      handle: a.handle,
      role: a.role,
      model,
      provider,
      brain,
      brainKind: effBrainKind,
      credentialSource,
      credentialLabel: api ? (key?.label ?? null) : (planAccount?.label ?? null),
      connections: r.connections,
      builtinScopes: r.builtinScopes,
      dataClasses: r.reach.classes,
      owner: a.ownerUserId ? { userId: a.ownerUserId, name: ownerName.get(a.ownerUserId) ?? "" } : null,
      approvals: { level, own: a.approvalsLevelOwn, neverAskReason: a.neverAskReason?.trim() || null },
      riskTier: last?.riskTier ?? "unassessed",
      assessment,
      lastReviewAt,
      reach: r.reach,
    };
  });
}

/**
 * The workspace's AI inventory: every live agent the caller sees in the governance hub (`listsAgentTo`), one summary
 * each. Read by the governance hub's readers.
 */
export async function aiInventory(
  db: Database,
  actorId: string,
  orgId: string,
  now = new Date(),
): Promise<AiSystemSummary[]> {
  const membership = await requireGovernanceReader(db, actorId, orgId);
  const rows = (await agentRowsOf(db, orgId)).filter((a) => listsAgentTo(a, actorId, membership));
  return summaries(db, orgId, rows, now, actorId);
}

/** Every live agent's summary, for the system's own reads (the evidence pack, the sweeps): no person's view. */
export async function aiInventoryOf(db: Executor, orgId: string, now = new Date()): Promise<AiSystemSummary[]> {
  return summaries(db, orgId, await agentRowsOf(db, orgId), now);
}

/** One agent's card: its summary and its change history from the audit trail, newest first. */
export async function aiSystemCard(
  db: Database,
  actorId: string,
  orgId: string,
  agentId: string,
  now = new Date(),
): Promise<AiSystemCard> {
  const membership = await requireGovernanceReader(db, actorId, orgId);
  const [row] = await agentRowsOf(db, orgId, agentId);
  if (!row || !listsAgentTo(row, actorId, membership)) throw new NotFoundError("Agent not found");
  const [summary] = await summaries(db, orgId, [row], now, actorId);
  if (!summary) throw new NotFoundError("Agent not found");
  return { ...summary, history: await agentHistory(db, { actorId, membership }, orgId, agentId) };
}

/**
 * The trail's rows whose target is the agent, newest first, as the audit reader shows them to this reader
 * (`auditRowsShown`: someone else's own connection, masked inputs; docs/adr/doug-0152-auditable-ai-governance.md).
 */
export async function agentHistory(
  db: Database,
  reader: { actorId: string; membership: Membership },
  orgId: string,
  agentId: string,
  limit = AI_HISTORY_LIMIT,
) {
  const rows = await db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.orgId, orgId), eq(auditLog.targetType, "agent"), eq(auditLog.targetId, agentId)))
    .orderBy(desc(auditLog.id))
    .limit(limit);
  const shown = await auditRowsShown(db, reader.membership, reader.actorId, orgId, rows);
  return shown.map((r) => ({
    id: r.id,
    at: r.at,
    action: r.action,
    actorType: r.actor.type,
    actorId: r.actor.id,
    actorName: r.actor.name,
    details: r.details,
  }));
}
