import {
  type Adapters,
  type BrainTurnRequest,
  type CliMcpEngine,
  createFfmpegAvatarGif,
  createFfmpegImagePreview,
  createFfmpegLightCopy,
  createFfmpegVideoCopies,
  createFfmpegVideoEvidence,
  createFfmpegVideoGlance,
  createFfmpegVideoMeasurer,
  createGarageStorageHost,
  createGoogleDriveBackup,
  type ErrorReporter,
  type S3Fetch,
  type SpeechFetch,
  STREAM_CLOSE,
  type StorageHost,
} from "@dougbot/adapters";
import { type Config, connectorOAuthApps, githubAppConfig, mcpCallerIdentity } from "@dougbot/config";
import type { Database } from "@dougbot/db";
import {
  AGENT_PICTURE_JOB,
  AntigravityBrain,
  APP_FAULT_HINT,
  type ArtifactDeps,
  type AudioBankHit,
  type AudioBankQuery,
  agentPicturePollHandler,
  agentScopeFromDb,
  approvalsLevelOf,
  asksOf,
  authorizeStream,
  BRAVE_SEARCH_NANO_USD,
  type BrainTurn,
  blockSpecAt,
  bunGeminiSocket,
  bunHouseSocket,
  bunSideband,
  COMPOSIO_RELAY_FORWARD_JOB,
  CodexBrain,
  type ContextDeps,
  CursorBrain,
  cliMcpPolicyForTurn,
  composioConnectorsOf,
  composioRelayForwardHandler,
  connectOverHttp,
  connectOverHttpWith,
  connectorMediaLinks,
  createAgentGifPoster,
  createAgentStyleToolSource,
  createApprovalGrantToolSource,
  createApprovalRequestToolSource,
  createArtifactToolSource,
  createAskAgentToolSource,
  createAskUserToolSource,
  createBlobStoreResolver,
  createBlockToolSource,
  createBrandToolSource,
  createBrowserHandoffToolSource,
  createBrowserLive,
  createBrowserToolSource,
  createCalendarToolSource,
  createChatToolSource,
  createClaudeCodeBrain,
  createCliPrewarm,
  createCoAuthorToolSource,
  createConnectionRequestToolSource,
  createConnectorToolSource,
  createContextToolSource,
  createCrmToolSource,
  createDashboardToolSource,
  createDatabaseToolSource,
  createDesignReviewToolSource,
  createDesktopControl,
  createDesktopPointers,
  createDesktopToolSource,
  createDeviceToolSource,
  createDougWallet,
  createEgressFetch,
  createEgressRelay,
  createFeedbackToolSource,
  createFilePickToolSource,
  createFindAgentToolSource,
  createFixedIp,
  createFollowUpToolSource,
  createGitHubAppSettings,
  createGitToolSource,
  createGoalToolSource,
  createHandOffToolSource,
  createHistoryToolSource,
  createImpactToolSource,
  createInterruptAgentToolSource,
  createIssueToolSource,
  createJevJudge,
  createJevKey,
  createJobHandlers,
  createKanbanToolSource,
  createLiveDocs,
  createLiveFileToolSource,
  createLlmJudge,
  createMachineHub,
  createMacToolSource,
  createMailToolSource,
  createMarketplaceToolSource,
  createMediaGenerationToolSource,
  createMediaToolSource,
  createMeetingHubToolSource,
  createMeetingToolSource,
  createMissionHooks,
  createMissionRunToolSource,
  createMissionToolSource,
  createModelGateway,
  createNativeConnectorToolSource,
  createPassToolSource,
  createPeopleToolSource,
  createPermissionToolSource,
  createPersonAppsToolSource,
  createPersonBrowserToolSource,
  createPhoneToolSource,
  createPlaceToolSource,
  createPortalToolSource,
  createProductHelpToolSource,
  createPurchaseToolSource,
  createReactToolSource,
  createRelayVoice,
  createRelayVoiceClient,
  createReleaseAsksToolSource,
  createSandboxToolSource,
  createSayNowToolSource,
  createScheduleToolSource,
  createSectorCardToolSource,
  createSessionScreening,
  createSetStatusToolSource,
  createSetupToolSource,
  createSignatureToolSource,
  createSkillToolSource,
  createSpeechSettings,
  createStageToolSource,
  createStreamBroker,
  createSupportToolSource,
  createT3CodeToolSource,
  createTeamIncidentsToolSource,
  createTeamStatusToolSource,
  createTeamUsageToolSource,
  createToolGateway,
  createUsageToolSource,
  createVaultToolSource,
  createVideoAudioBankToolSource,
  createVideoReviewToolSource,
  createVideoTemplateToolSource,
  createWalletAlerts,
  createWalletCharges,
  createWalletSpeechEngine,
  createWebTaskToolSource,
  createWebToolSource,
  createWebWallet,
  createWhatsAppToolSource,
  createWikiToolSource,
  createWithdrawRequestToolSource,
  createWorkspaceToolSource,
  createWorkToolSource,
  creditsAt,
  DevinBrain,
  deliverToApp,
  deviceWaitHooks,
  type EmailArt,
  emailArtAt,
  envSpeechEngines,
  FIRECRAWL_SCRAPE_NANO_USD,
  feedbackDestination,
  type GatewayEmbeddings,
  type GitProxyDeps,
  GOOGLE_TEXT_SEARCH_NANO_USD,
  GrokBrain,
  getAgentCached,
  gptLiveOwnKey,
  HOUSE_GPT_LIVE_NANO_USD_PER_MINUTE,
  type HouseAi,
  type HouseVoiceDeps,
  hasOwnerPhoneLine,
  hubBrainLink,
  INTEGRATION_DELIVERY_JOB,
  isAgentesCloud,
  type JobDeps,
  type Judge,
  KiroBrain,
  type LiveDeps,
  type LiveVoiceDeps,
  locksTurn,
  MACHINE_CALIBRATION_JOB,
  type MailDeps,
  type McpConnect,
  MEDIA_POLL_JOB,
  MERCURY_NAVIGATOR,
  type MediaDeps,
  type MeetingDeps,
  type MeetingHubDeps,
  machineCalibrationHandler,
  mediaPollHandler,
  messageRouter,
  missionTurnPermissions,
  notifyOwnerOnBudget,
  OpencodeBrain,
  officeLiveExporter,
  outboundFetch,
  type PhoneDeps,
  phoneEngineOf,
  platformCapJudge,
  platformCapReached,
  postPersonMessage,
  prepareAgentCode,
  publicHttpsFetch,
  publishUserEvent,
  queueBudgetEmail,
  type ResolveHost,
  RIGHT_HAND_TURN,
  ROUTER_QUIET_MS,
  type RunExecutorDeps,
  reauthorizeStream,
  recheckStream,
  releaseRunPhones,
  reportLodiLaneErrors,
  type SandboxDeps,
  type ScheduleReader,
  type ServerBrowser,
  type SkillDeps,
  type StorageDeps,
  setLiveExporter,
  setWorkOrgCap,
  shareSavedFile,
  smallModelFor,
  standingJudge,
  streamClosed,
  type ToolSource,
  type VaultDeps,
  type VideoReviewDeps,
  type VoiceDeps,
  type WalletCharges,
  type WalletViewDeps,
  WEB_SEARCH_TOOL,
  type WhatsAppAgentDeps,
  walletRelayModelAccess,
  warmAgentBrowser,
  webSearchOf,
  withComposio,
  withJudgeFallback,
  withJudgmentLog,
  withoutFinance,
} from "@dougbot/engine";
import { createOpenAIEmbeddings, createVoyageEmbeddings, type ModelProvider, modelInfo } from "@dougbot/providers";
import { LIVE_VOICE_NANO_USD_PER_SECOND } from "@dougbot/providers/live-voice";
import { createLocalAppsToolSource } from "../../../packages/engine/src/local-apps/tools";
import { type AppleTokenRevoker, appleTokenRevoker } from "./auth";
import { marketplaceFeedSourceOf } from "./marketplace-feed";
import { peopleUrl } from "./people-url";
import { hookConfig, whatsappMeta, whatsappVoiceOut } from "./routes/app/context";
import { WHATSAPP_NEW_CHATS_PER_NUMBER } from "./routes/app/whatsapp";
import { createS3AudioBankSearcher } from "./routes/wallet-relay/audio-bank";
import type { WalletRelayServiceDeps } from "./routes/wallet-relay/kit";
import { relayHouseVoiceKey } from "./routes/wallet-relay/voice";
import { runnerBundleSha256 } from "./runner-bundle";
import { version } from "./version";

/** Why `/api/terminal` closes (with 4404) where sessions are screened (ADR 0076 §7). */
export const NO_TERMINAL = "no_terminal";

export interface EngineOptions {
  db: Database;
  config: Config;
  adapters: Adapters;
  modelProviders: Record<string, ModelProvider>;
  /** Tests: extra tool sources, in-process MCP, fake HTTP, fake embeddings. */
  toolSources?: ToolSource[];
  mcpConnect?: McpConnect;
  /** Revokes Apple tokens at an account's deletion (ADR 0035); absent: from `config`. */
  appleRevoke?: AppleTokenRevoker;
  http?: typeof fetch;
  embeddings?: GatewayEmbeddings;
  /** Latency measurements from runs (logged by the server). */
  onTiming?(name: string, ms: number, attrs: Record<string, unknown>): void;
  /** Tests: fake TypeSafe transport. */
  jevFetch?: typeof fetch;
  /** Where DougBot's connector relay hands Composio's events on (tests); default: public addresses only. */
  composioRelayFetch?: typeof fetch;
  /** Where an integration app's webhooks go (ADR 0251; tests); default: public addresses only. */
  integrationFetch?: typeof fetch;
  /**
   * Tests: how long a person's message waits for their next one before the router decides, or before the run it
   * started makes its first model call (`ROUTER_QUIET_MS`).
   */
  routerQuietMs?: number;
  /** Tests: a fake judge (no model calls for "is this a stop?" and the like). */
  judge?: Judge;
  /** Tests: a fake schedule reader (no model calls for "toda segunda às 9h" and the like). */
  schedules?: ScheduleReader;
  /** Tests: fake S3 server and DNS for org buckets. */
  s3Fetch?: S3Fetch;
  /** Tests: a fake storage server (`STORAGE_HOST_*`). */
  storageHost?: StorageHost;
  /** Tests: fake speech providers. */
  speechFetch?: SpeechFetch;
  /** The Meetings hub's connected calendars, in place of the connections' (tests; docs/adr/doug-0127-meetings-hub.md). */
  meetingCalendarClients?: MeetingHubDeps["calendarClients"];
  resolveHost?: ResolveHost;
  /** Per-run stage breakdown (debug log). */
  onRunProfile?: RunExecutorDeps["onRunProfile"];
  /** Tests: a fake GitHub (git smart HTTP and REST) for the git proxy and tools. */
  github?: { gitUrl: string; apiUrl: string; fetch: typeof fetch };
  /** Tests: this process's replica id for the machine hub (default: random). */
  replicaId?: string;
  /** Tools on demand (ADR 0043; default on). Tests turn it off: every granted tool is listed. */
  toolsOnDemand?: boolean;
  /** Where emails get their pictures (`emailArtFor` at boot); default: linked from `PUBLIC_URL`'s `/email/`. */
  emailArt?: EmailArt;
  log?: {
    info(message: string, data?: Record<string, unknown>): void;
    warn(message: string, data?: Record<string, unknown>): void;
    error?(message: string, data?: Record<string, unknown>): void;
  };
  /** Error reports (ADR 0104) for failures nothing logs: learning's (`reportLearnFailure`). */
  errors?: ErrorReporter;
  /** The Doug's browser on this server (docs/adr/doug-0062-doug-server-browser.md); absent: none. */
  serverBrowser?: ServerBrowser | null;
  /** Firecrawl Local on this server (docs/adr/doug-0113-firecrawl-local.md); absent: none. */
  firecrawlLocal?: { readonly url: string } | null;
}

