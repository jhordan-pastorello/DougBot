import {
  type BrainCompactionStatus,
  type BrainCompactionTrigger,
  type BrainEffort,
  type BrainIdleTier,
  type BrainPlanItem,
  type BrainSpeed,
  type BrainStallPhase,
  type BrainTurnRequest,
  type BrainTurnTimings,
  GEMINI_ANY_OS_PROTOCOL,
  type ProviderFailureCause,
} from "@dougbot/adapters";
import type { ToolImage } from "@dougbot/providers";
import { planOf } from "@dougbot/providers/plans";
import type { CodeSetup } from "../git/machine";
import type { SessionReplacement, SessionStartReason } from "./session-metrics";

export type BrainKind =
  | "model"
  | "claude_code"
  | "codex"
  | "cursor"
  | "opencode"
  | "grok"
  | "antigravity"
  | "devin"
  | "kiro";

/** A brain that runs on the agent's computer with a person's plan (ADR 0114 adds Cursor). */
export type ComputerBrainKind = Exclude<BrainKind, "model">;

/**
 * Every brain, in the order the apps list them. Kept here, a module that imports nothing, because modules on both sides
 * of an import cycle (`routine-brain.ts` and `brain-settings.ts`) read it while they load.
 */
export const BRAIN_KINDS: readonly BrainKind[] = [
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

/** What people call each computer brain's CLI, in messages. */
export const BRAIN_NAMES: Readonly<Record<ComputerBrainKind, string>> = {
  claude_code: "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  opencode: "OpenCode",
  grok: "Grok Build",
  antigravity: "Antigravity CLI",
  devin: "Devin CLI",
  kiro: "Kiro CLI",
};

/**
 * Whether a computer brain runs on a computer's system (`hello.os`), as its runner allows: Cursor and Grok Build not on
 * Windows yet, the Antigravity CLI on Linux, macOS and Windows (ADR 0143, addendum 2026-11-27: off Linux from runner
 * protocol `GEMINI_ANY_OS_PROTOCOL`, which `geminiRunnerOld` checks). A system nobody reported passes: the runner says.
 */
export function brainRunsOn(kind: ComputerBrainKind, os: string | null | undefined): boolean {
  if (!os) return true;
  if (kind === "antigravity") return os === "linux" || os === "darwin" || os === "windows";
  if (kind === "cursor" || kind === "grok") return os !== "windows";
  return true;
}

/**
 * A runner too old for Gemini plans on its computer's system: off Linux, one before `GEMINI_ANY_OS_PROTOCOL` refuses
 * every Gemini sign-in and turn (ADR 0143, addendum 2026-11-27).
 */
export const geminiRunnerOld = (os: string | null | undefined, protocol: number) =>
  !!os && os !== "linux" && protocol < GEMINI_ANY_OS_PROTOCOL;

/** The plan each computer brain thinks with, as people buy it. */
export const BRAIN_PLAN_NAMES: Readonly<Record<ComputerBrainKind, string>> = {
  claude_code: "Claude",
  codex: "ChatGPT",
  cursor: "Cursor",
  opencode: "OpenCode",
  grok: "Grok",
  antigravity: "Gemini",
  devin: "Devin",
  kiro: "Kiro",
};

/**
 * A turn's permissions as its brain can keep them for an agent that always asks (ADR 0173). `prompts`: every call of
 * the CLI's own tools can reach our prompt (Claude Code on a runner that reads `permissions.asks`). Any other brain,
 * and an older runner, gets a `plan` turn: its own tools only read, so every change goes through our tools, which ask.
 */
export function askingPermissions(
  permissions: BrainTurnRequest["permissions"],
  prompts: boolean,
): BrainTurnRequest["permissions"] {
  if (permissions?.asks !== "always" || prompts || (permissions.mode ?? "work") !== "work") return permissions;
  return { ...permissions, mode: "plan" };
}

/** Brains that run on the agent's computer with a person's plan. */
export const isComputerBrain = (v: unknown): v is ComputerBrainKind =>
  v === "claude_code" ||
  v === "codex" ||
  v === "cursor" ||
  v === "opencode" ||
  v === "grok" ||
  v === "antigravity" ||
  v === "devin" ||
  v === "kiro";

/**
 * Brains whose shell runs in a sandbox of the CLI's own (ADR 0053 §3, 0114, 0142, 0143), the limit of what their turns
 * do. Claude Code's own sandbox is never switched on here, and OpenCode's, the Devin CLI's and the Kiro CLI's are never used.
 */
export const isSandboxedBrain = (v: unknown) => v === "codex" || v === "cursor" || v === "grok" || v === "antigravity";

/** The plan's name in a note: the coding plan's maker, else Claude's or ChatGPT's. */
export function planName(kind: BrainKind, provider?: string): string {
  const plan = planOf(provider);
  if (plan) return provider === "opencode" ? plan.name : plan.maker;
  return isComputerBrain(kind) ? BRAIN_PLAN_NAMES[kind] : "Claude";
}

/** The account a computer brain runs with (ADR 0041): a folder on the agent's machine. */
export interface BrainAccount {
  id: string;
  /** What people call it, for messages. */
  label: string;
  status: "active" | "signed_out";
  /** A key account's coding plan (`zai`…), which names the models it runs. */
  provider?: string;
  /** It thinks while the agent's own account, this one, is at its plan's limit (`standInAccount`). */
  standsInFor?: { id: string; label: string };
  /** The level its owner chose for while it stands in (`standInEffortOf`), in place of the turn's; absent: automatic. */
  standInEffort?: BrainEffort;
}

/** A tool as the engine offers it to a brain (same data the Tool Gateway lists for the run). */
export interface BrainTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>; // JSON Schema object
  /** The same in every run of the agent (`ToolSpec.stable`): the model brain's cached start of the tool list. */
  stable?: boolean;
  /**
   * A computer brain's harness lists it with its schema from the first round instead of holding it behind its own
   * tool search (the bridge's `tools/list`).
   */
  upFront?: boolean;
}

