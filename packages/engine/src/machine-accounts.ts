import {
  ACCOUNT_KINDS,
  ACCOUNT_LOGIN_TTL_MS,
  ACCOUNTS_PROTOCOL,
  type AccountKind,
  type AccountLoginFailure,
  type AccountLoginState,
  ANTIGRAVITY_PROTOCOL,
  type AuthMethod,
  accountCodeAad,
  type BrainEffort,
  CLAUDE_AUTH_PROTOCOL,
  type ClaudeLoginMethod,
  CURSOR_KEY_PROVIDER,
  CURSOR_PROTOCOL,
  claudeLoginMethodsOf,
  DEVIN_PROTOCOL,
  GEMINI_ANY_OS_PROTOCOL,
  GROK_PROTOCOL,
  isAccountId,
  isAccountKind,
  isAccountLoginFailure,
  isBrainEffort,
  isClaudeLoginMethod,
  isLoginEmail,
  KIRO_PROTOCOL,
  MAX_MACHINE_ACCOUNTS,
  type MachineReplies,
  OPENCODE_KEY_PROVIDER,
  OPENCODE_PROTOCOL,
  OWN_USAGE_ID,
  type OwnPlanUsage,
  PLAN_KEYS_PROTOCOL,
  PLAN_RECHECK_MS,
  PLAN_RECHECK_PROTOCOL,
  PLAN_USAGE_PROTOCOL,
  type PlanUsage,
  type ProviderFailureCause,
  type PubSub,
  parseAccounts,
  parseSecretBox,
  type RunnerAccountInfo,
  SHARED_ACCOUNTS_PROTOCOL,
  SHARED_CODEX_PROTOCOL,
  SHARED_GEMINI_PROTOCOL,
  SHARED_GROK_PROTOCOL,
  TOKEN_RECHECK_MS,
} from "@dougbot/adapters";
import {
  and,
  count,
  type Database,
  type Executor,
  eq,
  inArray,
  isNotNull,
  isNull,
  type MachineAccountPolicy,
  type MachineAccountRole,
  ne,
  or,
  schema,
  sql,
} from "@dougbot/db";
import {
  GEMINI_ENTERPRISE_PROVIDER,
  isPlanId,
  loginPerAgent,
  NEXT_ACCOUNT_KINDS,
  type PlanId,
  planOf,
  SHARED_SIGN_INS,
  sharedSignIn,
} from "@dougbot/providers/plans";
import { PLAN_PAUSE, planCheckedAt, planFull, planOwn, planState, resetSinceRead } from "@dougbot/ui/plan-state";
import { accountRoleOf, readAccountPolicy } from "./account-policy";
import { clearAiLimit, reviewAiLimitReadings } from "./ai-limits";
import { recordAudit } from "./audit";
import { actingFor } from "./audit-chain";
import {
  accountFailureKey,
  clearProviderFailure,
  forgetPlanLimit,
  liveModelLimits,
  storedPlanLimit,
} from "./brains/select";
import { BRAIN_NAMES, BRAIN_PLAN_NAMES, brainRunsOn } from "./brains/types";
import { caches } from "./cache";
import { claudeAuthMethodFor, claudeAuthPolicy } from "./claude-auth-policy";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { forgetFreeLimits } from "./free-model-rotation";
import { type MachineCaller, MachineRequestError } from "./machine-hub";
import {
  assertNotPaused,
  getMachine,
  MACHINE_CONTROL_TOPIC,
  MachineOfflineError,
  type MachineRow,
  publishMachineUpdated,
} from "./machines";
import { recordAccountFailure } from "./operator-events";
import { can, requirePermission } from "./organizations";
import { runnerUpdateWay } from "./runner-update";
import { scrubSignIns } from "./tool-detail";
import { agentsMovedOnto, usageWaitKey, wakeAgentsBrainWaits, wakeOnRoom, wakePlanWaits } from "./usage-pause";

const { machineAccounts, agents, machines, rightHandBrains, users } = schema;

/*
 * Accounts of the computer brains on a connected computer (ADR 0041, ADR
 * 0059): a folder on the machine where Claude Code or Codex keeps its own
 * sign-in. We keep metadata only (email, plan, signed in or not); the sign-in
 * itself goes through the provider's CLI on the computer, and a Claude code
 * typed in the browser reaches the runner sealed to the machine's key.
 *
 * An account belongs to the person who started its sign-in: its row is
 * written when the sign-in starts (`signing_in`), never inferred later from
 * who asked first. One the desktop app signed in is the computer's pairer's.
 * Only the owner sees its email, renames it, picks it for an agent or signs
 * in to it again; the owner or the computer's pairer removes it (an admin
 * too, when the computer or the account has no person). The pairer adds
 * accounts to a computer; on one nobody paired (the Cloud's, a server's own),
 * any member does. Removing leaves a tombstone (`removing`) until the runner
 * has signed the account out and deleted its folder, now or when it is back.
 *
 * Usage (protocol 19): what the runner says about each plan's limits, during
 * turns or when someone looks (`refreshAiAccounts`), is stored with the row
 * (the computer's own sign-ins' in `machines.executors.ownUsage`); pages hear
 * of it only when they would show something else (`usageMoved`).
 *
 * Key accounts (protocol 20): a coding plan on Claude Code (`provider`, a plan
 * of `@dougbot/providers/plans`). The key goes sealed from the browser to
 * the computer and stays there; we keep its last 4 as the runner says them.
 *
 * One sign-in for all agents (protocol 29, ADR 0059 §2): a login the runner
 * says is `shared` thinks for every agent its owner gives it there. Any other
 * login thinks for one agent, and an account whose plan allows it
 * (`LOGIN_PER_AGENT`) may have one login per agent, the same account signed
 * in again. Logins of one account share one name, told apart by the account's
 * email or key's last 4 (`sameAccountWhere`), and a rename renames them all.
 */

export type MachineAccountRow = typeof machineAccounts.$inferSelect;
export type MachineAccountStatus = "active" | "signed_out";

/** Rows that are accounts: not a sign-in still in progress, not a tombstone. */
export const LISTED_ACCOUNT_STATUSES = ["active", "signed_out"];

export interface MachineAccountView {
  id: string;
  kind: AccountKind;
  label: string;
  /** Its owner's eyes only. */
  email: string | null;
  plan: string | null;
  status: MachineAccountStatus;
  /** False: the computer's last look at its status said nothing for sure (protocol 50); `status` is the last known. */
  statusKnown: boolean;
  /** Whose it is; null: nobody's (its person was deleted, or the desktop app signed it in where nobody paired). */
  ownerId: string | null;
  ownerName: string | null;
  /** The viewer owns it. */
  mine: boolean;
  /** Names of the agents that think with it. */
  usedBy: string[];
  /** Their ids, in the same order. */
  usedByIds: string[];
  /** The plan's usage limits as last reported (protocol 19); null: not known yet. */
  usage: PlanUsage | null;
  /** A key account's coding plan (`zai`, `kimi`…); null: the CLI's own sign-in. */
  provider: string | null;
  /** The last 4 of a key account's key, for its owner's eyes only. */
  keyHint: string | null;
  /** It thinks for every agent its owner gives it on that computer (protocol 29); else for one. */
  shared: boolean;
  /** Claude's organization it is signed in to (opaque, protocol 50), for its owner's eyes only; null: not known. */
  providerOrgId: string | null;
  /** Who it thinks for (ADR 0059 §3): everyone in the workspace, or only its owner. */
  serves: PlanServes;
  /** Its place in the order of use of its computer's accounts of its kind (ADR 0041 §6); null: after the placed ones, oldest first. */
  useOrder: number | null;
  /** How hard it thinks while it stands in, for its owner's eyes only; null: automatic (ADR doug-0003, addendum 2026-12-03). */
  standInEffort: BrainEffort | null;
  /** Explicit model used when standing in as a reserve, for its owner's eyes only; null: automatic (docs/adr/doug-0171-surgical-plan-control.md). */
  standInModel: string | null;
  /** Pool role: `queue` (primary/reserves), `isolated` (manual/dedicated only), or `paused` (skipped without revoking OAuth). */
  accountRole: MachineAccountRole;
  /** Per-account guardrails (usage ceiling, allowed origins/models/agents), for its owner's eyes only. */
  policy: MachineAccountPolicy | null;
  /**
   * A run at another account's limit may go on with it (`nextAccountPlan`): Claude Code's or Codex's own sign-in (never
   * a key), shared between agents and signed in. Only these have a place in the order of use.
   */
  movable: boolean;
}

/** Who a plan thinks for (`machine_accounts.serves`, ADR 0059 §3). */
export type PlanServes = "everyone" | "owner";
export const isPlanServes = (v: unknown): v is PlanServes => v === "everyone" || v === "owner";
export const servesOf = (v: string | null | undefined): PlanServes => (v === "owner" ? "owner" : "everyone");

/** How much a plan has left in its tightest window (100: unknown or unused), below 0 while it is at its limit. */
export function planRoom(usage: PlanUsage | null | undefined, now = Date.now()): number {
  if (!usage) return 100;
  const s = planState(usage, now);
  return s.state === "limited" ? -1 : 100 - s.used;
}

/** An account on a computer, by what the runner needs to remove it. */
export interface MachineAccountRef {
  kind: AccountKind;
  id: string;
}

export const MACHINE_ACCOUNT_LIMITS = { labelChars: 40 };
/** A sign-in started from the app stays one this long without the runner listing it (its TTL, plus a reply on its way). */
const SIGNING_IN_KEEP_MS = ACCOUNT_LOGIN_TTL_MS + 60_000;

export interface MachineAccountDeps {
  db: Database;
  pubsub?: PubSub;
}

export interface MachineAccountHubDeps extends MachineAccountDeps {
  hub: Pick<MachineCaller, "call" | "status">;
  /** A sign-in that failed on the computer is logged here (an error line is reported, ADR 0104). */
  log?: {
    error(message: string, data?: Record<string, unknown>): void;
    warn(message: string, data?: Record<string, unknown>): void;
  };
}

const kindOf = (row: Pick<MachineAccountRow, "kind">): AccountKind =>
  isAccountKind(row.kind) ? row.kind : "claude_code";

/**
 * What a new account is called until its owner names it: the maker ("Claude",
 * "ChatGPT") or a coding plan's name ("GLM Coding"), numbered among the names
 * its owner already has ("Claude 2"). Never the plan, which the apps show beside
 * the name and which changes (an upgrade, a plan renamed), and never the email
 * (others see the name).
 */
