import type { EventEmitter } from "node:events";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CommandProfile } from "@dougbot/adapters/command-policy";
import type { AgentScope } from "@dougbot/adapters/machine-protocol";
import { isAccountId } from "@dougbot/adapters/machine-protocol";
import {
  ACCOUNT_MISSING_MESSAGE,
  ACCOUNT_SIGNED_OUT,
  type AccountFolders,
  type AccountGrant,
  accountEnv,
  accountSignIn,
} from "./accounts";
import { ACP_METHOD_NOT_FOUND, ACP_PROTOCOL_VERSION, AcpConnection, AcpError } from "./acp";
import { type CodexBrainEvent, CodexThreads, chatFolder, codexProfileOf, codexThreadKey } from "./brain-codex";
import { acpProblem, githubConfigDir, OpencodeTurnReader, opencodeBridge, opencodePrompt } from "./brain-opencode";
import { RunnerError } from "./errors";
import { killTree } from "./exec";
import { cliSpawn, envValue, KIRO_BIN } from "./executors";
import { CODEX_MCP_SERVER } from "./mcp";
import { resolveForAgent } from "./paths";
import type { Spawn } from "./scope-gate";
import { agentSecrets } from "./secrets";
import { type ChildProcess, spawn } from "./spawn";

/**
 * The Kiro branch of `brain.turn` (protocol 87, docs/adr/doug-0174-kiro-brain.md): one agent turn as one `kiro-cli acp`
 * process, driven through `acp.ts` like OpenCode's (`brain-opencode.ts`) and Devin's (`brain-devin.ts`).
 *
 * - Always an account: its folder is the CLI's whole home (`HOME`, with the XDG folders and `KIRO_HOME` under it): its
 *   sign-in (`kiro-cli/data.sqlite3`, a file, never the keychain), sessions, config and MCP servers. Two accounts never
 *   share a sign-in and the person's own Kiro config is never read (`accountEnv`).
 * - The session: our session → Kiro's lives in `<runner home>/brain/kiro-sessions.json`, per account and folder. A
 *   stored one is loaded (`session/load`, its replayed history only counted); one Kiro no longer has (it loads an empty
 *   session for an id it doesn't know: no history replayed) starts over with the engine's context leading its first
 *   prompt (ACP has no system prompt).
 * - The model: `session/set_config_option` (`model`) with the id `kiro-cli chat --list-models` lists; none: the
 *   account's default. (`--model` and `--agent` are v2-engine flags: they would switch engines.)
 * - Our MCP server goes with each session (`mcpServers`): stdio `agentes-runner mcp --run <run>`, or the bridge's URL.
 * - Permissions (ADR 0053 §3): every turn runs in the session mode `vibe` (Kiro's default agent). Its `plan` mode
 *   offers no MCP tools at all (checked on 3.11.1), so our bridge could not be reached there. Kiro's reads run with no
 *   question; what changes the computer (shell, writes) asks, and the answer is the profile's: a `work` turn allows
 *   every request; `plan` and `chat` (the team's right hand) allow only our bridge's calls, and `chat` also runs in an
 *   empty folder, untrusted, and stops at the first tool that isn't our bridge's.
 * - Events: `agent_message_chunk` streams the text; a tool call of Kiro's own, once it ended, is an executed
 *   `tool_call` (transcript only; our bridge's are left out: the engine ran them). Kiro reports credits, not tokens:
 *   no `usage` event, and the plan's credits are the person's (`source: "plan"` when a turn does carry tokens).
 * - No live steering: `brain.steer` answers `unsupported` and messages wait for the turn's end.
 */

/** After asking Kiro to stop, how long the turn waits for it before the process is killed. */
const STOP_WAIT_MS = 8000;
/** After the turn, how long the process may take to exit by itself before it is killed. */
const EXIT_GRACE_MS = 3000;
/** How long a process told to end has to go before the turn stops waiting for it. */
const KILL_WAIT_MS = 2000;
/** How long each step of starting (initialize, the session, the mode) may take. */
const SETUP_TIMEOUT_MS = 120_000;
/** A turn that hears nothing from Kiro this long, with no tool running, stops. */
export const KIRO_SILENCE_MS = 10 * 60_000;

