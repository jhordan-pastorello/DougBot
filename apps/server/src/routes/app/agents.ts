import {
  AGENT_FALLBACKS_MAX,
  AGENT_PHOTO_LIMITS,
  type AgentBrainSummary,
  type Agent as AgentRow,
  adjustTeamAgent,
  agentBrainLines,
  agentBudgetsThisMonth,
  agentPhotoFile,
  agentRights,
  agentStatuses,
  agentView,
  allowsPrivateEndpoints,
  applyAgentSetup,
  applyLabPath,
  archiveAgent,
  askAgentProposal,
  BRAND_TONES,
  BUSINESSES,
  batchSetAiCockpit,
  budgetPercent,
  CLI_ACCESS_LEVELS,
  can,
  cancelUsageQueue,
  canTalkTo,
  canViewCost,
  checkCredential,
  checkEndpoint,
  closeSetup,
  confirmSetupStep,
  createAgent,
  createAgentFromProposal,
  createAgentGroup,
  createCredential,
  createProposedAgent,
  createProposedRoutine,
  createTeam,
  DOUG_QGS,
  DOUG_TEAM_TROUBLES,
  DOUG_TEMPLATE,
  decideCostlyProposal,
  deleteAgent,
  deleteAgentGroup,
  deleteCredential,
  denyAgentProposal,
  denyTeam,
  dougTeamTextsLoaded,
  dougTeamTrouble,
  dougTemplateView,
  dougTextsState,
  type EndpointNet,
  editAgent,
  editorsOf,
  endpointOrgsOf,
  GROUP_INSTRUCTIONS_MAX,
  getAgent,
  getAgentBrain,
  getAgentProposal,
  getAiCockpit,
  getBrand,
  getCliSession,
  getCliSessionDefault,
  getLabPath,
  getLabPathSetting,
  getMembership,
  getNewAgentSetup,
  getRonda,
  getTeam,
  isPersonalWorkspace,
  LAB_REFUSALS,
  listAgentGroups,
  listAgents,
  listCredentials,
  listEndpoint,
  listFormerAgents,
  listsAgentTo,
  listTeamTemplates,
  type MarketplaceOriginView,
  type Membership,
  marketplaceOriginForAgent,
  marketplaceOriginForAgents,
  moveAgentToGroup,
  NEW_AGENT_DEFAULTS,
  NotFoundError,
  newAgentBrainMachines,
  OPEN_AUDIENCE,
  oldHandlesByAgent,
  orgAiStatus,
  orgRouting,
  PROACTIVITY_LEVELS,
  pauseDuplicateRoutines,
  pickerEndpoint,
  pickerModels,
  proposeChannelMove,
  publishAgentsChanged,
  publishMachineAgentsChanged,
  RONDA_SCHEDULES,
  refreshModelLists,
  removeAgentPhoto,
  removeCredentialCopies,
  requireAgentManager,
  requirePermission,
  retryDougTeam,
  reviewAgentMemory,
  revokeCredential,
  rightHandWidgetsReady,
  routineTimezone,
  SETUP_AGENTS_MAX,
  saveBrand,
  seesAgentDetails,
  setAgentBrain,
  setAgentCallNotes,
  setAgentPhoto,
  setAgentVoice,
  setCliSession,
  setCliSessionDefaultFor,
  setLabPath,
  setLabPathSetting,
  setReportsTo,
  setRonda,
  simulateAgentBrain,
  speakerOf,
  summaryModelReady,
  TEAM_TEMPLATES,
  unarchiveAgent,
  undoInstructionsEdit,
  undoTeam,
  updateAgentGroup,
  updateEndpointModels,
  usageQueue,
  usageSummary,
  useDougTeam,
  useTeamTemplate,
  ValidationError,
} from "@dougbot/engine";
import { contextWindowOf, nanoUsdToUsd, pricesAt, usdToNanoUsd } from "@dougbot/providers";
import { learnedPlanModels } from "@dougbot/providers/plans";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { apiError, errorResponse } from "../../http/errors";
import { imageFile } from "../../http/image-file";
import {
  type AppDeps,
  aiStatusDeps,
  body,
  createAppRouter,
  errors,
  json,
  keyTester,
  MULTIPART_SLACK_BYTES,
  noContent,
  OrgParams,
  requireSession,
  security,
} from "./context";
import { credentialOut, modelIn, modelOut } from "./credential-view";
import {
  Agent,
  AgentAppearance,
  AgentAudience,
  AgentBrain,
  AgentBrainChain,
  AgentBrakes,
  AgentEditors,
  AgentFallbackInput,
  AgentFallbackMode,
  AgentSetup,
  AgentSetupResult,
  AiCockpit,
  ApprovalsLevel,
  BrainEffortSetting,
  BrainKind,
  BrainMachine,
  BrainSpeed,
  BusyMessageMode,
  CommandApproval,
  ContextBrainSetting,
  ContextLimit,
  Credential,
  EndpointCheck,
  EndpointModel,
  EndpointStyle,
  FormerAgent,
  Model,
  NewAgentSetup,
  PhotoMoods,
  PlanModelOut,
  ProviderId,
  SetupStep,
  Usage,
  WorkState,
} from "./schemas";

const tags = ["Agents"];

/** How long a "try again" waits for the Doug team before the answer goes out saying it is still away. */
const DOUG_RETRY_WAIT_MS = 4000;

const RondaSourcesSchema = z
  .object({
    boards: z.array(z.string().max(80)).max(100).optional(),
    channels: z.array(z.string().max(80)).max(100).optional(),
    whatsappAccounts: z.array(z.string().max(80)).max(100).optional(),
    mailAccounts: z.array(z.string().max(80)).max(100).optional(),
    sectors: z.array(z.string().max(40)).max(20).optional(),
  })
  .optional();

/** An agent's ronda (ADR 9004, ADR doug-0089): when it passes, its proactivity level, watched sources, and latest slots. */
const Ronda = z
  .object({
    schedule: z.enum(RONDA_SCHEDULES),
    routineId: z.uuid().nullable(),
    personId: z.string().nullable(),
    nextRunAt: z.string().nullable(),
    /** The API model its runs think with (§5); null: the agent's own brain. */
    model: z.string().nullable(),
    level: z.enum(PROACTIVITY_LEVELS).optional(),
    sources: RondaSourcesSchema,
    recent: z.array(z.object({ at: z.string(), status: z.string(), code: z.string().nullable(), summary: z.string() })),
  })
  .openapi("Ronda");

/** Whether an agent runs as a CLI session (docs/adr/doug-0068-agent-as-cli-session.md). */
const MemoryReview = z
  .object({
    reviewed: z.number(),
    applied: z.boolean(),
    archive: z.array(z.object({ id: z.string(), why: z.string() })),
    merge: z.array(z.object({ keep: z.string(), drop: z.array(z.string()), content: z.string().optional() })),
    toInstructions: z.array(z.object({ id: z.string(), rule: z.string() })),
    toSkills: z.array(z.object({ id: z.string(), skill: z.string() })),
  })
  .openapi("MemoryReview");
const RoutineRef = z.object({ id: z.string(), name: z.string() });
const DuplicateRoutines = z
  .object({ applied: z.boolean(), groups: z.array(z.object({ keep: RoutineRef, pause: z.array(RoutineRef) })) })
  .openapi("DuplicateRoutines");
const CliSessionDefault = z
  .object({ server: z.boolean(), workspace: z.boolean().nullable(), newAgents: z.boolean() })
  .openapi("CliSessionDefault");
const CliSession = z.object({ on: z.boolean(), access: z.enum(CLI_ACCESS_LEVELS) }).openapi("CliSession");
const LabPathMode = z.enum(["off", "free"]);
const LabPathAgent = z
  .object({
    on: z.boolean(),
    optedOut: z.boolean(),
    model: z.string().nullable(),
    reason: z.enum(LAB_REFUSALS).optional(),
    detail: z.string().optional(),
    mode: LabPathMode,
  })
  .openapi("LabPathAgent");
const LabPathSetting = z
  .object({ server: LabPathMode, workspace: LabPathMode.nullable(), mode: LabPathMode })
  .openapi("LabPathSetting");
const LabPathApplied = z
  .object({
    moved: z.array(z.object({ agentId: z.uuid(), name: z.string(), model: z.string() })),
    skipped: z.array(
      z.object({ agentId: z.uuid(), name: z.string(), reason: z.enum(LAB_REFUSALS), detail: z.string().optional() }),
    ),
  })
  .openapi("LabPathApplied");

/** How this server reaches endpoints people type (ADR 0146). */
export const endpointNet = (deps: AppDeps): EndpointNet => ({
  allowPrivate: allowsPrivateEndpoints(deps.config),
  fetch: deps.extras?.http,
  resolveHost: deps.extras?.resolveHost,
});

/** One test call per model of an endpoint, when this server has a model gateway. */
const endpointChecks = (deps: AppDeps, userId: string, orgId: string, credentialId: string) => {
  const gateway = deps.extras?.context?.gateway;
  return gateway ? checkEndpoint(deps.db, gateway, userId, orgId, credentialId) : Promise.resolve([]);
};

/** An agent as this person may see it: its budget is money, so admins only (`seesCost`). */
const toAgent = (
  a: AgentRow,
  viewerId: string,
  seesCost: boolean,
  budgetUsedPercent: number | undefined,
  brain: AgentBrainSummary | undefined,
  /** The viewer's membership: the audience rule (ADR 0085) and whether they see how it works. */
  viewer: Membership | null,
  marketplace: MarketplaceOriginView | null = null,
) => {
  const v = agentView(a);
  const { monthlyBudgetNanoUsd, ...rest } = v;
  const seesDetails = seesAgentDetails(a, viewerId, viewer);
  return {
    ...rest,
    instructions: seesDetails ? rest.instructions : "",
    seesDetails,
    ...(brain ? { brain } : {}),
    ...(budgetUsedPercent !== undefined && seesDetails ? { budgetUsedPercent } : {}),
    ...(seesCost
      ? { monthlyBudgetUsd: monthlyBudgetNanoUsd === null ? null : nanoUsdToUsd(monthlyBudgetNanoUsd) }
      : {}),
    createdAt: v.createdAt.toISOString(),
    audience: OPEN_AUDIENCE,
    audienceMode: OPEN_AUDIENCE.mode,
    canTalk: canTalkTo(a, viewerId, speakerOf(viewer)),
    ...agentRights(a, viewerId, viewer),
    editors: seesDetails ? editorsOf(a) : { userIds: [], roleIds: [] },
    listed: listsAgentTo(a, viewerId, viewer),
    marketplace: seesDetails ? marketplace : null,
  };
};

const AgentFields = z.object({
  name: z.string().trim().min(1).max(80),
  role: z.string().max(200).optional(),
  instructions: z.string().max(50_000).optional(),
  skipCommonInstructions: z.boolean().optional().openapi({
    description:
      "When true, opt this agent out of the workspace's common instructions (`organization_settings.common_instructions`).",
  }),
  model: z.string().optional().openapi({
    description:
      "A catalog model id, an OpenRouter model id (`maker/model`, ADR 0087), or `auto` (each run picks the model tier and effort). Defaults to `auto`.",
  }),
  credentialId: z
    .uuid()
    .nullable()
    .optional()
    .openapi({ description: "Provider credential of this organization. Null = platform key (Cloud only)." }),
  ownerUserId: z.string().nullable().optional(),
  monthlyBudgetUsd: z.number().min(0).nullable().optional().openapi({
    description:
      "Spend cap per calendar month (UTC), admins only. Null = the workspace default (every agent has a budget).",
  }),
  audience: AgentAudience.optional().openapi({
    deprecated: true,
    description: "Ignored: every agent answers the whole team. Older apps send it.",
  }),
  editors: AgentEditors.optional().openapi({
    description:
      '"Quem pode editar": who edits its instructions, role, skills and routines besides its owner and who manages it. The agent\'s owner or who manages it can change it. Audited as `agent.editors_changed`.',
  }),
  appearance: AgentAppearance.nullable().optional().openapi({
    description: "Its look (fixed allow-list). The agent's owner or admins can change it; null = the default.",
  }),
  mediaReplies: z.boolean().optional().openapi({
    description:
      "It may send a sticker or a GIF (ADR 0091): when someone asks for one, and after a light reply as often as the workspace's `agentMedia` allows; off: never. Like the other fields, editing it needs `manage_agents`. Default on.",
  }),
  mediaMonthlyCredits: z.number().int().min(0).max(10_000_000).optional().openapi({
    description:
      "Credits its `generate_image` and `generate_video` may spend in a UTC month (ADR doug-0011); 0: it can't generate. Needs `manage_agents`. Default 5,000.",
  }),
  mediaAskAbove: z.number().int().min(0).max(10_000_000).nullable().optional().openapi({
    description:
      "A generation priced above this many credits becomes an approval request first (ADR doug-0011); null: it never asks. Needs `manage_agents`. Default 500.",
  }),
  mediaImageVia: z.enum(["wallet", "codex", "antigravity"]).optional().openapi({
    description:
      "Where its `generate_image` draws (docs/adr/doug-0159-images-from-a-plan.md): `wallet` (credits), `codex` (a ChatGPT plan) or `antigravity` (a Gemini plan) signed in on a connected computer, its own account or its owner's. Needs `manage_agents`. Default `wallet`.",
  }),
  voice: z.string().max(40).nullable().optional().openapi({
    description:
      "Its voice on calls and when it tells a message (ADR doug-0006), one of the GPT-Live voices; null: the one its id gives. Its owner or an admin can change it.",
  }),
  houseVoice: z.string().max(40).nullable().optional().openapi({
    description:
      "Its house voice (docs/adr/doug-0036-house-voice.md), one of `HOUSE_VOICES`; null: one like its GPT-Live voice. Its owner or an admin can change it.",
  }),
  geminiVoice: z.string().max(40).nullable().optional().openapi({
    description:
      "Its Gemini Live voice (docs/adr/doug-0157-gemini-live-voice.md), one of `GEMINI_VOICES`; null: one like its GPT-Live voice. Its owner or an admin can change it.",
  }),
  brakes: AgentBrakes.partial().optional().openapi({
    description: "Its autonomy brakes (ADR 0131); the fields given change, the rest stay. Needs `manage_agents`.",
  }),
  approvalsLevel: ApprovalsLevel.nullable().optional().openapi({
    description:
      "How much it asks before acting (ADR 0173), as its own choice. Null: it follows the workspace's level again. Needs `manage_agents`. A new agent follows the workspace. It never widens what the agent may use.",
  }),
  busyMessageMode: BusyMessageMode.nullable().optional().openapi({
    description:
      "How messages sent while this agent is busy are handled (docs/adr/doug-0091-steer-like-lab.md). Null follows the workspace default. Needs `manage_agents`.",
  }),
  neverAskReason: z.string().max(1000).nullable().optional().openapi({
    description:
      'Why it may act without asking (docs/adr/doug-0152-auditable-ai-governance.md, part 2): required with `approvalsLevel` "never" when the agent has none yet (`aiGov.neverAskReasonRequired`), kept when the level changes. Needs `manage_agents`.',
  }),
});

