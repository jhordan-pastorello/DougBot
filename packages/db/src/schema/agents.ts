import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { machineAccounts, machines } from "./machines";
import type { AgentMarketplaceStamp } from "./marketplace-stamp";
import { organizationMembers, organizations } from "./tenancy";
import { whatsappAccounts } from "./whatsapp";

/**
 * API keys of model providers, owned by the organization (BYOK). Never
 * returned to any client. Envelope encryption (docs/adr/0007-provider-credentials.md):
 * the secret is encrypted with a random per-credential data key (AES-256-GCM),
 * and the data key is wrapped by the key-encryption key named in `kekId`
 * (self-host: derived from AGENTES_SECRET; Cloud: a KMS key, via the
 * `KeyWrapper` adapter). Both ciphertexts are bound to (org_id, id).
 */
/** A workspace's own model endpoint as its credential keeps it (ADR 0146). Prices in nano-USD per token. */
export interface StoredEndpoint {
  style: "openai" | "anthropic";
  baseURL: string;
  models: {
    id: string;
    label?: string;
    prices?: { input: number; output: number; cacheRead: number; cacheWrite: number };
    /** The last test call: answered and called a tool, answered without calling it, or failed. */
    check?: "ok" | "no_tools" | "failed";
  }[];
}

/**
 * What an agent was before it moved onto the lab path (docs/adr/doug-0109-cheap-models-lab-path.md), to put it back:
 * its computer brain's model and account (null: it was on the API) and whether it was a CLI session.
 */
/** An agent's standing goal (docs/adr/doug-0162-agent-goal.md): the end, and one to three checks on the result. */
export interface AgentGoal {
  goal: string;
  doneWhen: string[];
}

export interface LabFrom {
  brain: string;
  brainModel: string | null;
  brainAccountId: string | null;
  cliSession: boolean;
  /** Who moved it: the agent's own switch, the workspace's default (at the agent's next run), or "apply now". */
  via: "agent" | "workspace" | "apply";
  at: string;
}

/** Per-agent default context brain (`routine_brain` / `handoff_brain`, `docs/adr/doug-0171-surgical-plan-control.md`). */
export interface StoredContextBrain {
  brain: string;
  model: string | null;
  account: string | null;
  effort: string | null;
  credentialId?: string | null;
}

/** Explicit step in a custom agent reserve chain (`docs/adr/doug-0171-surgical-plan-control.md`). */
export interface AgentBrainChainStep {
  accountId: string;
  model?: string | null;
  effort?: "auto" | "low" | "medium" | "high" | "xhigh" | "max" | null;
}

/** Per-agent deterministic account reserve rule and end-of-chain behavior (`docs/adr/doug-0171-surgical-plan-control.md`). */
export interface AgentBrainChain {
  mode: "queue" | "pinned" | "custom";
  /** When true in `queue` mode, follows the owner's current primary slot (`useOrder = 1`, `accountRole = "queue"`) before escalating to reserves. */
  followPrimary?: boolean;
  /** Explicit ordered accounts when `mode === "custom"`. */
  steps?: AgentBrainChainStep[];
  /** What happens when every plan step is unavailable: wait (`stop`, default) or fall back to an API model (`api`). */
  end?: "stop" | "api";
  apiFallback?: { model: string; credentialId?: string | null } | null;
}

export const providerCredentials = pgTable(
  "provider_credentials",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** Provider id from `PROVIDERS` in `@dougbot/providers` (text, so new providers need no migration). */
    provider: text().notNull(),
    label: text().notNull(),
    /** `v1.<iv>.<ciphertext>.<tag>` of the API key, under the data key. */
    secretCiphertext: text().notNull(),
    /** The data key, wrapped by the key-encryption key. */
    wrappedDataKey: text().notNull(),
    /** Which key-encryption key wrapped the data key, e.g. `local:v1`. Enables rotation. */
    kekId: text().notNull(),
    /**
     * Provider account scoping sent with every call, e.g. Anthropic's
     * `anthropic-workspace-id` for keys not scoped to a workspace. Not secret.
     */
    workspaceId: text(),
    /**
     * Other provider options sent with calls, e.g. OpenAI `{ organization, project }`, or a workspace endpoint's
     * address, API style and models (`custom`, ADR 0146). Not secret.
     */
    options: jsonb()
      .$type<{ organization?: string; project?: string; endpoint?: StoredEndpoint }>()
      .notNull()
      .default({}),
    /** Last 4 characters of the key, so people can tell keys apart. */
    keyHint: text().notNull(),
    createdByUserId: text().references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp({ withTimezone: true }),
    /**
     * When the provider last said this key is not a key it knows (a 401: a wrong, expired or deleted key). Such a key
     * fails every call until someone changes it, so the agents on it read as having no AI and the "Connect an AI" card
     * keeps its button. Cleared by a new key, a passing test or a call that goes through.
     */
    refusedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.orgId)],
);

/**
 * One agent in several workspaces (ADR doug-0013): the copies of it, one per workspace (`agents.twin_id`), are trained
 * as one. It spans workspaces, so it has no `org_id`, like `connector_sign_ins`. `base` is what the copies held at the
 * last sync (the profile, and each copy's skills and access), so a change made in one is told apart from what the
 * others hold; `fingerprint` says whether anything changed since.
 */