/**
 * Wires the engine the same way for the server and the tests: Model Gateway
 * (budgets, embeddings), Tool Gateway (connectors + context tools + extra
 * sources), context deps (summaries, reflection), and the job handlers.
 */
export function buildEngine(o: EngineOptions) {
  const { db, config, adapters } = o;
  const keyWrappers = [adapters.keyWrapper, ...adapters.legacyKeyWrappers];
  const metaGateway = whatsappMeta(o.http);
  // The wallet a house key's service may charge (docs/adr/doug-0135-doug-wallet.md §2): only the one this server reaches
  // itself. Through DougBot's wallet relay a server never charges; the relay meters what it serves.
  const directWallet = adapters.zimMedia && adapters.zimMedia.mode !== "relay" ? adapters.zimMedia : null;
  // Doug Wallet (docs/adr/doug-0135-doug-wallet.md §6, §7): the metered calls' charges where this server reaches the
  // wallet itself, and the one wallet every house service asks before it answers.
  const walletCharges: WalletCharges | null = directWallet
    ? createWalletCharges({ db, media: directWallet, ...(o.log ? { log: o.log } : {}) })
    : null;
  const dougWallet = adapters.zimMedia
    ? createDougWallet({
        mode: directWallet ? "direct" : "relay",
        db,
        media: adapters.zimMedia,
        relay: adapters.walletRelay ?? null,
        charges: walletCharges,
        // Direct servers: whether each service's house key is here, one line per service in the ADR's order (§8). The
        // predicates run on each question, so one may read what is built further down. A feature changes only its line.
        served: {
          // Images and videos (§8.1).
          media: () => true,
          // The fixed IP (§8.1).
          "fixed-ip": () => Boolean(adapters.zimMedia?.proxy),
          // The house voice (§8.2).
          "house-voice": () => Boolean(config.EMPIRIO_API_KEY),
          // GPT-Live on the house key (§8.3).
          "gpt-live": () => Boolean(config.LIVE_VOICE_OPENAI_KEY),
          // Jev on this server's own key (§8.4).
          jev: () => jevKey.own(),
          // The reserve AI (§8.5).
          "house-ai": () => Boolean(config.HOUSE_AI_DEEPSEEK_KEY),
          // The navigator of `web_task` (§8.5).
          navigator: () => Boolean(config.NAVIGATOR_OPENROUTER_KEY || config.INCEPTION_API_KEY),
          // Speech to text on the environment's engines (§8.6).
          speech: () => speechEnvEngines.length > 0,
          // The WhatsApp agent's voice notes (§8.6).
          tts: () => Boolean(config.ELEVENLABS_API_KEY),
          // Web search (§8.7).
          "web-search": () => Boolean(config.BRAVE_SEARCH_API_KEY),
          // Page reading (§8.7).
          "web-scrape": () => Boolean(config.FIRECRAWL_API_KEY),
          // Places (§8.7).
          places: () => Boolean(config.GOOGLE_PLACES_API_KEY),
          // Gemini Live on the house key (addendum 2026-12-11).
          "gemini-live": () => Boolean(config.LIVE_VOICE_GEMINI_KEY),
          // The house phone line (addendum 2026-12-11).
          "phone-call": () => Boolean(config.PHONE_SERVICE_URL && config.PHONE_SERVICE_SECRET),
        },
        // Who tops the wallet up hears it runs low and ran out, once per crossing (addendum 2026-12-06).
        observe: createWalletAlerts({ db, pubsub: adapters.pubsub, ...(o.log ? { log: o.log } : {}) }).observe,
      })
    : null;
  // Who pays each service and its price, for the wallet's page (§9). Each service's feature fills its own entries where
  // it is wired below (`walletOwn.jev = …`), so no two features touch the same lines.
  const walletOwn: NonNullable<WalletViewDeps["own"]> = {};
  const walletPlatform: NonNullable<WalletViewDeps["platform"]> = {};
  const walletPrice: NonNullable<WalletViewDeps["price"]> = {};
  const wallet: WalletViewDeps | null = dougWallet
    ? { db, wallet: dougWallet, own: walletOwn, platform: walletPlatform, price: walletPrice }
    : null;
  // What each service router of the wallet relay needs (§5), filled where each service is wired below
  // (`walletRelayServices.jev = …`); a router without its slot serves nothing.
  const walletRelayServices: WalletRelayServiceDeps = {};
  const audioBankOff = config.SONY_AUDIO_BANK_URL === "off";
  const s3AudioBank = audioBankOff ? null : createS3AudioBankSearcher(config);
  if (s3AudioBank) walletRelayServices.audioBank = s3AudioBank;
  // GIFs for installations without a GIPHY key (addendum 2026-12-11): this server's own, where it reaches the wallet
  // itself; whether it has a key now is asked on every request.
  if (directWallet && adapters.gifs) walletRelayServices.gifs = { gifs: adapters.gifs };
  // This server's meeting bot for other installations' Google Meet calls (docs/adr/doug-0126-meeting-bot.md, addendum
  // 2026-12-15), as many at once as its operator lends.
  if (directWallet && adapters.meeting && config.WALLET_RELAY_MEETINGS > 0)
    walletRelayServices.meetings = { bridge: adapters.meeting, atOnce: config.WALLET_RELAY_MEETINGS };
  const audioBankRelay = !audioBankOff && !s3AudioBank ? (dougWallet?.relay ?? null) : null;
  const tuning = { kinds: config.EMBEDDINGS_KINDS, queryTimeoutMs: config.EMBEDDINGS_QUERY_TIMEOUT_MS };
  const embeddings: GatewayEmbeddings | undefined =
    o.embeddings ??
    (config.EMBEDDINGS_PROVIDER === "voyage" && config.VOYAGE_API_KEY
      ? {
          provider: createVoyageEmbeddings({ model: config.EMBEDDING_MODEL }),
          apiKey: config.VOYAGE_API_KEY,
          ...tuning,
        }
      : config.EMBEDDINGS_PROVIDER === "openai" && config.EMBEDDINGS_URL
        ? {
            provider: createOpenAIEmbeddings({ url: config.EMBEDDINGS_URL, model: config.EMBEDDING_MODEL }),
            apiKey: config.EMBEDDINGS_API_KEY ?? "",
            ...tuning,
          }
        : undefined);
  // The house AI (docs/adr/doug-0047-house-ai.md): with the server's DeepSeek key and the credit wallet, or on a server
  // that reaches the wallet through DougBot's relay, through the relay while it serves it (doug-0135 §8.5). Doug
  // Wallet's switch for it stops it too.
  const relayModels = dougWallet?.relay ? walletRelayModelAccess(dougWallet.relay) : null;
  const houseWalletOn = dougWallet ? (orgId: string) => dougWallet.on(orgId, "house-ai") : undefined;
  const house: HouseAi | null =
    config.HOUSE_AI_DEEPSEEK_KEY && directWallet
      ? {
          apiKey: config.HOUSE_AI_DEEPSEEK_KEY,
          media: directWallet,
          ...(houseWalletOn ? { walletOn: houseWalletOn } : {}),
          ...(o.log ? { log: o.log } : {}),
        }
      : dougWallet && relayModels
        ? {
            relay: {
              served: () => dougWallet.served("house-ai"),
              baseURL: (orgId) => relayModels.baseURL("house", orgId),
              key: relayModels.key,
            },
            media: dougWallet.media,
            ...(houseWalletOn ? { walletOn: houseWalletOn } : {}),
            ...(o.log ? { log: o.log } : {}),
          }
        : null;
  const gateway = createModelGateway({
    db,
    keyWrappers,
    providers: o.modelProviders,
    platformCredentials: adapters.platformCredentials,
    house,
    // The Doug's navigator (docs/adr/doug-0062-doug-server-browser.md): the server's OpenRouter key for it, else the
    // workspace's, else, on a server on DougBot's wallet relay, the relay paid by the workspace's wallet (doug-0135 §8.5).
    navigatorKey: config.NAVIGATOR_OPENROUTER_KEY ?? null,
    navigatorInceptionKey: config.INCEPTION_API_KEY ?? null,
    navigatorRelay:
      dougWallet && relayModels
        ? {
            ready: async (orgId) => (await dougWallet.ready(orgId, "navigator")) === "ready",
            baseURL: (orgId) => relayModels.baseURL("navigator", orgId),
            key: relayModels.key,
            // Mercury where the relay says it runs it (addendum 2026-12-11).
            models: async () =>
              (await dougWallet.relay?.services())?.services.find((s) => s.id === "navigator")?.models ?? [],
          }
        : null,
    // On a `direct` server the server's navigator key is paid by each workspace's wallet (doug-0135 §8.5, addendum
    // 2026-12-09): the extension's and the Doug's navigator run on Doug · Automático without a key of the workspace's.
    navigatorWallet:
      dougWallet && walletCharges && (config.NAVIGATOR_OPENROUTER_KEY || config.INCEPTION_API_KEY)
        ? {
            ready: async (orgId) => (await dougWallet.ready(orgId, "navigator")) === "ready",
            charge: ({ orgId, costNanoUsd, key }) =>
              walletCharges.charge({ wallet: orgId, service: "navigator", costNanoUsd, key }),
          }
        : null,
    onBudgetThreshold: async (e) => {
      await notifyOwnerOnBudget(adapters.pubsub, db)(e);
      await queueBudgetEmail(db, config.PUBLIC_URL, e);
    },
    embeddings,
    errors: o.errors,
    ...(o.log ? { log: o.log } : {}),
  });
  const context: ContextDeps = {
    db,
    gateway,
    search: adapters.search,
    summaryModel: config.SUMMARY_MODEL,
    cheapModels: { openai: config.OPENAI_CHEAP_MODEL },
    pubsub: adapters.pubsub,
    judge: o.judge,
    schedules: o.schedules,
    errors: o.errors,
    reflect: {
      everyMessages: config.REFLECT_EVERY_MESSAGES,
      idleMinutes: config.REFLECT_IDLE_MINUTES,
      maxPerThread: config.REFLECT_MAX_PER_THREAD,
    },
    learn: {
      maxPerAgentDay: config.LEARN_MAX_PER_AGENT_DAY,
      minToolCalls: config.LEARN_MIN_TOOL_CALLS,
      skillAfter: config.LEARN_SKILL_AFTER,
    },
  };
  // The installation's Jev key (ADR 0073): `TYPESAFE_API_KEY`, else the one its owner adds in Settings.
  const jevKey = createJevKey({
    db,
    keyWrapper: adapters.keyWrapper,
    keyWrappers,
    envKey: config.TYPESAFE_API_KEY,
    fetch: o.jevFetch,
    // DougBot's courtesy week (docs/adr/doug-0105-jev-courtesy-relay.md): never through this server itself.
    relayUrl: jevRelayOn(config) ? config.JEV_RELAY_URL : null,
    // Doug Wallet (docs/adr/doug-0135-doug-wallet.md §8.4): each workspace's wallet answers where the installation has no
    // key of its own, and on a `direct` server pays a workspace's Jev past its platform cap.
    wallet: dougWallet,
    ...(directWallet ? { platformCap: (orgId: string) => platformCapReached(db, orgId) } : {}),
  });
  // The wallet's page (§9): a key or week of the installation's own pays every workspace's Jev; on a `direct` server
  // the platform pays a workspace's under its cap; a judgment costs a fraction of a credit, so no price is shown.
  walletOwn.jev = async () => !directWallet && (await jevKey.view()).source !== null;
  walletPlatform.jev = async (orgId) => Boolean(directWallet) && jevKey.own() && !(await platformCapReached(db, orgId));
  walletPrice.jev = async () => null;
  // The relay's `jev/systemone` (§8.4), served with this server's own key.
  walletRelayServices.jev = { jevKey, ...(o.jevFetch ? { fetch: o.jevFetch } : {}) };
  // The small model that routes and judges on an organization's keys (ADR 0074): the deployment's own on a
  // Claude or an OpenAI key, the catalog's routing pick on the others.
  const smallModels = { anthropic: config.ROUTER_MODEL, openai: config.OPENAI_CHEAP_MODEL };
  // Semantic judgments (stop requests, hand-offs, permission changes): Jev while the installation has its key,
  // with the org's small model as fallback (also past a workspace's platform AI for the month, ADR 0079).
  if (!context.judge) {
    const llmJudge = createLlmJudge({
      gateway,
      resolveModel: (orgId) => smallModelFor({ db, gateway }, orgId, smallModels),
    });
    // Each judge kept on its own, so a fallback's answer and the failure that led to it are both on record
    // (docs/adr/doug-0135-jev-outcomes.md).
    context.judge = withJudgeFallback(
      withJudgmentLog(
        platformCapJudge(
          db,
          createJevJudge({
            key: jevKey,
            gateway,
            timeoutMs: config.JEV_TIMEOUT_MS,
            visionModel: config.JEV_VISION_MODEL,
            fetch: o.jevFetch,
          }),
          (orgId) => jevKey.paysPastCap(orgId),
        ),
        db,
      ),
      withJudgmentLog(llmJudge, db),
      (orgId) => (orgId === undefined ? jevKey.usable() : jevKey.forOrg(orgId).usable()),
    );
  }
  // Screenshots go only to Jev's vision model: with a fake judge (tests) nothing looks at them.
  // Per workspace: its Doug Wallet may pay Jev where the installation has no key (docs/adr/doug-0135-doug-wallet.md §8.4).
  const vision = o.judge ? undefined : (orgId: string) => jevKey.forOrg(orgId).usable();
  // Nothing is judged for a workspace on hold or suspended: Jev bills the server, not the workspace.
  context.judge = standingJudge(db, context.judge);
  // Services through Composio (ADR 0107) share the mailboxes' client and its per-workspace count of calls.
  const composio = composioConnectorsOf(adapters.mail);
  const connectorDeps = {
    db,
    keyWrappers,
    oauthApps: connectorOAuthApps(config),
    publicUrl: config.PUBLIC_URL,
    http: o.http,
    connect: withComposio(o.mcpConnect ?? connectOverHttp, composio),
    composio,
  };
  const storage: StorageDeps = {
    db,
    keyWrappers,
    platform: adapters.platformBlobs,
    provided: providedStorage(config, o.storageHost),
    fetch: o.s3Fetch,
    resolveHost: o.resolveHost,
  };
  // What agents (and the reviews they send from) read of the portal: never a client's finance (ADR 9001 §21).
  const agentsPortal = adapters.approvalPortal ? withoutFinance(adapters.approvalPortal) : null;
  const artifacts: ArtifactDeps = {
    db,
    blobs: createBlobStoreResolver(storage),
    pubsub: adapters.pubsub,
    portal: agentsPortal,
  };
  // Phone calls (docs/adr/doug-0035-phone-calls.md): owner's custom line or the built-in house calling service.
  const phone: PhoneDeps = {
    db,
    pubsub: adapters.pubsub,
    keyWrapper: adapters.keyWrapper,
    keyWrappers,
    publicUrl: config.PUBLIC_URL,
    // Doug Wallet (direct on Cloud, relay on self-host): read for balance and pricing in both modes; direct charging
    // runs only when `mode !== "relay"`, while self-host calls are metered and charged by the relay (`relay` below).
    media: adapters.zimMedia ?? null,
    walletOn: dougWallet ? (orgId: string) => dougWallet.on(orgId, "phone-call") : null,
    // A call paid in credits reserves its limit as a voice session does (docs/adr/doug-0135-doug-wallet.md §6).
    charges: directWallet ? (dougWallet?.charges ?? null) : null,
    houseLine:
      config.PHONE_SERVICE_URL && config.PHONE_SERVICE_SECRET
        ? { url: config.PHONE_SERVICE_URL.replace(/\/+$/, ""), token: config.PHONE_SERVICE_SECRET }
        : null,
    // DougBot's house line through the wallet relay, for a server without one of its own that reaches the wallet
    // through the relay (docs/adr/doug-0135-doug-wallet.md, addendum 2026-12-11).
    relay: (() => {
      const relayClient = dougWallet?.mode === "relay" ? dougWallet.relay : null;
      if (!relayClient || !dougWallet) return null;
      return {
        url: relayClient.url,
        served: () => dougWallet.served("phone-call"),
        ready: (orgId: string) => dougWallet.ready(orgId, "phone-call"),
        request: (orgId: string, path: string, init: { method: string; body?: unknown; timeoutMs: number }) =>
          relayClient.request(path, {
            org: orgId,
            method: init.method,
            ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
            timeoutMs: init.timeoutMs,
          }),
      };
    })(),
    blobs: artifacts.blobs,
    log: o.log,
  };
  // The relay's house line for other installations, where this server has one and reaches the wallet itself.
  if (directWallet && config.PHONE_SERVICE_URL && config.PHONE_SERVICE_SECRET)
    walletRelayServices.phone = {
      houseLine: { url: config.PHONE_SERVICE_URL.replace(/\/+$/, ""), token: config.PHONE_SERVICE_SECRET },
      publicUrl: config.PUBLIC_URL,
    };
  walletOwn["phone-call"] = (orgId) => hasOwnerPhoneLine({ db }, orgId);
  walletPrice["phone-call"] = async (pricing, orgId) => {
    const engine = await phoneEngineOf({ db }, orgId);
    if (engine === "qwen") {
      const perMinute = (await adapters.zimMedia?.catalog())?.calls?.qwen?.creditsPerMinute;
      return typeof perMinute === "number" && perMinute > 0 ? { unit: "minute", credits: perMinute } : null;
    }
    const credits = Math.ceil(creditsAt(HOUSE_GPT_LIVE_NANO_USD_PER_MINUTE, pricing));
    return credits > 0 ? { unit: "minute", credits } : null;
  };
  const media: MediaDeps = {
    db,
    zimMedia: adapters.zimMedia ?? null,
    artifacts,
    observeWallet: dougWallet?.observe ?? null,
  };
  const measurePage = o.serverBrowser?.measurePage?.bind(o.serverBrowser);
  const pageWork = o.serverBrowser?.pageWork?.bind(o.serverBrowser);
  // Videos agents send for the team's review (docs/adr/doug-0007-video-review.md); voice notes use the speech chain.
  const videoReviews: VideoReviewDeps = {
    db,
    pubsub: adapters.pubsub,
    artifacts,
    engines: () => speech.chain(),
    // Links to a piece in Review, which people open: never a loopback address when the server has another one.
    publicUrl: peopleUrl(config),
    // A light copy of every version for phones, where ffmpeg is installed (the image has it).
    lightCopy: createFfmpegLightCopy(),
    // Light slide previews for design reviews, made once and cached beside the artifact version.
    imagePreview: createFfmpegImagePreview(),
    portal: agentsPortal,
    // Where a person is told of the changes asked of them: the workspace's WhatsApp numbers (doug-0012 §11). With no
    // gateway too: a number of Meta's Cloud API needs none.
    whatsapp: { db, gateway: adapters.whatsapp ?? null, metaGateway, keyWrappers },
    // A designer agent's piece is measured in the server's browser before the team sees it (doug-0010, 2026-12-09).
    pageMeasurer: measurePage ? { measurePage, ...(pageWork ? { pageWork } : {}) } : null,
    // An editor's master is copied from disk; its approved final gets a backup copy when one is set (doug-0012).
    videoCopies: createFfmpegVideoCopies(),
    // A reference measured and an edit checked before review, in code (doug-0007 addendum 2026-12-15). Not in this
    // server's own tests: they send stand-in bytes as videos, which the check would refuse as unreadable wherever the
    // machine has ffmpeg (the engine's tests check the gate with a measurer of their own).
    videoMeasurer: config.NODE_ENV === "test" ? null : createFfmpegVideoMeasurer(),
    videoEvidence: config.NODE_ENV === "test" ? null : createFfmpegVideoEvidence(),
    backup:
      config.BACKUP_GOOGLE_DRIVE_FOLDER_ID &&
      config.BACKUP_GOOGLE_DRIVE_CLIENT_ID &&
      config.BACKUP_GOOGLE_DRIVE_CLIENT_SECRET &&
      config.BACKUP_GOOGLE_DRIVE_REFRESH_TOKEN
        ? createGoogleDriveBackup({
            folderId: config.BACKUP_GOOGLE_DRIVE_FOLDER_ID,
            clientId: config.BACKUP_GOOGLE_DRIVE_CLIENT_ID,
            clientSecret: config.BACKUP_GOOGLE_DRIVE_CLIENT_SECRET,
            refreshToken: config.BACKUP_GOOGLE_DRIVE_REFRESH_TOKEN,
          })
        : null,
  };
  // The fixed Brazilian IP (docs/adr/doug-0075-ip-fixo.md): rented from the credit wallet, where this server has one.
  const fixedIp = createFixedIp({
    db,
    media: adapters.zimMedia?.proxy ?? null,
    walletKnown: () => adapters.zimMedia?.known?.() ?? true,
    keyWrappers,
    hub: () => machineHub,
    log: o.log,
  });
  // External meeting bot (docs/adr/doug-0126-meeting-bot.md): optional behind `MEETING_BRIDGE_URL`.
  // `speech` is attached below once `createSpeechSettings` is built, matching `artifacts.speech`.
  const meetings: MeetingDeps = {
    db,
    bridge: adapters.meeting ?? null,
    pubsub: adapters.pubsub,
    keyWrapper: adapters.keyWrapper,
    keyWrappers,
    speech: null,
    artifacts,
    fixedIpUpstream: (orgId) => fixedIp.upstream(orgId),
    fixedIpAvailable: Boolean(adapters.zimMedia?.proxy),
    maxDurationMin: config.MEETING_MAX_DURATION_MIN,
    lobbyTimeoutSec: config.MEETING_LOBBY_TIMEOUT_SEC,
    // The minutes and follow-ups of the Meetings hub (docs/adr/doug-0127-meetings-hub.md, phase 2): the workspace's
    // small model through the Model Gateway, billed and recorded as a summary; none, and code writes them.
    completeSummary: async (orgId, system, prompt) => {
      const model = await smallModelFor({ db, gateway }, orgId, smallModels);
      if (!model) return null;
      const result = await gateway.complete({
        orgId,
        kind: "summary",
        model,
        system,
        messages: [{ role: "user", content: prompt }],
        maxTokens: 4096,
        effort: "none",
        signal: AbortSignal.timeout(60_000),
      });
      return result.text;
    },
    log: o.log,
  };
  // The Meetings hub (docs/adr/doug-0127-meetings-hub.md): each person's agenda from DougBot's calendar and their
  // connected calendars, scheduling, and the meeting bot's auto-join. Works without the bridge (no joining then).
  const meetingsHub: MeetingHubDeps = {
    db,
    keyWrapper: adapters.keyWrapper,
    keyWrappers,
    pubsub: adapters.pubsub,
    publicUrl: config.PUBLIC_URL,
    connectors: connectorDeps,
    ...(o.meetingCalendarClients ? { calendarClients: o.meetingCalendarClients } : {}),
    meetings,
    log: o.log,
  };
  // Agents' computers (ADR 0025): connected machines, through the hub that holds their sockets.
  const machineHub = createMachineHub({
    db,
    pubsub: adapters.pubsub,
    replicaId: o.replicaId,
    readyEmail: adapters.email.delivers ? { publicUrl: config.PUBLIC_URL, gateway } : null,
    errors: o.errors,
    egressUpstream: (orgId) => fixedIp.upstream(orgId),
    egressUpstreamFailed: (orgId) => void fixedIp.failing(orgId).catch(() => undefined),
    runnerSha256: runnerBundleSha256(config.WEB_DIR),
  });
  // An agent's pictures drawn on a ChatGPT or Gemini plan go through the computers (docs/adr/doug-0159).
  media.machines = machineHub;
  // Live files (ADR 0196): the documents this process hosts, for people's sockets and for agents' tools, which may run
  // in any process. A change crosses processes through the database and pub/sub, so it names this one (`replicaId`).
  const liveDeps: LiveDeps = {
    ...artifacts,
    pubsub: adapters.pubsub,
    replicaId: machineHub.replicaId,
    // To the server's log (nowhere in tests), errors as errors where that log has them.
    log: {
      info: (message: string, data?: Record<string, unknown>) => o.log?.info(message, data),
      warn: (message: string, data?: Record<string, unknown>) => o.log?.warn(message, data),
      error: (message: string, data?: Record<string, unknown>) => (o.log?.error ?? o.log?.warn)?.(message, data),
    },
  };
  const live = createLiveDocs(liveDeps);
  // Live files' downloads as Excel, PowerPoint, CSV and PDF, versions included (ADR 0198).
  setLiveExporter(officeLiveExporter);
  const workspaceComputer =
    config.MACHINE_PROVISIONING === "external" ? { billing: Boolean(config.BILLING_URL) } : undefined;
  const sandbox: SandboxDeps = {
    db,
    machines: { hub: machineHub },
    workspaceComputer,
    // Git through our proxy (ADR 0024): the computer never gets a GitHub token.
    git: { publicUrl: config.PUBLIC_URL, secret: config.AGENTES_SECRET },
    publicUrl: config.PUBLIC_URL,
  };
  // Missions (ADR 0029): their executors' MCP calls and reconnects come through the hub.
  const missionDeps = {
    pubsub: adapters.pubsub,
    hub: machineHub,
    artifacts,
    search: context,
    publicUrl: config.PUBLIC_URL,
    judge: context.judge,
  };
  // The server's GitHub App (ADR 0156): `GITHUB_APP_*`, else the one its owner made from Settings, read on every call
  // (through the getters below), so one made or removed there works without a restart.
  const githubApp = createGitHubAppSettings({
    db,
    keyWrapper: adapters.keyWrapper,
    keyWrappers,
    env: githubAppConfig(config),
  });
  const githubHttp = o.github ? { apiUrl: o.github.apiUrl, fetch: o.github.fetch } : undefined;
  const githubAppAccess = {
    app: () => githubApp.current(),
    http: githubHttp ?? { apiUrl: "https://api.github.com", fetch: o.http ?? fetch },
  };
  const gitProxy: GitProxyDeps = {
    db,
    secret: config.AGENTES_SECRET,
    connectors: connectorDeps,
    upstream: o.github,
    get app() {
      return githubApp.current();
    },
  };
  // Skills read from their links (installing, updating): private repositories through the workspace's GitHub.
  const skillDeps: SkillDeps = {
    db,
    blobs: artifacts.blobs,
    fetch: o.http,
    resolveHost: o.resolveHost,
    github: {
      connectors: connectorDeps,
      get app() {
        return githubApp.current();
      },
    },
    pubsub: adapters.pubsub,
  };
  // The Vault (ADR 0144): built-in items sealed with the installation's key wrapper, plus the external sources
  // (1Password, Bitwarden, a module's) the adapters bring.
  const vault: VaultDeps = {
    db,
    keyWrapper: adapters.keyWrapper,
    keyWrappers,
    sources: adapters.vaultSources ?? {},
    pubsub: adapters.pubsub,
  };
  // Web search, page reading and places paid by Doug Wallet (docs/adr/doug-0135-doug-wallet.md §8.7): through DougBot's
  // relay on a server with no key of its own for them; on a server with the house keys they stay the operator's.
  const webWallet = createWebWallet(dougWallet);
  {
    const direct = dougWallet?.mode === "direct";
    const house = {
      "web-search": Boolean(config.BRAVE_SEARCH_API_KEY),
      "web-scrape": Boolean(config.FIRECRAWL_API_KEY),
      places: Boolean(config.GOOGLE_PLACES_API_KEY),
    };
    const own = {
      "web-search": Boolean(config.BRAVE_SEARCH_API_KEY || config.SEARXNG_URL),
      "web-scrape": Boolean(o.firecrawlLocal || config.FIRECRAWL_API_KEY || config.FIRECRAWL_URL),
      places: Boolean(config.GOOGLE_PLACES_API_KEY),
    };
    const costs = {
      "web-search": { unit: "query", nanoUsd: BRAVE_SEARCH_NANO_USD },
      "web-scrape": { unit: "page", nanoUsd: FIRECRAWL_SCRAPE_NANO_USD },
      places: { unit: "query", nanoUsd: GOOGLE_TEXT_SEARCH_NANO_USD },
    };
    for (const id of ["web-search", "web-scrape", "places"] as const) {
      // A house key on a direct server is the operator's (platform); any other key or server here is the workspace's.
      walletPlatform[id] = async () => direct && house[id];
      walletOwn[id] = async () => own[id] && !(direct && house[id]);
      walletPrice[id] = async (pricing) => ({ unit: costs[id].unit, credits: creditsAt(costs[id].nanoUsd, pricing) });
    }
    walletRelayServices.web = {
      braveKey: config.BRAVE_SEARCH_API_KEY,
      firecrawlKey: config.FIRECRAWL_API_KEY,
      googlePlacesKey: config.GOOGLE_PLACES_API_KEY,
      ...(o.resolveHost ? { resolveHost: o.resolveHost } : {}),
    };
  }
  // The agent's own browser on its connected computer (ADR 0040): `browser:use`, when the machine serves it.
  // Targets in words, checks and finds go to the judge (ADR 0054); screenshots only to Jev's vision model.
  // A saved login from the Vault is sealed for the agent's computer at the step that types it (ADR 0144).
  const browserTools = createBrowserToolSource({
    machines: { hub: machineHub },
    pubsub: adapters.pubsub,
    judge: context.judge,
    vision,
    publicUrl: config.PUBLIC_URL,
    errors: o.errors,
    vault,
    artifacts,
  });
  // The Doug's `web_task` (docs/adr/doug-0062-doug-server-browser.md): a fast navigator plans, Jev finds and checks,
  // in the Doug's seat when it has one for the run, else in the server's own browser.
  const webTask = createWebTaskToolSource({
    gateway,
    judge: context.judge,
    vision,
    serverBrowser: o.serverBrowser ?? null,
    seatLink: (ctx) => browserTools.seatLink(ctx),
    vault,
    // Mercury first where the server has Inception's key, then OpenRouter's list (doug-0062, addendum 2026-12-09); on
    // DougBot's wallet relay, Mercury first too, where the relay runs it (doug-0135, addendum 2026-12-11): a call with
    // no way to Mercury goes on to the next model.
    models: [
      ...(config.INCEPTION_API_KEY || relayModels ? [MERCURY_NAVIGATOR] : []),
      ...config.NAVIGATOR_MODELS.split(","),
    ],
  });
  // The reserve AI and the navigator at the wallet relay and on the wallet's page (docs/adr/doug-0135-doug-wallet.md
  // §8.5, §9): the relay serves each with its house key; the navigator is the workspace's own with an OpenRouter key of
  // its own, and the operator's where this server's key answers it.
  walletRelayServices.ai = {
    houseKey: config.HOUSE_AI_DEEPSEEK_KEY ?? null,
    navigatorKey: config.NAVIGATOR_OPENROUTER_KEY ?? null,
    // Mercury on the server's Inception key, for installations on the relay too (addendum 2026-12-11).
    navigatorInceptionKey: config.INCEPTION_API_KEY ?? null,
    navigatorModels: [
      ...(config.INCEPTION_API_KEY ? [MERCURY_NAVIGATOR] : []),
      ...(config.NAVIGATOR_OPENROUTER_KEY ? config.NAVIGATOR_MODELS.split(",") : []),
    ],
  };
  walletOwn.navigator = async (orgId) => (await gateway.navigatorSource(orgId)) === "workspace";
  walletPlatform.navigator = async (orgId) => (await gateway.navigatorSource(orgId)) === "server";
  // Conduct judges switch (docs/adr/doug-0098-agent-communication-policy.md); safety checks stay unconditional.
  const conductJudges = config.CONDUCT_JUDGES !== "off";
  // The workspace's cap of live background works (ADR 0121 §7).
  setWorkOrgCap(config.AGENT_WORK_MAX_PER_ORG);
  // Reading the web, for every agent and run (ADR 0109): a search service when configured, else Brave paid by the
  // workspace's Doug Wallet (docs/adr/doug-0135-doug-wallet.md §8.7), else the agent's own browser, else
  // DuckDuckGo's HTML page.
  const webTools = createWebToolSource({
    braveKey: config.BRAVE_SEARCH_API_KEY,
    searxngUrl: config.SEARXNG_URL,
    // Firecrawl Local first, at no credits (docs/adr/doug-0113-firecrawl-local.md); pages it or a plain GET can't
    // read, through Firecrawl when it is set (docs/adr/doug-0068-firecrawl.md).
    firecrawlLocal: o.firecrawlLocal ?? null,
    firecrawl:
      config.FIRECRAWL_API_KEY || config.FIRECRAWL_URL
        ? { key: config.FIRECRAWL_API_KEY, url: config.FIRECRAWL_URL }
        : null,
    browser: browserTools.readPage,
    resolveHost: o.resolveHost,
    // The way out (docs/adr/doug-0075-ip-fixo.md): a computer that lends the workspace its internet (ADR 0237),
    // then the workspace's fixed IP, then this server's own address.
    lent: (orgId) => egressFetch.wayOut(orgId),
    wallet: webWallet,
    usage: gateway,
  });
  const tools = createToolGateway({
    sources: [
      // A question for what the agent could find, or a secret asked in the chat, is held first (ADR 0109).
      createAskUserToolSource({ judge: context.judge, tools: () => tools, conductJudges, vault }),
      // Missing something a request needs: ask for it (an approval card) instead of failing.
      createPermissionToolSource(),
      // Missing an app the workspace hasn't connected: a Connect card, and the run goes on once it is
      // (docs/adr/doug-0039-connect-and-continue.md).
      createConnectionRequestToolSource({
        pubsub: adapters.pubsub,
        catalog: { oauthApps: connectorDeps.oauthApps, mail: adapters.mail, composio },
      }),
      // The agent browser asks a person for help (ADR 0040 §6).
      createBrowserHandoffToolSource({
        pubsub: adapters.pubsub,
        machines: { hub: machineHub },
        vault,
        whatsappPage: Boolean(adapters.whatsapp),
      }),
      // The agent takes back a request for a person it no longer needs (listed while it has one open).
      createWithdrawRequestToolSource({ pubsub: adapters.pubsub }),
      // An agent that handled what another waits to answer (its plan, budget or computer) lets it go.
      createReleaseAsksToolSource({ pubsub: adapters.pubsub }),
      // An agent with no AI connected is refused at once: its answer would never come.
      createAskAgentToolSource({
        pubsub: adapters.pubsub,
        ai: { gateway, machines: machineHub },
        judge: context.judge,
      }),
      createInterruptAgentToolSource({ pubsub: adapters.pubsub }),
      createFindAgentToolSource({ machines: machineHub }),
      createUsageToolSource({ pubsub: adapters.pubsub }),
      // The right hand's read of every agent's usage, run by run (docs/adr/0063-usage-views.md, addendum 2026-12-11).
      createTeamUsageToolSource(),
      // What people saved for the agent in the Vault, found before it asks them (ADR 0144).
      createVaultToolSource(vault),
      // What the agent says it is doing, next to its name (ADR 0084).
      createSetStatusToolSource({ pubsub: adapters.pubsub }),
      // How the person asked agents to talk to them (ADR 0147).
      createAgentStyleToolSource(),
      // The agents' own line on their commits, off or on again when a person asks any agent (ADR 0156).
      createCoAuthorToolSource(),
      // Declaring a purchase before paying (docs/adr/doug-0080-instinct-mode.md).
      createPurchaseToolSource(),
      // A person's feedback, sent by the agent they asked or offered by it when the app fails, where the server takes
      // feedback (ADR 0160 §11, §12).
      createFeedbackToolSource({
        to: feedbackDestination(config),
        version,
        rateLimiter: adapters.rateLimiter,
      }),
      // A summary to whoever runs this installation, in a person's name: only where it has a support address.
      createSupportToolSource({
        to: config.SUPPORT_EMAIL ?? null,
        clientCode: config.DOUG_CLIENT_CODE ?? null,
        publicUrl: config.PUBLIC_URL,
        version,
        rateLimiter: adapters.rateLimiter,
      }),
      createReactToolSource({ pubsub: adapters.pubsub }),
      createSayNowToolSource({ pubsub: adapters.pubsub }),
      // The person's yes or no said in words decides the cards waiting here (docs/adr/doug-0162-approvals-in-words.md).
      createApprovalGrantToolSource({ pubsub: adapters.pubsub }),
      // The goal of the work and how to know it's done, read by the turn-end judge (docs/adr/doug-0042).
      createGoalToolSource(),
      // Mid-run stage checkpoints and session rotation for computer CLI runs (docs/adr/doug-0198).
      createStageToolSource(sandbox),
      // The option it would use among the files its reply offers (`meta.pick`): checked in the apps, with "Usar".
      createFilePickToolSource(),
      // A GIF or the agent's sticker when asked (ADR 0091): listed by the workspace's switches and the agent's.
      createMediaToolSource({ pubsub: adapters.pubsub, gifs: adapters.gifs ?? null }),
      // Long work goes to the background and reports back by itself, on every brain (ADR 0121).
      createWorkToolSource({ pubsub: adapters.pubsub }),
      // An agent comes back to a conversation by itself (a CI run, a deploy), instead of promising to.
      createFollowUpToolSource({ pubsub: adapters.pubsub }),
      // The right hand sees what the team is doing, with no model call (ADR 0137 §13).
      createTeamStatusToolSource(),
      // The right hand's incident recovery tool (`retry_thread`).
      createTeamIncidentsToolSource({ pubsub: adapters.pubsub }),
      // Its sector cards when asked (docs/adr/doug-0020-doug-sector-cards.md): read in code, live buttons.
      createSectorCardToolSource({
        ...artifacts,
        pubsub: adapters.pubsub,
        connectors: connectorDeps,
        portal: agentsPortal,
      }),
      // Background runs (routines) speak only through it, with a GIF where the agent may send one (ADR 0091).
      createHandOffToolSource({
        pubsub: adapters.pubsub,
        judge: context.judge,
        tools: () => tools,
        gif: createAgentGifPoster(adapters.gifs),
        artifacts,
        conductJudges,
      }),
      // Runs nobody called by name may stay quiet (reply-policy.ts): listed only for them.
      createPassToolSource(),
      createArtifactToolSource(artifacts),
      // The approval portal's board and `send_for_approval` (ADR 9001): listed only with a portal.
      createPortalToolSource({
        portal: agentsPortal,
        artifacts,
        // A large video goes up as its post copy, the one the review's send makes (docs/adr/doug-0012).
        videoCopies: videoReviews.videoCopies,
        // The private line an agent writes once a client's change is back with them (docs/adr/doug-0105).
        pubsub: adapters.pubsub,
        // On a server that keeps its own portal, an agent may add a client and answer its link (docs/adr/doug-0031).
        ...(adapters.approvalPortalEmbedded
          ? { clients: { publicUrl: config.PUBLIC_URL, secret: config.AGENTES_SECRET } }
          : {}),
      }),
      // Images and videos paid from the workspace's wallet (ADR doug-0011): listed only with the Zim Mídia service.
      createMediaGenerationToolSource(media),
      // A video an agent edited, sent for the team's review (docs/adr/doug-0007-video-review.md).
      createVideoReviewToolSource(videoReviews),
      // Recorded effects and tracks from the house's audio bank, with the mix levels (docs/adr/doug-0136).
      createVideoAudioBankToolSource({
        url: audioBankOff ? undefined : config.SONY_AUDIO_BANK_URL,
        token: config.SONY_AUDIO_BANK_TOKEN,
        dir: audioBankOff ? undefined : config.SONY_AUDIO_BANK_DIR,
        resolveHost: o.resolveHost,
        ...(s3AudioBank
          ? { search: s3AudioBank.search }
          : audioBankRelay
            ? {
                search: async (q: AudioBankQuery, at: { orgId: string }) => {
                  const res = await audioBankRelay.request("audio-bank/search", {
                    method: "POST",
                    org: at.orgId,
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify(q),
                    timeoutMs: 15_000,
                  });
                  if (!res.ok) {
                    await res.body?.cancel().catch(() => undefined);
                    throw new Error(`relay audio bank answered ${res.status}`);
                  }
                  const body = (await res.json()) as { hits?: AudioBankHit[]; total?: number };
                  return {
                    hits: Array.isArray(body.hits) ? body.hits : [],
                    total: typeof body.total === "number" ? body.total : 0,
                    source: "relay" as const,
                  };
                },
              }
            : {}),
      }),
      createDesignReviewToolSource(videoReviews),
      // The workspace's WhatsApp numbers, read and written by their agent and the people on them, as the same person
      // who answers there (docs/adr/doug-0004-whatsapp-bridge.md): listed only for an agent that may see one.
      // The workspace's Doug calls a phone, with approval, through an owner's line (docs/adr/doug-0035-phone-calls.md).
      createPhoneToolSource(phone),
      // External meeting bot controls (docs/adr/doug-0126-meeting-bot.md): listed only when `MEETING_BRIDGE_URL` is set.
      createMeetingToolSource(meetings),
      // The Meetings hub for agents (docs/adr/doug-0127-meetings-hub.md): list, schedule, move and cancel meetings,
      // and search past ones (phase 3).
      createMeetingHubToolSource(meetingsHub),
      // The brand asked for in the Doug's conversation, no longer a screen of the onboarding (docs/adr/doug-0042).
      createBrandToolSource({ pubsub: adapters.pubsub }),
      // With no gateway too: a number of Meta's own Cloud API needs none.
      createWhatsAppToolSource({
        db,
        gateway: adapters.whatsapp ?? null,
        metaGateway,
        keyWrappers,
        pubsub: adapters.pubsub,
        hookBase: (config.WHATSAPP_HOOK_URL ?? config.PUBLIC_URL).replace(/\/+$/, ""),
        // Files both ways: opened from a conversation, sent from the Drive (docs/adr/doug-0034-whatsapp-files.md).
        artifacts,
        // The same count the app's own "new conversation" spends for this number (`whatsapp.new_chats_limit`).
        mayStartChat: async (account) =>
          (await adapters.rateLimiter.consume(`whatsapp-new:${account.id}`, WHATSAPP_NEW_CHATS_PER_NUMBER)).allowed,
        // Only from the numbers the server allows (doug-0004 addendum 2026-11-24): none when unset.
        newChatsFrom: (config.WHATSAPP_AGENT_NEW_CHATS_FROM ?? "")
          .split(",")
          .map((n) => n.trim())
          .filter(Boolean),
        // A direction told in a chat is merged into a number's instructions by the AI that answers there.
        minds: { models: gateway, machines: machineHub },
      }),
      // Spreadsheets, presentations, canvases and documents agents edit with people (ADR 0196, 0200);
      // pictures from the web are downloaded through the public-address guard (ADR 0196 §8).
      createLiveFileToolSource({ artifacts, live, web: { resolveHost: o.resolveHost } }),
      // A file the person has to sign: a Sign card, their drawing on it, and the run goes on with the signed PDF
      // (docs/adr/doug-0171-draw-to-sign.md).
      createSignatureToolSource({ pubsub: adapters.pubsub, artifacts, live }),
      // Live blocks and votes in the agent's own conversation (ADR 0113).
      createBlockToolSource(artifacts),
      // Interactive web apps (docs/adr/doug-0133-mini-apps.md): gated by LOCAL_APPS.
      ...(config.LOCAL_APPS
        ? [createLocalAppsToolSource({ artifacts, pubsub: adapters.pubsub, enabled: config.LOCAL_APPS })]
        : []),
      // Where a changed price or time is still used, before anything is adjusted (`trace_change`, ADR 0113).
      createImpactToolSource(artifacts),
      // The editing styles offered before a video is edited, as a live block (docs/adr/doug-0136).
      createVideoTemplateToolSource(artifacts),
      createChatToolSource({ pubsub: adapters.pubsub, artifacts, gif: createAgentGifPoster(adapters.gifs) }),
      createWorkspaceToolSource({ pubsub: adapters.pubsub }),
      // Setting up the workspace from the chat: Connect cards a person clicks, channels with Undo, new agents proposed.
      createSetupToolSource({
        pubsub: adapters.pubsub,
        ai: { gateway },
        context,
        catalog: { oauthApps: connectorDeps.oauthApps, mail: adapters.mail, composio },
        server: {
          publicUrl: config.PUBLIC_URL,
          secret: config.AGENTES_SECRET,
          // The workers beside this run take the email at once: the agent reads what became of it.
          email: { delivers: adapters.email.delivers === true },
        },
      }),
      createIssueToolSource(artifacts),
      // Dashboards and widgets (ADR 0135 §10): boards for the person, and a widget run's only voice (`update_widget`).
      createDashboardToolSource({ db, pubsub: adapters.pubsub, context, ai: { gateway, machines: machineHub } }),
      createKanbanToolSource({ pubsub: adapters.pubsub }),
      createCrmToolSource({ pubsub: adapters.pubsub }),
      createSkillToolSource({
        ...skillDeps,
        judge: context.judge,
        computer: sandbox,
      }),
      createMarketplaceToolSource(),
      createCalendarToolSource({ db, pubsub: adapters.pubsub, publicUrl: config.PUBLIC_URL }),
      createScheduleToolSource({
        pubsub: adapters.pubsub,
        context,
        mail: adapters.mail,
        hooks: hookConfig(config),
        connectors: connectorDeps,
      }),
      createWikiToolSource({ pubsub: adapters.pubsub, search: context }),
      createContextToolSource(context),
      createProductHelpToolSource(isAgentesCloud(config.PUBLIC_URL) ? "cloud" : "selfhost"),
      createHistoryToolSource({ blobs: artifacts.blobs }),
      createConnectorToolSource({
        ...connectorDeps,
        // MCP Apps (docs/adr/doug-0133-mcp-apps-inline-cards.md): only with `MCP_APPS=on` do these sessions advertise
        // views, and are they read and kept.
        connect: withComposio(o.mcpConnect ?? connectOverHttpWith({ mcpApps: config.MCP_APPS === "on" }), composio),
        mcpApps: config.MCP_APPS === "on",
        artifacts,
        media: connectorMediaLinks({
          secret: config.AGENTES_SECRET,
          publicUrl: config.PUBLIC_URL,
          resolveHost: o.resolveHost,
        }),
        log: o.log,
        judge: context.judge,
        githubApp: githubAppAccess,
        callerIdentity: mcpCallerIdentity(config),
      }),
      // Connectors of our own (ADR 0170): no MCP server, every tool served here.
      createNativeConnectorToolSource({
        ...connectorDeps,
        artifacts,
        monthlyCaps: { x: config.CONNECTOR_X_CALLS_PER_MONTH },
        media: connectorMediaLinks({
          secret: config.AGENTES_SECRET,
          publicUrl: config.PUBLIC_URL,
          resolveHost: o.resolveHost,
        }),
      }),
      // People's mailboxes (ADR 0038): only when the server has a mail path (Composio, IMAP).
      createMailToolSource({
        keyWrappers,
        mail: adapters.mail,
        oauthApps: connectorDeps.oauthApps,
        http: o.http,
        publicUrl: config.PUBLIC_URL,
        resolveHost: o.resolveHost,
        artifacts,
      }),
      // People's Postgres databases (ADR 0039): read-only queries, when the server has a driver.
      createDatabaseToolSource({ keyWrappers, databases: adapters.databases, resolveHost: o.resolveHost }),
      createMissionToolSource(missionDeps),
      // Approval from the people who decide (ADR 0126): after the missions source, whose own request_approval wins
      // in a mission's thread.
      createApprovalRequestToolSource(),
      // Computer-brain runs only (calls through the runner bridge): before the sandbox tools, so these
      // win a name clash (`start_task`) there.
      createMissionRunToolSource(missionDeps),
      createSandboxToolSource({
        ...sandbox,
        artifacts,
        skills: { blobs: artifacts.blobs },
        pubsub: adapters.pubsub,
        // Saved keys for one command (`run_code` with `keys`, ADR 0144).
        vault,
        // Approved commands as the computer's administrator (docs/adr/doug-0064-admin-commands.md).
        ...(config.ADMIN_COMMAND_KEY ? { adminCommandKey: config.ADMIN_COMMAND_KEY } : {}),
        personAppsEnabled: config.PERSON_APPS_ENABLED,
      }),
      // Phones through connected computers and waiting for a device (bring your own devices).
      createDeviceToolSource({
        db,
        machines: { hub: machineHub },
        pubsub: adapters.pubsub,
        artifacts,
        publicUrl: config.PUBLIC_URL,
      }),
      // Native macOS automation on connected Macs (docs/adr/doug-0100-vps-to-mac-direct-bridge.md).
      createMacToolSource({
        db,
        machines: { hub: machineHub },
        pubsub: adapters.pubsub,
      }),
      // Headless T3 Code orchestration for coding agents (docs/adr/doug-0137-junin-t3-code-orchestrator.md).
      createT3CodeToolSource({
        machines: machineHub,
        pubsub: adapters.pubsub,
      }),
      browserTools,
      webTask,
      webTools,
      // Companies, who runs them and how to reach them (docs/adr/doug-0199-people-search.md): no key, no account.
      createPeopleToolSource({
        indexUrl: config.COMPANY_INDEX_URL,
        resolveHost: o.resolveHost,
        lent: (orgId) => egressFetch.wayOut(orgId),
        webSearch: webSearchOf(webTools, WEB_SEARCH_TOOL),
        usage: gateway,
      }),
      // Places for a reply's cards and map (docs/adr/doug-0054-rich-answers.md): Google Places with its key, else
      // OpenStreetMap's Nominatim.
      createPlaceToolSource({ googlePlacesKey: config.GOOGLE_PLACES_API_KEY, wallet: webWallet, usage: gateway }),
      // The agent's own desktop (ADR 0062): `desktop:use` with Run code, when its computer serves desktop use.
      createDesktopToolSource({
        machines: { hub: machineHub },
        pubsub: adapters.pubsub,
        judge: context.judge,
        vision,
        publicUrl: config.PUBLIC_URL,
        personAppsEnabled: config.PERSON_APPS_ENABLED,
      }),
      // The person's own apps on their connected computer (ADR 0258): off by default (`PERSON_APPS_ENABLED=true` to enable).
      ...(config.PERSON_APPS_ENABLED
        ? [createPersonAppsToolSource({ machines: { hub: machineHub }, pubsub: adapters.pubsub, enabled: true })]
        : []),
      // The person's own Chrome beside their DougBot panel (docs/adr/doug-0079-person-browser.md): only while it is
      // open, and only in a run that person is behind.
      createPersonBrowserToolSource({
        pubsub: adapters.pubsub,
        judge: context.judge,
        vision,
        vault,
        navigator: webTask.navigator,
      }),
      // Git through our proxy (ADR 0024): connected machines clone and push through the runner's `git.sync`
      // (only our credential reaches the machine; nothing global changes there).
      createGitToolSource({
        sandbox,
        connectors: connectorDeps,
        get app() {
          return githubApp.current();
        },
        github: githubHttp,
        pubsub: adapters.pubsub,
      }),
      ...(o.toolSources ?? []),
    ],
    catalog: { oauthApps: connectorDeps.oauthApps, mail: adapters.mail, composio },
    pubsub: adapters.pubsub,
    // WhatsApp Web in an agent's browser gives way to the workspace's WhatsApp page (docs/adr/doug-0001).
    whatsappPage: Boolean(adapters.whatsapp),
    // One of our own tools broke: where the server takes feedback, the agent may offer a report (ADR 0160 §12).
    ...(feedbackDestination(config) ? { faultHint: APP_FAULT_HINT } : {}),
  });
  // Mission tasks' tools and computer-brain runs' tools come through the hub's MCP bridge (ADR 0032).
  // Runs waiting for a device (bring your own devices) go on when its computer is back or its phones report it free.
  const missionHooks = createMissionHooks({ db, ...missionDeps, tools });
  const deviceWaits = deviceWaitHooks({ db, pubsub: adapters.pubsub });
  const hooks = {
    ...missionHooks,
    online: async (machineId: string) => {
      await missionHooks.online?.(machineId);
      await deviceWaits.online(machineId).catch(() => undefined);
    },
    phonesChanged: deviceWaits.phonesChanged,
  };
  machineHub.setMissionHooks(hooks);
  // The agent's Chrome started ahead of its first command (ADR 0040 §11): a head start, so a refusal costs nothing.
  const warmBrowser = (at: Parameters<typeof warmAgentBrowser>[2]) =>
    void warmAgentBrowser(db, machineHub, at).catch(() => {});
  // The agent browser's live view (ADR 0040 §7): the runner's frames go to viewers in memory. Its log says how each
  // view's own socket went (§7.1).
  const browserLive = createBrowserLive({
    db,
    pubsub: adapters.pubsub,
    hub: machineHub,
    warm: warmBrowser,
    log: o.log,
  });
  // The agent's pointer on its desktop (ADR 0062): to each person who has that screen open, the newest kept here.
  const desktopPointers = createDesktopPointers({
    viewers: (screenId, machineId) => streams.desktopViewers(screenId, machineId),
    send: (viewer, event) => void publishUserEvent(adapters.pubsub, viewer.orgId, viewer.userId, event),
  });
  machineHub.setBrowserHooks({
    ...browserLive.hubHooks,
    desktopPointer: desktopPointers.report,
    desktopStopped: desktopPointers.stopped,
    closed(machineId) {
      browserLive.hubHooks.closed(machineId);
      desktopPointers.closed(machineId);
    },
  });
  // agentes.chat Cloud reads the screen's text while a person is in control (ADR 0076); a self-hosted server never.
  const sessions = config.SESSION_SCREENING ? createSessionScreening({ db, hub: machineHub, log: o.log }) : null;
  // Agents' desktops and terminals (ADR 0058): each person's stream paired with the runner's data socket for it,
  // its access checked again while open; control changing hands closes the views it hides. Where sessions are
  // screened no terminal opens: a shell nobody screens would be the way around it.
  const egressRelay = createEgressRelay({ db, hub: machineHub, log: o.log });
  const egressFetch = createEgressFetch(egressRelay, {
    upstream: (orgId) => fixedIp.upstream(orgId),
    failing: (orgId) => void fixedIp.failing(orgId).catch(() => undefined),
    resolveHost: o.resolveHost,
  });
  const streams = createStreamBroker({
    db,
    hub: machineHub,
    authorize: async (input) => {
      if (sessions && input.request.kind === "terminal") return { refused: STREAM_CLOSE.notFound, reason: NO_TERMINAL };
      const target = await authorizeStream(
        { db, hub: machineHub, rateLimiter: adapters.rateLimiter, pubsub: adapters.pubsub },
        input,
      );
      // Someone opened the agent's desktop: its browser gets ready for the agent's next command meanwhile. Not for
      // a browser card's view (ADR 0058 §7): a card that only looks doesn't start Chrome again after Stop.
      if (input.request.kind === "desktop" && "machineId" in target && !target.held && !input.preview) {
        warmBrowser({ orgId: input.orgId, agentId: input.agentId, machineId: target.machineId });
      }
      return target;
    },
    recheck: (stream) => recheckStream(db, stream),
    reauthorize: (stream, mode) => reauthorizeStream(db, stream, mode),
    // An agent browser's live view has a data socket of its own too (ADR 0040 §7.1).
    // So does a lent connection's either side (ADR 0237).
    claim: (streamId, machineId, socket, hello) =>
      egressRelay.claim(hello, machineId, socket) ?? browserLive.claimView(streamId, machineId, socket),
    onReady: (stream) => {
      desktopPointers.opened(stream);
      return sessions?.ready(stream);
    },
    onClosed: (stream) => Promise.all([streamClosed(db, stream), sessions?.closed(stream)]),
    log: o.log,
  });
  const desktops = createDesktopControl({ db, pubsub: adapters.pubsub, hub: machineHub, streams });
  // Computer brains (ADR 0032): Claude Code and Codex on the agent's computer, through the hub. Each turn's
  // run tool token (issued by the engine) goes in `brain.turn.mcp.token`, so the runner bridge maps calls to the run.
  const agentScope = agentScopeFromDb(db);
  const brainLink = hubBrainLink({ hub: machineHub, pubsub: adapters.pubsub });
  /**
   * A computer turn's permission profile (ADR 0053 §3), the same for Claude Code and Codex: a mission run
   * keeps its own (plan before Start and while a write item is live, work otherwise; ADR 0044); every other
   * run works, whoever woke it (ADR 0109: one permission model, the agent's own). Its own branches are
   * agentes/<handle>/… (what the git proxy accepts). It carries how much the agent asks when that isn't the default
   * (ADR 0173); a mission's turn follows the mission's own setting.
   */
  const turnPermissions = async (turn: BrainTurn): Promise<BrainTurnRequest["permissions"]> =>
    // The team's right hand on a plan, or a run an integration app's message started (ADR 0252): our tools only.
    (await locksTurn(db, await getAgentCached(db, turn.orgId, turn.agentId), turn))
      ? RIGHT_HAND_TURN
      : ((await missionTurnPermissions(db, turn)) ?? {
          mode: "work",
          branchPrefix: `agentes/${(await agentScope(turn)).handle}/`,
          ...asksOf(await approvalsLevelOf(db, turn.orgId, turn.agentId)),
        });
  // Before a chat turn on a connected machine: the agent's checkouts updated through the git proxy, the turn
  // started in the repository it is about, and the "# Your code" block (ADR 0024 addendum).
  const prepareCode = (turn: Parameters<typeof prepareAgentCode>[1], signal: AbortSignal) => {
    const app = githubApp.current();
    return prepareAgentCode(
      {
        db,
        hub: machineHub,
        git: { publicUrl: config.PUBLIC_URL, secret: config.AGENTES_SECRET },
        github: app ? { app, http: githubAppAccess.http } : null,
      },
      turn,
      {
        signal,
      },
    );
  };
  // The computer's own CLI servers on a work turn, less those the workspace turned off (docs/adr/doug-0152-cli-mcps.md).
  const cliMcpFor = (engine: CliMcpEngine) => (turn: { orgId: string }, machineId: string) =>
    cliMcpPolicyForTurn(db, turn.orgId, machineId, engine);
  // A background run (a routine's) keeps no computer process alive after its turn.
  const brains: RunExecutorDeps["brains"] = {
    claude_code: (_agent, run, setup) =>
      createClaudeCodeBrain({
        hub: machineHub,
        pubsub: adapters.pubsub,
        agentScope,
        mcpToken: () => setup.mcpToken(),
        permissions: turnPermissions,
        keepAlive: !run.background,
        prepare: prepareCode,
        cliMcp: cliMcpFor("claude"),
      }),
    codex: (_agent, run, setup) =>
      new CodexBrain({
        link: brainLink,
        mcp: async () => ({ token: setup.mcpToken() }),
        agent: agentScope,
        permissions: turnPermissions,
        keepAlive: !run.background,
        prepare: prepareCode,
        cliMcp: cliMcpFor("codex"),
      }),
    // ADR 0114: Cursor's CLI, one process per turn (nothing kept alive between turns).
    cursor: (_agent, _run, setup) =>
      new CursorBrain({
        link: brainLink,
        mcp: async () => ({ token: setup.mcpToken() }),
        agent: agentScope,
        permissions: turnPermissions,
        prepare: prepareCode,
      }),
    // ADR 0132: OpenCode's CLI, one process per turn like Cursor's.
    opencode: (_agent, _run, setup) =>
      new OpencodeBrain({
        link: brainLink,
        mcp: async () => ({ token: setup.mcpToken() }),
        agent: agentScope,
        permissions: turnPermissions,
        prepare: prepareCode,
        cliMcp: cliMcpFor("opencode"),
      }),
    // ADR 0142: Grok Build, one process per turn like Cursor's.
    grok: (_agent, _run, setup) =>
      new GrokBrain({
        link: brainLink,
        mcp: async () => ({ token: setup.mcpToken() }),
        agent: agentScope,
        permissions: turnPermissions,
        prepare: prepareCode,
      }),
    // ADR 0143: Google's Antigravity CLI, one process per turn like Grok's.
    antigravity: (_agent, _run, setup) =>
      new AntigravityBrain({
        link: brainLink,
        mcp: async () => ({ token: setup.mcpToken() }),
        agent: agentScope,
        permissions: turnPermissions,
        prepare: prepareCode,
      }),
    // ADR doug-0170: Cognition's Devin CLI over ACP, one process per turn like OpenCode's.
    devin: (_agent, _run, setup) =>
      new DevinBrain({
        link: brainLink,
        mcp: async () => ({ token: setup.mcpToken() }),
        agent: agentScope,
        permissions: turnPermissions,
        prepare: prepareCode,
      }),
    // ADR doug-0174: Amazon's Kiro CLI over ACP, one process per turn like Devin's.
    kiro: (_agent, _run, setup) =>
      new KiroBrain({
        link: brainLink,
        mcp: async () => ({ token: setup.mcpToken() }),
        agent: agentScope,
        permissions: turnPermissions,
        prepare: prepareCode,
      }),
  };
  // Voice messages (ADR 0100): engines from the environment, and on any other server the one its owner sets.
  const speechEnvEngines = envSpeechEngines(
    config.SPEECH_ENGINES,
    {
      assemblyai: { apiKey: config.ASSEMBLYAI_API_KEY },
      elevenlabs: { apiKey: config.ELEVENLABS_API_KEY },
      soniox: { apiKey: config.SONIOX_API_KEY },
      groq: { apiKey: config.GROQ_API_KEY },
      openai: { apiKey: config.OPENAI_SPEECH_API_KEY },
      deepinfra: { apiKey: config.DEEPINFRA_API_KEY },
      local: {
        baseUrl: config.LOCAL_SPEECH_URL,
        model: config.LOCAL_SPEECH_MODEL,
        apiKey: config.LOCAL_SPEECH_API_KEY,
        warm: config.LOCAL_SPEECH_WARM === "on",
      },
    },
    { fetch: o.speechFetch },
  );
  const speech = createSpeechSettings({
    db,
    keyWrapper: adapters.keyWrapper,
    keyWrappers,
    envOnly: isAgentesCloud(config.PUBLIC_URL),
    fetch: o.speechFetch,
    envEngines: speechEnvEngines,
    // Last in the chain, through DougBot's relay and paid by each workspace's Doug Wallet (doug-0135 §8.6).
    walletEngine: dougWallet?.mode === "relay" ? createWalletSpeechEngine(dougWallet) : null,
  });
  // Doug Wallet's speech (doug-0135 §8.6): what the relay serves other installations, and the wallet page's hooks.
  walletRelayServices.speech = {
    engines: () => speechEnvEngines,
    voiceOut: config.ELEVENLABS_API_KEY ? whatsappVoiceOut(config.ELEVENLABS_API_KEY) : null,
  };
  walletOwn.speech = async () => speech.available();
  walletOwn.tts = async () => Boolean(config.ELEVENLABS_API_KEY);
  walletPrice.speech = async (pricing) => {
    const perHour =
      dougWallet?.mode === "relay"
        ? (await dougWallet.relay?.services())?.services.find((s) => s.id === "speech")?.costNanoUsd
        : speechEnvEngines[0]?.nanoUsdPerHour;
    return typeof perHour === "number" ? { unit: "hour", credits: creditsAt(perHour, pricing) } : null;
  };
  walletPrice.tts = async () => null;
  // An audio file an agent opens is heard by the same engines as a voice message.
  artifacts.speech = speech.chain;
  meetings.speech = speech;
  // A video an agent opens: frames and its sound's words, where ffmpeg is installed (the image has it).
  artifacts.glance = createFfmpegVideoGlance();
  const voice: VoiceDeps = {
    db,
    pubsub: adapters.pubsub,
    blobs: artifacts.blobs,
    engines: speech.chain,
    judge: context.judge,
    retentionDays: config.VOICE_RETENTION_DAYS,
    // Fair use is for what we pay for: a self-hosted server has no limit.
    limits: isAgentesCloud(config.PUBLIC_URL)
      ? {
          personMinutesPerDay: config.VOICE_LIMIT_PERSON_MINUTES_PER_DAY,
          orgMinutesPerMember: config.VOICE_LIMIT_ORG_MINUTES_PER_MEMBER,
          orgMinMinutesPerDay: config.VOICE_LIMIT_ORG_MIN_MINUTES_PER_DAY,
        }
      : null,
  };
  // The voices through DougBot's wallet relay (docs/adr/doug-0135-doug-wallet.md §8.2, §8.3): the installation's side.
  const relayVoice = dougWallet?.mode === "relay" && dougWallet.relay ? createRelayVoiceClient(dougWallet.relay) : null;
  const houseVoice: HouseVoiceDeps | null =
    config.EMPIRIO_API_KEY && directWallet
      ? { apiKey: config.EMPIRIO_API_KEY, media: directWallet, open: bunHouseSocket, charges: walletCharges }
      : relayVoice && dougWallet
        ? {
            apiKey: "",
            media: dougWallet.media,
            open: relayVoice.openHouse,
            // The relay metered and charged it: what it took is read back.
            charge: async (session) => {
              const charged = await relayVoice.charged(session.orgId, session.id);
              if (charged?.credits == null) throw new Error("the wallet relay hasn't charged it yet");
              return { credits: charged.credits };
            },
            served: () => dougWallet.served("house-voice"),
          }
        : null;
  // Live voice (ADR 9003): sessions opened with each workspace's own key; turns judged by its small model.
  const liveVoice: LiveVoiceDeps = {
    db,
    pubsub: adapters.pubsub,
    keyWrapper: adapters.keyWrapper,
    keyWrappers,
    openSideband: bunSideband,
    // The house voice (docs/adr/doug-0036-house-voice.md): with the server's Empirio key and the credit wallet, or
    // through DougBot's wallet relay where it lists it (docs/adr/doug-0135-doug-wallet.md §8.2).
    house: houseVoice,
    // Gemini Live (docs/adr/doug-0157-gemini-live-voice.md): on every server, with each workspace's Gemini key, and the
    // server's own `LIVE_VOICE_GEMINI_KEY` for workspaces without one.
    gemini: {
      apiKey: config.LIVE_VOICE_GEMINI_KEY || null,
      model: config.GEMINI_LIVE_MODEL ?? null,
      open: bunGeminiSocket,
      // With neither, on a server on DougBot's wallet relay: the relay's Gemini Live, paid by the workspace's wallet
      // (docs/adr/doug-0135-doug-wallet.md, addendum 2026-12-11).
      relay:
        relayVoice && dougWallet
          ? {
              served: () => dougWallet.served("gemini-live"),
              ready: async (orgId) => dougWallet.ready(orgId, "gemini-live"),
              open: relayVoice.openGemini,
            }
          : null,
    },
    // GPT-Live on the house key, paid by the workspace's wallet (§8.3): this server's own key where it reaches the
    // wallet itself, else the relay's.
    gptLiveWallet: dougWallet
      ? {
          wallet: dougWallet,
          apiKey: directWallet ? (config.LIVE_VOICE_OPENAI_KEY ?? null) : null,
          relay: relayVoice,
        }
      : null,
    // One OpenAI key for voice messages and GPT-Live calls: the one saved in Settings › Voice messages.
    sharedOpenAiKey: speech.openaiKey,
    pickWithSmallModel: async (orgId, system, prompt) => {
      const model = await smallModelFor({ db, gateway }, orgId, smallModels);
      if (!model) return null;
      const result = await gateway.complete({
        orgId,
        kind: "router",
        model,
        system,
        messages: [{ role: "user", content: prompt }],
        maxTokens: modelInfo(model)?.leastThinking === "off" ? 256 : 2048,
        effort: "none",
        signal: AbortSignal.timeout(8000),
      });
      return result.text;
    },
    postMessage: (userId, orgId, channelId, body, meta, attachments) =>
      postPersonMessage({ db, pubsub: adapters.pubsub }, userId, orgId, channelId, { body, meta, attachments }),
    // A long call's whole transcript is a file of its conversation.
    artifacts,
    log: o.log,
  };
  // The wallet's page for the voices (§9): a GPT-Live key of the workspace's own wins; a minute's price in credits.
  walletOwn["gpt-live"] = (orgId) => gptLiveOwnKey(liveVoice, orgId);
  walletPrice["gpt-live"] = async (pricing) => ({
    unit: "minute",
    credits: Math.ceil(creditsAt(60 * LIVE_VOICE_NANO_USD_PER_SECOND, pricing)),
  });
  // The relay's side of the voices, where this server reaches the wallet itself (§8.2, §8.3).
  if (directWallet && walletCharges && dougWallet) {
    walletRelayServices.voice = createRelayVoice({
      db,
      media: directWallet,
      charges: walletCharges,
      // What the relay serves other installations, apart from what this server offers its own workspaces: the house
      // voice only with `WALLET_RELAY_HOUSE_VOICE=on` (§8.2: off until a long call's cost was measured).
      houseKey: relayHouseVoiceKey(config),
      openaiKey: config.LIVE_VOICE_OPENAI_KEY ?? null,
      // Gemini Live on the house key, for other installations (addendum 2026-12-11).
      geminiKey: config.LIVE_VOICE_GEMINI_KEY || null,
      geminiModel: config.GEMINI_LIVE_MODEL ?? null,
      openGemini: bunGeminiSocket,
      openHouse: bunHouseSocket,
      openSideband: bunSideband,
      ...(o.log ? { log: o.log } : {}),
    });
  }
  // With no gateway too: a number of Meta's own Cloud API needs none.
  const whatsappAgent: WhatsAppAgentDeps = {
    db,
    gateway: adapters.whatsapp ?? null,
    metaGateway,
    keyWrappers,
    pubsub: adapters.pubsub,
    hookBase: (config.WHATSAPP_HOOK_URL ?? config.PUBLIC_URL).replace(/\/+$/, ""),
    models: gateway,
    machines: machineHub,
    // What the agent knows from its work comes into its WhatsApp answers (docs/adr/doug-0004-whatsapp-bridge.md).
    context,
    // Voice messages heard by the same engines as the app's (ADR 0100) before the agent reads them.
    speech: speech.chain,
    // And spoken, now and then, in the number's voice (ElevenLabs, the same key).
    voiceOut: whatsappVoiceOut(config.ELEVENLABS_API_KEY, dougWallet),
    // A GIF now and then, from the same search as the app's (docs/adr/doug-0008-whatsapp-gif.md).
    gifs: adapters.gifs ?? null,
    // Pictures, stickers, videos and documents they send, understood before the agent answers; a member's go to
    // their conversation as Drive files, and the agent's files go back (docs/adr/doug-0034-whatsapp-files.md).
    artifacts,
    smallModel: (orgId) => smallModelFor({ db, gateway }, orgId, smallModels),
    glance: artifacts.glance ?? null,
    // A member's messages go to their conversation with the agent, as theirs (addendum 2026-11-15).
    relay: (userId, orgId, channelId, input) =>
      postPersonMessage({ db, pubsub: adapters.pubsub }, userId, orgId, channelId, input),
  };
  const jobDeps: JobDeps = {
    marketplaceFeed: marketplaceFeedSourceOf(config, o.http),
    feedbackBlobs: adapters.platformBlobs,
    feedbackFetch: o.http,
    accountEmails: adapters.email.delivers ? { publicUrl: config.PUBLIC_URL, support: config.SUPPORT_EMAIL } : null,
    appleRevoke: o.appleRevoke ?? appleTokenRevoker(config),
    voice,
    videoReviews,
    // The agent answering a WhatsApp number, with its own brain: its API model, or its plan on its computer.
    whatsapp: whatsappAgent,
    // The clients of the installation's own approval portal are told a post waits on them (docs/adr/
    // doug-0031-embedded-approval-portal.md): e-mail, and a text from the workspace's number when it has one.
    ...(adapters.approvalPortalEmbedded
      ? {
          portalNotify: {
            db,
            publicUrl: config.PUBLIC_URL,
            secret: config.AGENTES_SECRET,
            email: adapters.email,
            // With no gateway too: a number of Meta's Cloud API needs none.
            whatsapp: {
              gateway: adapters.whatsapp ?? null,
              metaGateway,
              keyWrappers,
              pubsub: adapters.pubsub,
              hookBase: (config.WHATSAPP_HOOK_URL ?? config.PUBLIC_URL).replace(/\/+$/, ""),
            },
            log: o.log,
          },
        }
      : {}),
    db,
    gateway,
    pubsub: adapters.pubsub,
    tools,
    context,
    search: adapters.search,
    email: adapters.email,
    emailArt: o.emailArt ?? emailArtAt(config.PUBLIC_URL),
    push: adapters.push,
    // Browsers (ADR 0071): full text, encrypted to the browser.
    webPush: adapters.webPush,
    // A push not waiting on the person holds while they have the app open (ADR 0071 §7).
    presence: adapters.presence,
    // Phones signed in to several servers open the push's workspace on this one (ADR 0154).
    pushServer: new URL(config.PUBLIC_URL).origin,
    storage,
    artifacts,
    sandbox,
    skills: skillDeps,
    // A workspace's deletion revokes its grants at GitHub and Composio, and leaves a line in the log.
    connectors: connectorDeps,
    githubApp: githubAppAccess,
    // External Vault sources synced every few minutes (ADR 0144).
    vault,
    mail: adapters.mail,
    // An agent's GIF after a light reply (ADR 0091): none without the server's GIF provider.
    gifs: adapters.gifs ?? null,
    log: o.log,
    maxToolTurns: config.AGENT_MAX_TOOL_TURNS,
    // A run started on a person's message reads what they add in the next seconds with it (ADR 0112).
    quietMs: o.routerQuietMs ?? ROUTER_QUIET_MS,
    // It ends early when the person isn't typing, and Claude's API reads the prompt into its cache meanwhile.
    quietByTyping: true,
    prewarm: true,
    // Opt-in opening acknowledgement and status judges; switchable conduct judges (docs/adr/doug-0098-agent-communication-policy.md).
    quickAck: config.QUICK_ACK === "on",
    statusJudge: config.STATUS_JUDGE === "on",
    conductJudges,
    // Tools on demand (ADR 0043): each run lists what the judge expects it to need; the rest behind `find_tools`.
    toolsOnDemand: o.toolsOnDemand ?? true,
    warmBrowser,
    brains,
    prepareCode,
    // An image Codex's own tool made on the agent's computer goes to the Drive, as a shared screenshot does.
    shareFile: (ctx, machineId, path) =>
      shareSavedFile(
        { machines: { hub: machineHub }, pubsub: adapters.pubsub, publicUrl: config.PUBLIC_URL },
        ctx,
        machineId,
        path,
        { content: `Saved ${path} in your folder.` },
      ),
    machines: machineHub,
    workspaceComputer,
    releaseRunPhones: (run) => releaseRunPhones({ db, hub: machineHub }, run),
    maxOutputTokens: config.AGENT_MAX_OUTPUT_TOKENS,
    contextMessages: config.AGENT_CONTEXT_MESSAGES,
    blockSpec: (orgId, artifactId, version) => blockSpecAt(artifacts, orgId, artifactId, version),
    maxHops: config.AGENT_MAX_HOPS,
    onTiming: o.onTiming,
    onRunProfile: o.onRunProfile,
    router: {
      enabled: config.ROUTER_ENABLED,
      model: smallModels.anthropic,
      cheapModels: { openai: smallModels.openai },
      // The author's own plan on their computer, where the server isn't the Cloud's (ADR 0074).
      plans: { hub: machineHub, publicUrl: config.PUBLIC_URL },
      minScore: config.ROUTER_MIN_SCORE,
      mentionThreshold: config.ROUTER_MENTION_THRESHOLD,
      quietMs: o.routerQuietMs ?? ROUTER_QUIET_MS,
      quietByTyping: true,
      // Jev first whenever the installation has its key, unless ROUTER_STRATEGY=llm.
      ...((config.ROUTER_STRATEGY ?? "jev") === "jev"
        ? { jev: { key: jevKey, timeoutMs: config.JEV_TIMEOUT_MS, fetch: o.jevFetch } }
        : {}),
    },
  };
  const handlers = createJobHandlers(jobDeps);
  // Integration app webhooks (ADR 0251): signed with Standard Webhooks and sent out to public addresses.
  handlers[INTEGRATION_DELIVERY_JOB] = async (job) => {
    const orgId = typeof job.payload.orgId === "string" ? job.payload.orgId : "";
    const appId = typeof job.payload.appId === "string" ? job.payload.appId : "";
    const messageId = typeof job.payload.messageId === "string" ? job.payload.messageId : "";
    if (!orgId || !appId || !messageId) return;
    await deliverToApp(
      {
        db,
        keyWrappers,
        fetch: o.integrationFetch ?? outboundFetch({ resolveHost: o.resolveHost }),
      },
      orgId,
      appId,
      messageId,
    );
  };
  handlers[MEDIA_POLL_JOB] = mediaPollHandler(media);
  // An agent's portraits and animated states (docs/adr/doug-0167-animated-agent-pictures.md).
  handlers[AGENT_PICTURE_JOB] = agentPicturePollHandler({
    db,
    zimMedia: adapters.zimMedia ?? null,
    blobs: adapters.platformBlobs,
    pubsub: adapters.pubsub,
    avatarGif: createFfmpegAvatarGif(),
    observeWallet: media.observeWallet ?? null,
  });
  // DougBot's connector relay hands Composio's events on to the installation they are for, only at public addresses
  // (docs/adr/doug-0072-connectors-via-dougbot.md).
  handlers[COMPOSIO_RELAY_FORWARD_JOB] = composioRelayForwardHandler({
    db,
    keyWrappers: () => keyWrappers,
    fetch: o.composioRelayFetch ?? publicHttpsFetch(),
  });
  // A computer's measurement, followed until it ends (docs/adr/doug-0076-computer-calibration.md).
  handlers[MACHINE_CALIBRATION_JOB] = machineCalibrationHandler({ db, hub: machineHub });
  // A failing block of one of the right hand's lanes is left out of its prompt: it shows here.
  reportLodiLaneErrors((lane, error) => {
    o.log?.warn("right hand lane failed", { lane, error: String(error) });
    o.errors?.capture(error, { lane });
  });
  // Mail accounts, inbound mail and polling (routes and workers).
  const mail: MailDeps = {
    db,
    keyWrappers,
    mail: adapters.mail,
    oauthApps: connectorDeps.oauthApps,
    http: o.http,
    pubsubTopic: config.CONNECTOR_GOOGLE_PUBSUB_TOPIC,
    publicUrl: config.PUBLIC_URL,
    resolveHost: o.resolveHost,
  };
  return {
    gateway,
    /** A person typing where an agent thinks as a Claude Code session: its process starts ahead of the turn. */
    cliPrewarm: createCliPrewarm({ db, hub: machineHub }),
    /** The search index's vectors (undefined: words alone), for the boot backfill (`queueEmbeddingBackfill`). */
    embeddings,
    tools,
    context,
    handlers,
    /** The same router as `message.posted`'s, for "Responder agora" (null: routing is off). */
    router: messageRouter(jobDeps),
    connectorDeps,
    storage,
    artifacts,
    /** Media generation from the workspace's wallet (ADR doug-0011), for its routes. */
    media,
    sandbox,
    /** The Vault (ADR 0144), for its routes. */
    vault,
    gitProxy,
    machineHub,
    browserLive,
    streams,
    /** Live files (ADR 0196): the documents this process hosts (its sockets, agents' tools, the routes). */
    live,
    /** What live files' engine functions take (making one, its pictures, office files). */
    liveDeps,
    /** Screened sessions (ADR 0076), for the operator API's review door; null where nothing is screened. */
    sessions,
    desktops,
    mail,
    /** Awaited before the server serves (`ready()`), and the owner's routes read and change it. */
    jevKey,
    /** Likewise: the server's GitHub App (ADR 0156). */
    githubApp,
    /** Likewise: the speech engines, read before the first voice message. */
    speech,
    voice,
    liveVoice,
    /** The house AI, for its settings' routes; null without its key or the wallet. */
    house,
    /** The fixed Brazilian IP, for its settings' routes (docs/adr/doug-0075-ip-fixo.md). */
    fixedIp,
    /** Doug Wallet, for its routes and the wallet relay's (docs/adr/doug-0135-doug-wallet.md); null: no wallet. */
    wallet,
    /** The metered calls to charge, for the workers' tick; null where this server doesn't reach the wallet itself. */
    walletCharges,
    /** What the wallet relay's service routers need, one slot per service. */
    walletRelayServices,
    phone,
    meetings,
    meetingsHub,
    videoReviews,
    /** The number's agent thinking: drafts of a number's instructions, suggestions, dossiers. */
    whatsappAgent,
  };
}