export function defaultAccountLabel(kind: AccountKind, taken: readonly string[] = [], provider?: string | null) {
  const base = planOf(provider)?.label ?? BRAIN_PLAN_NAMES[kind];
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base} ${n}`)) return `${base} ${n}`;
}

/** The names of an owner's accounts in the organization (`exceptId`'s aside). */
async function takenLabels(db: Executor, orgId: string, ownerId: string | null, exceptId: string) {
  const rows = await db
    .select({ label: machineAccounts.label })
    .from(machineAccounts)
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        ownerId ? eq(machineAccounts.createdBy, ownerId) : isNull(machineAccounts.createdBy),
        inArray(machineAccounts.status, LISTED_ACCOUNT_STATUSES),
        ne(machineAccounts.id, exceptId),
      ),
    );
  return rows.map((r) => r.label);
}

const statusOf = (v: string): MachineAccountStatus => (v === "active" ? "active" : "signed_out");

function accountView(
  row: MachineAccountRow,
  using: { id: string; name: string }[],
  viewerId: string | null,
  ownerName: string | null,
): MachineAccountView {
  const mine = viewerId !== null && row.createdBy === viewerId;
  return {
    id: row.id,
    kind: kindOf(row),
    label: row.label,
    email: mine ? row.email : null,
    plan: row.plan,
    status: statusOf(row.status),
    statusKnown: !row.statusUnknown,
    ownerId: row.createdBy,
    ownerName,
    mine,
    usedBy: using.map((a) => a.name),
    usedByIds: using.map((a) => a.id),
    usage: row.usage ?? null,
    provider: row.provider,
    keyHint: mine ? row.keyHint : null,
    shared: row.shared,
    providerOrgId: mine ? row.providerOrgId : null,
    serves: servesOf(row.serves),
    useOrder: row.useOrder,
    standInEffort: mine && isBrainEffort(row.standInEffort) ? row.standInEffort : null,
    standInModel: mine ? (row.standInModel ?? null) : null,
    accountRole: accountRoleOf(row.accountRole),
    policy: mine ? readAccountPolicy(row.policy) : null,
    movable: runMayMoveTo(row),
  };
}

/** `MachineAccountView.movable`, as `chainWhere` in `spill.ts` reads it, short of whom the account serves. */
const runMayMoveTo = (
  row: Pick<MachineAccountRow, "kind" | "provider" | "authMethod" | "shared" | "status" | "accountRole">,
) =>
  (NEXT_ACCOUNT_KINDS as readonly string[]).includes(row.kind) &&
  row.provider === null &&
  row.authMethod !== "api_key" &&
  row.shared &&
  row.status === "active" &&
  accountRoleOf(row.accountRole) === "queue";

/** People would see a difference: a window moved a point or more, its reset moved, one came or went, or the limit. */
export function usageMoved(prev: PlanUsage | null | undefined, next: PlanUsage | null | undefined): boolean {
  if (!prev || !next) return Boolean(prev) !== Boolean(next);
  if (Boolean(prev.limited) !== Boolean(next.limited) || prev.windows.length !== next.windows.length) return true;
  return next.windows.some((w) => {
    const p = prev.windows.find((x) => x.kind === w.kind && x.label === w.label);
    return !p || Math.abs(p.usedPercent - w.usedPercent) >= 1 || p.resetsAt !== w.resetsAt;
  });
}

/**
 * The accounts on a machine, both kinds, oldest first, with whose each is and
 * the agents that use it; emails only of the viewer's own. No permission check.
 */
export async function listMachineAccounts(
  deps: Pick<MachineAccountDeps, "db">,
  orgId: string,
  machineId: string,
  viewerId: string | null,
): Promise<MachineAccountView[]> {
  const rows = await deps.db
    .select({ account: machineAccounts, ownerName: users.name })
    .from(machineAccounts)
    .leftJoin(users, eq(users.id, machineAccounts.createdBy))
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        eq(machineAccounts.machineId, machineId),
        inArray(machineAccounts.status, LISTED_ACCOUNT_STATUSES),
      ),
    )
    .orderBy(machineAccounts.createdAt, machineAccounts.id);
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.account.id);
  const [using, people] = await Promise.all([
    deps.db
      .select({ id: agents.id, name: agents.name, accountId: agents.brainAccountId })
      .from(agents)
      .where(and(eq(agents.orgId, orgId), inArray(agents.brainAccountId, ids), isNull(agents.archivedAt)))
      .orderBy(agents.name),
    // People's own AI for the team's right hand (ADR 0137 §11): their plan is its too, shown like any agent's.
    deps.db
      .select({ id: agents.id, name: agents.name, accountId: rightHandBrains.brainAccountId })
      .from(rightHandBrains)
      .innerJoin(agents, and(eq(agents.orgId, rightHandBrains.orgId), isNotNull(agents.builtin)))
      .where(and(eq(rightHandBrains.orgId, orgId), inArray(rightHandBrains.brainAccountId, ids))),
  ]);
  return rows.map(({ account, ownerName }) => {
    const on = [...using, ...people].filter((a) => a.accountId === account.id);
    return accountView(
      account,
      on.filter((a, i) => on.findIndex((b) => b.id === a.id) === i),
      viewerId,
      ownerName,
    );
  });
}

async function accountViewOf(db: Database, orgId: string, row: MachineAccountRow, viewerId: string) {
  const views = await listMachineAccounts({ db }, orgId, row.machineId, viewerId);
  return views.find((v) => v.id === row.id) ?? accountView(row, [], viewerId, null);
}

/**
 * Agents that used these accounts lose them: back to the computer's own
 * sign-in when that is their owner's, else to the API (a plan thinks only for
 * its owner's agents, ADR 0059 §3). Their cache goes with `forgetAgents`.
 */
export async function releaseAgents(
  db: Executor,
  orgId: string,
  accountIds: string[],
  now = new Date(),
  /** Only these agents (a plan taken back from them); omitted = every agent on the accounts. */
  only?: readonly string[],
) {
  if (accountIds.length === 0 || only?.length === 0) return [];
  // People's own AI for the right hand (ADR 0137 §11) goes too: their DM is back on the workspace's, not on a sign-in
  // that waits for its runner to remove it.
  if (!only) {
    await db
      .delete(rightHandBrains)
      .where(and(eq(rightHandBrains.orgId, orgId), inArray(rightHandBrains.brainAccountId, accountIds)));
  }
  const ownSignIn = sql`exists (select 1 from ${machines} m where m.id = "agents"."machine_id"
    and m.paired_by_user_id = "agents"."owner_user_id")`;
  const lent = sql`"agents"."brain_account_lent_by" is not null`;
  const rows = await db
    .update(agents)
    .set({
      brainAccountId: null,
      brainAccountLentBy: null,
      brain: sql`case when ${ownSignIn} then "agents"."brain" else 'model' end`,
      // Someone else's plan leaves with its switch.
      // `brain_extra_usage` is unused here; the previous release still reads it during a deploy or after a rollback.
      brainExtraUsage: sql`case when ${lent} then false else "agents"."brain_extra_usage" end`,
      updatedAt: now,
    })
    .where(
      and(
        eq(agents.orgId, orgId),
        inArray(agents.brainAccountId, accountIds),
        only ? inArray(agents.id, [...only]) : undefined,
      ),
    )
    .returning({ id: agents.id });
  return rows.map((r) => r.id);
}

export const forgetAgents = (orgId: string, ids: string[]) => {
  for (const id of ids) caches.agents.delete(`${orgId}:${id}`);
};

/** The page that shows a machine's accounts refetches them (no emails in the event). */
export const publishAccountsChanged = (pubsub: PubSub | undefined, orgId: string, machineId: string) =>
  publishMachineUpdated(pubsub, orgId, machineId, { accounts: true });

/** These accounts are being removed: their agents are released now, the rows wait for the runner. */
async function tombstone(db: Executor, orgId: string, ids: string[], now = new Date()) {
  if (ids.length === 0) return [];
  await db
    .update(machineAccounts)
    .set({ status: "removing", updatedAt: now })
    .where(and(eq(machineAccounts.orgId, orgId), inArray(machineAccounts.id, ids)));
  return releaseAgents(db, orgId, ids, now);
}

/** The runner removed it (or never had it): the tombstone goes. */
export async function forgetRemovedAccount(db: Executor, orgId: string, accountId: string) {
  await db
    .delete(machineAccounts)
    .where(
      and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, accountId), eq(machineAccounts.status, "removing")),
    );
}

/** The tombstones on a machine: what its runner still has to sign out and delete. */
export async function accountsToRemove(db: Executor, orgId: string, machineId: string): Promise<MachineAccountRef[]> {
  const rows = await db
    .select({ id: machineAccounts.id, kind: machineAccounts.kind })
    .from(machineAccounts)
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        eq(machineAccounts.machineId, machineId),
        eq(machineAccounts.status, "removing"),
      ),
    );
  return rows.map((r) => ({ id: r.id, kind: kindOf(r) }));
}

/** Signs these out and deletes their folders on the computer now; offline, it happens at its next hello. */
async function removeOnComputer(
  deps: MachineAccountHubDeps,
  orgId: string,
  machineId: string,
  refs: MachineAccountRef[],
) {
  for (const ref of refs) {
    try {
      await deps.hub.call(machineId, { op: "account", action: "remove", kind: ref.kind, accountId: ref.id });
    } catch (error) {
      if (!(error instanceof MachineRequestError && error.code === "not_found")) continue;
    }
    await forgetRemovedAccount(deps.db, orgId, ref.id);
  }
}

type AccountKey = Pick<MachineAccountRow, "orgId" | "machineId" | "kind" | "createdBy" | "provider">;
type AccountIdentity = { email?: string | null; keyHint?: string | null; providerOrgId?: string | null };

/**
 * The logins of one account on this computer, its owner's: the same CLI, plan and email, or for a key account
 * the same key's last 4 (the key never leaves the computer). Never the label, which any rename can repeat.
 * One email may be in several of Claude's organizations: where both logins know theirs, it must be the same one.
 * Undefined while neither is known.
 */
function sameAccountWhere(row: AccountKey, same: AccountIdentity) {
  // ponytail: a key account is told apart by its last 4 only; a fingerprint from the runner if two keys ever share them.
  const match = row.provider
    ? same.keyHint
      ? eq(machineAccounts.keyHint, same.keyHint)
      : null
    : same.email
      ? and(
          sql`lower(${machineAccounts.email}) = ${same.email.toLowerCase()}`,
          same.providerOrgId
            ? or(isNull(machineAccounts.providerOrgId), eq(machineAccounts.providerOrgId, same.providerOrgId))
            : undefined,
        )
      : null;
  if (!match) return undefined;
  return and(
    eq(machineAccounts.orgId, row.orgId),
    eq(machineAccounts.machineId, row.machineId),
    eq(machineAccounts.kind, row.kind),
    row.createdBy ? eq(machineAccounts.createdBy, row.createdBy) : isNull(machineAccounts.createdBy),
    row.provider ? eq(machineAccounts.provider, row.provider) : isNull(machineAccounts.provider),
    inArray(machineAccounts.status, LISTED_ACCOUNT_STATUSES),
    match,
  );
}

/** Every login of this account on its computer (`sameAccountWhere`), itself included, oldest first. */
export const sameLogins = (db: Executor, row: MachineAccountRow) =>
  db
    .select()
    .from(machineAccounts)
    .where(sameAccountWhere(row, row) ?? and(eq(machineAccounts.orgId, row.orgId), eq(machineAccounts.id, row.id)))
    .orderBy(machineAccounts.createdAt, machineAccounts.id);

/** Another login of the same account (`sameAccountWhere`), the oldest; `forAll`: only one made for all agents. */
async function sameAccount(
  db: Executor,
  row: AccountKey & Pick<MachineAccountRow, "id">,
  same: AccountIdentity,
  forAll = false,
  activeOnly = false,
) {
  const where = sameAccountWhere(row, same);
  if (!where) return null;
  const [other] = await db
    .select()
    .from(machineAccounts)
    .where(
      and(
        where,
        ne(machineAccounts.id, row.id),
        forAll ? eq(machineAccounts.shared, true) : undefined,
        activeOnly ? eq(machineAccounts.status, "active") : undefined,
      ),
    )
    .orderBy(machineAccounts.createdAt, machineAccounts.id)
    .limit(1);
  return other ?? null;
}

/**
 * The login of this account its owner already has here, which makes this one a duplicate: any where the account
 * has one login (`LOGIN_PER_AGENT` off). Where it may have one per agent, only for a new login for all agents
 * (`forAll`), and only one made for all agents too: one made for one agent can't think for the others.
 */
const duplicateOf = async (
  db: Executor,
  row: AccountKey & Pick<MachineAccountRow, "id">,
  same: AccountIdentity,
  forAll: boolean,
  activeOnly = false,
) =>
  !loginPerAgent(row.kind, row.provider)
    ? sameAccount(db, row, same, false, activeOnly)
    : forAll
      ? sameAccount(db, row, same, true, activeOnly)
      : null;

/** How long after a change a login is never swept (`sweepDeadLogins`): a sign-in again to it may be under way. */
const DEAD_LOGIN_QUIET_MS = ACCOUNT_LOGIN_TTL_MS + 60_000;

/**
 * A login's identity says nothing against another's: the same email (a key account: the same last 4), or either one
 * unknown. Gemini's logins were all unknown before runners read the Google account off the sign-in file (`agyIdentity`).
 */
const mayBeSame = (a: AccountIdentity, b: AccountIdentity, key: boolean) => {
  const [x, y] = key ? [a.keyHint, b.keyHint] : [a.email?.toLowerCase(), b.email?.toLowerCase()];
  return !x || !y || x === y;
};

/**
 * Dead logins beside `live` (ADR 0059, addendum 2026-11-27): its owner's other logins of the same CLI and plan on
 * the same computer that are signed out, that no agent and no person's own AI for the right hand thinks with, and
 * whose identity says nothing against `live`'s (`mayBeSame`). `neverAnswered`: only those that never answered a turn
 * either, a sign-in that never worked. A sign-in made again after one went out is what they were; kept, each took the
 * next number ("Gemini 2", "Gemini 3") and stayed listed as signed out.
 */
async function deadLogins(
  db: Executor,
  live: AccountKey & Pick<MachineAccountRow, "id"> & AccountIdentity,
  neverAnswered: boolean,
  quietSince?: Date,
): Promise<MachineAccountRow[]> {
  const rows = await db
    .select()
    .from(machineAccounts)
    .where(
      and(
        eq(machineAccounts.orgId, live.orgId),
        eq(machineAccounts.machineId, live.machineId),
        eq(machineAccounts.kind, live.kind),
        live.createdBy ? eq(machineAccounts.createdBy, live.createdBy) : isNull(machineAccounts.createdBy),
        live.provider ? eq(machineAccounts.provider, live.provider) : isNull(machineAccounts.provider),
        eq(machineAccounts.status, "signed_out"),
        ne(machineAccounts.id, live.id),
        neverAnswered ? isNull(machineAccounts.lastSuccessAt) : undefined,
        quietSince ? sql`${machineAccounts.updatedAt} < ${quietSince.toISOString()}` : undefined,
        sql`not exists (select 1 from ${agents} where ${agents.orgId} = ${machineAccounts.orgId}
          and ${agents.brainAccountId} = ${machineAccounts.id})`,
        sql`not exists (select 1 from ${rightHandBrains} where ${rightHandBrains.orgId} = ${machineAccounts.orgId}
          and ${rightHandBrains.brainAccountId} = ${machineAccounts.id})`,
      ),
    );
  return rows.filter((r) => mayBeSame(r, live, Boolean(live.provider)));
}

/**
 * Every computer's dead logins that never worked, beside a signed-in login of their owner's (`deadLogins`), become
 * tombstones for the runner to remove: what was left before a new sign-in cleared them by itself. The refs to remove.
 */
async function sweepDeadLogins(db: Executor, orgId: string, machineId: string, now: Date) {
  const live = await db
    .select()
    .from(machineAccounts)
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        eq(machineAccounts.machineId, machineId),
        eq(machineAccounts.status, "active"),
      ),
    );
  const dead = new Map<string, MachineAccountRow>();
  const quiet = new Date(now.getTime() - DEAD_LOGIN_QUIET_MS);
  for (const row of live) for (const d of await deadLogins(db, row, true, quiet)) dead.set(d.id, d);
  await tombstone(db, orgId, [...dead.keys()], now);
  return [...dead.values()].map((r) => ({ kind: kindOf(r), id: r.id }));
}

/**
 * The kinds whose logins of one account fold into one (`foldSameLogins`): Gemini's. None of its logins was ever made
 * for one agent (it came with sign-ins for all agents, protocol 58), and copies of one Google sign-in never sign each
 * other out. Claude's, ChatGPT's and a key's logins made one per agent keep thinking each for its agent (ADR 0059 §2).
 */
const foldsLogins = (kind: string) => kind === "antigravity";

/**
 * One account is one entry (ADR 0059 §4): the owner's other Gemini logins here of the Google account `live` thinks
 * with, for all agents like it, its email known on both, fold into the oldest of them that is signed in.
 * Their agents and people's own AI for the right hand move to it, it takes the oldest's name and settings when that
 * one folds into it, and they become tombstones for the runner to remove. Before Gemini's logins said their Google
 * account, a sign-out read where there was none, or a sign-in again from "Conectar uma IA", left "Gemini 2" and
 * "Gemini 3" beside "Gemini", the same Google account, the agents on whichever was out. Per-agent logins (`shared`
 * false) stay: one per agent is their design. Null when there is nothing to fold or `live` isn't the one kept.
 */
async function foldSameLogins(
  db: Executor,
  live: MachineAccountRow,
  now: Date,
): Promise<{ row: MachineAccountRow; folded: MachineAccountRef[]; moved: string[] } | null> {
  if (live.status !== "active" || !live.shared || !foldsLogins(live.kind)) return null;
  const where = sameAccountWhere(live, live);
  if (!where) return null;
  const others = await db
    .select()
    .from(machineAccounts)
    .where(and(where, ne(machineAccounts.id, live.id), eq(machineAccounts.shared, true)))
    .orderBy(machineAccounts.createdAt, machineAccounts.id);
  if (others.length === 0) return null;
  const older = (a: MachineAccountRow, b: MachineAccountRow) =>
    a.createdAt.getTime() < b.createdAt.getTime() || (a.createdAt.getTime() === b.createdAt.getTime() && a.id < b.id);
  // The oldest signed in is kept; another signed in and older than `live` folds `live` in from its own pass.
  if (others.some((o) => o.status === "active" && older(o, live))) return null;
  const ids = others.map((o) => o.id);
  const { orgId } = live;
  const moved = await db
    .update(agents)
    .set({ brainAccountId: live.id, updatedAt: now })
    .where(and(eq(agents.orgId, orgId), inArray(agents.brainAccountId, ids)))
    .returning({ id: agents.id });
  await db
    .update(rightHandBrains)
    .set({ brainAccountId: live.id, updatedAt: now })
    .where(and(eq(rightHandBrains.orgId, orgId), inArray(rightHandBrains.brainAccountId, ids)));
  await db
    .update(schema.agentAiFallbacks)
    .set({ machineAccountId: live.id })
    .where(and(eq(schema.agentAiFallbacks.orgId, orgId), inArray(schema.agentAiFallbacks.machineAccountId, ids)));
  const oldest = others[0];
  const named =
    oldest && older(oldest, live)
      ? {
          label: oldest.label,
          serves: oldest.serves,
          useOrder: oldest.useOrder,
          standInEffort: oldest.standInEffort,
        }
      : null;
  const [kept] = named
    ? await db
        .update(machineAccounts)
        .set({ ...named, updatedAt: now })
        .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, live.id)))
        .returning()
    : [live];
  await tombstone(db, orgId, ids, now);
  await recordAudit(db, {
    orgId,
    actor: { type: "system", id: null },
    action: "account.merged",
    target: { type: "machine_account", id: live.id },
    details: { machineId: live.machineId, kind: live.kind, merged: ids, agents: moved.length },
  });
  return {
    row: kept ?? live,
    folded: others.map((o) => ({ kind: kindOf(o), id: o.id })),
    moved: moved.map((a) => a.id),
  };
}

/** Every signed-in login on a computer folds in its account's others (`foldSameLogins`), oldest first. */
async function foldAllSameLogins(db: Executor, orgId: string, machineId: string, now: Date) {
  const live = await db
    .select()
    .from(machineAccounts)
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        eq(machineAccounts.machineId, machineId),
        eq(machineAccounts.status, "active"),
        eq(machineAccounts.shared, true),
        eq(machineAccounts.kind, "antigravity"),
      ),
    )
    .orderBy(machineAccounts.createdAt, machineAccounts.id);
  const folded: MachineAccountRef[] = [];
  const moved: string[] = [];
  for (const row of live) {
    if (folded.some((f) => f.id === row.id)) continue;
    const done = await foldSameLogins(db, row, now);
    if (!done) continue;
    folded.push(...done.folded);
    moved.push(...done.moved);
  }
  return { folded, moved };
}

interface Settled {
  /** The account as stored now; null: it isn't this computer's. */
  row: MachineAccountRow | null;
  /** Its owner already has it on this computer: this one is a tombstone now, for the runner to remove. */
  duplicate?: MachineAccountRow;
  /**
   * Signed in again, but as another account: `email`, or `duplicate`, one its owner already has here. It stays as it
   * was, signed out, with its agents.
   */
  other?: { email: string | null; duplicate?: MachineAccountRow };
  /** Agents released (a duplicate that some agent already used). */
  released: string[];
  /** Dead logins a new sign-in made tombstones of (`deadLogins`): for the runner to remove. */
  cleared?: MachineAccountRef[];
  /** Something people see changed. */
  changed: boolean;
}

/**
 * What a report says of how an account signs in and whether it is signed in (protocol 50). An inconclusive look
 * (`statusUnknown`) leaves a listed account's status as it was; the method and Claude's organization stay as last
 * known when the report doesn't say them.
 */
function reportedState(
  info: RunnerAccountInfo,
  row?: Pick<MachineAccountRow, "status" | "authMethod" | "providerOrgId" | "orgName">,
) {
  const listed = row?.status === "active" || row?.status === "signed_out";
  return {
    status: (info.statusUnknown && listed
      ? row.status
      : info.loggedIn
        ? "active"
        : "signed_out") as MachineAccountStatus,
    statusUnknown: info.statusUnknown === true,
    authMethod: info.authMethod ?? row?.authMethod ?? null,
    providerOrgId: info.providerOrgId ?? row?.providerOrgId ?? null,
    orgName: info.orgName ?? row?.orgName ?? null,
  };
}

/**
 * What the runner says about an account whose row exists: a sign-in started
 * from the app finishes (named by `defaultAccountLabel`, audited for its owner, who
 * never changes), a known one is refreshed. `dedupe` (the person who signed
 * in is asking, so they hear why): one their own account on this computer
 * already is becomes a tombstone. A known account that signed in as another
 * one (`other`) keeps what it was, signed out.
 */
async function settleAccount(
  db: Executor,
  orgId: string,
  machine: Pick<MachineRow, "id">,
  info: RunnerAccountInfo,
  dedupe: boolean,
  now = new Date(),
): Promise<Settled> {
  const [row] = await db
    .select()
    .from(machineAccounts)
    .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, info.id)));
  if (!row || row.machineId !== machine.id || row.kind !== info.kind)
    return { row: null, released: [], changed: false };
  if (row.status === "removing") {
    const duplicate = await duplicateOf(db, row, row, row.shared);
    return { row, ...(duplicate ? { duplicate } : {}), released: [], changed: false };
  }
  // A signed-out CLI may not say its email or plan any more: keep what we knew. A token says neither.
  const email = info.email ?? row.email;
  const plan = info.plan ?? row.plan;
  const keyHint = info.keyHint ?? row.keyHint;
  const state = reportedState(info, row);
  const { status } = state;
  const shared = info.shared === true;
  const signingIn = row.status === "signing_in";
  // Signed in again as another account (an email other than its own, or one its owner already has here where an
  // account has one login): it stays signed out with what it was, so its agents never think with an account nobody
  // chose for them, and Try again signs in to it once more. The account that came back, where its owner has it here,
  // goes with the answer (theirs to think with instead). Checked on every report, not only when its owner asks: the
  // runner reports a new login at once.
  // ponytail: that login stays in the account's folder on the computer until it signs in again or is removed (nothing
  // thinks with a signed-out account); a runner sign-out that keeps the folder, if a stray login there ever matters.
  // An account that never said who it was and now does (Codex's, from runners that read its sign-in's claims, ADR
  // doug-0003, addendum 2026-11-28) learned its identity: not another account, nor a reason to sign one of its logins out.
  const learned = row.status === "active" && row.email === null && info.email !== undefined && keyHint === row.keyHint;
  if (!signingIn && !learned && info.loggedIn && (email !== row.email || keyHint !== row.keyHint)) {
    const otherEmail = Boolean(row.email && info.email && row.email.toLowerCase() !== info.email.toLowerCase());
    const duplicate = await sameAccount(db, row, { email, keyHint, providerOrgId: state.providerOrgId });
    if (otherEmail || (duplicate && !loginPerAgent(row.kind, row.provider))) {
      const [kept] =
        row.status === "signed_out" && row.shared === shared
          ? [row]
          : await db
              .update(machineAccounts)
              .set({ status: "signed_out", shared, updatedAt: now })
              .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, row.id)))
              .returning();
      const released = await unshare(db, orgId, row, shared, now);
      return {
        row: kept ?? row,
        other: { email: info.email ?? null, ...(duplicate ? { duplicate } : {}) },
        released,
        changed: row.status !== "signed_out" || row.shared !== shared,
      };
    }
  }
  // Signed in again, a login is never the duplicate of one for all agents: it keeps its agents.
  const identity = { email, keyHint, providerOrgId: state.providerOrgId };
  // Gemini's: only one that is signed in. A signed-out login of the account is what this sign-in fixes, folded into it
  // below (`foldSameLogins`).
  const duplicate = dedupe ? await duplicateOf(db, row, identity, shared && signingIn, foldsLogins(row.kind)) : null;
  if (duplicate) {
    const [gone] = await db
      .update(machineAccounts)
      .set({ status: "removing", email, plan, keyHint, shared, updatedAt: now })
      .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, row.id)))
      .returning();
    const released = await releaseAgents(db, orgId, [row.id], now);
    return { row: gone ?? row, duplicate, released, changed: !signingIn };
  }
  // The runner says it when it knows it; one that just started doesn't yet (the last stays). The same reading said
  // again (a runner whose probe can't answer repeats the last one it holds) is nothing new: it never undoes what the
  // server learned since, a limit dropped by a sign-in again or by `recheckStuckPlans`.
  const newer = info.usage !== undefined && readingNewer(row.usage, info.usage);
  const usage = info.usage && newer ? { usage: accountReading(row.provider, row.usage, info.usage) } : {};
  if (signingIn) {
    // Signed in: the owner's dead logins of this CLI here go first, so the name isn't numbered past them.
    const dead = status === "active" ? await deadLogins(db, { ...row, ...identity }, false) : [];
    await tombstone(
      db,
      orgId,
      dead.map((d) => d.id),
      now,
    );
    const cleared = dead.map((d) => ({ kind: kindOf(d), id: d.id }));
    // A login of an account its owner already has here (one per agent) takes that account's name.
    const label =
      (await sameAccount(db, row, identity))?.label ??
      defaultAccountLabel(kindOf(row), await takenLabels(db, orgId, row.createdBy, row.id), row.provider);
    const [done] = await db
      .update(machineAccounts)
      .set({ email, plan, keyHint, ...state, label, shared, ...usage, updatedAt: now })
      .where(
        and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, row.id), eq(machineAccounts.status, "signing_in")),
      )
      .returning();
    // Finished meanwhile by the other path (the runner's report, the person's poll): as it is now.
    if (!done) {
      const settled = await settleAccount(db, orgId, machine, info, false, now);
      return { ...settled, cleared: [...cleared, ...(settled.cleared ?? [])] };
    }
    await recordAudit(db, {
      orgId,
      ...actingFor(row.createdBy),
      action: "account.added",
      target: { type: "machine_account", id: row.id },
      details: { machineId: machine.id, kind: row.kind, plan, ...(row.provider ? { provider: row.provider } : {}) },
    });
    // The same account signed out here (its agents on it): this sign-in takes its place, its name and its agents.
    const fold = await foldSameLogins(db, done, now);
    if (fold) cleared.push(...fold.folded);
    return {
      row: fold?.row ?? done,
      released: fold?.moved ?? [],
      changed: true,
      ...(cleared.length ? { cleared } : {}),
    };
  }
  const same =
    email === row.email &&
    plan === row.plan &&
    keyHint === row.keyHint &&
    status === row.status &&
    shared === row.shared &&
    state.statusUnknown === row.statusUnknown &&
    state.authMethod === row.authMethod &&
    state.providerOrgId === row.providerOrgId &&
    state.orgName === row.orgName;
  if (same && !newer) return { row, released: [], changed: false };
  const [fresh] = await db
    .update(machineAccounts)
    .set({ email, plan, keyHint, ...state, shared, ...usage, updatedAt: now })
    .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, row.id)))
    .returning();
  const released = await unshare(db, orgId, row, shared, now);
  const moved = usageMoved(row.usage, usage.usage);
  if (moved && usage.usage) await wakeOnRoom(db, orgId, machine.id, kindOf(row), row.id, usage.usage, now.getTime());
  return { row: fresh ?? row, released, changed: !same || moved };
}

/** Whether `next` was read after `prev` (none kept, or one without a time, is older than any). */
function readingNewer(prev: PlanUsage | null | undefined, next: PlanUsage): boolean {
  const before = Date.parse(prev?.at ?? "");
  return !Number.isFinite(before) || !(Date.parse(next.at) <= before);
}

/**
 * The reading the runner reported for an account, as it is kept: the models still at a limit of their own stay (the
 * engine keeps them, `noteModelLimit`), and on a plan whose models have their own limits a refusal with no window
 * full is a model's (`refusalScope`), not the account's.
 */
function accountReading(provider: string | null, prev: PlanUsage | null | undefined, next: PlanUsage): PlanUsage {
  const { limited, models: _, answered: __, ...rest } = next;
  const models = liveModelLimits(prev);
  const perModel = planOf(provider)?.limitsPerModel === true;
  return {
    ...rest,
    ...(limited && !(perModel && !planFull(next)) ? { limited } : {}),
    ...(models ? { models } : {}),
    ...(perModel && prev?.answered ? { answered: prev.answered } : {}),
  };
}

/**
 * `hello.accounts` (protocol 13): the machine says which accounts it has.
 * Sign-ins started from the app finish, known accounts get their email, plan
 * and status, ones it signed in by itself (the desktop app) are added as its
 * pairer's, and the ones it no longer has are removed (their agents are
 * released, `releaseAgents`). A sign-in still in progress is kept until
 * it would have expired. An id that belongs to a disconnected machine of the
 * organization (this computer, paired again as a new one) moves here with its
 * name and owner; one that belongs to a live machine is ignored. A list as
 * long as `MAX_MACHINE_ACCOUNTS` may be cut, so nothing is removed from it.
 * Returns the accounts the runner must still remove (tombstones it listed,
 * duplicates of its pairer's that it signed in by itself).
 */
export async function syncMachineAccounts(
  deps: MachineAccountDeps,
  orgId: string,
  machineId: string,
  accounts: RunnerAccountInfo[],
): Promise<MachineAccountRef[]> {
  const reported = new Map<string, RunnerAccountInfo>();
  for (const a of accounts) if (isAccountId(a.id) && isAccountKind(a.kind)) reported.set(a.id, a);
  const now = new Date();
  const out = await deps.db.transaction(async (tx) => {
    const [machine] = await tx
      .select()
      .from(machines)
      .where(and(eq(machines.orgId, orgId), eq(machines.id, machineId)));
    if (!machine) return null;
    const existing = await tx
      .select()
      .from(machineAccounts)
      .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.machineId, machineId)));
    let changed = false;
    const released: string[] = [];
    const remove: MachineAccountRef[] = [];
    if (accounts.length < MAX_MACHINE_ACCOUNTS) {
      const gone = existing.filter(
        (r) =>
          !reported.has(r.id) &&
          !(r.status === "signing_in" && now.getTime() - r.createdAt.getTime() < SIGNING_IN_KEEP_MS),
      );
      if (gone.length > 0) {
        const ids = gone.map((r) => r.id);
        released.push(...(await releaseAgents(tx, orgId, ids, now)));
        await tx
          .delete(machineAccounts)
          .where(
            and(
              eq(machineAccounts.orgId, orgId),
              eq(machineAccounts.machineId, machineId),
              inArray(machineAccounts.id, ids),
            ),
          );
        changed ||= gone.some((r) => LISTED_ACCOUNT_STATUSES.includes(r.status));
      }
    }
    for (const a of reported.values()) {
      const row = existing.find((r) => r.id === a.id);
      if (row?.status === "removing") {
        remove.push({ kind: kindOf(row), id: row.id });
        continue;
      }
      if (row) {
        const settled = await settleAccount(tx, orgId, machine, a, false, now);
        if (settled.changed) changed = true;
        released.push(...settled.released);
        remove.push(...(settled.cleared ?? []));
        continue;
      }
      const [elsewhere] = await tx
        .select()
        .from(machineAccounts)
        .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, a.id)));
      if (!elsewhere) {
        // Signed in on the computer itself (the desktop app): its pairer's.
        const owner = machine.pairedByUserId;
        const provider =
          isPlanId(a.provider) ||
          (a.kind === "cursor" && a.provider === CURSOR_KEY_PROVIDER) ||
          (a.kind === "opencode" && a.provider === OPENCODE_KEY_PROVIDER)
            ? a.provider
            : null;
        const candidate = { orgId, machineId, id: a.id, kind: a.kind, createdBy: owner, provider };
        const same = await sameAccount(tx, candidate, a);
        if (same && (await duplicateOf(tx, candidate, a, a.shared === true))) {
          remove.push({ kind: a.kind, id: a.id });
          continue;
        }
        const inserted = await tx
          .insert(machineAccounts)
          .values({
            ...candidate,
            label: same?.label ?? defaultAccountLabel(a.kind, await takenLabels(tx, orgId, owner, a.id), provider),
            email: a.email ?? null,
            plan: a.plan ?? null,
            keyHint: a.keyHint ?? null,
            ...reportedState(a),
            usage: a.usage ?? null,
            shared: a.shared === true,
          })
          .onConflictDoNothing()
          .returning({ id: machineAccounts.id });
        changed ||= inserted.length > 0;
        continue;
      }
      // Taken: by a machine that was disconnected (this computer before it was paired again), it comes here.
      const [moved] = await tx
        .update(machineAccounts)
        .set(
          elsewhere.status === "removing"
            ? { machineId, updatedAt: now }
            : {
                machineId,
                email: a.email ?? elsewhere.email,
                plan: a.plan ?? elsewhere.plan,
                keyHint: a.keyHint ?? elsewhere.keyHint,
                ...reportedState(a, elsewhere),
                shared: a.shared === true,
                ...(a.usage ? { usage: a.usage } : {}),
                updatedAt: now,
              },
        )
        .where(
          and(
            eq(machineAccounts.orgId, orgId),
            eq(machineAccounts.id, a.id),
            eq(machineAccounts.kind, a.kind),
            inArray(
              machineAccounts.machineId,
              tx
                .select({ id: machines.id })
                .from(machines)
                .where(and(eq(machines.orgId, orgId), isNotNull(machines.deletedAt))),
            ),
          ),
        )
        .returning({ status: machineAccounts.status });
      if (moved?.status === "removing") remove.push({ kind: a.kind, id: a.id });
      else if (moved) changed = true;
    }
    // What a report can't say by itself: logins left dead beside one that works (ADR 0059, addendum 2026-11-27),
    // and one account's several logins for all agents, one entry again once their emails are known.
    const swept = await sweepDeadLogins(tx, orgId, machineId, now);
    remove.push(...swept.filter((d) => !remove.some((r) => r.id === d.id)));
    changed ||= swept.length > 0;
    const same = await foldAllSameLogins(tx, orgId, machineId, now);
    remove.push(...same.folded.filter((d) => !remove.some((r) => r.id === d.id)));
    released.push(...same.moved);
    changed ||= same.folded.length > 0;
    return { changed, released, remove };
  });
  if (!out) return [];
  forgetAgents(orgId, out.released);
  await wakeAgentsBrainWaits(deps, orgId, out.released);
  // A reading at its plan's limit opens its alert, one with room ends it (ADR doug-0003, addendum 2026-11-27).
  const read = [...reported.values()].filter((a) => a.usage).map((a) => a.id);
  if (read.length) await reviewAiLimitReadings(deps, orgId, read).catch(() => {});
  if (out.changed) await publishAccountsChanged(deps.pubsub, orgId, machineId);
  return out.remove;
}

/**
 * The computer's own sign-ins' usage (protocol 19, `accounts.changed`), over the last known of each brain;
 * the pages hear it when they would show something else.
 */
export async function storeOwnUsage(deps: MachineAccountDeps, orgId: string, machineId: string, own: OwnPlanUsage) {
  if (!ACCOUNT_KINDS.some((k) => own[k])) return;
  const where = and(eq(machines.orgId, orgId), eq(machines.id, machineId));
  const [row] = await deps.db.select({ executors: machines.executors }).from(machines).where(where);
  if (!row) return;
  const prev = row.executors?.ownUsage ?? {};
  // Only readings newer than the one kept (`readingNewer`): the same one said again changes nothing.
  const fresh: OwnPlanUsage = {};
  for (const k of ACCOUNT_KINDS) {
    const u = own[k];
    if (u && readingNewer(prev[k], u)) fresh[k] = u;
  }
  if (!ACCOUNT_KINDS.some((k) => fresh[k])) return;
  const next = { ...prev, ...fresh };
  // Only this key: what `hello` wrote meanwhile (the CLIs, the browser) stays.
  await deps.db
    .update(machines)
    .set({ executors: sql`${machines.executors} || ${JSON.stringify({ ownUsage: next })}::jsonb` })
    .where(where);
  const moved = ACCOUNT_KINDS.filter((k) => usageMoved(prev[k], next[k]));
  for (const k of moved) {
    const usage = fresh[k];
    if (usage) await wakeOnRoom(deps.db, orgId, machineId, k, undefined, usage).catch(() => []);
  }
  if (moved.length) await publishAccountsChanged(deps.pubsub, orgId, machineId);
}

/**
 * A reading that still reads as at its limit (`planState`) though the engine no longer holds it there
 * (`storedPlanLimit`: a refusal with no window full, or a full window with no reset, after `UNKNOWN_LIMIT_MS`, or
 * past a reset): the same reading without what is no longer known, so the apps stop calling the account out and a
 * turn asks the plan itself. A probe that can't answer (Gemini's `agy usage` failing) would otherwise keep the last
 * reading "No limite" for good. Null when nothing in it is out of date.
 */
export function withoutStaleLimit(usage: PlanUsage, now = Date.now()): PlanUsage | null {
  if (planState(usage, now).state !== "limited" || storedPlanLimit(usage, now)) return null;
  const { limited: _refused, ...rest } = usage;
  return { ...rest, windows: usage.windows.filter((w) => !(planOwn(w) && w.usedPercent >= 100 && !w.resetsAt)) };
}

/** The computer's own sign-ins whose usage its runner can look up (`refreshAiAccounts`). */
const OWN_USAGE_KINDS: readonly AccountKind[] = ["claude_code", "codex", "antigravity"];

/**
 * `POST …/ai-accounts/refresh` (an accounts screen opened): the caller's accounts, and the own sign-ins of
 * the computers they connected, look their usage up again on each online computer that can. The runner
 * decides how often each really is (`list.fresh`); what it finds comes back as `accounts.changed`.
 */
export async function refreshAiAccounts(deps: MachineAccountHubDeps, userId: string, orgId: string) {
  await requirePermission(deps.db, userId, orgId, "read");
  const mine = await deps.db
    .select({ id: machineAccounts.id, machineId: machineAccounts.machineId })
    .from(machineAccounts)
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        eq(machineAccounts.createdBy, userId),
        inArray(machineAccounts.status, LISTED_ACCOUNT_STATUSES),
      ),
    );
  const paired = await deps.db
    .select({ id: machines.id })
    .from(machines)
    .where(and(eq(machines.orgId, orgId), eq(machines.pairedByUserId, userId), isNull(machines.deletedAt)));
  const fresh = new Map<string, string[]>();
  for (const a of mine) fresh.set(a.machineId, [...(fresh.get(a.machineId) ?? []), a.id]);
  // The CLIs that can read their plan's usage: Claude's, Codex's and Gemini's (`agy usage`). Cursor's, OpenCode's,
  // Grok Build's, Devin's and Kiro's report none: only their turns say what they used.
  const own = OWN_USAGE_KINDS.map((k) => OWN_USAGE_ID[k]);
  for (const m of paired) fresh.set(m.id, [...(fresh.get(m.id) ?? []), ...own]);
  await Promise.all(
    [...fresh].map(async ([machineId, ids]) => {
      const status = await deps.hub.status(machineId);
      if (!status?.online || status.protocol < PLAN_USAGE_PROTOCOL) return;
      await deps.hub.call(machineId, { op: "account", action: "list", fresh: ids }).catch(() => undefined);
    }),
  );
}

/**
 * The sweep (every minute) that notices a plan freed before its stored reset (Claude's "reset for free", extra usage
 * bought, a new week): every account whose last reading is at its limit, or at the long-work pause line (`PLAN_PAUSE`)
 * with work waiting on it, is read again on its computer, and so, once, is one whose window reset since its reading
 * (`resetSinceRead`), so the meter doesn't keep a day-old reading. A CLI login or a key gets the free probe every
 * `PLAN_RECHECK_MS`; a Claude setup token, which can't read its usage without a model call, a one-shot check on the
 * cheapest model every `TOKEN_RECHECK_MS` (`list.recheck`, protocol 62), refused while still full. A computer's own
 * sign-ins (`executors.ownUsage`, asked as `OWN_USAGE_ID`s) get the free probe too. A reading with room goes on from
 * there (`wakeOnRoom`). The ids asked about are returned.
 */
export async function recheckStuckPlans(deps: Pick<MachineAccountHubDeps, "db" | "hub">, now = Date.now()) {
  const { db, hub } = deps;
  const rows = await db
    .select({
      id: machineAccounts.id,
      orgId: machineAccounts.orgId,
      machineId: machineAccounts.machineId,
      kind: machineAccounts.kind,
      authMethod: machineAccounts.authMethod,
      usage: machineAccounts.usage,
    })
    .from(machineAccounts)
    .where(
      and(
        eq(machineAccounts.status, "active"),
        isNotNull(machineAccounts.usage),
        sql`(${machineAccounts.usage}->>'limited' = 'true' or exists (
          select 1 from jsonb_array_elements(coalesce(${machineAccounts.usage}->'windows', '[]'::jsonb)) w
          where (w->>'usedPercent')::numeric >= ${PLAN_PAUSE}
            or (w->>'resetsAt' <= ${new Date(now).toISOString()}
              and w->>'resetsAt' > greatest(${machineAccounts.usage}->>'at', ${machineAccounts.usage}->>'checkedAt'))))`,
      ),
    );
  const owned = (
    await db
      .select({ id: machines.id, orgId: machines.orgId, executors: machines.executors })
      .from(machines)
      .where(and(isNull(machines.deletedAt), sql`${machines.executors}->'ownUsage' is not null`))
  ).flatMap((m) =>
    ACCOUNT_KINDS.flatMap((kind) => {
      const usage = m.executors?.ownUsage?.[kind];
      return usage ? [{ machineId: m.id, orgId: m.orgId, kind, usage }] : [];
    }),
  );
  if (rows.length === 0 && owned.length === 0) return [];
  // A limit the engine no longer believes (`withoutStaleLimit`) stops showing and stops holding runs: the reading
  // loses it, kept only if nothing newer came meanwhile, and what waited on it goes on.
  for (const r of rows) {
    const fresh = r.usage ? withoutStaleLimit(r.usage, now) : null;
    if (!fresh || !r.usage) continue;
    const [kept] = await db
      .update(machineAccounts)
      .set({ usage: fresh })
      .where(and(eq(machineAccounts.id, r.id), sql`${machineAccounts.usage}->>'at' = ${r.usage.at}`))
      .returning({ id: machineAccounts.id });
    if (!kept) continue;
    r.usage = fresh;
    await clearAiLimit({ db }, r.orgId, r.id, now).catch(() => {});
    await wakeOnRoom(db, r.orgId, r.machineId, kindOf(r), r.id, fresh, now).catch(() => []);
  }
  for (const o of owned) {
    const fresh = withoutStaleLimit(o.usage, now);
    if (!fresh) continue;
    await db
      .update(machines)
      .set({
        executors: sql`jsonb_set(${machines.executors}, array['ownUsage', ${o.kind}::text], ${JSON.stringify(fresh)}::jsonb)`,
      })
      .where(
        and(
          eq(machines.id, o.machineId),
          sql`${machines.executors}->'ownUsage'->${o.kind}::text->>'at' = ${o.usage.at}`,
        ),
      );
    o.usage = fresh;
    await wakeOnRoom(db, o.orgId, o.machineId, o.kind, undefined, fresh, now).catch(() => []);
  }
  const { agentRuns } = schema;
  const waitKey = sql<string>`${agentRuns.transcript}->'waitingForBrain'->>'waitKey'`;
  const waiting = new Set(
    (
      await db
        .selectDistinct({ key: waitKey })
        .from(agentRuns)
        .where(
          and(
            eq(agentRuns.status, "waiting_input"),
            inArray(agentRuns.orgId, [...new Set([...rows, ...owned].map((r) => r.orgId))]),
            sql`${agentRuns.transcript}->'waitingForBrain'->>'code' in ('plan_limit', 'usage_pause')`,
          ),
        )
    ).map((r) => r.key),
  );
  const byMachine = new Map<string, { fresh: string[]; tokens: string[]; own: AccountKind[] }>();
  const consider = (
    machineId: string,
    kind: AccountKind,
    accountId: string | undefined,
    usage: NonNullable<(typeof rows)[number]["usage"]>,
    token: boolean,
  ) => {
    const { state, used } = planState(usage, now);
    const key = usageWaitKey({ code: "plan_limit", machineId, kind, accountId });
    if (state !== "limited" && !(used >= PLAN_PAUSE && waiting.has(key)) && !resetSinceRead(usage, now)) return;
    const last = Date.parse(planCheckedAt(usage) ?? "") || 0;
    if (now - last < (token ? TOKEN_RECHECK_MS : PLAN_RECHECK_MS)) return;
    const m = byMachine.get(machineId) ?? { fresh: [], tokens: [], own: [] };
    m.fresh.push(accountId ?? OWN_USAGE_ID[kind]);
    if (token && accountId) m.tokens.push(accountId);
    if (!accountId) m.own.push(kind);
    byMachine.set(machineId, m);
  };
  for (const r of rows) if (r.usage) consider(r.machineId, kindOf(r), r.id, r.usage, r.authMethod === "setup_token");
  for (const o of owned) consider(o.machineId, o.kind, undefined, o.usage, false);
  const asked: string[] = [];
  await Promise.all(
    [...byMachine].map(async ([machineId, { fresh, tokens, own }]) => {
      const status = await hub.status(machineId).catch(() => null);
      if (!status?.online || status.protocol < PLAN_USAGE_PROTOCOL) return;
      // An older runner can't check a token: only what it can read is asked, and only that counts as checked.
      const recheck = status.protocol >= PLAN_RECHECK_PROTOCOL ? tokens : [];
      const ids = fresh.filter((id) => !tokens.includes(id) || recheck.includes(id));
      if (ids.length === 0) return;
      await hub
        .call(machineId, { op: "account", action: "list", fresh: ids, ...(recheck.length ? { recheck } : {}) })
        .catch(() => undefined);
      const at = new Date(now).toISOString();
      const accountIds = ids.filter((id) => !own.some((k) => OWN_USAGE_ID[k] === id));
      if (accountIds.length > 0)
        await db
          .update(machineAccounts)
          .set({ usage: sql`jsonb_set(${machineAccounts.usage}, '{checkedAt}', to_jsonb(${at}::text))` })
          .where(and(eq(machineAccounts.machineId, machineId), inArray(machineAccounts.id, accountIds)));
      for (const kind of own)
        await db
          .update(machines)
          .set({
            executors: sql`jsonb_set(${machines.executors}, array['ownUsage', ${kind}::text, 'checkedAt'], to_jsonb(${at}::text))`,
          })
          .where(eq(machines.id, machineId));
      asked.push(...ids);
    }),
  );
  return asked;
}

/** The runner protocol from which a sign-in of that kind can be made for all agents where each is its own OS user. */
const sharedSignInProtocol = (kind: string) =>
  kind === "codex"
    ? SHARED_CODEX_PROTOCOL
    : kind === "antigravity"
      ? SHARED_GEMINI_PROTOCOL
      : kind === "grok"
        ? SHARED_GROK_PROTOCOL
        : SHARED_ACCOUNTS_PROTOCOL;

/**
 * Whether a new sign-in of that kind on the computer thinks for all of its owner's agents there (protocol 29):
 * every one where the agents are the runner's own user; where each is its own OS user (system mode), as
 * `SHARED_SIGN_INS` says (ChatGPT's from protocol 38, Gemini's from 58, Grok Build's from 67, never Cursor's nor
 * OpenCode's).
 */
export function sharesSignIns(
  machine: Pick<MachineRow, "protocol" | "executors">,
  which: "claude_code" | "codex" | "cursor" | "opencode" | "grok" | "antigravity" | "devin" | "kiro" | "key",
): boolean {
  if (machine.protocol < SHARED_ACCOUNTS_PROTOCOL) return false;
  if (machine.executors?.mode !== "system") return true;
  // Devin (ADR doug-0170) and Kiro (ADR doug-0174) have no root-kept sign-in to lend: one login per agent, like Cursor's
  // and OpenCode's.
  if (which === "cursor" || which === "opencode" || which === "devin" || which === "kiro") return false;
  return machine.protocol >= sharedSignInProtocol(which) && SHARED_SIGN_INS[which];
}

/**
 * The runner no longer says the account thinks for all agents (signed in again for one, or an older runner): a
 * login for one agent never thinks for two, so when more than one does, they all let it go and their owner picks
 * again. The agents released.
 */
async function unshare(db: Executor, orgId: string, row: MachineAccountRow, shared: boolean, now: Date) {
  if (!row.shared || shared) return [];
  const [using] = await db
    .select({ n: count() })
    .from(agents)
    .where(and(eq(agents.orgId, orgId), eq(agents.brainAccountId, row.id), isNull(agents.archivedAt)));
  return (using?.n ?? 0) > 1 ? releaseAgents(db, orgId, [row.id], now) : [];
}

/** A turn ran and answered with it (best effort, after the turn). */
export async function touchMachineAccount(db: Executor, orgId: string, accountId: string) {
  const now = new Date();
  await db
    .update(machineAccounts)
    .set({ lastUsedAt: now, lastSuccessAt: now })
    .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, accountId)));
}

/** Whether a turn ever answered with the account (`touchMachineAccount`). */
export async function accountEverWorked(db: Executor, orgId: string, accountId: string) {
  const [row] = await db
    .select({ at: machineAccounts.lastSuccessAt })
    .from(machineAccounts)
    .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, accountId)));
  return Boolean(row?.at);
}

/**
 * Why a computer turn's failure was the provider's (or its sign-in's): the cause the runner said, else what its
 * code means (an older runner). Null: not the provider's (canceled, offline, a refused request…).
 */
export function accountFailureCause(code: string, cause?: ProviderFailureCause): ProviderFailureCause | null {
  if (cause) return cause;
  if (code === "not_logged_in") return "auth_rejected";
  if (code === "plan_limit") return "quota";
  if (code === "claude_failed") return "unknown";
  return null;
}

/** A Claude Code turn on the account failed for `cause`: kept on its row, and told the operator (`account.failure`). */
export async function noteAccountFailure(
  db: Executor,
  failure: { orgId: string; accountId: string; code: string; cause: ProviderFailureCause; httpStatus?: number },
) {
  const [row] = await db
    .update(machineAccounts)
    .set({ lastFailureCause: failure.cause, lastFailureAt: new Date() })
    .where(and(eq(machineAccounts.orgId, failure.orgId), eq(machineAccounts.id, failure.accountId)))
    .returning({
      machineId: machineAccounts.machineId,
      kind: machineAccounts.kind,
      authMethod: machineAccounts.authMethod,
    });
  if (row) await recordAccountFailure(db, { ...failure, ...row });
}

/** One row of the organization's accounts, on that machine, whatever its status. */
export async function getMachineAccount(db: Executor, orgId: string, machineId: string, accountId: string) {
  if (!isAccountId(accountId)) return null;
  const [row] = await db
    .select()
    .from(machineAccounts)
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        eq(machineAccounts.machineId, machineId),
        eq(machineAccounts.id, accountId),
      ),
    );
  return row ?? null;
}

/** An account on that machine (not a sign-in in progress, not one being removed). */
export async function getListedAccount(db: Executor, orgId: string, machineId: string, accountId: string) {
  const row = await getMachineAccount(db, orgId, machineId, accountId);
  return row && LISTED_ACCOUNT_STATUSES.includes(row.status) ? row : null;
}

// ── Who may ─────────────────────────────────────────────────────────────────

/**
 * Who adds accounts to a computer: the person who connected it (other
 * people's sign-ins on someone's own computer would need their consent, and
 * outlive it), or any member on the workspace's own (the Cloud's, nobody's;
 * a server's own, recorded as its owner's but nobody's own computer).
 */
export const mayAddAccounts = (machine: Pick<MachineRow, "pairedByUserId" | "kind">, userId: string) =>
  machine.pairedByUserId === null || machine.kind === "host" || machine.pairedByUserId === userId;

/** A member and the machine of the organization. */
async function memberMachine(db: Database, userId: string, orgId: string, machineId: string) {
  const membership = await requirePermission(db, userId, orgId, "read");
  const machine = await getMachine(db, orgId, machineId);
  if (!machine) throw new NotFoundError("Computer not found", "machine.not_found");
  return { membership, machine };
}

/** The workspace's own computer updates by itself (`machine.updates_itself`): nobody is told to update it. */
const runnerOld = (machine: Pick<MachineRow, "name" | "kind" | "executors">) =>
  new ConflictError(
    `The runner on ${machine.name} is too old for accounts. ${runnerUpdateWay(machine)}`,
    machine.kind === "managed" ? "machine.updates_itself" : "account.runner_old",
    { name: machine.name },
  );

/** On a runner that knows accounts (`protocol`: and what is asked of it), and online now: the protocol it speaks. */
async function requireLive(deps: MachineAccountHubDeps, machine: MachineRow, protocol = ACCOUNTS_PROTOCOL) {
  if (machine.protocol < protocol) throw runnerOld(machine);
  const status = await deps.hub.status(machine.id);
  if (!status?.online) throw new MachineOfflineError(machine.name, machine.kind);
  if (status.protocol < protocol) throw runnerOld(machine);
  return status.protocol;
}

const loginIdOf = (loginId: string) => {
  if (!isAccountId(loginId)) throw new NotFoundError("Sign-in not found", "account.login_not_found");
  return loginId;
};

/** The sign-in `loginId` on the machine, when `userId` started it: nobody else sends its code, follows or stops it. */
async function ownSignIn(db: Database, userId: string, orgId: string, machineId: string, loginId: string) {
  const row = await getMachineAccount(db, orgId, machineId, loginIdOf(loginId));
  if (!row || row.status === "removing") throw new NotFoundError("Sign-in not found", "account.login_not_found");
  if (row.createdBy !== userId) {
    throw new ForbiddenError("Only the person who started this sign-in can go on with it", "account.not_owner");
  }
  return row;
}

// ── The page ────────────────────────────────────────────────────────────────

/**
 * `GET …/machines/{id}/accounts`: the person who connected it, an admin, or
 * anyone on a computer nobody connected. Emails only of the caller's own.
 * `canManage`: the caller adds accounts there, on a runner that knows them.
 */
export async function getMachineAccounts(
  deps: Pick<MachineAccountDeps, "db">,
  userId: string,
  orgId: string,
  machineId: string,
) {
  const { membership, machine } = await memberMachine(deps.db, userId, orgId, machineId);
  const adds = mayAddAccounts(machine, userId);
  if (!adds && !can(membership, "configure")) {
    throw new ForbiddenError(
      "Only an admin or the person who connected this computer can see its accounts",
      "machine.forbidden",
    );
  }
  const supported = machine.protocol >= ACCOUNTS_PROTOCOL;
  return {
    accounts: await listMachineAccounts(deps, orgId, machine.id, userId),
    canManage: adds && supported,
    supported,
  };
}

// ── Signing in (ADR 0041 §2, ADR 0059 §1) ───────────────────────────────────

/** Where a person makes a Cursor API key (Cursor's dashboard, API Keys; cursor.com/docs/cli/reference/authentication). */
export const CURSOR_KEYS_URL = "https://cursor.com/dashboard?tab=integrations";

/** Where a person makes an OpenCode key (its console, API Keys; opencode.ai/docs/zen). */
export const OPENCODE_KEYS_URL = "https://opencode.ai/console";

export interface AccountLoginView {
  loginId: string;
  kind: AccountKind;
  /** The provider's page (Claude's sign-in, Codex's device page, or where a plan's key is made). */
  url: string;
  /** A key account's coding plan, `cursor` for a Cursor API key, or `zen` for an OpenCode key. */
  provider?: PlanId | typeof CURSOR_KEY_PROVIDER | typeof OPENCODE_KEY_PROVIDER;
  /** Claude Code: the key the browser seals the pasted code to (raw P-256, base64). */
  publicKey?: string;
  /** Codex: the one-time code to type on its page. */
  userCode?: string;
  expiresAt: string;
}

const PUBLIC_KEY = /^[A-Za-z0-9+/=_-]{20,200}$/;
const USER_CODE = /^[A-Za-z0-9-]{4,20}$/;

/** A sign-in started from the app that didn't finish: its row goes (the runner removes its folder). */
async function dropSignIn(db: Executor, orgId: string, loginId: string) {
  await db
    .delete(machineAccounts)
    .where(
      and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, loginId), eq(machineAccounts.status, "signing_in")),
    );
}

/**
 * Starts the CLI's sign-in on the computer, in a new account folder named
 * `loginId`, as the caller's account from this moment on.
 */
export async function beginAccountLogin(
  deps: MachineAccountHubDeps,
  userId: string,
  orgId: string,
  machineId: string,
  kind: unknown,
  /** Sign in again to this account (signed out): same id, same folder, the agents that use it keep it. Its owner's. */
  accountId?: string,
  /** Claude Code: which account to sign in to, as the CLI's login hint. */
  email?: string,
  /** A coding plan's key account on Claude Code (protocol 20): the key comes next, sealed like a code. */
  provider?: string,
): Promise<AccountLoginView> {
  if (!isAccountKind(kind)) {
    throw new ValidationError(
      "Choose claude_code, codex, cursor, opencode, grok, antigravity, devin or kiro",
      "account.invalid_kind",
    );
  }
  if (email !== undefined && (kind !== "claude_code" || provider !== undefined || !isLoginEmail(email))) {
    throw new ValidationError("Use a plain email address, like ana@example.com", "account.invalid_email");
  }
  // A CLI's own API key: Cursor's (chosen), OpenCode's (its only sign-in).
  const cliKey =
    (kind === "cursor" && provider === CURSOR_KEY_PROVIDER) ||
    (kind === "opencode" && provider === OPENCODE_KEY_PROVIDER);
  // Not a key: Gemini Enterprise's sign-in (ADR 0143), kept as the account's provider.
  const enterprise = kind === "antigravity" && provider === GEMINI_ENTERPRISE_PROVIDER;
  if (provider !== undefined && !cliKey && !enterprise && (kind !== "claude_code" || !isPlanId(provider))) {
    throw new ValidationError("Choose one of the coding plans", "account.invalid_plan");
  }
  if (kind === "opencode" && !cliKey) {
    throw new ValidationError("OpenCode signs in with its API key", "account.invalid_plan");
  }
  const plan = planOf(provider);
  const { machine } = await memberMachine(deps.db, userId, orgId, machineId);
  // A CLI its runner won't run on this system (Grok Build or Cursor on Windows) would sign in and fail every turn.
  if (!brainRunsOn(kind, machine.os)) {
    throw new ConflictError(`${BRAIN_NAMES[kind]} doesn't run on ${machine.name}'s system yet.`, "account.system", {
      program: BRAIN_NAMES[kind],
      computer: machine.name,
    });
  }
  let existing: MachineAccountRow | null = null;
  if (accountId !== undefined) {
    existing = await getListedAccount(deps.db, orgId, machine.id, accountId);
    if (!existing || existing.kind !== kind || (existing.provider ?? undefined) !== provider) {
      throw new ValidationError("That account isn't on this computer", "account.invalid");
    }
    if (existing.createdBy !== userId) {
      throw new ForbiddenError("Only the account's owner can sign in to it again", "account.not_owner");
    }
  } else if (!mayAddAccounts(machine, userId)) {
    throw new ForbiddenError("Only the person who connected this computer can add accounts to it", "account.not_owner");
  }
  const protocol = await requireLive(
    deps,
    machine,
    kind === "cursor"
      ? CURSOR_PROTOCOL
      : kind === "antigravity"
        ? // Off Linux, Gemini sign-ins from `GEMINI_ANY_OS_PROTOCOL` on (ADR 0143, addendum 2026-11-27).
          machine.os !== "linux"
          ? GEMINI_ANY_OS_PROTOCOL
          : ANTIGRAVITY_PROTOCOL
        : kind === "grok"
          ? GROK_PROTOCOL
          : kind === "devin"
            ? DEVIN_PROTOCOL
            : kind === "kiro"
              ? KIRO_PROTOCOL
              : kind === "opencode"
                ? OPENCODE_PROTOCOL
                : plan
                  ? PLAN_KEYS_PROTOCOL
                  : ACCOUNTS_PROTOCOL,
  );
  // Starting a sign-in is refused on a paused computer (runner `handleAccount`): fail early with the computer's name.
  await assertNotPaused(deps.db, machine);
  // Once for every agent of its owner there, where the runner can (protocol 29; ChatGPT's 38, Gemini's 58).
  const shared = protocol >= sharedSignInProtocol(kind) && sharedSignIn(kind, provider);
  const again = accountId !== undefined;
  // A Claude subscription sign-in for all agents (ADR 0150): a new one takes the policy's method once, kept on its
  // row; signing in again keeps the row's, whatever the policy says now (none known: the runner does as before).
  let method: ClaudeLoginMethod | undefined;
  if (kind === "claude_code" && provider === undefined && (again || shared)) {
    const said = protocol >= CLAUDE_AUTH_PROTOCOL ? machine.executors?.claudeLoginMethods : undefined;
    // Only a system-mode runner offers setup-token alone (a single-user one refuses it), so believing it grants
    // nothing; the hub keeps a single-user machine's mode when its runner later moves to system mode.
    const system =
      machine.executors?.mode === "system" || (said?.includes("setup_token") === true && !said.includes("cli_login"));
    const kept = existing?.authMethod;
    // A one-agent login becoming one for all agents in system mode starts over the runner's way: its row's
    // cli_login was only read off its folder.
    const widens = system && shared && existing?.shared === false;
    method = again
      ? isClaudeLoginMethod(kept) && !widens
        ? kept
        : undefined
      : claudeAuthMethodFor(await claudeAuthPolicy(deps.db), orgId, system);
    if (!again && method === "cli_login" && !claudeLoginMethodsOf(said, system).includes("cli_login")) {
      throw new ConflictError(
        "This computer can't connect Claude this way yet. Update the DougBot program on it, or use an API key.",
        "account.method_unsupported",
        { name: machine.name },
      );
    }
  }
  // How it signs in, where nothing else can happen: a key, or a CLI's own sign-in.
  const authMethod: AuthMethod = plan || cliKey ? "api_key" : (method ?? "cli_login");
  const loginId = again ? accountId : crypto.randomUUID();
  const expiresAt = new Date(Date.now() + ACCOUNT_LOGIN_TTL_MS).toISOString();
  if (again) {
    // Signing in again: not a dead login for a while (`sweepDeadLogins`), though it is still signed out.
    await deps.db
      .update(machineAccounts)
      .set({ updatedAt: new Date() })
      .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, loginId)));
  } else {
    await deps.db.insert(machineAccounts).values({
      id: loginId,
      orgId,
      machineId: machine.id,
      kind,
      label: defaultAccountLabel(kind, [], provider),
      status: "signing_in",
      createdBy: userId,
      provider: plan || cliKey || enterprise ? provider : null,
      authMethod,
    });
  }
  const fail = async () => {
    await deps.hub.call(machine.id, { op: "account", action: "cancel", loginId }).catch(() => undefined);
    if (!again) await dropSignIn(deps.db, orgId, loginId);
  };
  let reply: MachineReplies["account"];
  try {
    reply = await deps.hub.call(machine.id, {
      op: "account",
      action: "begin",
      kind,
      loginId,
      ...(again ? { again: true } : {}),
      ...(email ? { email } : {}),
      ...(plan || cliKey || enterprise ? { provider } : {}),
      ...(shared ? { shared: true } : {}),
      ...(method && protocol >= CLAUDE_AUTH_PROTOCOL ? { method } : {}),
    });
  } catch (error) {
    await fail();
    throw error;
  }
  const publicKey =
    typeof reply.publicKey === "string" && PUBLIC_KEY.test(reply.publicKey) ? reply.publicKey : undefined;
  if (plan && isPlanId(provider)) {
    // A plan's key: nothing signs in on the computer; the person makes the key on the plan's own page.
    if (!publicKey) {
      await fail();
      throw new ConflictError("The computer couldn't start the sign-in", "account.begin_failed", {
        name: machine.name,
      });
    }
    return { loginId, kind, url: plan.site, provider, publicKey, expiresAt };
  }
  if (cliKey) {
    // A Cursor or OpenCode API key: made on its own site, sealed to the computer like a plan's key.
    if (!publicKey) {
      await fail();
      throw new ConflictError("The computer couldn't start the sign-in", "account.begin_failed", {
        name: machine.name,
      });
    }
    return kind === "opencode"
      ? { loginId, kind, url: OPENCODE_KEYS_URL, provider: OPENCODE_KEY_PROVIDER, publicKey, expiresAt }
      : { loginId, kind, url: CURSOR_KEYS_URL, provider: CURSOR_KEY_PROVIDER, publicKey, expiresAt };
  }
  // Only a provider page the person can open: never another scheme.
  let url: URL | null = null;
  try {
    url = reply.url ? new URL(reply.url) : null;
  } catch {
    url = null;
  }
  if (url?.protocol !== "https:") {
    await fail();
    throw new ConflictError("The computer couldn't start the sign-in", "account.begin_failed", { name: machine.name });
  }
  const userCode = typeof reply.userCode === "string" && USER_CODE.test(reply.userCode) ? reply.userCode : undefined;
  return {
    loginId,
    kind,
    url: reply.url as string,
    ...(publicKey ? { publicKey } : {}),
    ...(userCode ? { userCode } : {}),
    expiresAt,
  };
}

/** The Claude code the person pasted, sealed in their browser to the computer's key; relayed, never kept. */
export async function sendAccountLoginCode(
  deps: MachineAccountHubDeps,
  userId: string,
  orgId: string,
  machineId: string,
  loginId: string,
  rawBox: unknown,
) {
  const box = parseSecretBox(rawBox);
  if (!box) throw new ValidationError("The sealed code is malformed", "account.invalid_code");
  const { machine } = await memberMachine(deps.db, userId, orgId, machineId);
  const row = await ownSignIn(deps.db, userId, orgId, machine.id, loginId);
  await requireLive(deps, machine);
  await deps.hub.call(machine.id, {
    op: "account",
    action: "code",
    loginId: row.id,
    aad: accountCodeAad(row.id, orgId),
    box,
  });
}

export interface AccountLoginStatus {
  state: AccountLoginState;
  account?: MachineAccountView;
  /** `failed`: why, for people. */
  error?: string;
  /** `failed` or `expired` on the computer: why, as a code (an older runner sends none). */
  code?: AccountLoginFailure;
  /** With `code`: what the CLI itself said, credentials masked. */
  message?: string;
  /**
   * `failed`: the account that signed in is one the person already has on this computer (a new sign-in is removed
   * there): its name, and the account itself, theirs to think with instead.
   */
  duplicate?: { label: string; account: MachineAccountView };
  /** `failed`: signing in again came back as another account, this email; the account stays signed out. */
  signedInAs?: string;
}

const LOGIN_STATES: readonly AccountLoginState[] = ["waiting", "done", "failed", "expired"];

/** Where a sign-in is; once done, the account is stored (named by `defaultAccountLabel`) and returned. */
export async function accountLoginStatus(
  deps: MachineAccountHubDeps,
  userId: string,
  orgId: string,
  machineId: string,
  loginId: string,
): Promise<AccountLoginStatus> {
  const { machine } = await memberMachine(deps.db, userId, orgId, machineId);
  const row = await ownSignIn(deps.db, userId, orgId, machine.id, loginId);
  await requireLive(deps, machine);
  const reply = await deps.hub.call(machine.id, { op: "account", action: "status", loginId: row.id });
  const state: AccountLoginState = LOGIN_STATES.includes(reply.state as AccountLoginState)
    ? (reply.state as AccountLoginState)
    : "failed";
  const said = (v: unknown) => (typeof v === "string" ? scrubSignIns(v, "••••").text.slice(0, 300) : undefined);
  const error = said(reply.error);
  if (state === "waiting") return { state };
  if (state !== "done") {
    const code = isAccountLoginFailure(reply.code) ? reply.code : undefined;
    const message = code ? said(reply.message) : undefined;
    if (code && code !== "canceled") {
      const kind = kindOf(row);
      const fields = { orgId, userId, machineId: machine.id, accountKind: kind, code, message };
      if (state === "failed") {
        deps.log?.error("account sign-in failed on the computer", {
          ...fields,
          error: new Error(`${kind} sign-in failed: ${code}${message ? `: ${message}` : ""}`),
        });
      } else deps.log?.warn("account sign-in expired on the computer", fields);
    }
    // The runner removed the folder of a new sign-in that ended without signing in.
    await dropSignIn(deps.db, orgId, row.id);
    return {
      state,
      ...(state === "failed" && error ? { error } : {}),
      ...(code ? { code } : {}),
      ...(message ? { message } : {}),
    };
  }
  const [info] = parseAccounts(reply.account ? [reply.account] : []);
  if (!info) {
    return { state: "failed", error: "The computer didn't say which account signed in." };
  }
  if (info.id !== row.id) return { state: "failed", error: "The computer reported another account." };
  const settled = await deps.db.transaction((tx) => settleAccount(tx, orgId, machine, info, true));
  if (settled.cleared?.length) await removeOnComputer(deps, orgId, machine.id, settled.cleared);
  forgetAgents(orgId, settled.released);
  await wakeAgentsBrainWaits(deps, orgId, settled.released);
  if (settled.other) {
    if (settled.changed) await publishAccountsChanged(deps.pubsub, orgId, machine.id);
    const { email, duplicate } = settled.other;
    return {
      state: "failed",
      error: "That's another account. This one stays signed out.",
      ...(email ? { signedInAs: email } : {}),
      ...(duplicate
        ? { duplicate: { label: duplicate.label, account: await accountViewOf(deps.db, orgId, duplicate, userId) } }
        : {}),
    };
  }
  if (settled.duplicate) {
    // Its owner signed in to the account they have here again (a Gemini stuck "No limite" connected once more): the
    // one here is the one it proves signed in, so whatever held it back goes, as for "Entrar de novo".
    if (settled.duplicate.status === "active") await signedInAgain(deps, orgId, settled.duplicate, info.usage);
    await removeOnComputer(deps, orgId, machine.id, [{ kind: info.kind, id: info.id }]);
    if (settled.changed) await publishAccountsChanged(deps.pubsub, orgId, machine.id);
    return {
      state: "failed",
      error: `That account is already on this computer (${settled.duplicate.label}).`,
      duplicate: {
        label: settled.duplicate.label,
        account: await accountViewOf(deps.db, orgId, settled.duplicate, userId),
      },
    };
  }
  if (!settled.row || !LISTED_ACCOUNT_STATUSES.includes(settled.row.status)) {
    return { state: "failed", error: "The account was removed from this computer." };
  }
  // Signed in (again): what held the account back before is asked again, a model's own limits included (a new key:
  // what the plan refused the old one, a model switched off, its region).
  const held = settled.row.status === "active" && (await signedInAgain(deps, orgId, settled.row));
  if (settled.changed || held) await publishAccountsChanged(deps.pubsub, orgId, machine.id);
  return { state, account: await accountViewOf(deps.db, orgId, settled.row, userId) };
}

/**
 * An account its owner just signed in to (again): a sign-in says nothing of the plan's limit, and what held it back
 * may be days old (ADR doug-0003, addendum 2026-12-11). So it is all asked again: this process's cached limit and
 * failure hold go (a refused sign-in backs off up to an hour), the stored refusal (`limited`) and models' own limits
 * go (the new reading `fresh` too, when the runner read one), its open "limit" alert ends, the runs parked on it try
 * again (one still at its limit parks again) and its computer is asked to read its usage now. A window full with a
 * known reset stays: that is a reading, not a refusal. Whether the stored reading changed.
 */
async function signedInAgain(
  deps: MachineAccountHubDeps,
  orgId: string,
  row: MachineAccountRow,
  fresh?: PlanUsage,
  now = Date.now(),
): Promise<boolean> {
  const kind = kindOf(row);
  forgetPlanLimit(row.machineId, kind, row.id);
  forgetFreeLimits(row.machineId, row.id);
  // Gemini's other model groups have a cache entry of their own (`ownPoolModel`): a Claude model stands for them.
  if (kind === "antigravity") forgetPlanLimit(row.machineId, kind, row.id, "claude");
  clearProviderFailure(accountFailureKey(row.machineId, kind, row.id));
  const kept = row.usage;
  const next = fresh && readingNewer(kept, fresh) ? fresh : kept;
  const changed = Boolean(next && (next !== kept || next.limited || next.models));
  if (next && changed) {
    const { limited: _refused, models: _models, answered: _answered, ...rest } = next;
    const usage: PlanUsage = { ...rest, ...(kept?.answered ? { answered: kept.answered } : {}) };
    await deps.db
      .update(machineAccounts)
      .set({ usage })
      .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, row.id)));
  }
  await clearAiLimit(deps, orgId, row.id, now).catch(() => {});
  const key = usageWaitKey({ code: "plan_limit", machineId: row.machineId, kind, accountId: row.id });
  await wakePlanWaits(deps.db, orgId, key, null, now, { at: now }).catch(() => []);
  const status = await deps.hub.status(row.machineId).catch(() => null);
  if (status?.online && status.protocol >= PLAN_USAGE_PROTOCOL)
    await deps.hub.call(row.machineId, { op: "account", action: "list", fresh: [row.id] }).catch(() => undefined);
  return changed;
}

/**
 * "Verificar de novo" (`POST …/ai-accounts/{accountId}/recheck`): its owner asks whether an account read as at its
 * limit really is, without signing in again. Everything that held it back is asked again (`signedInAgain`): its next
 * turn asks the plan itself, and its computer reads its usage now (both put it back at its limit if it still is).
 */
export async function recheckAiAccount(deps: MachineAccountHubDeps, userId: string, orgId: string, accountId: string) {
  await requirePermission(deps.db, userId, orgId, "read");
  const [row] = await deps.db
    .select()
    .from(machineAccounts)
    .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.id, accountId)));
  if (!row || !LISTED_ACCOUNT_STATUSES.includes(row.status))
    throw new NotFoundError("Account not found", "account.not_found");
  if (row.createdBy !== userId)
    throw new ForbiddenError("Only the account's owner can check it again", "account.not_owner");
  if (row.status !== "active")
    throw new ConflictError("Sign in to this account again first", "account.signed_out", { label: row.label });
  if (await signedInAgain(deps, orgId, row)) await publishAccountsChanged(deps.pubsub, orgId, row.machineId);
}

/**
 * Stops a sign-in (the runner kills the CLI and removes its folder). The row
 * stays until the runner's list goes without it: a sign-in that finished just
 * before is still reported, and is still this person's.
 */
export async function cancelAccountLogin(
  deps: MachineAccountHubDeps,
  userId: string,
  orgId: string,
  machineId: string,
  loginId: string,
) {
  const { machine } = await memberMachine(deps.db, userId, orgId, machineId);
  const row = await ownSignIn(deps.db, userId, orgId, machine.id, loginId);
  await requireLive(deps, machine);
  await deps.hub.call(machine.id, { op: "account", action: "cancel", loginId: row.id });
}

// ── Naming and removing ─────────────────────────────────────────────────────

export const cleanAccountLabel = (label: unknown) =>
  typeof label === "string"
    ? label
        .replace(/[\p{Cc}]/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
    : "";

/**
 * What people call it (1 to 40 characters): its owner only, for every login of the account on that computer
 * (one per agent, `sameAccountWhere`). Works with the computer offline. Audited per login.
 */
export async function renameMachineAccount(
  deps: MachineAccountDeps,
  userId: string,
  orgId: string,
  machineId: string,
  accountId: string,
  rawLabel: unknown,
): Promise<MachineAccountView> {
  const label = cleanAccountLabel(rawLabel);
  if (!label || label.length > MACHINE_ACCOUNT_LIMITS.labelChars) {
    throw new ValidationError("Give the account a name of up to 40 characters", "account.invalid_label");
  }
  const { machine } = await memberMachine(deps.db, userId, orgId, machineId);
  const account = await getListedAccount(deps.db, orgId, machine.id, accountId);
  if (!account) throw new NotFoundError("Account not found", "account.not_found");
  if (account.createdBy !== userId) {
    throw new ForbiddenError("Only the account's owner can rename it", "account.not_owner");
  }
  const logins = await sameLogins(deps.db, account);
  const renamed = logins.filter((r) => r.label !== label);
  if (renamed.length === 0) return accountViewOf(deps.db, orgId, account, userId);
  await deps.db
    .update(machineAccounts)
    .set({ label, updatedAt: new Date() })
    .where(
      and(
        eq(machineAccounts.orgId, orgId),
        inArray(
          machineAccounts.id,
          renamed.map((r) => r.id),
        ),
      ),
    );
  for (const r of renamed) {
    await recordAudit(deps.db, {
      orgId,
      ...actingFor(userId),
      action: "account.renamed",
      target: { type: "machine_account", id: r.id },
      details: { machineId: machine.id, from: r.label, to: label },
    });
  }
  await publishAccountsChanged(deps.pubsub, orgId, machine.id);
  return accountViewOf(deps.db, orgId, { ...account, label }, userId);
}

/**
 * Removes an account (ADR 0041 §7, ADR 0059 §1): its owner, the computer's
 * pairer, or an admin when the computer or the account has no person. The
 * agents that used it are released now (`releaseAgents`); the runner
 * signs the CLI out there and deletes the folder now, or at its next hello
 * when the computer is off, and the row goes then. Audited.
 */
export async function removeMachineAccount(
  deps: MachineAccountHubDeps,
  userId: string,
  orgId: string,
  machineId: string,
  accountId: string,
) {
  const { membership, machine } = await memberMachine(deps.db, userId, orgId, machineId);
  const account = await getListedAccount(deps.db, orgId, machine.id, accountId);
  if (!account) throw new NotFoundError("Account not found", "account.not_found");
  const allowed =
    account.createdBy === userId ||
    machine.pairedByUserId === userId ||
    (can(membership, "configure") && (machine.pairedByUserId === null || account.createdBy === null));
  if (!allowed) {
    throw new ForbiddenError(
      "Only the account's owner or the person who connected this computer can remove it",
      "account.not_owner",
    );
  }
  const released = await deps.db.transaction((tx) => tombstone(tx, orgId, [account.id]));
  forgetAgents(orgId, released);
  await wakeAgentsBrainWaits(deps, orgId, [...released, ...(await agentsMovedOnto(deps.db, orgId, [account.id]))]);
  await recordAudit(deps.db, {
    orgId,
    ...actingFor(userId),
    action: "account.removed",
    target: { type: "machine_account", id: account.id },
    details: { machineId: machine.id, kind: account.kind, agents: released },
  });
  await publishAccountsChanged(deps.pubsub, orgId, machine.id);
  await removeOnComputer(deps, orgId, machine.id, [{ kind: kindOf(account), id: account.id }]);
}

// ── People who leave ────────────────────────────────────────────────────────

export interface ReleasedAccounts {
  /** The machines with new tombstones, by organization. */
  machines: { orgId: string; machineId: string }[];
  /** The agents released, by organization. */
  agents: { orgId: string; agentIds: string[] }[];
}

/**
 * A person left `orgId`, or deleted their account (`orgId` null: every
 * organization): their accounts become tombstones, never anyone else's, and
 * the agents that thought with them are released. Runs in the caller's
 * transaction; `announceReleasedAccounts` afterwards.
 */
export async function releaseMemberAccounts(
  db: Executor,
  userId: string,
  orgId: string | null,
): Promise<ReleasedAccounts> {
  const now = new Date();
  const rows = await db
    .update(machineAccounts)
    .set({ status: "removing", updatedAt: now })
    .where(
      and(
        eq(machineAccounts.createdBy, userId),
        ne(machineAccounts.status, "removing"),
        orgId ? eq(machineAccounts.orgId, orgId) : undefined,
      ),
    )
    .returning({ orgId: machineAccounts.orgId, id: machineAccounts.id, machineId: machineAccounts.machineId });
  const out: ReleasedAccounts = { machines: [], agents: [] };
  for (const org of new Set(rows.map((r) => r.orgId))) {
    const mine = rows.filter((r) => r.orgId === org);
    out.agents.push({
      orgId: org,
      agentIds: await releaseAgents(
        db,
        org,
        mine.map((r) => r.id),
        now,
      ),
    });
    for (const machineId of new Set(mine.map((r) => r.machineId))) out.machines.push({ orgId: org, machineId });
  }
  return out;
}

/**
 * A workspace is about to be deleted: every account on its computers becomes a tombstone (ADR 0059 §1), and the
 * machines are every one holding a tombstone of it, older ones included. Runs in the caller's transaction;
 * `announceReleasedAccounts` afterwards.
 */
export async function releaseOrgAccounts(db: Executor, orgId: string): Promise<ReleasedAccounts> {
  const live = await db
    .select({ id: machineAccounts.id })
    .from(machineAccounts)
    .where(and(eq(machineAccounts.orgId, orgId), ne(machineAccounts.status, "removing")));
  const agentIds = await tombstone(
    db,
    orgId,
    live.map((r) => r.id),
  );
  const held = await db
    .selectDistinct({ machineId: machineAccounts.machineId })
    .from(machineAccounts)
    .where(and(eq(machineAccounts.orgId, orgId), eq(machineAccounts.status, "removing")));
  return { machines: held.map((m) => ({ orgId, machineId: m.machineId })), agents: [{ orgId, agentIds }] };
}

/**
 * An agent is being deleted (ADR 0082): its login (the account it thinks with, which serves only it) becomes a
 * tombstone like one a person removes; the account's other logins stay with their agents, and so does a login made
 * for all of its owner's agents (`shared`), which serves no agent alone. Runs in the caller's transaction;
 * `announceReleasedAccounts` afterwards.
 */
export async function releaseAgentLogin(db: Executor, orgId: string, agentId: string): Promise<ReleasedAccounts> {
  const [login] = await db
    .select({ id: machineAccounts.id, machineId: machineAccounts.machineId, shared: machineAccounts.shared })
    .from(agents)
    .innerJoin(
      machineAccounts,
      and(eq(machineAccounts.orgId, agents.orgId), eq(machineAccounts.id, agents.brainAccountId)),
    )
    .where(and(eq(agents.orgId, orgId), eq(agents.id, agentId), ne(machineAccounts.status, "removing")));
  if (!login || login.shared) return { machines: [], agents: [] };
  // An archived agent's login may have been given to a live agent since (one agent per login counts only those
  // not archived): it stays that agent's.
  const [live] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(
      and(
        eq(agents.orgId, orgId),
        eq(agents.brainAccountId, login.id),
        ne(agents.id, agentId),
        isNull(agents.archivedAt),
      ),
    );
  if (live) return { machines: [], agents: [] };
  const agentIds = await tombstone(db, orgId, [login.id]);
  return { machines: [{ orgId, machineId: login.machineId }], agents: [{ orgId, agentIds }] };
}

/**
 * After `releaseMemberAccounts`, `releaseOrgAccounts` or `releaseAgentLogin`: pages refetch, and the replica holding
 * each machine's runner removes them.
 */
export async function announceReleasedAccounts(
  deps: { db: Database; pubsub?: PubSub },
  released: ReleasedAccounts,
  /** false: the agents or the workspace are being deleted, nothing of theirs is left to answer. */
  options: { wakeWaits?: boolean } = {},
) {
  const { pubsub } = deps;
  for (const a of released.agents) {
    forgetAgents(a.orgId, a.agentIds);
    if (options.wakeWaits !== false) await wakeAgentsBrainWaits(deps, a.orgId, a.agentIds);
  }
  for (const m of released.machines) {
    await publishAccountsChanged(pubsub, m.orgId, m.machineId);
    await pubsub
      ?.publish(MACHINE_CONTROL_TOPIC, { type: "machine.accounts", machineId: m.machineId })
      .catch(() => undefined);
  }
}