/** What a computer brain needs to reach the agent's machine. */
export interface BrainSession {
  /** Stable per thread (or per mission session): the executor's session id. */
  id: string;
  /** True when the session already exists on the machine (resume), false to start it. */
  resume: boolean;
  machineId: string;
  /** Folder on the machine (relative to the agent folder), e.g. "" or a mission repo dir. */
  cwd: string;
  /** Start in the agent's own folder, never one of its checkouts: the folder of its session before was gone. */
  ownFolder?: boolean;
  /** Why a new session started (`resume: false`, docs/adr/doug-0093-stable-cli-session.md). */
  startReason?: SessionStartReason;
  /** The previous session replaced by this one, if any (handoff-packet hook contract, doug-0093). */
  replacedFrom?: SessionReplacement;
}

export interface BrainTurn {
  runId: string;
  orgId: string;
  agentId: string;
  /** The person behind the run (ADR 0141): the model brain's calls count for them; null: nobody's. */
  personId?: string | null;
  channelId: string;
  threadRootId: string | null;
  /** The engine-built context (context.ts): system text + conversation, same for every brain. */
  system: string;
  /**
   * Computer brains: what holds for this conversation only ("# This conversation", `conversationText`), left out of
   * `system` so that is the same in every conversation of the agent. Read once per session (`systemWithConversation`
   * where a brain takes none apart).
   */
  conversation?: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  /** Tools this run may use (from the Tool Gateway, scopes applied). */
  tools: BrainTool[];
  /** Model id or alias for this brain ("claude-opus-5-5", "opus", "sonnet", "gpt-…"); undefined = brain default. */
  model?: string;
  /** Computer brains only. */
  session?: BrainSession;
  /** The agent runs as a CLI session (docs/adr/doug-0068-agent-as-cli-session.md): a cancel interrupts its turn. */
  cliSession?: boolean;
  /** A CLI session's skills, written on its computer as `SKILL.md` folders its CLI loads (§6). */
  skills?: { slug: string; description: string; body: string }[];
  /** Computer brains: the account to run with (absent: the computer's own sign-in). */
  account?: BrainAccount;
  /**
   * OpenCode on the lab path with no account (docs/adr/doug-0109-cheap-models-lab-path.md): its own free models alone,
   * with none of the computer's sign-ins, whoever connected the computer.
   */
  freeTierOnly?: boolean;
  /** How hard it thinks (absent: the CLI's or the API's default); the model brain only gets one from "Automático". */
  effort?: BrainEffort;
  /** Codex / Claude Code: `fast` on a conversation's turn of an agent set to it (`brainSpeedFor`); absent: standard speed. */
  speed?: BrainSpeed;
  /** Computer brains: the agent's context limit in tokens (`agents.context_tokens`); absent: the model's window. */
  contextTokens?: number;
  /** Computer brains: a person waits on this turn (the line's first rank); the runner holds a slot for one. */
  personWaiting?: boolean;
  /** Protocol 73 (docs/adr/doug-0093-stable-cli-session.md): compact the session before sending the prompt. */
  compactFirst?: boolean;
  /** Optional focus instructions for a manual pre-turn compaction (`/compact <instructions>`). */
  compactInstructions?: string;
  /** Protocol 73: maximum milliseconds to wait for pre-turn compaction before interrupting and proceeding. */
  compactionTimeoutMs?: number;
  /** When false, disables provider automatic context compaction (`DISABLE_AUTO_COMPACT=1` on Claude Code). */
  autoCompact?: boolean;
  /** Computer brains: idle retention profile (`doug-0095` §3); `"coding"` for `junin` and repository-backed agents. */
  idleTier?: BrainIdleTier;
  /** The text the person/system sent that starts this turn (also the last user message). */
  trigger: string;
  /**
   * Computer brains: deterministic replacement-session history handoff packet (<= 32,000 chars,
   * docs/adr/doug-0092-history-recall-and-session-handoff.md) when starting a new CLI session (`!session?.resume`).
   */
  handoff?: string;
  /**
   * Computer brains: the checkouts' sync already started for this turn (during the quiet window), used instead of
   * starting one (`prepareAgentCode`).
   */
  code?: Promise<CodeSetup | null>;
}