export type Engine = ReturnType<typeof buildEngine>;

/** The storage server this server hands out to workspaces, when `STORAGE_HOST_*` says one (docs/adr/doug-0010-storage-server.md). */
function providedStorage(config: Config, host?: StorageHost): StorageDeps["provided"] {
  const { STORAGE_HOST_ENDPOINT: endpoint, STORAGE_HOST_ADMIN_URL: adminUrl, STORAGE_HOST_ADMIN_TOKEN: token } = config;
  if (!endpoint || !(host || (adminUrl && token))) return undefined;
  return {
    name: config.STORAGE_HOST_NAME,
    endpoint: endpoint.replace(/\/+$/, ""),
    region: config.STORAGE_HOST_REGION,
    host: host ?? createGarageStorageHost({ adminUrl: adminUrl as string, token: token as string }),
  };
}

/**
 * Whether this installation may use DougBot's courtesy week of Jev (docs/adr/doug-0105-jev-courtesy-relay.md): the
 * relay not turned off and not this server itself. A key of its own still wins on every call.
 */
export function jevRelayOn(
  config: Pick<Config, "JEV_RELAY_URL" | "PUBLIC_URL">,
): config is typeof config & { JEV_RELAY_URL: string } {
  if (config.JEV_RELAY_URL === "off") return false;
  try {
    return new URL(config.JEV_RELAY_URL).host !== new URL(config.PUBLIC_URL).host;
  } catch {
    return false;
  }
}