/** `brain.turn` with `kind: "kiro"`. */
export interface KiroBrainTurnRequest {
  runId: string;
  kind: "kiro";
  session: { id: string; resume: boolean };
  cwd?: string;
  model?: string;
  system: string;
  prompt: string;
  mcp: { token: string; url?: string; tools?: string };
  agent?: AgentScope;
  account?: string;
  permissions?: { mode?: "plan" | "work" | "chat" };
  keepAlive?: boolean;
}

/** Where our session → Kiro session ids live in the runner home. */
export const kiroSessionsFile = (runnerHome: string) => path.join(runnerHome, "brain", "kiro-sessions.json");

/** The session key: per account and folder (a loaded Kiro session keeps the folder it started in). */
export const kiroSessionKey = (sessionId: string, account: string | undefined, cwd: string) =>
  `${codexThreadKey(sessionId, account)}|${cwd}`;

/** The session mode every turn runs in: Kiro's default agent (its `plan` mode has no MCP tools: ADR doug-0174). */
export const KIRO_MODE = "vibe";

/**
 * Whether a tool call is our bridge's. Kiro titles an MCP tool `@<server>/<tool>`; a shell command or a file's name
 * that merely mentions the server's name is not it.
 */
export const isKiroBridge = (name: string) => name.startsWith(`@${CODEX_MCP_SERVER}/`);

/** `Tool Load`: Kiro loads the definition of an MCP tool before it calls it. It changes nothing; it stands for the bridge. */
const TOOL_LOAD = "Tool Load";

/** Whether a permission request is for our bridge's tool (its MCP identity, else its title). */
export function isKiroBridgeRequest(params: unknown): boolean {
  const p = isRecord(params) ? params : {};
  const call = isRecord(p.toolCall) ? p.toolCall : {};
  const title = str(call.title);
  const meta = isRecord(p._meta) && isRecord(p._meta.kiro) ? p._meta.kiro : {};
  const mcp = isRecord(meta.mcpTool) && isRecord(meta.mcpTool.identity) ? meta.mcpTool.identity : {};
  return str(mcp.serverName) === CODEX_MCP_SERVER || isKiroBridge(title) || title === TOOL_LOAD;
}

/** One turn's `session/update`s: OpenCode's reader, with Kiro's `Tool Load` read as the bridge's. */
class KiroTurnReader extends OpencodeTurnReader {
  override update(update: unknown): CodexBrainEvent[] {
    if (isRecord(update) && update.sessionUpdate === "tool_call" && str(update.title) === TOOL_LOAD) {
      return super.update({ ...update, title: `@${CODEX_MCP_SERVER}/tool_load` });
    }
    return super.update(update);
  }
}

/** The args one turn's `kiro-cli acp` runs with: a `chat` turn trusts no workspace (none of its hooks, agents, MCP servers). */
export const kiroArgs = (chat: boolean) => ["acp", ...(chat ? ["--workspace-trust", "untrusted"] : [])];

/** The env one turn's `kiro-cli acp` runs with: the account's folder as its home, gh's sign-in where it was. */
export function kiroTurnEnv(input: {
  inherited: NodeJS.ProcessEnv;
  cwd: string;
  home: string;
  platform?: NodeJS.Platform;
}): NodeJS.ProcessEnv {
  const platform = input.platform ?? process.platform;
  const userHome =
    envValue(input.inherited, "HOME", platform) || envValue(input.inherited, "USERPROFILE", platform) || os.homedir();
  const env = accountEnv("kiro", input.home, input.inherited, platform);
  // The agent's commands inherit the account's home: gh keeps finding its sign-in where it was.
  env.GH_CONFIG_DIR = githubConfigDir(input.inherited, userHome, platform);
  env.PWD = input.cwd;
  return env;
}