export interface ToolResult {
  content: string;
  isError?: boolean;
  /** Pictures and PDFs the tool returned, for the CLI to show (`MCP_IMAGES_PROTOCOL`). */
  images?: ToolImage[];
  /** The call is gated: the run pauses until a person decides (ADR 0015 approval or ask_user). */
  pause?: { kind: "approval" | "input"; id: string };
}

/** A person's message handed to a computer brain's turn in progress (live steering). */
export interface SteerMessage {
  /** A fresh UUID per handoff: `steer_read` names it once the turn read it. */
  uuid: string;
  /** Rendered as the loop renders messages read between turns. */
  text: string;
  /** "Parar e mandar": read now (the running tool moved to the background); a brain that can't is `unsupported`. */
  urgent?: boolean;
  /** Non-person messages (teammates, routines, notices) wait for running tools and never preempt. */
  waitsForRunningTools?: boolean;
}

/**
 * `accepted`: handed to the turn (read later: `steer_read`). `unsupported`:
 * this turn can't take messages mid-turn (they wait for its end), or not an
 * urgent one (the turn is stopped and started again instead). `no_turn`: the
 * turn isn't there (just ended, or not started yet).
 */
export type SteerReply =
  | { status: "accepted"; accepted: string[] }
  | { status: "unsupported" | "no_turn"; reason?: string };