export const agentTwins = pgTable("agent_twins", {
  id: uuid().primaryKey().defaultRandom(),
  /** Who linked them: the person whose rights bring a missing connection or skill into a copy's workspace. */
  createdByUserId: text().references(() => users.id, { onDelete: "set null" }),
  base: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  fingerprint: text(),
  /** While in the future, one worker is syncing the copies. */
  syncingUntil: timestamp({ withTimezone: true }),
  syncedAt: timestamp({ withTimezone: true }),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/**
 * A named group of the workspace's agents, shared by everyone in it (ADR 0083): the sidebar's sections. Shown as a
 * setor (department, ADR 0148) with its color, icon, the person who leads it and their substitute.
 * An agent is in at most one (`agents.group_id`).
 */
export const agentGroups = pgTable(
  "agent_groups",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text().notNull(),
    /** Order among the workspace's groups. */
    position: integer().notNull().default(0),
    /** One of the roles' colors (`ROLE_COLORS`: the agents' colors but sky). */
    color: text().notNull().default("graphite"),
    /** One of the roles' icons (`ROLE_ICONS`). */
    icon: text().notNull().default("person"),
    /** Who leads the setor: its agents with no owner of their own report to them on the org chart. */
    leadUserId: text().references(() => users.id, { onDelete: "set null" }),
    /** Who covers for the lead. */
    backupUserId: text().references(() => users.id, { onDelete: "set null" }),
    /** Standing instructions shared by all agents in this group (docs/adr/doug-0086-common-agent-instructions.md). */
    instructions: text().notNull().default(""),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.orgId, t.position)],
);

/**
 * An AI agent: a member of the organization that is not a person. Agents are
 * not Better Auth users; messages have a polymorphic author instead.
 */