/** How a turn that went wrong ends: a plan's limit, a sign-in, a timeout, or `kiro_failed`. */
export function kiroProblem(problem: string, worked = false): CodexBrainEvent[] {
  const didWork = worked ? { worked: true } : {};
  if (
    /usage limit|rate.?limit|too many requests|\b429\b|throttl|quota|out of (?:credits|usage)|insufficient (?:credits|usage)|(?:credits?|usage) (?:limit|exhausted|exceeded|ran out)|(?:reached|exceeded) (?:your |the )?(?:monthly |usage |credit )?(?:limit|quota)|upgrade your plan|overage/i.test(
      problem,
    )
  )
    return [{ type: "limit" }, { type: "error", code: "plan_limit", message: problem, worked }];
  if (
    /not (?:logged|signed) in|unauthori[sz]ed|\b401\b|auth(?:entication)? required|log ?in again|token (?:has )?expired/i.test(
      problem,
    )
  )
    return [{ type: "error", code: "not_logged_in", message: problem, retryable: true, ...didWork }];
  if (/\btimed?\s*out\b|\btimeout\b|deadline exceeded/i.test(problem))
    return [{ type: "error", code: "timeout", message: problem, retryable: true, ...didWork }];
  return [{ type: "error", code: "kiro_failed", message: problem, retryable: true, ...didWork }];
}

export interface KiroTurnInput {
  runId: string;
  sessionId: string;
  cwd: string;
  model?: string;
  system: string;
  prompt: string;
  mcp: { token: string; url?: string };
  /** The account (its sessions are its own): its folder. */
  account: { id: string; home: string };
  profile?: CommandProfile;
  /** Protocol 41: the team's right hand: an empty folder, Kiro's own tools refused, stopped at the first one it calls anyway. */
  chat?: boolean;
}