export interface BrainIO {
  signal: AbortSignal;
  /** Model brain: the deadline for the model's first output (`GatewayCall.firstOutputMs`). */
  firstOutputMs?: number;
  /** Model brain: the engine executes tool calls through the Tool Gateway. */
  executeTool(call: { id: string; name: string; input: unknown }): Promise<ToolResult>;
  /**
   * Computer brains that can take messages mid-turn (Claude Code on runner
   * protocol 15) hand the engine a way to, once the turn is on its way, and
   * `null` when it ends. Brains that can't never call it.
   */
  steerable?(steer: ((messages: SteerMessage[]) => Promise<SteerReply>) | null): void;
}

export type BrainEvent =
  | { type: "text_delta"; text: string }
  | { type: "reasoning_delta"; text: string }
  /** `executed` present = already executed elsewhere (computer brains via the MCP bridge): the engine only records/displays it. */
  | { type: "tool_call"; id: string; name: string; input: unknown; executed?: ToolResult }
  | {
      type: "usage";
      /** Every input token the turn read (cache included); `cacheRead`/`cacheWrite` say how much of it was cache. */
      input: number;
      output: number;
      source: "api" | "plan";
      model?: string;
      cacheRead?: number;
      cacheWrite?: number;
      /** Computer brains: the API calls the turn made, and the most uncached input and whole input one of them read. */
      calls?: number;
      maxUncached?: number;
      maxContext?: number;
      /** Protocol 73 (docs/adr/doug-0093-stable-cli-session.md): last API call's context occupancy and provider window. */
      lastContextTokens?: number;
      contextWindow?: number;
    }
  | { type: "limit"; resetsAt?: string }
  | { type: "done"; text: string; session?: { id: string }; timings?: BrainTurnTimings }
  | {
      type: "error";
      code: string;
      message: string;
      retryable?: boolean;
      /** The computer dropped because our own server stopped (a restart): never from the runner's wire. */
      serverStop?: boolean;
      /** A `plan_limit`: whether the turn used a tool before it was cut (absent: an older runner, counted as worked). */
      worked?: boolean;
      /** Claude Code (runner protocol 50): why the provider refused or failed it, and its HTTP status. */
      cause?: ProviderFailureCause;
      httpStatus?: number;
    }
  /** Messages handed mid-turn (`BrainIO.steerable`) that the turn read, by their `uuid`. */
  | { type: "steer_read"; uuids: string[] }
  /** The computer brain's turn started and can accept `brain.steer` now (docs/adr/doug-0091-steer-like-lab.md). */
  | { type: "turn_started" }
  /** Fast failed (`message`: the provider's words) and this turn answered at standard speed. */
  | { type: "speed_fallback"; message: string }
  /** A computer brain started a call of its own: shown only, its `tool_call` with `executed` follows. */
  | { type: "tool_started"; id: string; name: string }
  /** A file a tool of the brain's own made, in the agent's folder (Codex's image generation): shown with the reply. */
  | { type: "file"; path: string }
  /**
   * The computer stopped the brain's CLI for its silence (where it was, the tool that ran and on what, how long): the
   * turn goes on in a resumed session (`resumed`), or ends (`brain_stalled`). Kept on the run's trail.
   */
  | { type: "stalled"; phase: BrainStallPhase; tool?: string; label?: string; silentMs: number; resumed: boolean }
  /** A computer brain's plan as it keeps it (Claude Code's TodoWrite, Codex's plan), whole each time it changes. */
  | { type: "plan"; items: BrainPlanItem[] }
  /** Protocol 73 (docs/adr/doug-0093-stable-cli-session.md): the provider retried an API call during this turn. */
  | { type: "provider_retry"; attempt: number; delayMs?: number; error?: string }
  /** Protocol 73 (docs/adr/doug-0093-stable-cli-session.md): pre-turn or native context compaction outcome. */
  | {
      type: "compaction";
      status: BrainCompactionStatus;
      trigger?: BrainCompactionTrigger;
      usedTokens?: number;
      contextWindow?: number;
      reason?: string;
    };

export interface Brain {
  kind: BrainKind;
  run(turn: BrainTurn, io: BrainIO): AsyncIterable<BrainEvent>;
}