export const agents = pgTable(
  "agents",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text().notNull(),
    /** Lower-case handle used in @mentions, unique per organization. */
    handle: text().notNull(),
    /**
     * Handles it had before a rename, oldest first: what names one (a mention, a tool's input, an old message)
     * still reaches it (`currentHandles` in packages/engine/src/agents.ts), and no one else may take one. Checked
     * in code, not by a constraint. Emptied when it is deleted, so they are free again.
     */
    previousHandles: text().array().notNull().default(sql`'{}'::text[]`),
    /** Short job title, e.g. "Developer" or "Support". */
    role: text().notNull().default(""),
    /** Standing instructions, part of the system prompt. */
    instructions: text().notNull().default(""),
    /** Opt out of workspace-wide common instructions (`organization_settings.common_instructions`). */
    skipCommonInstructions: boolean().notNull().default(false),
    /**
     * The Doug team's template it runs with (`agents/<handle>.md`), or null. Its text is read by the server only when
     * it builds a prompt and is never stored here: `instructions` holds only the workspace's own additions
     * (docs/adr/doug-0063-protected-house-material.md).
     */
    houseTemplate: text(),
    /** Model id from the catalog in `@dougbot/providers`. */
    model: text().notNull(),
    /** Optional cap on concurrent non-main-DM tasks for this agent (default 4, ADR doug-0090). Created by `EXTRA_COLUMNS`. */
    taskLimit: integer(),
    /**
     * Provider credential this agent bills to. Null = the platform key, which
     * only exists when a module (Cloud) provides one; otherwise calls fail.
     */
    credentialId: uuid().references(() => providerCredentials.id, { onDelete: "set null" }),
    /**
     * Ordered backup API models (up to 8 `{ model, credentialId? }`) used for turn-level failover and zero-step
     * `empty_reply` recovery (docs/adr/doug-0090-agent-handoff-contract.md, docs/adr/doug-0094-turn-failover-and-recovery.md).
     * Created by `EXTRA_COLUMNS`.
     */
    backupModels: jsonb().$type<Array<{ model: string; credentialId?: string | null }> | null>(),
    /** Person accountable for this agent (receives approvals, budget alerts). */
    ownerUserId: text().references(() => users.id, { onDelete: "set null" }),
    /** Spend cap per calendar month (UTC) in nano-USD (1e-9 USD). Null = the organization's default (`organization_settings.default_agent_budget_nano_usd`). */
    monthlyBudgetNanoUsd: bigint({ mode: "number" }),
    /**
     * Who can talk to it: `everyone`, `people` (`audience_user_ids`, anyone holding one of `audience_role_ids`
     * at the time, plus the owner) or `owner`. Enforced wherever a person's message can start a run; nothing else
     * is restricted (it still reads the channel).
     */
    audienceMode: text().$type<"everyone" | "people" | "owner">().notNull().default("everyone"),
    audienceUserIds: text().array().notNull().default(sql`'{}'::text[]`),
    audienceRoleIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    /**
     * Other agents may consult it for a person outside its audience (ADR 0085 addendum): it answers the agent that
     * asked, never that person. A plan only answering its owner (ADR 0059 §5) still keeps them out.
     */
    consultable: boolean().notNull().default(true),
    /**
     * "Quem pode editar" (ADR 0085, addendum of 2026-11-17): besides its owner and who manages it, the people named
     * and whoever holds one of `editor_role_ids` at the time edit how it works (instructions, role, skills and
     * routines) and see it. Talking to it is still its audience's.
     */
    editorUserIds: text().array().notNull().default(sql`'{}'::text[]`),
    editorRoleIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    /**
     * Autonomy brakes (ADR 0131): what it may start that nobody asked for directly (costly work, how much at once,
     * PRs an hour) and which agents it may call. Validated in code (`autonomySettings`); `{}` = the defaults.
     */
    autonomyBrakes: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /**
     * Proactive specialist settings (docs/adr/doug-0089-proactive-specialists-and-events.md): proactivity level
     * (`off` | `conservative` | `active` | `autonomous`) and watched sources (boards, channels, WhatsApp numbers,
     * mailboxes, sectors). Created by `EXTRA_COLUMNS`.
     */
    proactivity: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    /**
     * "Pode fazer merge sem perguntar": the repositories (`owner/name`) it merges in with no approval card, each merge
     * audited and with a receipt. Its owner or an admin sets it; every other sensitive kind still asks.
     */
    mergeRepos: jsonb().$type<string[]>().notNull().default([]),
    /** Its look in the app (color, eyes, accessory from a fixed allow-list). Null = the default look. */
    appearance: jsonb().$type<{
      color: string;
      eyes: string;
      accessory: string;
      shape?: string;
      figure?: string;
      material?: string;
    }>(),
    /**
     * Its real photo (`/api/app/organizations/{orgId}/agents/{agentId}/photo/{hash}.{ext}`), like a person's; null: the drawn
     * look. A column of this instance's own (`EXTRA_COLUMNS`), outside the numbered migrations.
     */
    photo: text(),
    /**
     * Its photo animated, one light GIF per state (docs/adr/doug-0167-animated-agent-pictures.md): `idle`, `working`,
     * `waiting`, `sleeping`, each an address beside the photo's (`…/photo/{hash}.gif`). Made from `photo`, so a new photo
     * clears them. Null: the still photo in every state. Created by `EXTRA_COLUMNS`.
     */
    photoMoods: jsonb().$type<Partial<Record<"idle" | "working" | "waiting" | "sleeping", string>>>(),
    /**
     * The setup checklist at the top of its chat (ADR 0155 §2): the ready-made role it started from (null: from
     * scratch or made elsewhere) and the steps a person confirmed. Null = made before the checklist: none shows.
     * No migration for its extras (jsonb).
     */
    setup: jsonb().$type<{
      role: string | null;
      done: string[];
      /** ADR 0164: how it introduced itself on its card, its personal starter, its apps at their levels. */
      hello?: string;
      starter?: string;
      apps?: Record<string, "read" | "write">;
      /** ADR 0155 §2, addendum 2026-12-08: a person closed the checklist; it never shows again. */
      closed?: true;
    }>(),
    /**
     * Its computer (ADR 0025): the connected machine it works on; null = none yet (the workspace's own computer
     * takes the agents with none once it connects).
     */
    machineId: uuid(),
    /**
     * The autonomy its new missions start with (`always | low_risk_auto |
     * never`, validated in code; "Usar como padrão"). Null = `low_risk_auto`.
     */
    missionCommandApproval: text(),
    /**
     * How much it asks before acting (ADR 0173): `always` (before every change), `risky` (what is marked sensitive,
     * the default) or `never` (nothing, merge, deploy and routines included). Validated in code
     * (`APPROVALS_LEVELS`). It never widens what the agent may use.
     */
    approvalsLevel: text().$type<"always" | "risky" | "never">().notNull().default("risky"),
    /**
     * Whether `approvals_level` is the agent's own choice. False: it follows the workspace's
     * (`organization_settings.approvals_level`), copied here whenever that changes, so every reader keeps reading
     * `approvals_level` alone.
     */
    approvalsLevelOwn: boolean().notNull().default(false),
    /**
     * Why it may act without asking ("Nunca perguntar"): required to set that level, and kept when it changes so
     * Desfazer can put it back (docs/adr/doug-0152-auditable-ai-governance.md, part 2). Created by `EXTRA_COLUMNS`.
     */
    neverAskReason: text(),
    /**
     * How messages sent while this agent is busy are delivered (docs/adr/doug-0091-steer-like-lab.md): `steer`
     * delivers into the running turn; `queue` holds them until the turn ends. Null follows the workspace default
     * (`organization_settings.busy_message_mode`). Created by `EXTRA_COLUMNS`.
     */
    busyMessageMode: text().$type<"steer" | "queue">(),
    /**
     * Who thinks for it (ADR 0032): `model` (the API, default), `claude_code`
     * or `codex` on its computer; validated in code (`brain-settings.ts`).
     */
    brain: text().notNull().default("model"),
    /** The computer brain's model (`opus`, `sonnet`, `haiku`, a Codex model); null = the brain's default. */
    brainModel: text(),
    /**
     * Unused (ADR 0032's 2026-11-15 addendum: the API never stands in for a computer brain). Kept while the previous
     * release still reads it during a deploy and on rollback; a migration of a later release drops it.
     */
    brainFallback: boolean().notNull().default(true),
    /**
     * Never read (ADR 0118's 2026-11-15 addendum: paid extra usage follows the plan, `paysExtraUsage`). Kept and dropped
     * as `brainFallback` is; until then written `false` where the previous release wrote it, which still reads it.
     */
    brainExtraUsage: boolean().notNull().default(true),
    /**
     * The account its computer brain runs with (ADR 0041), on its machine and
     * of its brain's kind (checked in code); null = the computer's own sign-in.
     * Cleared when the agent changes computer or brain kind, or the account goes.
     * An account the runner doesn't say thinks for all of its owner's agents
     * (`machine_accounts.shared`) thinks for one at most (ADR 0059 §2, checked
     * in code under a lock on the account's row).
     */
    brainAccountId: uuid(),
    /**
     * Who gave it `brainAccountId` though that plan isn't theirs and isn't the agent's owner's (`use_others_plans`,
     * ADR 0059 §3 amended 2026-11-04): such a plan thinks for it while this is set, and its owner may take it back.
     * Set whenever the account changes (`setAgentBrain`), only read together with `brainAccountId`. No foreign key:
     * the plan stays lent if that person leaves.
     */
    brainAccountLentBy: text(),
    /**
     * "Só esta conta" (ADR 0041 §6): at its plan's limit a run waits for this account to reset instead of going on
     * with the next account in the workspace's order (`nextAccountPlan`).
     */
    brainAccountPinned: boolean().notNull().default(false),
    /**
     * How fallback behaves for this agent (`docs/adr/doug-0171-agent-fallback-chain.md`):
     * `inherit` follows the owner's `Contas reserva` / automatic sibling swap; `custom` follows
     * `agent_ai_fallbacks` exclusively in priority order; `pinned` locks strictly to the primary AI.
     * Created by `EXTRA_COLUMNS`.
     */
    fallbackMode: text().$type<"inherit" | "custom" | "pinned">().notNull().default("inherit"),
    /**
     * Default AI for this agent's routines when a routine sets no override of its own (`routines.brain`); created by
     * `EXTRA_COLUMNS` (`docs/adr/doug-0171-surgical-plan-control.md`).
     */
    routineBrain: jsonb().$type<StoredContextBrain>(),
    /**
     * AI used when this agent answers a bot-to-bot consultation (`ask_agent` / `tell_agent`); created by `EXTRA_COLUMNS`
     * (`docs/adr/doug-0171-surgical-plan-control.md`).
     */
    handoffBrain: jsonb().$type<StoredContextBrain>(),
    /**
     * Deterministic reserve chain and end-of-queue rule (`queue` / `pinned` / `custom`, `followPrimary`, `end`); created by
     * `EXTRA_COLUMNS` (`docs/adr/doug-0171-surgical-plan-control.md`).
     */
    brainChain: jsonb().$type<AgentBrainChain>(),
    /**
     * Its computer brain runs as one long-lived CLI session per conversation that owns the loop (docs/adr/doug-0068-agent-as-cli-session.md):
     * a bound session, a stable system prompt with changes sent in the turn, few direct tools and `tool_call`, cancel as
     * an interrupt. Off: as before. Created by `EXTRA_COLUMNS`.
     */
    cliSession: boolean().notNull().default(false),
    /**
     * A CLI session's access (docs/adr/doug-0068-agent-as-cli-session.md §10): `workspace` (its own folder and tools,
     * a sensitive action always asks, even set to "Nunca perguntar"), `ask` (every change asks) or `full` (its own
     * approvals level). Read only while `cliSession` is on (`approvalsLevelOf`). Created by `EXTRA_COLUMNS`.
     */
    cliAccess: text().$type<"workspace" | "ask" | "full">().notNull().default("full"),
    /**
     * Set while the agent runs on the lab path (docs/adr/doug-0109-cheap-models-lab-path.md): its API model moved onto
     * OpenCode's CLI on its computer, as a CLI session. What its brain was before, to put it back. Null: it thinks as
     * its brain says. Its API model and key stay in `model` and `credential_id`: they answer when the computer can't.
     * Created by `EXTRA_COLUMNS`.
     */
    labFrom: jsonb().$type<LabFrom>(),
    /**
     * A person put the agent back on the API (or on another brain) on purpose: the workspace's lab path leaves it
     * there. Cleared when someone turns the lab path on for it. Created by `EXTRA_COLUMNS`.
     */
    labOptout: boolean().notNull().default(false),
    /**
     * What the agent is for and how anyone would know its work is done (docs/adr/doug-0162-agent-goal.md): inferred
     * by whoever proposed it from what the person said, never asked of them. Read in every run (`agentGoalBlock`).
     * Null: an agent made before, or by hand. Created by `EXTRA_COLUMNS`.
     */
    goal: jsonb().$type<AgentGoal>(),
    /** How hard its computer brain thinks (`low`…`max`, ADR 0041); null = the CLI's default. */
    brainEffort: text(),
    /**
     * How fast it answers in conversations (`standard`, `fast`, ADR 0149). Kept when its model or sign-in stops
     * supporting it, where it just doesn't apply. The right hand has none.
     */
    brainSpeed: text().notNull().default("standard"),
    /**
     * Whether automatic pre-turn and provider context compaction is enabled (docs/adr/doug-0172-composer-slash-commands.md).
     * Created by `EXTRA_COLUMNS`.
     */
    autoCompact: boolean().notNull().default(true),
    /**
     * It may follow a light reply with a sticker or a GIF of its own (ADR 0091), as often as the workspace's
     * `organization_settings.agent_media` allows. Off: never.
     */
    mediaReplies: boolean().notNull().default(true),
    /**
     * Media generation paid from the workspace's wallet (ADR doug-0011): the most credits its own `generate_image` and
     * `generate_video` may spend in a UTC calendar month (0: it can't generate), and the price of one generation from
     * which a person approves it first (null: never asks). Created by `EXTRA_COLUMNS`.
     */
    mediaMonthlyCredits: integer().notNull().default(5000),
    mediaAskAbove: integer().default(500),
    /**
     * Where its `generate_image` draws (docs/adr/doug-0159-images-from-a-plan.md): `wallet` (credits, ADR doug-0011),
     * `codex` (a ChatGPT plan's own image tool) or `antigravity` (a Gemini plan's), on a computer where its account or
     * its owner's is signed in. Created by `EXTRA_COLUMNS`.
     */
    mediaImageVia: text().notNull().default("wallet"),
    /**
     * Its voice on calls and when it tells a message (ADR doug-0006): one of `LIVE_VOICES`. Null: one picked from its id
     * (`liveVoiceFor`). Created by `EXTRA_COLUMNS`.
     */
    voice: text(),
    /** How it behaves on voice calls, on top of the base and the workspace's notes (doug-0006 §11). */
    liveCallNotes: text(),
    /** Its ElevenLabs voice on maestro calls (doug-0006 §11); null: one picked from its id among the account's. */
    callVoice: text(),
    /**
     * Its house voice (docs/adr/doug-0036-house-voice.md): one of `HOUSE_VOICES`. Null: one that sounds like its GPT-Live
     * voice (`houseVoiceFor`). Created by `EXTRA_COLUMNS`.
     */
    houseVoice: text(),
    /**
     * Its Gemini Live voice (docs/adr/doug-0157-gemini-live-voice.md): one of `GEMINI_VOICES`. Null: one that sounds like
     * its GPT-Live voice (`geminiVoiceFor`). Created by `EXTRA_COLUMNS`.
     */
    geminiVoice: text(),
    /**
     * The most context its model reads, in tokens (`200000`, `400000`, `1000000`; validated in code): the API
     * brain compacts past it, Claude Code and Codex compact there too. Null = the model's own window.
     */
    contextTokens: integer(),
    /** Sites its browser may open (ADR 0040, `*.example.com` matches the domain too); null = any site. */
    browserAllowedDomains: text().array(),
    /**
     * The connected computer its browser last ran on (ADR 0040): a mission's
     * or its own. The live view, take over and Stop follow it.
     */
    browserMachineId: uuid(),
    /** Its default browser (ADR 0110): a profile it is granted; null = its own browser. */
    browserProfileId: uuid(),
    /**
     * Held by the people who run this server (operator API, ADR 0056): it starts nothing, the rest of the
     * workspace works (`standing.ts`). The reason is theirs: the workspace only reads that it is paused.
     */
    operatorHoldAt: timestamp({ withTimezone: true }),
    operatorHoldReason: text(),
    /** Its group in the sidebar (ADR 0083); null = none. Deleting the group sets it back to null. */
    groupId: uuid().references(() => agentGroups.id, { onDelete: "set null" }),
    /** Order inside its group. */
    groupPosition: integer().notNull().default(0),
    /**
     * "Responde a" (ADR 0148 addendum): the agent it reports to, in the same workspace (checked in code, as the right
     * hand, loops and depth are). It says where its news goes by default and who it may always call; it grants nothing.
     * Null: its owner, else its setor's lead.
     */
    reportsToAgentId: uuid().references((): AnyPgColumn => agents.id, { onDelete: "set null" }),
    /**
     * The same agent in the person's other workspaces (ADR doug-0013): its training (profile, memory, skills, access)
     * is kept the same in every copy of the group. Null: this workspace's alone. Created by `EXTRA_COLUMNS`.
     */
    twinId: uuid().references(() => agentTwins.id, { onDelete: "set null" }),
    /** Someone took it out of its group: it is never joined again on its own (`autoLinkTwins`). */
    twinOff: boolean().notNull().default(false),
    /**
     * A built-in agent the product ships (ADR 0137): `right_hand` is the team's right hand, one per workspace (the
     * index below), never archived, deleted, exported or imported. Null = an agent people made.
     */
    builtin: text().$type<"right_hand">(),
    /**
     * The right hand on a person's plan (ADR 0137 §1, amended 2026-11-04): "Atende outras pessoas", whether other
     * people's DMs with it think with that plan too. Off: only the plan's owner's. Read for the right hand only (every
     * other agent's is its audience, ADR 0059 §5).
     */
    planForOthers: boolean().notNull().default(false),
    /**
     * Retired with ADR 0093 (superseded by ADR 0137): nothing reads or writes it. Kept, with its index, while a
     * running version still selects it (`check:migrations`); dropped by a migration in a later release.
     */
    coordinator: boolean().notNull().default(false),
    /**
     * What it says it is doing (`set_status`, ADR 0084): a line, an optional emoji, and whether it asks not
     * to be interrupted. Tied to the run that wrote it (gone once that run ends) unless it set an end time.
     */
    statusText: text(),
    statusEmoji: text(),
    statusBusy: boolean().notNull().default(false),
    statusRunId: uuid(),
    statusUntil: timestamp({ withTimezone: true }),
    /**
     * Who wrote the line: `self` (the agent's own words, `status_text`) or `auto` (picked for the run from what it
     * works on, `status_kind` + `status_subject`, worded by the apps). `status_at`: when it last changed.
     */
    statusSource: text().$type<"self" | "auto">(),
    statusKind: text(),
    statusSubject: text(),
    statusAt: timestamp({ withTimezone: true }),
    /**
     * Incremented when an agent's memories are cleared or reverted (docs/adr/doug-0096-memory-reviewer.md): an
     * in-flight background review whose snapshot came from an older epoch discards its writes. Created by `EXTRA_COLUMNS`.
     */
    memoryReviewEpoch: integer().notNull().default(0),
    /**
     * Marketplace origin & 3-way part-hash stamp (`r`/`w`) for safe updates (docs/adr/doug-0114-marketplace-bots-skills.md).
     * Never exposed directly on wire responses. Created by `EXTRA_COLUMNS`.
     */
    marketplaceSource: jsonb().$type<AgentMarketplaceStamp | null>(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp({ withTimezone: true }),
    /**
     * Deleted for good (ADR 0082): a tombstone, archived too, keeping only its name, role and look for what it
     * left behind (messages, usage, audit). Its handle becomes `deleted-<id>`, longer than any handle people
     * pick, so the old one is free again.
     */
    deletedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique().on(t.orgId, t.handle),
    unique().on(t.orgId, t.id),
    uniqueIndex("agents_one_coordinator").on(t.orgId).where(sql`${t.coordinator} and ${t.archivedAt} is null`),
    uniqueIndex("agents_one_right_hand").on(t.orgId).where(sql`${t.builtin} = 'right_hand'`),
    // Machines are only soft-deleted (and `deleteMachine` clears this column first).
    foreignKey({ columns: [t.orgId, t.machineId], foreignColumns: [machines.orgId, machines.id] }),
    // No action (a composite SET NULL would null `org_id` too): code clears it before an account row goes.
    foreignKey({
      columns: [t.orgId, t.brainAccountId],
      foreignColumns: [machineAccounts.orgId, machineAccounts.id],
    }),
  ],
);