export interface KiroTurnOptions {
  sessions: CodexThreads;
  emit: (event: CodexBrainEvent) => void;
  signal: AbortSignal;
  mcpCommand?: string[];
  socketPath?: string;
  runnerHome: string;
  env?: Record<string, string>;
  redact?: (text: string) => string;
  /** Tests: the executable, how it starts, the system, the silence limit, and the exit grace. */
  bin?: string;
  spawn?: Spawn;
  platform?: NodeJS.Platform;
  silenceMs?: number;
  exitGraceMs?: number;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** `p`, or a rejection after `ms` (the timer cleared either way). */
function within<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

const goneWithin = (exited: Promise<unknown>, ms: number) =>
  within(
    exited.then(() => true),
    ms,
    "",
  ).catch(() => false);

type ExitError = Error & { exit?: { code: number | null; error?: Error } };

/** The option a permission request is answered with: an allow, or a reject (else the request is cancelled). */
function answerPermission(params: unknown, allow: boolean) {
  const p = isRecord(params) ? params : {};
  const options = Array.isArray(p.options) ? p.options.filter(isRecord) : [];
  const pick = allow
    ? (options.find((o) => str(o.kind) === "allow_once") ?? options.find((o) => str(o.kind).startsWith("allow")))
    : options.find((o) => str(o.kind).startsWith("reject"));
  return pick
    ? { outcome: { outcome: "selected", optionId: str(pick.optionId) } }
    : { outcome: { outcome: "cancelled" } };
}

/** Runs one Kiro turn and emits its events; ends with exactly one `done` or `error`. Never throws. */
export async function runKiroTurn(input: KiroTurnInput, opts: KiroTurnOptions): Promise<void> {
  const platform = opts.platform ?? process.platform;
  const windows = platform === "win32";
  let ended = false;
  const emit = (event: CodexBrainEvent) => {
    if (ended) return;
    if (event.type === "done" || event.type === "error") ended = true;
    opts.emit(event);
  };
  const fail = (code: string, message: string, retryable?: boolean) =>
    emit({ type: "error", code, message, ...(retryable ? { retryable } : {}) });

  const profile = input.profile ?? "work";
  const chat = input.chat === true;
  const inherited: NodeJS.ProcessEnv = { ...process.env, ...(opts.env ?? {}) };
  const env = kiroTurnEnv({ inherited, cwd: input.cwd, home: input.account.home, platform });
  try {
    // The account's home exists before the CLI starts (it keeps its data and config under it).
    mkdirSync(input.account.home, { recursive: true, mode: 0o700 });
  } catch (err) {
    return fail("kiro_failed", `The Kiro CLI's home couldn't be made: ${(err as Error).message}`, true);
  }
  const redact = opts.redact;
  const run = cliSpawn([opts.bin ?? KIRO_BIN], kiroArgs(chat), envValue(env, "PATH", platform), platform);
  let child: ChildProcess;
  try {
    child = (opts.spawn ?? spawn)(run.file, run.args, {
      cwd: input.cwd,
      env: run.env ? { ...env, ...run.env } : env,
      stdio: ["pipe", "pipe", "pipe"],
      detached: !windows,
      windowsHide: true,
      ...(run.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
  } catch (err) {
    const missing = (err as NodeJS.ErrnoException).code === "ENOENT";
    return fail(
      missing ? "kiro_missing" : "kiro_failed",
      missing ? "The Kiro CLI is not installed on this computer." : String(err),
      true,
    );
  }

  let stderr = "";
  child.stderr?.on("data", (c: Buffer) => {
    // Kiro logs to stderr: only its last lines say why it stopped.
    stderr = (stderr + c.toString("utf8")).slice(-2000);
  });
  const reader = new KiroTurnReader({
    ...(chat ? { chat: true } : {}),
    ...(redact ? { redact } : {}),
    isBridge: isKiroBridge,
    cli: "Kiro",
  });
  const sessionKey = kiroSessionKey(input.sessionId, input.account.id, input.cwd);
  const silenceMs = opts.silenceMs ?? KIRO_SILENCE_MS;
  const s = {
    sessionId: null as string | null,
    admitted: false,
    refusedAsk: null as string | null,
    /** The stored session being loaded, and how many updates of its history were replayed. */
    loading: null as string | null,
    replayed: 0,
    stopping: null as "canceled" | "silence" | "breach" | null,
    killTimer: undefined as ReturnType<typeof setTimeout> | undefined,
    lastProgressAt: Date.now(),
  };
  const admit = () => {
    if (s.admitted || !s.sessionId) return;
    s.admitted = true;
    opts.sessions.set(sessionKey, s.sessionId);
  };

  const conn = new AcpConnection(
    child.stdin as NonNullable<ChildProcess["stdin"]>,
    child.stdout as NonNullable<ChildProcess["stdout"]>,
    {
      onNotification(method, params) {
        if (method !== "session/update" || !isRecord(params)) return;
        // A load replays the history as updates: none of them is this turn's, but they show the session had one.
        if (s.sessionId === null && s.loading !== null && params.sessionId === s.loading) s.replayed++;
        if (params.sessionId !== s.sessionId) return;
        if (s.stopping === "breach") return;
        admit();
        s.lastProgressAt = Date.now();
        const events = reader.update(params.update);
        if (reader.breach) return stop("breach");
        for (const event of events) emit(event);
      },
      onRequest(method, params) {
        if (method !== "session/request_permission") {
          throw new AcpError(ACP_METHOD_NOT_FOUND, `Method not found: ${method}`);
        }
        const p = isRecord(params) ? params : {};
        const call = isRecord(p.toolCall) ? p.toolCall : {};
        const name = str(call.title) || str(call.name) || str(call.kind);
        // A `work` turn may do anything Kiro offers; `plan` and `chat` only call our bridge.
        const allow = (!chat && profile === "work") || isKiroBridgeRequest(params);
        if (!allow) {
          s.refusedAsk ??= name || "use a tool";
          if (chat) stop("breach");
        }
        return answerPermission(params, allow);
      },
    },
  );

  const exited = new Promise<{ code: number | null; error?: Error }>((resolve) => {
    const proc = child as unknown as EventEmitter;
    proc.on("error", (error: Error) => resolve({ code: null, error }));
    proc.on("close", (code: number | null) => resolve({ code }));
  });
  void exited.then(({ code, error }) => {
    const last = stderr.trim().split("\n").at(-1)?.trim() ?? "";
    const why = error?.message ?? `The Kiro CLI exited with code ${code ?? "?"}${last ? `: ${last}` : ""}`;
    const closed: ExitError = new Error(redact ? redact(why) : why);
    closed.exit = { code, ...(error ? { error } : {}) };
    conn.close(closed);
  });

  function stop(why: "canceled" | "silence" | "breach") {
    if (s.stopping) return;
    s.stopping = why;
    if (s.sessionId) conn.notify("session/cancel", { sessionId: s.sessionId });
    s.killTimer = setTimeout(() => killTree(child, "SIGKILL"), why === "breach" ? 0 : STOP_WAIT_MS);
  }
  const onAbort = () => stop("canceled");
  if (opts.signal.aborted) onAbort();
  else opts.signal.addEventListener("abort", onAbort, { once: true });
  const silence = setInterval(
    () => {
      if (s.sessionId && reader.running.size === 0 && Date.now() > s.lastProgressAt + silenceMs) stop("silence");
    },
    Math.min(15_000, Math.max(50, silenceMs / 4)),
  );
  const setup = <T>(p: Promise<T>) => within(p, SETUP_TIMEOUT_MS, "The Kiro CLI took too long to start");
  const stopped = () => {
    if (s.stopping === "canceled") fail("canceled", "The turn was canceled.");
    else if (s.stopping === "breach") {
      fail(
        "tools_not_locked",
        reader.breach ??
          `Kiro asked to ${s.refusedAsk ?? "use a tool of its own"}, which this turn may not do, so the turn stopped.`,
      );
    } else if (s.stopping === "silence") {
      emit({
        type: "error",
        code: "timeout",
        message: `The Kiro CLI said nothing for ${Math.round(silenceMs / 60_000)} minutes with no tool running, so the turn stopped.`,
        retryable: true,
        worked: reader.worked,
      });
    }
    return s.stopping !== null;
  };

  try {
    const init = await setup(
      conn.request<Record<string, unknown> | null>("initialize", {
        protocolVersion: ACP_PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "agentes-runner", version: "1" },
      }),
    );
    const caps = isRecord(init?.agentCapabilities) ? init.agentCapabilities : {};
    const mcpServers = [
      opencodeBridge({
        runId: input.runId,
        token: input.mcp.token,
        ...(input.mcp.url ? { url: input.mcp.url } : {}),
        ...(opts.mcpCommand ? { command: opts.mcpCommand } : {}),
        ...(opts.socketPath ? { socketPath: opts.socketPath } : {}),
        runnerHome: opts.runnerHome,
      }),
    ];

    // A stored session is loaded; one Kiro no longer has starts over, with the context.
    const stored = opts.sessions.get(sessionKey);
    let opened: Record<string, unknown> | null = null;
    let fresh = true;
    if (stored && caps.loadSession === true && !s.stopping) {
      s.loading = stored;
      opened = await setup(
        conn.request<Record<string, unknown> | null>("session/load", {
          sessionId: stored,
          cwd: input.cwd,
          mcpServers,
        }),
      ).then(
        (r) => r ?? {},
        () => null,
      );
      if (opened) {
        s.sessionId = stored;
        s.admitted = true;
        // Kiro answers a load of an id it doesn't know with an empty session: nothing replayed, so the context goes again.
        fresh = s.replayed === 0;
      } else opts.sessions.delete(sessionKey);
    } else if (stored) opts.sessions.delete(sessionKey);
    if (!opened && !s.stopping) {
      opened = await setup(conn.request<Record<string, unknown> | null>("session/new", { cwd: input.cwd, mcpServers }));
      s.sessionId = str(opened?.sessionId) || null;
      if (!s.sessionId) throw new Error("The Kiro CLI didn't start a session");
    }
    const sessionId = s.sessionId;
    // The session mode: always Kiro's default agent, which carries our bridge's tools (the profile is the answers to
    // its permission requests). A loaded session says its mode in its metadata.
    const modes = isRecord(opened?.modes) ? opened.modes : {};
    const meta = isRecord(opened?._meta) ? opened._meta : {};
    const current = str(modes.currentModeId) || str(meta.agentMode);
    const available = Array.isArray(modes.availableModes)
      ? modes.availableModes.filter(isRecord).map((m) => str(m.id))
      : [];
    if (sessionId && !s.stopping && current !== KIRO_MODE) {
      if (available.length && !available.includes(KIRO_MODE)) {
        return fail("kiro_failed", `The Kiro CLI here has no "${KIRO_MODE}" mode for this turn. Update it.`, true);
      }
      await setup(conn.request("session/set_mode", { sessionId, modeId: KIRO_MODE })).catch((err: unknown) => {
        throw new Error(`The Kiro CLI didn't take the "${KIRO_MODE}" mode: ${acpProblem(err).message}`);
      });
    }
    // The model, as `session/new` lists them (a config option); none chosen: the account's default.
    if (sessionId && !s.stopping && input.model) {
      const model = input.model;
      await setup(conn.request("session/set_config_option", { sessionId, configId: "model", value: model })).catch(
        (err: unknown) => {
          throw new Error(`The Kiro CLI didn't take the "${model}" model: ${acpProblem(err).message}`);
        },
      );
    }

    if (stopped()) return;
    s.lastProgressAt = Date.now();
    const answer = await conn
      .request<Record<string, unknown> | null>("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: opencodePrompt(input.system, input.prompt, fresh) }],
      })
      .then(
        (result) => ({ ok: true as const, result }),
        (error: unknown) => ({ ok: false as const, error }),
      );
    if (answer.ok) {
      admit();
      // Kiro's answer carries no token counts (its turn's cost is credits, in a `session_info_update`).
      for (const event of reader.usage(answer.result?.usage, input.model)) emit(event);
    }
    if (stopped()) return;
    if (!answer.ok) {
      if ((answer.error as ExitError).exit) throw answer.error;
      const problem = acpProblem(answer.error);
      if (problem.auth) {
        return emit({
          type: "error",
          code: "not_logged_in",
          message: problem.message,
          retryable: true,
          ...(reader.worked ? { worked: true } : {}),
        });
      }
      for (const event of kiroProblem(problem.message, reader.worked)) emit(event);
      return;
    }
    const stopReason = str(answer.result?.stopReason);
    if (stopReason === "cancelled") {
      return fail(
        "kiro_failed",
        s.refusedAsk
          ? `Kiro asked for permission to ${s.refusedAsk}, which this agent may not do here, so the turn stopped.`
          : "The Kiro CLI stopped the turn by itself.",
        true,
      );
    }
    const text = reader.answer || reader.streamed;
    if (stopReason === "refusal" && !text.trim()) return fail("model_refused", "The model refused to answer.");
    emit({ type: "done", text, session: { id: input.sessionId } });
  } catch (err) {
    if (stopped()) return;
    const exit = (err as ExitError).exit;
    const missing =
      (exit?.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT" || (windows && exit?.code === 9009);
    if (missing) return fail("kiro_missing", "The Kiro CLI is not installed on this computer.", true);
    const problem = acpProblem(err);
    for (const event of kiroProblem(problem.message, reader.worked)) emit(event);
  } finally {
    clearInterval(silence);
    clearTimeout(s.killTimer);
    opts.signal.removeEventListener("abort", onAbort);
    conn.close();
    if (!ended) fail("kiro_failed", "The Kiro CLI ended without an answer.", true);
    child.stdin?.end();
    if (!(await goneWithin(exited, s.stopping === "breach" ? 0 : (opts.exitGraceMs ?? EXIT_GRACE_MS)))) {
      killTree(child, "SIGTERM");
      if (!(await goneWithin(exited, KILL_WAIT_MS))) {
        killTree(child, "SIGKILL");
        await goneWithin(exited, KILL_WAIT_MS);
      }
    }
  }
}

/** What the runner's `brain.turn` handler hands the Kiro branch. */
export interface KiroBrainContext {
  folder: string;
  exec: boolean;
  runnerHome: string;
  secretsDir?: string;
  mcp?: { socketPath: string; command: string[] };
  sessions?: CodexThreads;
  bin?: string;
  grants?: string[];
  accounts?: AccountFolders;
  grant?: AccountGrant;
  spawn?: Spawn;
}

const sessionStores = new Map<string, CodexThreads>();

/** `brain.turn` with `kind: "kiro"`: the turn's folder in the agent's own folder, its account and secrets, the turn. */
export async function handleKiroBrainTurn(
  ctx: KiroBrainContext,
  req: KiroBrainTurnRequest,
  scope: { signal: AbortSignal; emit: (event: CodexBrainEvent) => void },
): Promise<void> {
  if (!ctx.exec) throw new RunnerError("not_allowed", "The Kiro CLI is turned off on this computer");
  if (!req.agent) throw new RunnerError("bad_request", "A brain turn belongs to an agent");
  if (typeof req.runId !== "string" || !/^[a-zA-Z0-9-]{8,64}$/.test(req.runId)) {
    throw new RunnerError("bad_request", "runId is invalid");
  }
  if (typeof req.session?.id !== "string" || !/^[a-zA-Z0-9-]{8,64}$/.test(req.session.id)) {
    throw new RunnerError("bad_request", "session.id is invalid");
  }
  if (typeof req.mcp?.token !== "string" || !req.mcp.token)
    throw new RunnerError("bad_request", "mcp.token is required");
  if (typeof req.model === "string" && req.model && !/^[\w.:/-]{1,80}$/.test(req.model)) {
    throw new RunnerError("bad_request", "model is invalid");
  }
  // The account's folder or nothing (never the computer's own Kiro sign-in, its config or daemon).
  const accountId: unknown = req.account;
  if (accountId === undefined || accountId === null || accountId === "") {
    scope.emit({
      type: "error",
      code: "not_logged_in",
      message: "Kiro thinks only with a Kiro account connected for the agent. Connect one on the agent's page.",
      retryable: false,
    });
    return;
  }
  if (!isAccountId(accountId)) throw new RunnerError("bad_request", "Invalid account id");
  const signIn = await accountSignIn(ctx.accounts, "kiro", accountId, ctx.grant);
  if (signIn === "signed_out") {
    scope.emit({ type: "error", code: "not_logged_in", message: ACCOUNT_SIGNED_OUT, retryable: true });
    return;
  }
  if (signIn === "missing") {
    scope.emit({ type: "error", code: "account_missing", message: ACCOUNT_MISSING_MESSAGE.kiro, retryable: false });
    return;
  }
  try {
    const chat = req.permissions?.mode === "chat";
    // A `chat` turn starts in an empty folder of its own, whatever the request names.
    const folder = chat ? chatFolder(ctx.runnerHome, String(req.agent.id)) : ctx.folder;
    let cwd = folder;
    if (!chat && typeof req.cwd === "string" && req.cwd.trim() !== "") {
      const resolved = await resolveForAgent(folder, ctx.grants, req.cwd);
      if (!resolved.exists) throw new RunnerError("not_found", `The folder ${req.cwd} doesn't exist`);
      cwd = resolved.abs;
    }
    const secrets = chat ? null : await agentSecrets(ctx.secretsDir, req.agent);
    const file = kiroSessionsFile(ctx.runnerHome);
    const sessions = ctx.sessions ?? sessionStores.get(file) ?? new CodexThreads(file);
    sessionStores.set(file, sessions);
    await runKiroTurn(
      {
        runId: req.runId,
        sessionId: req.session.id,
        cwd,
        ...(typeof req.model === "string" && req.model ? { model: req.model } : {}),
        system: typeof req.system === "string" ? req.system : "",
        prompt: typeof req.prompt === "string" ? req.prompt : "",
        mcp: { token: req.mcp.token, ...(typeof req.mcp.url === "string" && req.mcp.url ? { url: req.mcp.url } : {}) },
        account: { id: accountId, home: signIn.home },
        profile: codexProfileOf(req),
        ...(chat ? { chat } : {}),
      },
      {
        sessions,
        emit: scope.emit,
        signal: scope.signal,
        runnerHome: ctx.runnerHome,
        ...(ctx.mcp ? { mcpCommand: ctx.mcp.command, socketPath: ctx.mcp.socketPath } : {}),
        ...(secrets ? { env: secrets.env, redact: secrets.redact } : {}),
        ...(ctx.bin ? { bin: ctx.bin } : {}),
        ...(ctx.spawn ? { spawn: ctx.spawn } : {}),
      },
    );
  } finally {
    signIn.release?.();
  }
}