const budget = (usd: number | null | undefined) =>
  usd === undefined ? undefined : usd === null ? null : usdToNanoUsd(usd);

const ProposalParams = OrgParams.extend({ messageId: z.uuid() });
const AgentProposal = z
  .object({
    kind: z.literal("agent_proposal"),
    messageId: z.uuid(),
    channelId: z.uuid(),
    threadId: z.uuid().nullable(),
    proposedByAgentId: z.uuid(),
    forUserId: z.string().nullable(),
    params: z.object({
      draft: z.object({
        name: z.string(),
        handle: z.string(),
        role: z.string(),
        instructions: z.string(),
        appearance: AgentAppearance.nullable(),
        channelIds: z.array(z.uuid()),
        access: z.array(z.object({ connectionId: z.uuid(), level: z.enum(["read", "write"]) })),
        mail: z
          .array(
            z.object({
              accountId: z.uuid(),
              address: z.string(),
              level: z.enum(["read", "write"]),
              ownerUserId: z.string(),
            }),
          )
          .optional()
          .openapi({ description: "Mailboxes of the person who asked: only a mailbox's owner gives an agent access." }),
        routine: z
          .object({
            name: z.string(),
            prompt: z.string(),
            schedule: z.string(),
            rule: z.record(z.string(), z.unknown()).nullable(),
            cron: z.string(),
            timezone: z.string(),
            description: z.string(),
            report: z.enum(["always", "when_new"]),
            access: z.enum(["read", "act"]),
            reportsIn: z.uuid().nullable().optional().openapi({
              description: "The channel it reports in, which the agent must be in first (null: the creator's DM).",
            }),
          })
          .nullable()
          .optional()
          .openapi({
            description:
              "A routine of its own, created with it (its schedule read when proposed: `rule`, else `cron`). It reports where the card is (a DM: the creator's DM with it).",
          }),
        computer: z
          .object({ machineId: z.uuid(), name: z.string(), ownerUserId: z.string() })
          .nullable()
          .optional()
          .openapi({
            description:
              "The computer it works on, one the person who asked connected themselves: only they give it (docs/adr/doug-0166-agents-on-the-persons-computer.md).",
          }),
        ai: z.discriminatedUnion("kind", [
          z.object({
            kind: z.literal("account"),
            brain: z.enum(["claude_code", "codex", "cursor", "opencode", "grok", "antigravity", "devin", "kiro"]),
            machineId: z.uuid(),
            accountId: z.uuid(),
            label: z.string(),
          }),
          z.object({ kind: z.literal("model") }),
          z.object({ kind: z.literal("none") }),
        ]),
      }),
      why: z.string(),
      firstTask: z.string().optional().openapi({
        description: 'What "Criar e testar" sends the new agent, from the clicker, in their DM with it.',
      }),
    }),
    state: z.enum(["pending", "creating", "created", "denied", "superseded"]).openapi({
      description: "`superseded`: a newer card of the same agent for the same handle, here, took its place.",
    }),
    askedAt: z.string().optional().openapi({
      description:
        'When the person it is for, who can\'t create agents, sent it to whoever may ("Pedir a um admin"): they may open it from their inbox.',
    }),
    agentId: z.uuid().nullable(),
    decidedByUserId: z.string().nullable(),
    decidedAt: z.string().nullable(),
    expiresAt: z.string(),
    applied: z
      .object({
        channelIds: z.array(z.uuid()),
        connectionIds: z.array(z.uuid()),
        mailAccountIds: z.array(z.uuid()),
        machineIds: z.array(z.uuid()).optional(),
      })
      .optional()
      .openapi({
        description: "Created in one click: the lines of its draft it got (the rest waits for who may give it).",
      }),
    routineId: z.string().nullable().optional().openapi({ description: "The routine made with it." }),
    expired: z.boolean(),
    canDecide: z.boolean(),
  })
  .openapi("AgentProposal", {
    description:
      "An agent's proposal of a new agent (`meta.actionCard` of its card, ADR 0081): the draft, the AI it suggests and what was decided.",
  });

const TeamRoutine = z.object({
  name: z.string(),
  prompt: z.string(),
  schedule: z.string(),
  rule: z.record(z.string(), z.unknown()).nullable(),
  cron: z.string(),
  timezone: z.string(),
  description: z.string(),
  report: z.enum(["always", "when_new"]),
  access: z.enum(["read", "act"]),
});
const TeamProposalCard = z
  .object({
    kind: z.literal("team_proposal"),
    forUserId: z.string().nullable(),
    params: z.object({
      lead: z.string(),
      agents: z.array(
        z.object({
          name: z.string(),
          handle: z.string(),
          role: z.string(),
          line: z.string(),
          instructions: z.string(),
          appearance: AgentAppearance.nullable(),
          channel: z.string().openapi({
            description:
              "The channel it lives in, by name; empty when it lives in its DM with the person instead (a personal workspace's template, ADR 0159).",
          }),
          routines: z.array(TeamRoutine),
          firstTask: z.string().nullable(),
        }),
      ),
      newChannels: z.array(z.string()),
      skills: z.array(
        z.object({
          name: z.string(),
          title: z.string(),
          description: z.string(),
          body: z.string(),
          agents: z.array(z.string()),
        }),
      ),
      weekly: TeamRoutine.nullable(),
      approvals: z.string(),
      invite: z.array(z.string()),
      template: z.string().optional(),
      example: z.string().optional(),
    }),
    state: z.enum(["pending", "creating", "created", "denied", "superseded", "undone"]),
    decidedByUserId: z.string().nullable(),
    decidedAt: z.string().nullable(),
    expiresAt: z.string(),
    created: z
      .object({
        agentIds: z.array(z.uuid()),
        channelIds: z.array(z.uuid()),
        routineIds: z.array(z.uuid()),
        skillIds: z.array(z.uuid()),
        skipped: z.array(z.enum(["skills", "weekly", "rightHand"])),
        noAi: z.array(z.uuid()),
        failedSkills: z
          .array(z.object({ slug: z.string(), code: z.string().nullable() }))
          .optional()
          .openapi({
            description:
              "The Doug team only: third-party skills that failed to install for good, by slug and the code the app says.",
          }),
      })
      .optional(),
    error: z
      .object({
        step: z.string(),
        reason: z.string(),
        status: z.number().int().optional(),
        code: z.string().optional(),
        params: z.record(z.string(), z.unknown()).optional(),
      })
      .nullable()
      .optional(),
    undoneAt: z.string().optional(),
  })
  .openapi("TeamProposalCard", {
    description:
      "The right hand's team card (`meta.actionCard`, ADR 0137 §10): several agents with their channels, routines and skills, created in one click.",
  });

/** "Atualizar modelos": a person reads the lists again a few times a minute, never as a loop against the makers. */
export const MODELS_REFRESH_PER_PERSON = { limit: 4, windowMs: 60_000 };