/**
 * Organization-wide settings that reference other tables (kept out of
 * `organizations` to avoid a schema import cycle). One row per organization,
 * created on first write.
 */
export const organizationSettings = pgTable("organization_settings", {
  orgId: uuid()
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  /**
   * Credential that pays for calls made for the organization rather than an
   * agent: router, summaries. Null = newest active credential of the provider,
   * then the platform key (Cloud).
   */
  defaultCredentialId: uuid().references(() => providerCredentials.id, { onDelete: "set null" }),
  /** The default key per provider (`{ anthropic: id, openai: id }`); wins over `default_credential_id`. */
  defaultCredentialIds: jsonb().$type<Partial<Record<string, string>>>().notNull().default({}),
  /** Router model for this organization (catalog id). Null = `ROUTER_MODEL` of the deployment. */
  routerModel: text(),
  /** How the agents behave on voice calls here, on top of the base (docs/adr/doug-0006-live-voice.md §11). */
  liveCallNotes: text(),
  /**
   * The voice engine of calls, Ouvir and samples in the apps (docs/adr/doug-0036-house-voice.md): `house` (the house
   * voice, paid in credits), `gpt-live` (the workspace's own GPT-Live key) or `gemini` (Gemini Live on the workspace's
   * Gemini key or the server's, docs/adr/doug-0157-gemini-live-voice.md). Null: the house voice where the server has it,
   * else GPT-Live.
   */
  liveVoiceEngine: text().$type<"house" | "gpt-live" | "gemini">(),
  /** The most credits the house voice may spend in a month here; null: no limit but the wallet. */
  liveVoiceMonthlyCredits: integer(),
  /**
   * The house AI (docs/adr/doug-0047-house-ai.md): the last stand-in of the Doug and the WhatsApp agent when every AI
   * of the workspace fails, paid in Zim Mídia credits by the token. Off until an owner or admin turns it on.
   */
  houseAi: boolean().notNull().default(false),
  /** The most credits the house AI may spend in a month here; null: no limit but the wallet. */
  houseAiMonthlyCredits: integer(),
  /**
   * Doug Wallet's services this workspace switched off (docs/adr/doug-0135-doug-wallet.md §9), by their
   * `WALLET_SERVICES` id; every served service is on by default.
   */
  walletOff: text().array().notNull().default(sql`'{}'::text[]`),
  /**
   * The fixed Brazilian IP (docs/adr/doug-0075-ip-fixo.md): the agents' web traffic leaves through a residential proxy
   * rented from Zim Mídia and paid monthly from its credits, when no person's computer lends its internet. Off until an
   * owner or admin turns it on.
   */
  fixedIp: boolean().notNull().default(false),
  /** What the wallet said last: `on`, `no_credit`, `none_available` or `off`. */
  fixedIpStatus: text().$type<"off" | "on" | "no_credit" | "none_available">(),
  /** The proxy's address and credentials, sealed (`sealSecret`): read only by this server, never sent to a client. */
  fixedIpProxy: jsonb().$type<{ ciphertext: string; wrappedDataKey: string; kekId: string }>(),
  /** When the wallet charges the next month. */
  fixedIpRenewsAt: timestamp({ withTimezone: true }),
  /**
   * The voice of the Doug's phone calls here (docs/adr/doug-0035-phone-calls.md): `qwen` (Qwen Audio 3.1 Flash, the
   * house key, paid in the workspace's credits) or `gpt-live` (GPT-Live 1, on the calling service's key or paid in
   * credits on the house line). Null: `qwen` by default on the built-in house line when supported, else `gpt-live`.
   */
  phoneEngine: text().$type<"gpt-live" | "qwen">(),
  /**
   * External meeting bot settings (docs/adr/doug-0126-meeting-bot.md). Created by `EXTRA_COLUMNS`.
   * - `meetingSpeech`: `local_only` (default when local STT is first) or `chain`.
   * - `meetingEgressMode`: `direct` or `fixed_ip` (strict, requires `doug-0075` fixed IP).
   * - `meetingPlatforms`: per-platform kill-switch (`google_meet`, `microsoft_teams`).
   * - `meetingDisplayName`: bot display name without parentheses (default `DougBot Notes`).
   * - `meetingLogoCamera`: whether to expose the static 1 FPS DougBot logo virtual camera frame.
   * - `meetingRelay`: whether a Google Meet call may go through DougBot's own bot, where this server's has no account.
   */
  meetingSpeech: text().$type<"local_only" | "chain">(),
  meetingEgressMode: text().$type<"direct" | "fixed_ip">().notNull().default("direct"),
  meetingPlatforms: jsonb()
    .$type<{ google_meet: boolean; microsoft_teams: boolean }>()
    .notNull()
    .default({ google_meet: true, microsoft_teams: true }),
  meetingDisplayName: text().notNull().default("DougBot Notes"),
  meetingLogoCamera: boolean().notNull().default(true),
  meetingRelay: boolean().notNull().default(true),
  /** Model that writes thread/period summaries. Null = `SUMMARY_MODEL` of the deployment. */
  summaryModel: text(),
  /** IANA time zone used as the default for routines, e.g. `America/Sao_Paulo`. */
  timezone: text().notNull().default("UTC"),
  /** From onboarding: `solo`, `small`, `medium` or `large`. */
  teamSize: text(),
  /**
   * Monthly budget of every agent without one of its own (`agents.monthly_budget_nano_usd`
   * null), in nano-USD. Set by admins; members only ever see percentages.
   */
  defaultAgentBudgetNanoUsd: bigint({ mode: "number" }).notNull().default(50_000_000_000),
  /**
   * Monthly AI limits per person (ADR 0141), in nano-USD: `{ default?, roles?: { [roleId]: n | null },
   * people?: { [userId]: n | null }, onLimit?: "block" | "notify", warn?: boolean }`; null means no limit. Read
   * through `personLimitsOf` (packages/engine/src/person-usage.ts). Empty: nobody has a limit.
   */
  personLimits: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  /** Agents check what the team already did before an outside action (ADR 0064). On unless an admin turns it off. */
  actionCheck: boolean().notNull().default(true),
  /**
   * The models "Automático" picks per tier on a provider's key where the workspace chose its own
   * (`{ openrouter: { small, medium, large } }`); a tier left out is the provider's default (ADR 0087).
   */
  autoModels: jsonb().$type<Partial<Record<string, Partial<Record<string, string>>>>>().notNull().default({}),
  /** People can send GIFs in chat (ADR 0091): needs the server's `GIPHY_API_KEY` too. */
  gifs: boolean().notNull().default(true),
  /** The most a GIF may be rated: `g` (any age) or `pg` (ADR 0091). */
  gifRating: text().$type<"g" | "pg">().notNull().default("g"),
  /** The agents' own stickers, drawn from each agent's look (ADR 0091). */
  agentStickers: boolean().notNull().default(true),
  /** How often agents follow a light reply with a sticker or a GIF: `never`, `sometimes` or `often` (ADR 0091). */
  agentMedia: text().$type<"never" | "sometimes" | "often">().notNull().default("sometimes"),
  /** What a new agent starts thinking with, and its Autonomia (ADR 0094); null = "Automático" on the API. */
  agentSetup: jsonb().$type<AgentSetup>(),
  /** People can send voice messages (ADR 0100): needs a speech engine on the server too. */
  voiceMessages: boolean().notNull().default(true),
  /**
   * "Agentes melhoram as skills sozinhos": an agent's fix to a skill a person made applies at once (a new version,
   * with Desfazer) instead of waiting as a proposal; scripts still wait for a person (ADR 0120). A skill's own
   * `skills.agents_improve` wins.
   */
  agentsImproveSkills: boolean().notNull().default(true),
  /**
   * Who the workspace is for (ADR 0159): `team` or `personal`. It changes defaults, words and what is in sight, never
   * what exists or who may do what.
   */
  mode: text().$type<"team" | "personal">().notNull().default("team"),
  /**
   * Agents' commits end with their own `Co-authored-by: <name> <noreply@agentes.chat>` (ADR 0156). On unless a person
   * asks an agent to turn it off (`commit_co_author`); no screen has it.
   */
  agentCoAuthor: boolean().notNull().default(true),
  /**
   * "Cuidar da equipe": the right hand watches for what stops the team (an ended sign-in, an app to reconnect) and
   * tells the one person who can fix it. A workspace with no row here has it on.
   */
  teamWatch: boolean().notNull().default(true),
  /** "Dar boas-vindas a quem entra": the right hand greets each person who joins, once. On without a row too. */
  welcomePeople: boolean().notNull().default(true),
  /**
   * The sidebar's tools an admin took out of this workspace for everyone (`SIDEBAR_ITEMS` ids,
   * packages/engine/src/sidebar-items.ts): one workspace's operation needs tools another doesn't. Empty: every tool.
   */
  hiddenTools: text().array().notNull().default(sql`'{}'::text[]`),
  /**
   * The workspace's own WhatsApp number the approval portal's notices go out as (docs/adr/
   * doug-0031-embedded-approval-portal.md §7), one of `whatsapp_accounts`. Null: none, and the notices go by e-mail
   * alone: a client's number is never texted from a number the workspace didn't pick here.
   */
  portalNoticeNumber: uuid().references(() => whatsappAccounts.id, { onDelete: "set null" }),
  /**
   * Who chose the number above: a choice whose author may no longer use that number (taken off its `people` list,
   * with no `manage_connectors` to see every number) tells nothing, and the portal goes by e-mail alone until someone
   * picks one again (`chosenNumber`, portal-notices.ts).
   */
  portalNoticeNumberBy: text().references(() => users.id, { onDelete: "set null" }),
  /**
   * The Doug team made here (docs/adr/doug-0030-time-doug.md), null for none: its card, the agents it made by their
   * template's handle, and whether the right hand took the DOUG's role (its instructions in `rightHandPrompt`). A
   * column of this instance's own (`EXTRA_COLUMNS`), outside the numbered migrations.
   */
  dougTeam: jsonb().$type<{ cardId: string; agents: Record<string, string>; rightHand: boolean }>(),
  /**
   * A separate operation (docs/adr/doug-0035-separate-operation.md): copies of its agents in other workspaces carry
   * only their craft, both ways. A column of this instance's own (`EXTRA_COLUMNS`).
   */
  separateOperation: boolean().notNull().default(false),
  /**
   * New agents here run as CLI sessions when the server's `CLI_SESSION_DEFAULT` is on (docs/adr/doug-0068-agent-as-cli-session.md,
   * addendum 2026-11-27): null follows the server, false keeps them off. Created by `EXTRA_COLUMNS`.
   */
  cliSessionDefault: boolean(),
  /**
   * Where its cheap API models run as OpenCode on the agent's computer (docs/adr/doug-0109-cheap-models-lab-path.md):
   * `off` or `free`; null follows the server's `LAB_PATH_DEFAULT`. Created by `EXTRA_COLUMNS`.
   */
  labPath: text(),
  /** Names that belong to this workspace (clients, projects, people): they never reach a separate copy elsewhere. */
  keptNames: text().array().notNull().default(sql`'{}'::text[]`),
  /**
   * The workspace's part of its agents' own addresses, `rosa.<this>@<AGENT_MAIL_DOMAIN>` (docs/adr/doug-0134-agent-mailbox.md
   * addendum 2026-12-06): unique on the server, chosen from the workspace's name at its first mailbox and kept. Created
   * by `EXTRA_COLUMNS`.
   */
  agentMailName: text(),
  /**
   * How much the workspace's agents ask before acting (ADR 0173 addendum 2026-11-15): what every agent without its
   * own choice (`agents.approvals_level_own`) uses. A workspace with no row here is at `risky`.
   */
  approvalsLevel: text().$type<"always" | "risky" | "never">().notNull().default("risky"),
  /**
   * Instinct mode (docs/adr/doug-0080-instinct-mode.md): the workspace's agents settle what can be undone themselves,
   * a reply that only asks leave goes back to work, and a question left unanswered gets one check-in in the day. On by
   * default; read on every run, so turning it off or on needs no restart. A column of this instance's own
   * (`EXTRA_COLUMNS`).
   */
  instinctMode: boolean().notNull().default(true),
  /**
   * Replies on X that call DougBot (docs/adr/doug-0148-x-replies.md): the agent that answers a reply mentioning
   * DougBot's account on X, sent by the Chrome extension. Null: not set up. A column of this instance's own
   * (`EXTRA_COLUMNS`).
   */
  xRepliesAgentId: uuid(),
  /**
   * The owner's purchase rule (docs/adr/doug-0080-instinct-mode.md): the most one purchase an agent makes without a card
   * may cost, in cents, and only for an item a person already approved at a price no higher. Null: every purchase asks.
   */
  purchaseLimitCents: integer(),
  /** Standing instructions inherited by every agent in the workspace (docs/adr/doug-0086-common-agent-instructions.md). */
  commonInstructions: text().notNull().default(""),
  /**
   * Default busy-message mode for agents in this workspace (docs/adr/doug-0091-steer-like-lab.md): `steer` (default)
   * delivers messages into the active turn, `queue` starts a new turn after the current one ends. Created by
   * `EXTRA_COLUMNS`.
   */
  busyMessageMode: text().$type<"steer" | "queue">().notNull().default("steer"),
  /**
   * Turns between background memory reviews (docs/adr/doug-0096-memory-reviewer.md): 0 or null keeps the reviewer off
   * (legacy writers stay active); 10, 20 or 40 enables the single reviewer. Created by `EXTRA_COLUMNS`.
   */
  memoryReviewInterval: integer(),
  /**
   * How the background reviewer handles skill lessons (docs/adr/doug-0096-memory-reviewer.md): `automatic`, `ask` or
   * `off`. Null resolves to `automatic`. Created by `EXTRA_COLUMNS`.
   */
  skillLearningMode: text().$type<"automatic" | "ask" | "off">(),
  /**
   * Workspace-level channel lead mode (docs/adr/doug-0097-channel-lead-and-context.md): `off` (default, plain router),
   * `explicit` (only channels with an explicit lead agent), or `doug_default` (the right hand defaults as lead of
   * eligible public multi-agent channels). Created by `EXTRA_COLUMNS`.
   */
  channelLeadMode: text().$type<"off" | "explicit" | "doug_default">().notNull().default("off"),
  /**
   * Daily and monthly usage caps in USD or tokens per workspace and per agent (docs/adr/doug-0134-usage-caps.md):
   * `{ stops?: "unattended" | "everything", workspace?: UsageCapLimits, agents?: Record<string, UsageCapLimits> }`.
   * Created by `EXTRA_COLUMNS`.
   */
  usageCaps: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  /**
   * Workspace guardrails and governance (docs/adr/doug-0136-guardrails-and-governance.md): the kill switch (`pause`),
   * the domain and outbound recipient policies, mandatory approvals and DLP. Read through `normalizeGuardrails`
   * (`packages/engine/src/guardrails.ts`); `{}` = the defaults. Created by `EXTRA_COLUMNS`.
   */
  guardrails: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  /**
   * How many months apart its access reviews open (docs/adr/doug-0152-auditable-ai-governance.md, part 2): null is
   * quarterly, 0 never on their own. Created by `EXTRA_COLUMNS`.
   */
  accessReviewEveryMonths: integer(),
  /**
   * The workspace's data catalog (docs/adr/doug-0152-data-foundation.md): each data source's domain, responsible
   * person, classification, dictionary and retention, by source. Read through `normalizeDataCatalog`
   * (`packages/engine/src/data-catalog.ts`); `{}` = nothing cataloged. Created by `EXTRA_COLUMNS`.
   */
  dataCatalog: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/**
 * An agent's "Quem pensa" and its Autonomia as a value (ADR 0094): the last one someone saved, or used on other
 * agents, is what new agents start with. Validated in code (`agent-setup.ts`).
 */
export interface AgentSetup {
  brain: "model" | "claude_code" | "codex" | "cursor" | "opencode" | "grok" | "antigravity" | "devin" | "kiro";
  /** The API brain: the agent's model (`auto` included). A computer brain: its model as stored (null: the default). */
  model: string | null;
  /** The API brain's key (null: the workspace's default). */
  key?: string | null;
  /** A computer brain: the computer it thinks on, and its account there (null: that computer's own sign-in). */
  machineId?: string | null;
  account?: string | null;
  effort?: string | null;
  contextTokens?: number | null;
  /** Its Autonomia (`agents.mission_command_approval`); null: the default. */
  autonomy?: string | null;
}

/**
 * Each person's own AI for the team's right hand (ADR 0137 §11): the plan their DM with it thinks with, theirs or one
 * shared with them. No row: their DM thinks with the workspace's (the right hand's own `agents` row). It goes with the
 * person's membership and with the account.
 */
export const rightHandBrains = pgTable(
  "right_hand_brains",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text().notNull(),
    /** A computer brain (`claude_code`, `codex`…): an API key is the workspace's, never a person's. */
    brain: text().notNull(),
    brainModel: text(),
    brainAccountId: uuid().notNull(),
    /** Someone else's plan, given with `use_others_plans`: who gave it (themselves); its owner may take it back. */
    brainAccountLentBy: text().references(() => users.id, { onDelete: "set null" }),
    brainEffort: text(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.userId] }),
    foreignKey({
      columns: [t.orgId, t.userId],
      foreignColumns: [organizationMembers.orgId, organizationMembers.userId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.orgId, t.brainAccountId],
      foreignColumns: [machineAccounts.orgId, machineAccounts.id],
    }).onDelete("cascade"),
    index().on(t.orgId, t.brainAccountId),
  ],
);

/**
 * A place of the team's right hand on the workspace's computer (ADR 0175): one agents row answers everyone, so each
 * person's files, browser and sign-ins there live under a row's id here, which the computer takes for an agent's
 * (its OS user is named from the first 8 of it), and one more row is the place it works in where others read
 * (`userId` is then the word `shared`, no person's id). Made on first use. `removedAt`: the person left, or the
 * shared place ended; the row stays so the computer hears that id is gone, and the next use makes a new one.
 */
export const rightHandSeats = pgTable(
  "right_hand_seats",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp({ withTimezone: true }),
  },
  (t) => [uniqueIndex("right_hand_seats_one_live").on(t.orgId, t.userId).where(sql`${t.removedAt} is null`)],
);

/**
 * Per-agent ordered multi-LLM priority & fallback slots (`#2..#8`, after the primary AI on `agents`).
 * Combines API credentials/providers and/or connected computer plans in explicit order
 * (`docs/adr/doug-0171-agent-fallback-chain.md`). Created by `EXTRA_COLUMNS`.
 */
export const agentAiFallbacks = pgTable(
  "agent_ai_fallbacks",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    agentId: uuid().notNull(),
    position: integer().notNull(),
    kind: text().notNull(),
    provider: text(),
    credentialId: uuid().references(() => providerCredentials.id, { onDelete: "cascade" }),
    machineId: uuid(),
    machineAccountId: uuid(),
    model: text(),
    effort: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.agentId, t.position),
    index("agent_ai_fallbacks_org_agent_idx").on(t.orgId, t.agentId, t.position),
    foreignKey({ columns: [t.orgId, t.agentId], foreignColumns: [agents.orgId, agents.id] }).onDelete("cascade"),
    foreignKey({ columns: [t.orgId, t.machineId], foreignColumns: [machines.orgId, machines.id] }).onDelete("cascade"),
    foreignKey({
      columns: [t.orgId, t.machineAccountId],
      foreignColumns: [machineAccounts.orgId, machineAccounts.id],
    }).onDelete("cascade"),
  ],
);