/** Provider credentials, agents, usage and the model catalog. */
export function agentRoutes(deps: AppDeps) {
  const { db, adapters } = deps;
  const keyWrappers = [adapters.keyWrapper, ...adapters.legacyKeyWrappers];
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  app.use("/models", requireSession(deps.auth));
  app.use("/models/*", requireSession(deps.auth));

  /** What `GET /models` answers, and "Atualizar modelos" after it read the lists again. */
  const modelsView = async (userId: string) => ({
    defaultModel: NEW_AGENT_DEFAULTS.model,
    planModels: learnedPlanModels(),
    models: (await pickerModels(db, await endpointOrgsOf(db, userId))).map(([id, m]) => ({
      id,
      label: m.label,
      provider: m.provider,
      contextWindow: contextWindowOf(id),
      inputUsdPerMTok: pricesAt(m).input / 1000,
      outputUsdPerMTok: pricesAt(m).output / 1000,
      ...(m.pick !== undefined ? { pick: m.pick } : {}),
      ...(m.tier ? { tier: m.tier } : {}),
      ...pickerEndpoint(id, m),
    })),
  });

  app.openapi(
    createRoute({
      method: "get",
      path: "/models",
      tags,
      security,
      summary: "Models agents can use, with prices",
      description:
        "The catalog's models, then OpenRouter's (ADR 0087) while a workspace on this server has an OpenRouter key: its good picks first (`pick: true`), then the rest of its list (`pick: false`). Then the models of the signed-in person's workspaces' own endpoints (ADR 0146, `endpoint`).",
      responses: {
        200: json(
          z.object({
            models: z.array(Model),
            defaultModel: z.string().openapi({ description: "What a new agent gets when no model is chosen: `auto`." }),
            planModels: z.record(z.string(), z.array(PlanModelOut)).openapi({
              description:
                "The coding plans whose makers' public lists this server has read, by plan id: their models now. A plan not here goes by the table in `@dougbot/providers/plans`.",
            }),
          }),
        ),
        401: errors[401],
      },
    }),
    async (c) => c.json(await modelsView(c.get("user").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/models/refresh",
      tags,
      security,
      summary: "Read the model lists again now",
      description:
        "\"Atualizar modelos\" (docs/adr/doug-0150-youtube-cards.md §5): the coding plans' public lists and OpenRouter's (while a workspace on this server uses it) read now instead of at their hour, then the same answer as `GET /models`. A list that doesn't answer keeps what it said. 429 past a few a minute per person.",
      responses: {
        200: json(
          z.object({
            models: z.array(Model),
            defaultModel: z.string(),
            planModels: z.record(z.string(), z.array(PlanModelOut)),
          }),
        ),
        401: errors[401],
        429: errorResponse("Too many tries (`rate_limited`)"),
      },
    }),
    async (c) => {
      const userId = c.get("user").id;
      if (!(await adapters.rateLimiter.consume(`models-refresh:${userId}`, MODELS_REFRESH_PER_PERSON)).allowed) {
        return apiError(c, 429, "rate_limited", "Slow down");
      }
      await refreshModelLists(db, deps.extras?.http);
      return c.json(await modelsView(userId), 200);
    },
  );

  // ── Credentials ───────────────────────────────────────────────────────────
  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/credentials",
      tags,
      security,
      summary: "Provider credentials (metadata only)",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ credentials: z.array(Credential) })), ...errors },
    }),
    async (c) => {
      const rows = await listCredentials(db, c.get("user").id, c.req.valid("param").orgId, keyWrappers);
      return c.json({ credentials: rows.map(credentialOut) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/credentials",
      tags,
      security,
      summary: "Add a provider API key",
      description:
        "The key is encrypted at rest and never returned by any endpoint. It makes one cheap real call first: a key the provider refuses (`provider_key_invalid`), with no credit (`provider_key_no_credit`) or with no permission to call (`provider_key_denied`) is never stored, and `params` carry the provider's name and words (`said`). A provider that gives no answer about the key doesn't stop the save: `check` is `unchecked`. An OpenRouter key is checked with OpenRouter too (ADR 0087): a management key (`provider_key_management`) is never stored. `custom` (ADR 0146) takes `endpoint`, may have no key, and answers with one test call per model (`checks`).",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            provider: ProviderId,
            label: z.string().trim().min(1).max(80),
            apiKey: z.string().max(500),
            workspaceId: z.string().max(128).nullable().optional().openapi({
              description:
                "Claude Console workspace ID, for a key that works in more than one workspace (sent as `anthropic-workspace-id`).",
            }),
            organization: z.string().max(128).nullable().optional().openapi({ description: "OpenAI organization id." }),
            project: z.string().max(128).nullable().optional().openapi({ description: "OpenAI project id." }),
            makeDefault: z
              .boolean()
              .optional()
              .openapi({ description: "Make it the workspace's default key in the same call (onboarding)." }),
            endpoint: z
              .object({ style: EndpointStyle, baseURL: z.string().min(1).max(500), models: z.array(EndpointModel) })
              .optional()
              .openapi({ description: "`custom` only: the endpoint's address, API and the models it offers." }),
          }),
        ),
      },
      responses: {
        201: json(Credential.extend({ checks: z.array(EndpointCheck).optional() }), "Created"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { endpoint, ...input } = c.req.valid("json");
      const userId = c.get("user").id;
      const row = await createCredential(
        db,
        adapters.keyWrapper,
        userId,
        orgId,
        { ...input, ...(endpoint ? { endpoint: { ...endpoint, models: endpoint.models.map(modelIn) } } : {}) },
        {
          fetch: deps.extras?.http,
          net: endpointNet(deps),
          verify: (await keyTester(deps, userId))?.verifyKey,
          keyWrappers,
        },
      );
      const checks = row.endpoint ? await endpointChecks(deps, userId, orgId, row.id) : undefined;
      return c.json({ ...credentialOut(row), ...(checks ? { checks } : {}) }, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/credentials/endpoint-models",
      tags,
      security,
      summary: "What a workspace's own endpoint lists (ADR 0146), before it is saved (admins)",
      description:
        "Reads `GET {baseURL}/models` (Chat Completions) or `GET {baseURL}/v1/models` (Anthropic) with the key, which is not stored. On DougBot Cloud only public https addresses are reached (`url.https_required`, `url.internal`). A list the endpoint doesn't give comes back empty with `error`: the admin types ids instead.",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            style: EndpointStyle,
            baseURL: z.string().min(1).max(500),
            apiKey: z.string().max(500).optional(),
          }),
        ),
      },
      responses: {
        200: json(
          z.object({
            baseURL: z.string().openapi({ description: "The address as it will be stored." }),
            models: z.array(z.object({ id: z.string(), label: z.string().optional() })),
            error: z.string().optional(),
          }),
        ),
        ...errors,
      },
    }),
    async (c) =>
      c.json(
        await listEndpoint(db, c.get("user").id, c.req.valid("param").orgId, c.req.valid("json"), endpointNet(deps)),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/credentials/{credentialId}/models",
      tags,
      security,
      summary: "Change an endpoint's models and prices, then test each again (admins, ADR 0146)",
      request: {
        params: OrgParams.extend({ credentialId: z.uuid() }),
        body: body(z.object({ models: z.array(EndpointModel) })),
      },
      responses: { 200: json(z.object({ models: z.array(EndpointModel), checks: z.array(EndpointCheck) })), ...errors },
    }),
    async (c) => {
      const { orgId, credentialId } = c.req.valid("param");
      const userId = c.get("user").id;
      await updateEndpointModels(db, userId, orgId, credentialId, c.req.valid("json").models.map(modelIn));
      const checks = await endpointChecks(deps, userId, orgId, credentialId);
      const saved = (await listCredentials(db, userId, orgId)).find((r) => r.id === credentialId);
      return c.json({ models: (saved?.endpoint?.models ?? []).map(modelOut), checks }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/credentials/{credentialId}",
      tags,
      security,
      summary: "Revoke a provider API key (or delete it for good with ?purge=true)",
      description:
        "Purging is refused while the key is a default (`credential.default`) or agents use it (`credential.in_use`), so they never move to another key silently. `release=true`, sent once the person read what happens: the agents using it lose it and it stops being a default.",
      request: {
        params: OrgParams.extend({ credentialId: z.uuid() }),
        query: z.object({ purge: z.stringbool().optional(), release: z.stringbool().optional() }),
      },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, credentialId } = c.req.valid("param");
      const { purge, release } = c.req.valid("query");
      if (purge) await deleteCredential(db, c.get("user").id, orgId, credentialId, { release });
      else await revokeCredential(db, c.get("user").id, orgId, credentialId);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/credentials/{credentialId}/remove-copies",
      tags,
      security,
      summary: "Fold the other saved copies of this key into it (admins)",
      description:
        "The same key saved more than once (`copies` in the list) keeps this row: the agents, defaults, endpoint models and past spend of each copy move to it, then the copies are deleted.",
      request: { params: OrgParams.extend({ credentialId: z.uuid() }) },
      responses: { 200: json(z.object({ removed: z.number().int() })), ...errors },
    }),
    async (c) => {
      const { orgId, credentialId } = c.req.valid("param");
      return c.json(await removeCredentialCopies(db, keyWrappers, c.get("user").id, orgId, credentialId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/credentials/{credentialId}/check",
      tags,
      security,
      summary: "Try a stored key with one cheap real call (admins)",
      description:
        "Answers as saving a key does: `check` is `ok` or `unchecked`, and a refusal comes as `provider_key_invalid`, `provider_key_no_credit` or `provider_key_denied`.",
      request: { params: OrgParams.extend({ credentialId: z.uuid() }) },
      responses: { 200: json(z.object({ check: z.enum(["ok", "unchecked"]) })), ...errors },
    }),
    async (c) => {
      const { orgId, credentialId } = c.req.valid("param");
      const userId = c.get("user").id;
      const gateway = await keyTester(deps, userId);
      if (!gateway) return c.json({ check: "unchecked" as const }, 200);
      return c.json({ check: await checkCredential(db, gateway, userId, orgId, credentialId) }, 200);
    },
  );

  // ── Agents ────────────────────────────────────────────────────────────────
  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents",
      tags,
      security,
      summary: "Agents of the organization",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ agents: z.array(Agent) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const actor = c.get("user").id;
      const list = await listAgents(db, actor, orgId);
      const [seesCost, budgets, brains, viewer, old] = await Promise.all([
        canViewCost(db, actor, orgId),
        agentBudgetsThisMonth(db, orgId),
        agentBrainLines(db, actor, orgId, list),
        getMembership(db, actor, orgId),
        oldHandlesByAgent(db, orgId),
      ]);
      const visibleForOrigin = list.filter((a) => seesAgentDetails(a, actor, viewer));
      const origins = await marketplaceOriginForAgents(db, orgId, visibleForOrigin);
      const percent = (id: string) => {
        const b = budgets.get(id);
        return b ? budgetPercent(b.spentNanoUsd, b.budgetNanoUsd) : 0;
      };
      return c.json(
        {
          agents: list.map((a) => ({
            ...toAgent(a, actor, seesCost, percent(a.id), brains.get(a.id), viewer, origins.get(a.id) ?? null),
            previousHandles: old.get(a.id) ?? [],
          })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/former-agents",
      tags,
      security,
      summary: "Agents no longer in the team (archived or deleted): the name, role and look their messages still show",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ agents: z.array(FormerAgent) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json({ agents: await listFormerAgents(db, c.get("user").id, orgId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/ai-status",
      tags,
      security,
      summary: "Whether each agent has an AI to think with, whether the organization has any, and who picks the agents",
      description:
        "Per agent: `ready`; `no_ai` with why (`no_key`, `not_signed_in`, `no_computer`, `cli_missing`: nothing to think with; `own`: with `not_signed_in`, the CLI whose own sign-in isn't there on the computer, where the agent has no account); `waiting` (its computer is away for now). `any`: an agent that isn't archived is ready or waiting. `routing` (ADR 0074): who picks the agents for a message nobody mentioned, for the workspace (`by`) and for the caller's own messages (`mine`): Jev, the organization's small model (`model`), people's own plans (only for their own messages), rules, or `off` (only mentions). `noSmallModel`: with `rules`, the default key's provider, which has no small model. `apiKey`: a key of its own, or the server's own Claude key. Computed on each request; no key is read.",
      request: { params: OrgParams },
      responses: {
        200: json(
          z.object({
            any: z.boolean(),
            agents: z.array(
              z.object({
                agentId: z.uuid(),
                state: z.enum(["ready", "no_ai", "waiting"]),
                reason: z
                  .enum([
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
                  ])
                  .optional(),
                own: z
                  .enum(["claude_code", "codex", "cursor", "opencode", "grok", "antigravity", "devin", "kiro"])
                  .optional(),
                owner: z.string().optional().openapi({
                  description:
                    "With `plans_not_yours`: whose the workspace's plans are (each serves only the person who connected it).",
                }),
                plan: z
                  .string()
                  .optional()
                  .openapi({ description: 'With `plans_not_yours`: what that plan is ("Claude").' }),
                provider: z.string().optional().openapi({
                  description: "Ready on an API key with Automático: the maker of the key it thinks with.",
                }),
                background: z.enum(["ready", "no_ai", "waiting"]).optional().openapi({
                  description:
                    "Its state for background work (a routine, a widget's build) where that differs from `state`: the right hand's thinks with the workspace's own AI, nobody's.",
                }),
              }),
            ),
            routing: z.object({
              by: z.enum(["jev", "model", "plans", "rules", "off"]),
              mine: z.enum(["jev", "model", "plan", "rules", "off"]),
              model: z.string().nullable(),
              noSmallModel: z.string().nullable(),
            }),
            apiKey: z.boolean(),
            /** Memory reflects on finished conversations: a summary model it can call (ADR 0167). */
            reflection: z.boolean(),
            widgetsReady: z.array(z.string()).openapi({
              description:
                "The right hand's widgets waiting for an AI, or stopped after failing in a row, whose build has one now, among those the viewer sees: whose AI its build thinks with is each widget's own people's (who made it, its routine's creator, else the workspace's).",
            }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const userId = c.get("user").id;
      await requirePermission(db, userId, orgId, "read");
      const status = aiStatusDeps(deps);
      const context = deps.extras?.context;
      const [ai, routing, reflection, widgetsReady] = await Promise.all([
        orgAiStatus(status, orgId, userId),
        orgRouting(status, deps.extras?.router?.routing ?? null, orgId, userId),
        context ? summaryModelReady(context, orgId) : false,
        rightHandWidgetsReady({ db, ai: status }, orgId, userId),
      ]);
      return c.json({ ...ai, ...routing, reflection, widgetsReady }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agent-status",
      tags,
      security,
      summary: "Each agent's presence (online, busy, away, out of office, offline) and what it says it is doing",
      description:
        "From its work (ADR 0084): `busy` on a routine, a task, a run going for over 2 minutes or one rated heavy, or when it said so; `online` while answering, waiting on an answer or active in the last 30 minutes (one never active, in the 30 minutes since it was made; the right hand always); `away` after that; `out` (out of office, §12) while its plan is at its limit or its monthly budget is spent, with an `out_of_plan`/`out_of_budget` line whose `until` says when it is back, and the router leaves it out of messages nobody mentioned it in; `offline` when held. An agent with no AI is drawn offline by the apps (`ai-status`). `status`: its own words (`set_status`), a line picked for its run (`kind` + `subject`), or what its run waits on; gone when the run ends unless it set `until`. Refreshed on `agent.status` events and every 30 seconds while open.",
      request: { params: OrgParams },
      responses: {
        200: json(
          z.object({
            agents: z.array(
              z.object({
                agentId: z.uuid(),
                presence: z.enum(["online", "busy", "away", "out", "offline"]),
                status: z
                  .object({
                    by: z.enum(["self", "auto", "wait"]).openapi({
                      description: "Its own words (`text`), a line picked for its run, or what its run waits on.",
                    }),
                    text: z.string().nullable(),
                    kind: z
                      .enum([
                        "task",
                        "routine",
                        "mission",
                        "channel",
                        "browsing",
                        "coding",
                        "files",
                        "wiki",
                        "planning",
                        "data",
                        "mail",
                        "connector",
                        "computer",
                        "waiting_approval",
                        "waiting_answer",
                        "waiting_computer",
                        "queued_computer",
                        "waiting_plan",
                        "waiting_budget",
                        "out_of_plan",
                        "out_of_budget",
                        "provider_down",
                        "work",
                      ])
                      .nullable()
                      .openapi({ description: "With `auto`/`wait`: what it does, worded by the app." }),
                    subject: z.string().nullable(),
                    emoji: z.string().nullable(),
                    until: z.string().nullable(),
                    quota: z.object({ until: z.string().optional() }).optional().openapi({
                      description: "With `provider_down`: it waits on a spent AI quota, with when it renews if known.",
                    }),
                    since: z.string().optional().openapi({ description: "Background work: since when." }),
                    count: z.number().optional().openapi({ description: "Background work: how many at once." }),
                    second: z.string().nullable().optional().openapi({ description: "A second work's title." }),
                    wait: z
                      .enum(["approval", "answer", "plan", "computer", "line"])
                      .optional()
                      .openapi({ description: "One background work that waits: on what." }),
                  })
                  .nullable(),
                activeAt: z.string().nullable(),
                working: z.boolean().openapi({
                  description:
                    "Something of its own thinks now (a run, or long work at work): drawn at work whatever its AI reads as for the viewer.",
                }),
                work: z
                  .object({
                    state: WorkState.openapi({
                      description:
                        "`you`: it waits on your decision (you may decide its approval) or your answer; `working`; waiting on someone else's approval or answer, on its computer or its AI provider; `queued`: in line; `later`: nothing on, and a return it set comes at `at` where you read.",
                    }),
                    ask: z.enum(["approval", "answer"]).nullable().openapi({ description: "With `you`: on what." }),
                    since: z.string().openapi({
                      description:
                        "Working: since the hand-off (work another agent handed it), else since the run started. Waiting or in line: since the wait began.",
                    }),
                    runId: z.uuid(),
                    channelId: z.uuid().nullable().openapi({
                      description:
                        "Where it shows when you read it: its conversation, or for work another agent handed it, where that agent handed it off. Null otherwise.",
                    }),
                    channelKind: z.enum(["channel", "dm", "task", "file"]).nullable(),
                    channelName: z.string().nullable(),
                    threadId: z.uuid().nullable(),
                    messageId: z
                      .uuid()
                      .nullable()
                      .openapi({ description: "The reply that handed it off, once posted." }),
                    forAgentId: z.uuid().nullable().openapi({ description: "The agent that handed it off." }),
                    routine: z.boolean().openapi({ description: "A routine's work: no conversation holds it." }),
                    count: z.number().int().openapi({ description: "How many runs it has on." }),
                    at: z.string().optional().openapi({ description: "With `later`: when it comes back (ISO)." }),
                    quota: z.object({ until: z.string().optional() }).optional().openapi({
                      description: "With `outage`: it waits on a spent AI quota, with when it renews if known.",
                    }),
                  })
                  .nullable()
                  .openapi({
                    description:
                      "Its most important work for you (waiting on you, working, waiting on someone else, in line, a return to come; then the oldest), with where it shows if you read that conversation (ADR 0084). Null: none.",
                  }),
              }),
            ),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json({ agents: await agentStatuses(db, c.get("user").id, orgId) }, 200);
    },
  );

  const TeamAgent = z.object({
    id: z.uuid(),
    name: z.string(),
    handle: z.string(),
    role: z.string(),
    appearance: AgentAppearance.nullable(),
    photo: z.string().nullable().openapi({
      description:
        "Its real photo (`/api/app/organizations/{orgId}/agents/{agentId}/photo/{file}`); null: the drawn look.",
    }),
    photoMoods: PhotoMoods.nullable().optional(),
    ownerUserId: z.string().nullable(),
    reportsToAgentId: z.uuid().nullable().openapi({ description: "Responde a: the agent it reports to, if any." }),
    capabilities: z.array(z.string()).openapi({
      description:
        "What it can do, as stable group keys (`drive`, `github`, `calendar`, `custom`…); empty without `seesDetails`.",
    }),
    busy: z.boolean().openapi({ description: "Working on something right now." }),
    channelIds: z
      .array(z.uuid())
      .openapi({ description: "The channels it is in that the current person may see, in the sidebar's order." }),
    canTalk: z.boolean(),
    seesDetails: z.boolean().openapi({ description: "Whether the current person sees how it works." }),
    canManage: z.boolean().openapi({
      description: "Whether the current person manages it (`manage_agents` where it reaches, ADR 0085 addendum).",
    }),
  });
  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/team",
      tags,
      security,
      summary: "The agents as a team: grouped by responsible person, with who consulted whom in the last day",
      request: { params: OrgParams },
      responses: {
        200: json(
          z.object({
            agents: z.array(TeamAgent),
            people: z.array(z.object({ id: z.string(), name: z.string(), image: z.string().nullable() })),
            consultations: z.array(
              z.object({
                id: z.uuid(),
                askerAgentId: z.uuid(),
                targetAgentId: z.uuid(),
                status: z.string(),
                createdAt: z.string(),
              }),
            ),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const team = await getTeam(db, c.get("user").id, orgId);
      return c.json(
        {
          ...team,
          consultations: team.consultations.map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/team/channel-move",
      tags,
      security,
      summary:
        "Propose moving an agent to another channel, as the team's right hand's settings card in the person's DM with it (ADR 0148); nothing changes until applied",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            agentId: z.uuid(),
            fromChannelId: z.uuid().nullable(),
            toChannelId: z.uuid(),
            reason: z.string().trim().min(1).max(500),
          }),
        ),
      },
      responses: {
        201: json(z.object({ channelId: z.uuid(), messageId: z.uuid(), rightHandId: z.uuid() }), "Created"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(
        await proposeChannelMove({ db, pubsub: adapters.pubsub }, c.get("user").id, orgId, c.req.valid("json")),
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents",
      tags,
      security,
      summary: "Create an agent",
      request: {
        params: OrgParams,
        body: body(
          AgentFields.extend({
            handle: z.string().min(2).max(32),
            proposal: z.uuid().optional().openapi({
              description: "The card of an agent's proposal it comes from (ADR 0081): it is marked created.",
            }),
            autonomy: CommandApproval.optional().openapi({
              description:
                "The Autonomia it starts with (ADR 0094, the last setup's). Default: low_risk_auto. Whoever may create it may set it: an admin, or its owner (without Manage agents, only your own agent).",
            }),
            setup: z
              .object({
                role: z
                  .string()
                  .regex(/^[a-z][a-z_-]{0,31}$/)
                  .nullable(),
                hello: z.string().max(500).optional().openapi({
                  description: "How it introduced itself on its card, in its own voice (ADR 0164): its first message.",
                }),
                starter: z
                  .string()
                  .regex(/^[a-z][a-z_-]{0,31}$/)
                  .optional()
                  .openapi({ description: "The personal starter it began as (`clara`, ADR 0159 §3)." }),
                apps: z
                  .record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/), z.enum(["read", "write"]))
                  .refine((apps) => Object.keys(apps).length <= 12, { message: "At most 12 apps" })
                  .optional()
                  .openapi({
                    description:
                      "The apps it was made to use (catalog connector ids) at their levels (ADR 0164): its checklist suggests them; the levels of the ones already connected are set by the app.",
                  }),
              })
              .optional()
              .openapi({
                description:
                  "The ready-made role it starts from (`support`), for its setup checklist's suggestions (ADR 0155 §2), and what its card said (ADR 0164). Every new agent gets the checklist; without it, no role.",
              }),
          }),
        ),
      },
      responses: { 201: json(Agent, "Created"), ...errors },
    }),
    async (c) => {
      const { monthlyBudgetUsd, audience: _, editors, appearance, proposal, brakes, ...input } = c.req.valid("json");
      const orgId = c.req.valid("param").orgId;
      const make = () =>
        createAgent(
          db,
          c.get("user").id,
          orgId,
          {
            ...input,
            monthlyBudgetNanoUsd: budget(monthlyBudgetUsd),
            ...(brakes ? { autonomyBrakes: brakes } : {}),
            // Who edits it besides its owner (ADR 0085 addendum of 2026-11-17) and its look, made with it: a value
            // refused makes none.
            ...(editors ? { editors } : {}),
            ...(appearance ? { appearance } : {}),
          },
          // New agents start on "Automático".
          NEW_AGENT_DEFAULTS,
          // The person's Criar agente: what they pick is what the next one starts with (ADR 0094).
          { remember: true, pubsub: adapters.pubsub },
        );
      const agent = proposal
        ? await createAgentFromProposal({ db, pubsub: adapters.pubsub }, c.get("user").id, orgId, proposal, make)
        : await make();
      // Born on the workspace's own computer: it lists its agents again.
      if (agent.machineId) await publishMachineAgentsChanged(adapters.pubsub, orgId);
      const userId = c.get("user").id;
      const [seesCost, viewer] = await Promise.all([canViewCost(db, userId, orgId), getMembership(db, userId, orgId)]);
      return c.json(toAgent(agent, userId, seesCost, undefined, undefined, viewer), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/autonomy-proposals/{signalId}",
      tags,
      security,
      summary: "Decide an agent's proposal of costly work nobody asked for",
      description:
        "The proposal card (ADR 0131 §3): `go` for this run, `not_now`, or `always` / `never` remembered on the agent for this kind. The person it is for, the agent's owner or someone who manages agents. The run that asked hears it and wakes.",
      request: {
        params: OrgParams.extend({ signalId: z.uuid() }),
        body: body(z.object({ decision: z.enum(["go", "not_now", "never", "always"]) })),
      },
      responses: { 200: json(z.object({ state: z.enum(["go", "not_now", "never", "always"]) })), ...errors },
    }),
    async (c) => {
      const { orgId, signalId } = c.req.valid("param");
      const out = await decideCostlyProposal(
        { db, pubsub: adapters.pubsub },
        c.get("user").id,
        orgId,
        signalId,
        c.req.valid("json").decision,
      );
      return c.json(out, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agent-proposals/{messageId}",
      tags,
      security,
      summary: "An agent's proposal of a new agent (its card's message), for whoever reads its conversation",
      request: { params: ProposalParams },
      responses: { 200: json(AgentProposal), ...errors },
    }),
    async (c) => {
      const { orgId, messageId } = c.req.valid("param");
      const gateway = deps.extras?.context?.gateway;
      return c.json(await getAgentProposal({ db, gateway }, c.get("user").id, orgId, messageId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agent-proposals/{messageId}/create",
      tags,
      security,
      summary: "Create a proposed agent as it is, in one click (who may create agents)",
      description:
        "The agent from the draft, owned by whoever creates it, with each line they may give it: its AI (an account of theirs), its channels, its access to the connected apps (an admin's), the mailboxes (only their owner's) and its routine. The card (`applied`, `routineId`) says what it got; the agent that proposed it is told what waits for whom. With `test` (\"Criar e testar\") and a card that has a `firstTask`, the task is then sent from you in your DM with it (`testChannelId`).",
      request: {
        params: ProposalParams,
        body: {
          ...body(
            z.object({
              test: z.boolean().optional(),
              edits: z
                .object({
                  name: z.string().trim().min(1).max(80).optional(),
                  handle: z.string().trim().min(2).max(33).optional(),
                  role: z.string().max(200).optional(),
                  instructions: z.string().max(50_000).optional(),
                  leave: z.array(z.string().max(80)).max(200).optional(),
                })
                .optional()
                .openapi({
                  description:
                    "The phone's \"Editar antes\" (ADR 0081 addendum 2026-11-20): its name, @, role and instructions as the person left them, and the draft's lines left out by key (`channel:<id>`, `app:<id>`, `mail:<id>`, `routine`). It only narrows the draft.",
                }),
            }),
          ),
          required: false,
        },
      },
      responses: {
        201: json(
          z.object({
            agent: Agent,
            proposal: AgentProposal,
            ai: z.enum(["account", "model", "none"]).openapi({
              description: "What it thinks with now (the clicker's account, the workspace's model or nothing yet).",
            }),
            testChannelId: z
              .uuid()
              .nullable()
              .openapi({ description: '"Criar e testar": the DM its first task went to.' }),
          }),
          "Created",
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, messageId } = c.req.valid("param");
      const userId = c.get("user").id;
      const gateway = deps.extras?.context?.gateway;
      const test = c.req.valid("json")?.test === true;
      const edits = c.req.valid("json")?.edits;
      const made = await createProposedAgent({ db, pubsub: adapters.pubsub, gateway }, userId, orgId, messageId, {
        test,
        ...(edits ? { edits } : {}),
      });
      if (made.agent.machineId) await publishMachineAgentsChanged(adapters.pubsub, orgId);
      return c.json(
        {
          agent: toAgent(
            made.agent,
            userId,
            await canViewCost(db, userId, orgId),
            undefined,
            undefined,
            await getMembership(db, userId, orgId),
          ),
          proposal: made.proposal,
          ai: made.ai,
          testChannelId: made.testChannelId,
        },
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agent-proposals/{messageId}/routine",
      tags,
      security,
      summary: "Create the routine a proposal came with, for the agent created from it in the review",
      description:
        "After the review put the agent where the routine reports. Once (409 `agent_proposal.routine_made`); the routine's own rules apply (the agent's owner or an admin).",
      request: { params: ProposalParams },
      responses: { 200: json(AgentProposal), ...errors },
    }),
    async (c) => {
      const { orgId, messageId } = c.req.valid("param");
      return c.json(
        await createProposedRoutine({ db, pubsub: adapters.pubsub }, c.get("user").id, orgId, messageId),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agent-proposals/{messageId}/deny",
      tags,
      security,
      summary: "Say no to an agent's proposal of a new agent (who may create agents): the card stays, marked denied",
      request: { params: ProposalParams },
      responses: { 200: json(AgentProposal), ...errors },
    }),
    async (c) => {
      const { orgId, messageId } = c.req.valid("param");
      return c.json(await denyAgentProposal({ db, pubsub: adapters.pubsub }, c.get("user").id, orgId, messageId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agent-proposals/{messageId}/ask",
      tags,
      security,
      summary: "Send a proposed agent you can't create to whoever may (\"Pedir a um admin\", the right hand's cards)",
      description:
        "Only the person it was proposed for, once (409 `agent_proposal.asked`), while it is open. Each person who may create agents gets a waiting inbox entry (`change_request`) and may open the card from it.",
      request: { params: ProposalParams },
      responses: { 200: json(AgentProposal), ...errors },
    }),
    async (c) => {
      const { orgId, messageId } = c.req.valid("param");
      return c.json(await askAgentProposal({ db, pubsub: adapters.pubsub }, c.get("user").id, orgId, messageId), 200);
    },
  );

  const TeamParams = OrgParams.extend({ messageId: z.uuid() });
  const TeamCardResult = z
    .object({
      card: TeamProposalCard,
      noAi: z.array(z.uuid()).optional().openapi({
        description: "Agents created with nothing to think with yet: the app opens Connect AI for them.",
      }),
    })
    .openapi("TeamCardResult");
  const teamDeps = () => ({ db, pubsub: adapters.pubsub, gateway: deps.extras?.context?.gateway });

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/team-proposals/{messageId}/create",
      tags,
      security,
      summary: 'Create the whole team on the right hand\'s team card ("Criar o time", who may create agents)',
      description:
        "Its channels, agents, their channels and routines, its skills (admins) and the right hand's weekly check (who manages its routines), as you, in one transaction. A step that fails creates nothing: the card stays open with `error` (which step, and why). Created, the card carries `created` (for Desfazer and what was left out).",
      request: { params: TeamParams },
      responses: { 200: json(TeamCardResult), ...errors },
    }),
    async (c) => {
      const { orgId, messageId } = c.req.valid("param");
      return c.json(await createTeam(teamDeps(), c.get("user").id, orgId, messageId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/team-proposals/{messageId}/deny",
      tags,
      security,
      summary: "Dismiss the right hand's team card (whoever it was for, or who may create agents)",
      request: { params: TeamParams },
      responses: { 200: json(TeamCardResult), ...errors },
    }),
    async (c) => {
      const { orgId, messageId } = c.req.valid("param");
      return c.json(await denyTeam(teamDeps(), c.get("user").id, orgId, messageId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/team-proposals/{messageId}/undo",
      tags,
      security,
      summary: "Undo a team created from its card, within a day (whoever created it, or an admin)",
      description:
        "Its routines and skills go; its agents and the channels it created are archived. 409 `team_proposal.undo_expired` after a day.",
      request: { params: TeamParams },
      responses: { 200: json(TeamCardResult), ...errors },
    }),
    async (c) => {
      const { orgId, messageId } = c.req.valid("param");
      return c.json(await undoTeam(teamDeps(), c.get("user").id, orgId, messageId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/team-proposals/{messageId}/agents/{handle}",
      tags,
      security,
      summary: 'Adjust one agent on an open team card before the team is created ("Ajustar")',
      request: {
        params: TeamParams.extend({ handle: z.string().min(1).max(32) }),
        body: body(
          z.object({
            name: z.string().max(80).optional(),
            role: z.string().max(200).optional(),
            line: z.string().max(300).optional(),
            instructions: z.string().max(50_000).optional(),
            channel: z.string().max(81).optional(),
            firstTask: z.string().max(500).optional(),
          }),
        ),
      },
      responses: { 200: json(TeamCardResult), ...errors },
    }),
    async (c) => {
      const { orgId, messageId, handle } = c.req.valid("param");
      return c.json(
        await adjustTeamAgent(teamDeps(), c.get("user").id, orgId, messageId, handle, c.req.valid("json")),
        200,
      );
    },
  );

  const TEMPLATE_IDS = [DOUG_TEMPLATE, ...TEAM_TEMPLATES] as const;
  /**
   * The team templates' ids as the gallery gives them: without the Doug team (docs/adr/doug-0030-time-doug.md), which
   * one of the business ones at a time and is asked for apart (`?with=doug`). `TEMPLATE_IDS` stays the addressable ones.
   */
  const GALLERY_IDS = [...TEAM_TEMPLATES, DOUG_TEMPLATE] as const;

  const DougMember = z
    .object({
      handle: z.string().openapi({ description: "The template's handle, what `handles` names on `…/use`." }),
      name: z.string(),
      role: z.string(),
      line: z.string(),
      qg: z.enum(DOUG_QGS).nullable().openapi({ description: "Its HQ; null for the right hand." }),
      channel: z.string().nullable().openapi({ description: "The channel it would live in; null for the right hand." }),
      reportsTo: z.string().nullable().openapi({ description: "The template it reports to (`mark`), or null." }),
      needsComputer: z.boolean(),
      rightHand: z
        .boolean()
        .openapi({ description: "The workspace's right hand takes this role: no agent is made for it." }),
      routines: z.number().int().openapi({ description: "Its routines, all made paused." }),
      skills: z.number().int().openapi({ description: "Its house and third-party skills." }),
    })
    .openapi("DougTemplateMember");

  const TemplateView = z
    .object({
      id: z.enum(GALLERY_IDS),
      name: z.string(),
      sub: z.string(),
      description: z.string(),
      team: TeamProposalCard.shape.params,
      basic: z.boolean().optional().openapi({
        description:
          "A business's team kept in code, on a server that should make it of the Doug team and can't for now (docs/adr/doug-0136-sony-video-studio-and-encrypted-craft.md). Shown as a basic version; `use` takes `basic: true` for it.",
      }),
    })
    .openapi("TeamTemplate");

  const DougView = z
    .object({
      id: z.literal(DOUG_TEMPLATE),
      name: z.string(),
      sub: z.string(),
      description: z.string(),
      team: TeamProposalCard.shape.params,
      members: z.array(DougMember).openapi({
        description:
          "Every agent to check or uncheck, all checked by default. `team` lists those made with every one checked.",
      }),
      needsComputer: z.array(z.string()).openapi({
        description: "Handles of the agents that work on a computer, for the notice.",
      }),
      picks: z.record(z.enum(BUSINESSES), z.array(z.string())).openapi({
        description:
          "The handles each business type starts with (`doug` among them): the team step checks those of the type the company picked.",
      }),
      made: z.boolean().openapi({
        description:
          "This workspace has the Doug team already: using it, or a business type made of it, answers 409 `doug_team.made`.",
      }),
      present: z.array(z.string()).openapi({
        description:
          "The handles of the Doug team's agents this workspace has now (the right hand's while it holds the DOUG's role); the rest can be added (`add`).",
      }),
    })
    .openapi("DougTeamTemplate");

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/team-templates",
      tags,
      security,
      summary: 'The team templates ("See team templates"), in your language',
      description:
        "The business types, in a team's workspace; in a personal one, the areas of the person's life instead, whose agents live in their DM with the person and make no channel (ADR 0159). Any template's id can be used in either mode. The Doug team (docs/adr/doug-0030-time-doug.md) is not one of them: it needs a screen of its own, so `?with=doug` gives it apart, in `doug`, with each of its agents to check or uncheck. With `?with=doug` any member reads it (the Marketplace shows it to everyone), and `templates` is empty for who may not create agents.",
      request: {
        params: OrgParams,
        query: z.object({
          locale: z.string().max(20).optional(),
          with: z.enum(["doug"]).optional().openapi({ description: "Ask for the Doug team apart, in `doug`." }),
        }),
      },
      responses: {
        200: json(
          z.object({
            templates: z.array(TemplateView),
            doug: DougView.optional().openapi({ description: "With `?with=doug` only: the Doug team." }),
            dougUnavailable: z
              .object({
                cause: z.enum(DOUG_TEAM_TROUBLES),
                retrying: z.boolean().openapi({ description: "The server keeps asking by itself." }),
                nextTryAt: z.iso.datetime().optional().openapi({ description: "When it asks next, while it does." }),
              })
              .optional()
              .openapi({
                description:
                  "With `?with=doug` only, on a server that should offer the Doug team and can't for now: why. `doug` is then absent.",
              }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { locale, with: ask } = c.req.valid("query");
      const userId = c.get("user").id;
      const context = deps.extras?.context;
      // The Doug team is seen by every member, in the Marketplace too (docs/adr/doug-0051-team-by-business.md, addendum
      // 2026-12-09); the gallery and making a team stay with who may create agents.
      const creates = can(await requirePermission(db, userId, orgId, "read"), "create_agents");
      // While the team is away it is asked after again now, for whoever tries again, without holding them long. The
      // gallery waits for the same try: the first run reads both at once, and one answered before the texts open would
      // offer basic teams beside the Doug team itself (docs/adr/doug-0136-sony-video-studio-and-encrypted-craft.md).
      if (dougTeamTrouble() && creates && (ask === "doug" || !(await isPersonalWorkspace(db, orgId)))) {
        await Promise.race([retryDougTeam(), Bun.sleep(DOUG_RETRY_WAIT_MS)]);
      }
      const templates =
        creates || ask !== "doug" ? await listTeamTemplates({ db, context }, userId, orgId, locale) : [];
      if (ask !== "doug") return c.json({ templates }, 200);
      // Without the team's texts (`DOUG_TEAM_TEXTS`, docs/adr/doug-0063-protected-house-material.md) it is not offered,
      // and a server that should have them says why (docs/adr/doug-0136-sony-video-studio-and-encrypted-craft.md).
      const house = dougTextsState();
      if (house && house.state !== "ready") {
        const next = house.state === "waiting" ? house.nextTryAt : null;
        const dougUnavailable = {
          cause: house.cause,
          retrying: house.state === "waiting",
          ...(next ? { nextTryAt: next.toISOString() } : {}),
        };
        return c.json({ templates, dougUnavailable }, 200);
      }
      if (!dougTeamTextsLoaded()) return c.json({ templates }, 200);
      return c.json({ templates, doug: await dougTemplateView({ db, context }, userId, orgId, locale) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/team-templates/{templateId}/use",
      tags,
      security,
      summary: 'Create a template\'s team at once ("Criar o time")',
      description:
        "No model call, so it works on a billing hold too: the team is made, and its card in your DM with the right hand reads created, with Undo for a day (ADR 0155 §6). `state` is `pending` with the card's error when a step failed. `doug` (docs/adr/doug-0030-time-doug.md): the agents named in `handles` (every one when absent; `doug` is the right hand's role), a channel per HQ, every routine paused, the house skills given at once and the third-party ones installed after by a job; 400 `doug_team.unknown` for a handle it doesn't have, `doug_team.none` for none, 409 `doug_team.made` when this workspace already has it.",
      request: {
        params: OrgParams.extend({ templateId: z.enum(TEMPLATE_IDS) }),
        body: {
          ...body(
            z.object({
              locale: z.string().max(20).optional(),
              handles: z
                .array(z.string().max(40))
                .max(40)
                .optional()
                .openapi({ description: "The Doug team only: the templates' handles chosen (`members[].handle`)." }),
              activateProactive: z.boolean().optional().openapi({
                description: "The Doug team only: activate recommended specialist rondas and routines in 1 click.",
              }),
              add: z.boolean().optional().openapi({
                description:
                  "The Doug team only: add the chosen agents the workspace's Doug team lacks instead of refusing a team made already (409 `doug_team.made` only when none is missing).",
              }),
              basic: z.boolean().optional().openapi({
                description:
                  "A business template only: make the basic version its card showed (`basic` in the gallery), even if the Doug team has arrived meanwhile. While the team is on its way, only this makes one (409 `doug_team.away` without it).",
              }),
            }),
          ),
          required: false,
        },
      },
      responses: {
        200: json(
          z.object({
            channelId: z.uuid(),
            messageId: z.uuid(),
            state: z.enum(["pending", "creating", "created", "denied", "superseded", "undone"]),
            error: z
              .object({
                step: z.string(),
                reason: z.string(),
                status: z.number().int().optional(),
                code: z.string().optional(),
                params: z.record(z.string(), z.unknown()).optional(),
              })
              .nullable()
              .openapi({ description: "The step that failed and why, as the card keeps it; null once created." }),
            needsComputer: z
              .array(z.object({ agentId: z.uuid(), handle: z.string(), name: z.string() }))
              .optional()
              .openapi({
                description: "The Doug team only: its agents made that work on a computer, for the notice and Connect.",
              }),
            brandPending: z.boolean().optional().openapi({
              description: "The Doug team only: the onboarding's brand step waits (`PUT …/brand`).",
            }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, templateId } = c.req.valid("param");
      const context = deps.extras?.context;
      const input = c.req.valid("json");
      if (templateId === DOUG_TEMPLATE) {
        const out = await useDougTeam({ ...teamDeps(), context }, c.get("user").id, orgId, {
          handles: input?.handles ?? null,
          locale: input?.locale,
          activateProactive: input?.activateProactive,
          add: input?.add,
        });
        return c.json(out, 200);
      }
      const out = await useTeamTemplate(
        { ...teamDeps(), context },
        c.get("user").id,
        orgId,
        templateId,
        input?.locale,
        {
          basic: input?.basic,
        },
      );
      return c.json(out, 200);
    },
  );

  const BrandView = z
    .object({
      company: z.string(),
      tones: z.array(z.enum(BRAND_TONES)),
      tone: z.string().nullable(),
      site: z.string().nullable(),
      instagram: z.string().nullable().openapi({ description: "As `@handle`." }),
      audience: z.string().nullable(),
      files: z.array(z.object({ id: z.uuid(), title: z.string() })),
      links: z.array(z.string()),
    })
    .openapi("Brand");

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/brand",
      tags,
      security,
      summary: 'The workspace\'s brand ("Sua marca"), the tones to tap and whether the onboarding waits for it',
      description:
        "docs/adr/doug-0030-time-doug.md: the brand step follows the Doug team in the onboarding and is required there (`pending` until `PUT …/brand`). `brand`: what was said, null before. Any member reads it.",
      request: { params: OrgParams, query: z.object({ locale: z.string().max(20).optional() }) },
      responses: {
        200: json(
          z.object({
            pending: z.boolean(),
            brand: BrandView.nullable(),
            skillId: z.uuid().nullable().openapi({ description: "The workspace skill `marca`, once saved." }),
            tones: z.array(z.object({ id: z.enum(BRAND_TONES), label: z.string() })),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await getBrand(db, c.get("user").id, orgId, c.req.valid("query").locale), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/brand",
      tags,
      security,
      summary: 'Save the brand: the workspace skill "Marca <empresa>"',
      description:
        "Who manages agents. Creates or rewrites the workspace skill `marca` (a new version each time), in the sections the Doug team's ROSA, SONY, MAX and CHESS read, and gives it to them. `company` and a tone (`tones` and/or `tone`) are required (400 `brand.company_required`, `brand.tone_required`); `files` are Drive files (`POST …/artifacts/files` first) you can read (400 `brand.file_missing`).",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            company: z.string().max(120),
            tones: z.array(z.enum(BRAND_TONES)).max(10).optional(),
            tone: z.string().max(2000).nullable().optional().openapi({ description: "The tone in your own words." }),
            site: z.string().max(500).nullable().optional(),
            instagram: z.string().max(200).nullable().optional(),
            audience: z.string().max(2000).nullable().optional(),
            files: z.array(z.uuid()).max(20).optional(),
            links: z.array(z.string().max(500)).max(20).optional(),
          }),
        ),
      },
      responses: {
        200: json(z.object({ skillId: z.uuid(), brand: BrandView, pending: z.boolean() })),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const out = await saveBrand({ db, pubsub: adapters.pubsub }, c.get("user").id, orgId, c.req.valid("json"));
      return c.json(out, 200);
    },
  );

  /** The team's right hand's AIs (ADR 0137 §11): the caller's own (the default) or the workspace's. */
  const BrainScope = z.enum(["mine", "workspace"]).openapi({
    description:
      "The team's right hand only: `mine`, the caller's own AI for their DM with it (any member); `workspace`, what every DM thinks with while its person has none (admins). Ignored for other agents.",
  });

  const AgentParams = OrgParams.extend({ agentId: z.uuid() });

  const UsageQueueRow = z.object({
    runId: z.uuid(),
    kind: z.enum(["conversation", "routine", "work"]),
    channelId: z.uuid(),
    threadId: z.uuid().nullable(),
    channelKind: z.string(),
    channelName: z.string().nullable().openapi({ description: "Null for a DM." }),
    messageId: z.uuid().openapi({ description: 'What it answers ("Ver conversa" opens it).' }),
    askers: z
      .array(z.string())
      .openapi({ description: "Who asked (people's ids): the trigger's author, then who joined." }),
    since: z.string().openapi({ description: "When it first paused." }),
    after: z.object({ count: z.number().int(), names: z.array(z.string()) }).openapi({
      description: "What was posted in its conversation after it: how many messages, and by whom.",
    }),
    state: z.enum(["queued", "answering"]),
    title: z.string().nullable().openapi({ description: "A routine's or a long work's title." }),
    mayStop: z.boolean().openapi({ description: "The viewer may say not to run it (who asked, the owner, an admin)." }),
  });
  const UsageQueueClosedRow = z.object({
    runId: z.uuid(),
    channelId: z.uuid(),
    threadId: z.uuid().nullable(),
    channelKind: z.string(),
    channelName: z.string().nullable(),
    messageId: z.uuid().openapi({ description: "The skipped note." }),
    closed: z.object({
      reason: z.enum(["solved", "withdrawn", "task_canceled", "mixed"]),
      who: z
        .object({ name: z.string(), userId: z.string().optional(), agentId: z.string().optional() })
        .optional()
        .openapi({ description: "Who was credited: the asker (withdrawn), who answered, or who canceled the task." }),
      askers: z.array(z.string()).openapi({ description: "Who asked: they may answer it anyway." }),
      at: z.string(),
    }),
    continuedRunId: z.uuid().nullable().openapi({ description: "Someone asked it to answer anyway: that run." }),
    mayAnswer: z.boolean().openapi({
      description:
        'The viewer may press "Responder mesmo assim" (`POST …/runs/{runId}/continue`): who asked, the owner, an admin, for 7 days.',
    }),
  });
  const UsageQueue = z
    .object({
      agentId: z.uuid(),
      reason: z.enum(["plan", "budget"]).nullable(),
      plan: z.string().nullable(),
      resetsAt: z.string().nullable(),
      account: z.object({ id: z.uuid(), label: z.string() }).nullable().openapi({
        description:
          "A plan's line: the account it waits on, another than the agent's own when its run went on with the next account of the order (ADR 0041 §6); null: the computer's own sign-in, or a budget.",
      }),
      chain: z.number().int().nullable().openapi({
        description:
          "Every account of the order is at its limit: how many (`resetsAt` is when the first one resets); null otherwise.",
      }),
      sharedWith: z.array(z.uuid()).openapi({ description: "Other agents waiting in the same plan's line." }),
      rows: z.array(UsageQueueRow),
      hidden: z.number().int().openapi({ description: "Waiting in conversations the viewer can't read." }),
      mayStopAll: z.boolean().openapi({ description: "\"Don't run any\": the agent's owner and admins." }),
      closed: z.array(UsageQueueClosedRow).openapi({
        description: "Catch-ups skipped in the last day as already handled (ADR 0136), newest first.",
      }),
    })
    .openapi("UsageQueue");
  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/usage-queue",
      tags,
      security,
      summary: "What an agent picks up when its plan or budget is back, in order",
      description:
        "One row per conversation waiting on the agent's plan or budget (ADR 0118), people's first, then long work, then routines, each by when it first paused; the one answering now first. Rows only for conversations the viewer reads (`hidden` counts the rest). Refetch on `agent.status` events.",
      request: { params: AgentParams },
      responses: { 200: json(UsageQueue), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(await usageQueue(db, c.get("user").id, orgId, agentId), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/usage-queue/cancel",
      tags,
      security,
      summary: "Don't run anything waiting on the agent's plan or budget",
      description:
        "Every conversation, routine and long work waiting on the agent's plan or budget is stopped, each audited as a stop and its note saying it won't run. The agent's owner and admins.",
      request: { params: AgentParams },
      responses: {
        200: json(z.object({ canceled: z.number().int(), skipped: z.number().int() })),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(await cancelUsageQueue({ db, pubsub: adapters.pubsub }, c.get("user").id, orgId, agentId), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/ronda",
      tags,
      security,
      summary: "The agent's ronda: when it looks at the operation on its own, and how its last ones ended",
      description:
        "ADR 9004. `schedule` `off` when it has none or it is switched off; `recent` are its latest slots, newest first, with the code a passed slot ended with (`ronda_nothing`: nothing changed; `ronda_quiet`: nothing worth a run).",
      request: { params: AgentParams },
      responses: { 200: json(Ronda), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(await getRonda(db, c.get("user").id, orgId, agentId), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/agents/{agentId}/ronda",
      tags,
      security,
      summary: "Turn the agent's ronda on, change when it passes, or switch it off",
      description:
        "ADR 9004. Who manages agents, or the agent's owner. Turning it on makes you its person: it reports in your DM with the agent and reads only what you see. In your time zone (or the one given).",
      request: {
        params: AgentParams,
        body: body(
          z.object({
            schedule: z.enum(RONDA_SCHEDULES),
            timezone: z.string().max(64).optional(),
            // ADR 9004 §5: an API model its runs think with; null for the agent's own brain; absent keeps it.
            model: z.string().max(200).nullable().optional(),
            level: z.enum(PROACTIVITY_LEVELS).optional(),
            sources: RondaSourcesSchema,
          }),
        ),
      },
      responses: { 200: json(Ronda), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const actor = c.get("user").id;
      const { schedule, timezone, model, level, sources } = c.req.valid("json");
      const zone = await routineTimezone(db, actor, orgId, timezone);
      const out = await setRonda({ db, pubsub: adapters.pubsub }, actor, orgId, agentId, schedule, zone, model, {
        ...(level !== undefined ? { level } : {}),
        ...(sources !== undefined ? { sources } : {}),
      });
      deps.wakeWorkers?.();
      return c.json(out, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/memory-review",
      tags,
      security,
      summary: "Review the agent's memory in one batch: the plan, or the plan applied",
      description:
        "docs/adr/doug-0068-agent-as-cli-session.md, addendum 2026-11-27. Who manages the agent. A dry run unless `apply`: applied, it archives (never deletes) and merges duplicates, audited as `agent.memory_reviewed`; rules and how-tos it finds come back as suggestions for the instructions and the skills.",
      request: { params: AgentParams, body: body(z.object({ apply: z.boolean().optional() })) },
      responses: { 200: json(MemoryReview), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const actor = c.get("user").id;
      await requireAgentManager(db, actor, orgId, agentId);
      const gateway = deps.extras?.context?.gateway;
      const plan = await reviewAgentMemory(
        { db, ...(gateway ? { gateway } : {}) },
        { orgId, agentId, apply: c.req.valid("json").apply === true, actorId: actor },
      );
      return c.json(plan, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/routines/duplicates",
      tags,
      security,
      summary: "Find identical routines, and pause all but the oldest of each",
      description:
        "docs/adr/doug-0068-agent-as-cli-session.md, addendum 2026-11-27. Who manages agents. A dry run unless `apply`: identical means the same agent, prompt, target and trigger; applied, the others are paused (`duplicate`), audited as `routine.duplicates_paused`.",
      request: {
        params: OrgParams,
        body: body(z.object({ apply: z.boolean().optional(), agentId: z.uuid().optional() })),
      },
      responses: { 200: json(DuplicateRoutines), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const actor = c.get("user").id;
      await requirePermission(db, actor, orgId, "manage_agents");
      const { apply, agentId } = c.req.valid("json");
      return c.json(
        await pauseDuplicateRoutines(db, {
          orgId,
          apply: apply === true,
          actorId: actor,
          ...(agentId ? { agentId } : {}),
        }),
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/cli-session-default",
      tags,
      security,
      summary: "Whether new agents here start as CLI sessions",
      description:
        "docs/adr/doug-0068-agent-as-cli-session.md, addendum 2026-11-27. `server`: the server's `CLI_SESSION_DEFAULT`; `workspace`: null follows it, false keeps new agents off; `newAgents`: what a new agent gets now.",
      request: { params: OrgParams },
      responses: { 200: json(CliSessionDefault), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await getCliSessionDefault(db, c.get("user").id, orgId), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/cli-session-default",
      tags,
      security,
      summary: "Keep new agents here off CLI sessions, or follow the server",
      description: "Who manages agents. Existing agents never change. Audited.",
      request: { params: OrgParams, body: body(z.object({ workspace: z.boolean().nullable() })) },
      responses: { 200: json(CliSessionDefault), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await setCliSessionDefaultFor(db, c.get("user").id, orgId, c.req.valid("json").workspace), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/instructions/undo",
      tags,
      security,
      summary: "Undo an edit a CLI session made to its own instructions",
      description:
        "docs/adr/doug-0068-agent-as-cli-session.md §12. Who may edit the agent; `auditId` is the `agent.instructions_changed` row. Refused when the instructions changed since.",
      request: { params: AgentParams, body: body(z.object({ auditId: z.uuid() })) },
      responses: { 204: { description: "Undone" }, ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      await undoInstructionsEdit(db, c.get("user").id, orgId, c.req.valid("json").auditId);
      return c.body(null, 204);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/cli-session",
      tags,
      security,
      summary: "Whether the agent runs as a CLI session",
      description:
        "docs/adr/doug-0068-agent-as-cli-session.md. Who manages the agent. On, its computer brain keeps one session per conversation that owns the loop.",
      request: { params: AgentParams },
      responses: { 200: json(CliSession), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(await getCliSession(db, c.get("user").id, orgId, agentId), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/agents/{agentId}/cli-session",
      tags,
      security,
      summary: "Turn the agent's CLI session on or off",
      description:
        "docs/adr/doug-0068-agent-as-cli-session.md. Who manages the agent; audited as `agent.cli_session_changed`. Only its computer brain's turns change. `access`: `workspace` (a sensitive action always asks), `ask` (every change asks), `full` (its own approvals level).",
      request: {
        params: AgentParams,
        body: body(z.object({ on: z.boolean().optional(), access: z.enum(CLI_ACCESS_LEVELS).optional() })),
      },
      responses: { 200: json(CliSession), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(await setCliSession(db, c.get("user").id, orgId, agentId, c.req.valid("json")), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/lab-path",
      tags,
      security,
      summary: "Whether the agent runs on the lab path",
      description:
        "docs/adr/doug-0109-cheap-models-lab-path.md. Who manages the agent. On, its cheap API model (DeepSeek V4.1 Flash) runs as OpenCode's CLI session on its computer; its API model answers when the computer can't. `reason` says why it isn't on it and can't be now.",
      request: { params: AgentParams },
      responses: { 200: json(LabPathAgent), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(await getLabPath(db, c.get("user").id, orgId, agentId), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/agents/{agentId}/lab-path",
      tags,
      security,
      summary: "Put the agent on the lab path, or back on the API",
      description:
        "docs/adr/doug-0109-cheap-models-lab-path.md. Who manages the agent; audited as `agent.lab_path_changed`. On: moved now, whatever its workspace's mode says, or 409 `lab_path.unavailable` with the reason; it takes `acknowledge: true` (else 400 `lab_path.acknowledge`) because OpenCode's free models need no key and may train on what they are sent. An agent the workspace's default moved becomes this choice, which the workspace going off leaves be. Off: put back as it was, and the workspace's default leaves it there.",
      request: {
        params: AgentParams,
        body: body(z.object({ on: z.boolean(), acknowledge: z.boolean().optional() })),
      },
      responses: { 200: json(LabPathAgent), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(
        await setLabPath({ db, pubsub: adapters.pubsub }, c.get("user").id, orgId, agentId, c.req.valid("json")),
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/lab-path",
      tags,
      security,
      summary: "Where this workspace lets its cheap API models run as OpenCode",
      description:
        "docs/adr/doug-0109-cheap-models-lab-path.md. `server`: the server's `LAB_PATH_DEFAULT`; `workspace`: null follows it; `mode`: what applies here now.",
      request: { params: OrgParams },
      responses: { 200: json(LabPathSetting), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await getLabPathSetting(db, c.get("user").id, orgId), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/lab-path",
      tags,
      security,
      summary: "Let this workspace's cheap API models run as OpenCode, or keep them on the API",
      description:
        "docs/adr/doug-0109-cheap-models-lab-path.md. Who manages agents; audited as `organization.lab_path_changed`. `free` (with `acknowledge: true`, else 400 `lab_path.acknowledge`): each agent on a measured model moves at its next run (or now with `apply`), on OpenCode's free models, which need no key and may train on what they are sent. When the mode that applies is `off` (set here or by the server), the agents this default moved go back to the API; one moved with its own switch stays until someone puts it back; one put back on the API is never moved.",
      request: {
        params: OrgParams,
        body: body(z.object({ workspace: LabPathMode.nullable(), acknowledge: z.boolean().optional() })),
      },
      responses: { 200: json(LabPathSetting), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { workspace, acknowledge } = c.req.valid("json");
      return c.json(
        await setLabPathSetting({ db, pubsub: adapters.pubsub }, c.get("user").id, orgId, workspace, { acknowledge }),
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/lab-path/apply",
      tags,
      security,
      summary: "Move the agents that can run on the lab path now",
      description:
        "docs/adr/doug-0109-cheap-models-lab-path.md. Who manages agents; each one moved is audited. Needs the workspace's mode on. `skipped` names the agents with a measured model that stayed on the API, and why.",
      request: { params: OrgParams },
      responses: { 200: json(LabPathApplied), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await applyLabPath({ db, pubsub: adapters.pubsub }, c.get("user").id, orgId), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/agents/{agentId}",
      tags,
      security,
      summary: "Edit an agent",
      request: {
        params: AgentParams,
        body: body(
          AgentFields.partial().extend({
            handle: z.string().min(2).max(32).optional().openapi({
              description:
                "Its new @handle (admins): the one it leaves keeps reaching it. Taken by another agent (now or before) or a person: 409 `agent.handle_taken` with a free `suggestion`.",
            }),
            coordinator: z.boolean().optional().openapi({
              deprecated: true,
              description: "Ignored. Older apps send it: the team's coordinator (ADR 0093) is retired (ADR 0137).",
            }),
            acceptPlanTerms: z.boolean().optional().openapi({
              deprecated: true,
              description: "Ignored. Older apps send it when an agent on a plan replies to everyone.",
            }),
            liveCallNotes: z.string().max(1500).nullable().optional().openapi({
              description:
                "How it behaves on voice calls, on top of the base and the workspace's notes (docs/adr/doug-0006-live-voice.md §11). Its owner or an admin can change it.",
            }),
            mailLossSeen: z.array(z.uuid()).max(500).optional().openapi({
              deprecated: true,
              description: "Ignored. Older apps send it with `audience`.",
            }),
          }),
        ),
      },
      responses: { 200: json(Agent), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const {
        monthlyBudgetUsd,
        audience,
        editors,
        appearance,
        coordinator: _coordinator,
        acceptPlanTerms: _,
        mailLossSeen: _mailLossSeen,
        brakes,
        voice,
        houseVoice,
        geminiVoice,
        liveCallNotes,
        ...rest
      } = c.req.valid("json");
      const fields = {
        ...rest,
        ...(brakes ? { autonomyBrakes: brakes } : {}),
        monthlyBudgetNanoUsd: budget(monthlyBudgetUsd),
      };
      const actor = c.get("user").id;
      // Every part is decided against the agent as it is, then all are saved together (`editAgent`). Its voices and
      // call notes, its owner's too, after. A change of `audience` alone, from an older app, changes nothing.
      const changed = Object.values(fields).some((v) => v !== undefined);
      const voices =
        voice !== undefined || houseVoice !== undefined || geminiVoice !== undefined || liveCallNotes !== undefined;
      let editMachineRelevant = false;
      let agent =
        changed || editors || appearance !== undefined || !(voices || audience)
          ? await editAgent(
              { db, pubsub: adapters.pubsub },
              actor,
              orgId,
              agentId,
              {
                ...(changed ? { fields } : {}),
                editors,
                appearance,
              },
              {
                onResult: (res) => {
                  editMachineRelevant = res.machineRelevant;
                },
              },
            )
          : null;
      if (voice !== undefined)
        agent = await setAgentVoice(db, actor, orgId, agentId, voice, { pubsub: adapters.pubsub });
      if (houseVoice !== undefined)
        agent = await setAgentVoice(db, actor, orgId, agentId, houseVoice, {
          pubsub: adapters.pubsub,
          engine: "house",
        });
      if (geminiVoice !== undefined)
        agent = await setAgentVoice(db, actor, orgId, agentId, geminiVoice, {
          pubsub: adapters.pubsub,
          engine: "gemini",
        });
      if (liveCallNotes !== undefined)
        agent = await setAgentCallNotes(db, actor, orgId, agentId, liveCallNotes, { pubsub: adapters.pubsub });
      if (!agent) {
        await requirePermission(db, actor, orgId, "read");
        agent = await getAgent(db, orgId, agentId);
        if (!agent) throw new NotFoundError("Agent not found");
      }
      // Its computer shows its name and look (the desktop app, ADR 0036) and names its folder by its handle, and a new
      // owner may take its plan away. Suppressed on no-op or non-machine-relevant saves (doug-0093).
      if (agent.machineId && editMachineRelevant) {
        await publishMachineAgentsChanged(adapters.pubsub, orgId);
      }
      const [seesCost, brains, viewer, old, origin] = await Promise.all([
        canViewCost(db, actor, orgId),
        agentBrainLines(db, actor, orgId, [agent]),
        getMembership(db, actor, orgId),
        oldHandlesByAgent(db, orgId),
        marketplaceOriginForAgent(db, orgId, agent),
      ]);
      return c.json(
        {
          ...toAgent(agent, actor, seesCost, undefined, brains.get(agent.id), viewer, origin),
          previousHandles: old.get(agent.id) ?? [],
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/setup/{step}",
      tags,
      security,
      summary: "Confirm a step of a new agent's setup checklist",
      description:
        "Its owner or whoever manages agents chose (or skipped) one step of the checklist at the top of its chat (ADR 0155 §2). Confirming twice changes nothing; an agent with no checklist keeps none.",
      request: { params: AgentParams.extend({ step: SetupStep }) },
      responses: { 200: json(Agent), ...errors },
    }),
    async (c) => {
      const { orgId, agentId, step } = c.req.valid("param");
      const actor = c.get("user").id;
      await confirmSetupStep(db, actor, orgId, agentId, step);
      // Another device of theirs, or another admin, ticks the row at once.
      await publishAgentsChanged(adapters.pubsub, orgId);
      const agent = await getAgent(db, orgId, agentId);
      if (!agent) throw new NotFoundError("Agent not found");
      const [seesCost, brains, viewer, old, origin] = await Promise.all([
        canViewCost(db, actor, orgId),
        agentBrainLines(db, actor, orgId, [agent]),
        getMembership(db, actor, orgId),
        oldHandlesByAgent(db, orgId),
        marketplaceOriginForAgent(db, orgId, agent),
      ]);
      return c.json(
        {
          ...toAgent(agent, actor, seesCost, undefined, brains.get(agent.id), viewer, origin),
          previousHandles: old.get(agent.id) ?? [],
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/agents/{agentId}/setup",
      tags,
      security,
      summary: "Close a new agent's setup checklist for good",
      description:
        "Its owner or whoever manages agents closed the checklist card (ADR 0155 §2, addendum 2026-12-08): it never shows again, on its page or in its chat, whatever steps are left. The steps stay as they were. Closing twice changes nothing.",
      request: { params: AgentParams },
      responses: { 200: json(Agent), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const actor = c.get("user").id;
      await closeSetup(db, actor, orgId, agentId);
      // Another device of theirs, or another admin, stops showing the card at once.
      await publishAgentsChanged(adapters.pubsub, orgId);
      const agent = await getAgent(db, orgId, agentId);
      if (!agent) throw new NotFoundError("Agent not found");
      const [seesCost, brains, viewer, old, origin] = await Promise.all([
        canViewCost(db, actor, orgId),
        agentBrainLines(db, actor, orgId, [agent]),
        getMembership(db, actor, orgId),
        oldHandlesByAgent(db, orgId),
        marketplaceOriginForAgent(db, orgId, agent),
      ]);
      return c.json(
        {
          ...toAgent(agent, actor, seesCost, undefined, brains.get(agent.id), viewer, origin),
          previousHandles: old.get(agent.id) ?? [],
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/audience/mail-loss",
      tags,
      security,
      deprecated: true,
      summary: "Always empty: an agent's audience is no longer chosen",
      description:
        "Every agent answers the whole team (docs/adr/doug-0201-agents-answer-the-whole-team.md), so no audience takes a mailbox from it. Older apps still ask before saving one.",
      request: { params: AgentParams, body: body(z.object({ audience: AgentAudience })) },
      responses: {
        200: json(
          z.object({
            mailboxes: z.array(
              z.object({
                accountId: z.uuid(),
                address: z.string(),
                ownerUserId: z.string().nullable(),
                ownerName: z.string().nullable(),
              }),
            ),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      await requirePermission(db, c.get("user").id, c.req.valid("param").orgId, "read");
      return c.json({ mailboxes: [] }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/agents/{agentId}",
      tags,
      security,
      summary: "Archive an agent (or delete it for good with ?purge=true)",
      description:
        "Deleting (ADR 0082) is permanent and works on archived agents too: its instructions, memory, routines, grants, budget, channels and login on its computer go, its work stops and its DMs close; its messages, usage and audit rows stay, named by a tombstone that frees its handle. Owners and admins.",
      request: { params: AgentParams, query: z.object({ purge: z.stringbool().optional() }) },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const actor = c.get("user").id;
      if (c.req.valid("query").purge) {
        const hub = deps.extras?.sandbox?.machines?.hub ?? null;
        await deleteAgent({ db, pubsub: adapters.pubsub, hub, mail: adapters.mail }, actor, orgId, agentId);
        return c.body(null, 204);
      }
      await archiveAgent(db, actor, orgId, agentId, adapters.pubsub);
      await publishMachineAgentsChanged(adapters.pubsub, orgId);
      return c.body(null, 204);
    },
  );

  // ── Its real photo (like a person's): whoever may change its look; the org's members see it ──────────────────
  const photos = { db, blobs: adapters.platformBlobs, pubsub: adapters.pubsub };
  const photoTooLarge = (c: Context) => apiError(c, 413, "agent_photo.too_large", "The image can be up to 5 MB");
  app.use("/organizations/:orgId/agents/:agentId/photo", async (c, next) =>
    c.req.method === "PUT"
      ? bodyLimit({ maxSize: AGENT_PHOTO_LIMITS.maxBytes + MULTIPART_SLACK_BYTES, onError: photoTooLarge })(c, next)
      : next(),
  );
  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/agents/{agentId}/photo",
      tags,
      security,
      summary:
        "Set the agent's real photo (multipart `file`: JPEG, PNG or WebP up to 5 MB, told by its bytes; metadata is removed). Its owner or who manages agents.",
      request: {
        params: AgentParams,
        body: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: z.object({ file: z.any().openapi({ type: "string", format: "binary" }) }),
            },
          },
        },
      },
      responses: {
        200: json(z.object({ photo: z.string() })),
        413: errorResponse("The image is too large (`agent_photo.too_large`)"),
        429: errorResponse("Too many photo changes"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const file: unknown = c.req.valid("form").file;
      if (!(file instanceof File)) throw new ValidationError("Send the image in the field file", "agent_photo.file");
      if (file.size > AGENT_PHOTO_LIMITS.maxBytes) return photoTooLarge(c);
      const limit = await adapters.rateLimiter.consume(`agent-photo:${agentId}`, { limit: 20, windowMs: 3600_000 });
      if (!limit.allowed) return apiError(c, 429, "rate_limited", "Too many photo changes. Try again later.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      return c.json(await setAgentPhoto(photos, c.get("user").id, orgId, agentId, bytes), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/agents/{agentId}/photo",
      tags,
      security,
      summary: "Remove the agent's photo (back to its drawn look). Its owner or who manages agents.",
      request: { params: AgentParams },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      await removeAgentPhoto(photos, c.get("user").id, orgId, agentId);
      return c.body(null, 204);
    },
  );
  // The photo's file, for the org's members. The name is a content hash: cached for good.
  app.get("/organizations/:orgId/agents/:agentId/photo/:file", async (c) =>
    imageFile(
      await agentPhotoFile(
        { db, blobs: adapters.platformBlobs },
        c.get("user").id,
        c.req.param("orgId"),
        c.req.param("agentId"),
        c.req.param("file"),
      ),
    ),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agents/{agentId}/unarchive",
      tags,
      security,
      summary: "Bring an archived agent back to the team (who manages agents); a deleted one never comes back",
      request: { params: AgentParams },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      await unarchiveAgent(db, c.get("user").id, orgId, agentId, { pubsub: adapters.pubsub });
      await publishMachineAgentsChanged(adapters.pubsub, orgId);
      return c.body(null, 204);
    },
  );

  // ── Agent groups (ADR 0083) ───────────────────────────────────────────────
  // Every write answers with every group and tells the workspace's open apps (`agent.groups`).
  const groups = { db, pubsub: adapters.pubsub };
  const Groups = z.object({
    groups: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        agentIds: z.array(z.uuid()).openapi({ description: "Its agents in order (archived ones left out)." }),
        color: z.string().openapi({ description: "One of the roles' colors." }),
        icon: z.string().openapi({ description: "One of the roles' icons." }),
        leadUserId: z.string().nullable().openapi({ description: "Who leads the setor (ADR 0148)." }),
        backupUserId: z.string().nullable().openapi({ description: "Who covers for the lead." }),
        instructions: z.string().openapi({ description: "Standing instructions shared by every agent in this group." }),
      }),
    ),
  });
  const GroupLook = {
    color: z.string().max(20).optional(),
    icon: z.string().max(40).optional(),
  };
  const GroupInstructions = z.string().max(GROUP_INSTRUCTIONS_MAX);
  const GroupParams = OrgParams.extend({ groupId: z.uuid() });
  const GroupName = z.string().trim().min(1).max(80);

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agent-groups",
      tags,
      security,
      summary: "The workspace's groups of agents, in order; an agent is in one at most",
      request: { params: OrgParams },
      responses: { 200: json(Groups), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json({ groups: await listAgentGroups(db, c.get("user").id, orgId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agent-groups",
      tags,
      security,
      summary: "Add a group after the others, with these agents in it in order (owners and admins)",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            name: GroupName,
            agentIds: z.array(z.uuid()).max(200).optional(),
            ...GroupLook,
            instructions: GroupInstructions.optional(),
          }),
        ),
      },
      responses: { 201: json(Groups, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json({ groups: await createAgentGroup(groups, c.get("user").id, orgId, c.req.valid("json")) }, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/agent-groups/{groupId}",
      tags,
      security,
      summary:
        "Rename a group, move it among the groups (`index`), or set its color, icon, lead, substitute or instructions (owners and admins)",
      request: {
        params: GroupParams,
        body: body(
          z.object({
            name: GroupName.optional(),
            index: z.number().int().min(0).optional(),
            ...GroupLook,
            leadUserId: z.string().min(1).max(200).nullable().optional(),
            backupUserId: z.string().min(1).max(200).nullable().optional(),
            instructions: GroupInstructions.optional(),
          }),
        ),
      },
      responses: { 200: json(Groups), ...errors },
    }),
    async (c) => {
      const { orgId, groupId } = c.req.valid("param");
      return c.json(
        { groups: await updateAgentGroup(groups, c.get("user").id, orgId, groupId, c.req.valid("json")) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/agent-groups/{groupId}",
      tags,
      security,
      summary: "Delete a group; its agents go back to no group (who manages every agent in it)",
      request: { params: GroupParams },
      responses: { 200: json(Groups), ...errors },
    }),
    async (c) => {
      const { orgId, groupId } = c.req.valid("param");
      return c.json({ groups: await deleteAgentGroup(groups, c.get("user").id, orgId, groupId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/agent-lines",
      tags,
      security,
      summary:
        "Set who agents report to (Responde a), in order, all or none: one agent, a setor's agents, or Desfazer with what came back (who manages agents)",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            changes: z
              .array(z.object({ agentId: z.uuid(), reportsToAgentId: z.uuid().nullable() }))
              .min(1)
              .max(200),
          }),
        ),
      },
      responses: {
        200: json(
          z.object({
            previous: z
              .array(z.object({ agentId: z.uuid(), reportsToAgentId: z.uuid().nullable() }))
              .openapi({ description: "What the changed agents reported to before: send it back to undo." }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      return c.json(await setReportsTo(groups, c.get("user").id, orgId, c.req.valid("json").changes), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/agents/{agentId}/group",
      tags,
      security,
      summary:
        "Move an agent into a group (at `index` among its agents, else at the end) or out of any (owners and admins)",
      request: {
        params: AgentParams,
        body: body(z.object({ groupId: z.uuid().nullable(), index: z.number().int().min(0).optional() })),
      },
      responses: { 200: json(Groups), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      return c.json(
        { groups: await moveAgentToGroup(groups, c.get("user").id, orgId, agentId, c.req.valid("json")) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/usage",
      tags,
      security,
      summary: "Tokens and cost per agent this month",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ usage: z.array(Usage) })), ...errors },
    }),
    async (c) => {
      const rows = await usageSummary(db, c.get("user").id, c.req.valid("param").orgId);
      return c.json(
        { usage: rows.map(({ costNanoUsd, ...r }) => ({ ...r, costUsd: nanoUsdToUsd(costNanoUsd) })) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/brain-machines",
      tags,
      security,
      summary:
        '"Quem pensa" for an agent still being created: every computer of the workspace with what it offers (Claude Code, Codex). Admins (who create agents).',
      request: { params: OrgParams },
      responses: { 200: json(z.object({ machines: z.array(BrainMachine) })), ...errors },
    }),
    async (c) => {
      const machines = await newAgentBrainMachines({ db }, c.get("user").id, c.req.valid("param").orgId);
      return c.json({ machines }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agents/{agentId}/brain",
      tags,
      security,
      summary:
        "\"Quem pensa\" (ADR 0032): the model (API), Claude Code or Codex on its computer and the model, with what its computer offers. An admin or the agent's owner; the team's right hand's `mine`, any member.",
      request: { params: AgentParams, query: z.object({ scope: BrainScope.optional() }) },
      responses: { 200: json(AgentBrain), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const scope = c.req.valid("query").scope ?? "mine";
      return c.json(await getAgentBrain({ db }, c.get("user").id, orgId, agentId, scope), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/agents/{agentId}/brain",
      tags,
      security,
      summary:
        "Choose who thinks for the agent (an admin or the agent's owner; audited); only what its computer has can be chosen. Who thinks for an agent never changes whom it answers.",
      request: {
        params: AgentParams,
        body: body(
          z.object({
            scope: BrainScope.optional(),
            brain: BrainKind.optional(),
            model: z.string().max(80).nullable().optional().openapi({
              description:
                "Claude Code: `fable`, `opus`, `sonnet`, `haiku`, a Claude model id or one of a coding plan's models by id (`@dougbot/providers/plans`; another account runs `sonnet` for it); Codex: a model name; `auto` (each run picks the tier). Null = the brain's default; omitted = keep (reset when the brain changes).",
            }),
            fallback: z.boolean().optional().openapi({
              deprecated: true,
              description: "Ignored: the API never stands in for a computer that stops answering. Older apps send it.",
            }),
            extraUsage: z.boolean().optional().openapi({
              deprecated: true,
              description:
                "Ignored: long work follows the plan's paid extra usage on the agent's owner's own plan (ADR 0118). Older apps send it.",
            }),
            onlyOwner: z.boolean().optional().openapi({
              description:
                "The team's right hand alone (ADR 0059 §5): true, its team conversations don't think with its owner's plan. Ignored for any other agent, which answers the whole team.",
            }),
            acceptPlanTerms: z.boolean().optional().openapi({
              deprecated: true,
              description: "Ignored. Older apps send it with `onlyOwner: false`.",
            }),
            account: z.uuid().nullable().optional().openapi({
              description:
                "An account on the agent's computer of the brain's kind (ADR 0041); null = the computer's own sign-in; omitted = keep (cleared when the brain kind changes). One of the agent's owner's accounts, chosen by its owner or an admin (`account.not_owner`), or anyone's there that serves the whole workspace (`account.lent` in the audit).",
            }),
            moveAccount: z.boolean().optional().openapi({
              description: "The account thinks for another agent (`account.in_use`): take it from that one (audited).",
            }),
            accountPinned: z.boolean().optional().openapi({
              description:
                "\"Só esta conta\" (ADR 0041 §6): true, at its plan's limit it waits for its own account; false, it goes on with the next account of the order. Omitted = keep. Ignored for the team's right hand's `mine`.",
            }),
            fallbackMode: AgentFallbackMode.optional().openapi({
              description:
                "Per-agent multi-LLM fallback mode: `inherit` (follow workspace/owner order), `custom` (strictly follow `fallbacks`), or `pinned` (primary only). Omitted = keep.",
            }),
            fallbacks: z.array(AgentFallbackInput).max(AGENT_FALLBACKS_MAX).optional().openapi({
              description:
                "Ordered fallback providers and/or computer plans (`#2..#8`) evaluated in `custom` mode. Omitted = keep existing list.",
            }),
            effort: BrainEffortSetting.nullable()
              .optional()
              .openapi({ description: "`auto` = picked per run; null = the CLI's default; omitted = keep." }),
            speed: BrainSpeed.optional().openapi({ description: "Omitted = keep." }),
            contextTokens: ContextLimit.nullable().optional().openapi({
              description:
                "The most context it reads, any brain (Claude Code and Codex compact there, the API brain drops old tool results); null = its model's window; omitted = keep.",
            }),
            autoCompact: z.boolean().optional().openapi({
              description: "Whether automatic context compaction runs; omitted = keep.",
            }),
            routineBrain: ContextBrainSetting.nullable().optional(),
            handoffBrain: ContextBrainSetting.nullable().optional(),
            brainChain: AgentBrainChain.nullable().optional(),
          }),
        ),
      },
      responses: { 200: json(AgentBrain), ...errors },
    }),
    async (c) => {
      const { orgId, agentId } = c.req.valid("param");
      const input = c.req.valid("json");
      let saveResult = { changed: true, machineRelevant: true };
      const view = await setAgentBrain(
        { db },
        c.get("user").id,
        orgId,
        agentId,
        {
          ...input,
          scope: input.scope ?? "mine",
        },
        {
          onResult: (res) => {
            saveResult = res;
          },
        },
      );
      // No-op saves emit nothing; model/effort/speed-only edits update the UI without churning runners (doug-0093).
      if (saveResult.machineRelevant) await publishMachineAgentsChanged(adapters.pubsub, orgId);
      if (saveResult.changed) await publishAgentsChanged(adapters.pubsub, orgId);
      return c.json(view, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/ai-cockpit",
      tags,
      security,
      summary: "Load accounts, slot roles, guardrails, computers, and the Agent × Context matrix in one call",
      request: { params: OrgParams },
      responses: { 200: json(AiCockpit), ...errors },
    }),
    async (c) => {
      const cockpit = await getAiCockpit({ db }, c.get("user").id, c.req.valid("param").orgId);
      return c.json(cockpit, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/ai-cockpit/batch",
      tags,
      security,
      summary: "Batch-update chat, routine, handoff, reserve chain, or context limits across selected agents",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            agentIds: z.array(z.uuid()).min(1).max(100),
            patch: z.object({
              chat: z
                .object({
                  brain: BrainKind.optional(),
                  model: z.string().max(80).nullable().optional(),
                  apiModel: z.string().max(80).optional(),
                  credentialId: z.uuid().nullable().optional(),
                  account: z.uuid().nullable().optional(),
                  moveAccount: z.boolean().optional(),
                  effort: BrainEffortSetting.nullable().optional(),
                  speed: BrainSpeed.optional(),
                  onlyOwner: z.boolean().optional(),
                })
                .optional(),
              routineBrain: ContextBrainSetting.nullable().optional(),
              handoffBrain: ContextBrainSetting.nullable().optional(),
              brainChain: AgentBrainChain.nullable().optional(),
              contextTokens: ContextLimit.nullable().optional(),
              onlyOwner: z.boolean().optional(),
            }),
          }),
        ),
      },
      responses: {
        200: json(
          z.object({
            updatedIds: z.array(z.uuid()),
            skipped: z.array(z.object({ agentId: z.uuid(), reason: z.string() })),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const res = await batchSetAiCockpit(
        { db, pubsub: adapters.pubsub },
        c.get("user").id,
        c.req.valid("param").orgId,
        c.req.valid("json"),
      );
      return c.json(res, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/ai-cockpit/simulate",
      tags,
      security,
      summary: "Dry-run stand-in queue simulation for an agent and context (0 tokens, read-only)",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            agentId: z.uuid(),
            context: z.enum(["chat", "routine", "handoff"]).optional(),
          }),
        ),
      },
      responses: {
        200: json(
          z.object({
            agentId: z.string(),
            agentName: z.string(),
            context: z.enum(["chat", "routine", "handoff"]),
            outcome: z.enum(["ready", "stand_in", "waiting", "blocked"]),
            source: z.enum(["subscription", "free_model", "paid_api", "house_ai", "none"]),
            accountId: z.string().nullable(),
            accountLabel: z.string().nullable(),
            accountKind: z.union([BrainKind, z.literal("house_ai")]).nullable(),
            machineName: z.string().nullable(),
            provider: z.string().nullable(),
            model: z.string().nullable(),
            effort: z.string().nullable(),
            chainSteps: z.array(
              z.object({
                slotIndex: z.number().int(),
                kind: z.enum(["account", "own_signin", "api", "house_ai"]),
                accountId: z.string().nullable(),
                accountLabel: z.string(),
                accountKind: z.union([BrainKind, z.literal("house_ai")]),
                machineName: z.string().nullable(),
                provider: z.string().nullable(),
                model: z.string().nullable(),
                effort: z.string().nullable(),
                usedPercent: z.number().nullable(),
                ceilingPercent: z.number().nullable(),
                status: z.enum([
                  "selected",
                  "skipped_ceiling",
                  "skipped_limited",
                  "skipped_paused",
                  "skipped_offline",
                  "skipped_blocked_paid_api",
                  "skipped_policy",
                  "available_backup",
                ]),
                reason: z.string().optional(),
              }),
            ),
            reason: z.string(),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const { agentId, context } = c.req.valid("json");
      const status = aiStatusDeps(deps);
      const res = await simulateAgentBrain(
        { db, machines: status.machines, gateway: status.gateway },
        { orgId, userId: c.get("user").id, agentId, context },
      );
      return c.json(res, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/agent-setup",
      tags,
      security,
      summary:
        'What a new agent starts thinking with (ADR 0094): the last "Quem pensa" someone saved or used on other agents, with its Autonomia, as it stands now. Whoever creates agents.',
      request: { params: OrgParams },
      responses: { 200: json(z.object({ setup: NewAgentSetup.nullable() })), ...errors },
    }),
    async (c) => {
      const setup = await getNewAgentSetup({ db }, c.get("user").id, c.req.valid("param").orgId);
      return c.json({ setup }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/agent-setup",
      tags,
      security,
      summary:
        'Use one agent\'s "Quem pensa" and its Autonomia on these agents (ADR 0094), each by its own rules: who may change it, whose plan thinks for it. Each change is audited as its own (`agent.brain`, `agent.mission_command_approval`, `via: setup`); `preview` says what each would do and keeps nothing. Applied, it is what new agents start with.',
      request: {
        params: OrgParams,
        body: body(
          z.object({
            setup: AgentSetup,
            agentIds: z.array(z.uuid()).min(1).max(SETUP_AGENTS_MAX),
            preview: z.boolean().optional(),
          }),
        ),
      },
      responses: { 200: json(z.object({ results: z.array(AgentSetupResult) })), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const input = c.req.valid("json");
      const results = await applyAgentSetup({ db }, c.get("user").id, orgId, input);
      // Their computers hear which account each agent thinks with now (system mode lends the folders by it).
      if (!input.preview && results.some((r) => r.status === "applied")) {
        await publishMachineAgentsChanged(adapters.pubsub, orgId);
        await publishAgentsChanged(adapters.pubsub, orgId);
      }
      return c.json({ results }, 200);
    },
  );

  return app;
}
