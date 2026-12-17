import { createHash, randomBytes } from "node:crypto";
import type { EventEmitter } from "node:events";
import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import {
  type AccountKind,
  isAccountId,
  isAccountKind,
  isT3CodeToolName,
  T3_CODE_LIMITS,
  type T3CodeAccountRef,
  type T3CodeCallReply,
  type T3CodeStatusReply,
  type T3CodeStopReply,
  type T3CodeSyncedProvider,
  type T3CodeToolName,
} from "@dougbot/adapters/machine-protocol";
import { redactCommon } from "@dougbot/adapters/redact";
import { redactSecrets } from "@dougbot/adapters/secret-box";
import { planOf } from "@dougbot/providers/plans";
import {
  type AccountFolders,
  type AccountGrant,
  type AccountSignIn,
  accountEnv,
  accountSettingsEnv,
  accountSignIn,
  cursorKeyOf,
  opencodeKeyOf,
  withoutSignIns,
} from "./accounts";
import { RunnerError } from "./errors";
import { killTree } from "./exec";
import {
  AGY_BIN,
  AGY_NO_UPDATE_ENV,
  CURSOR_BIN,
  cliSpawn,
  isExecutable,
  OPENCODE_BIN,
  resolveCommand,
} from "./executors";
import { PROVIDER_PROCESS_GROUP } from "./process-group";
import { type ChildProcess, spawn } from "./spawn";

const T3_BINARY_NAME = process.platform === "win32" ? "t3.cmd" : "t3";
const T3_EXE_NAME = process.platform === "win32" ? "t3.exe" : "t3";
const T3_SERVER_STARTUP_MS = 20_000;
const T3_INSTALL_TIMEOUT_MS = 120_000;
const T3_PAIRING_TIMEOUT_MS = 15_000;
const T3_DEFAULT_CALL_TIMEOUT_MS = 90_000;
const T3_MAX_CALL_TIMEOUT_MS = 300_000;
const T3_DEFAULT_IDLE_MS = 30 * 60_000;
const T3_REDIRECT_URI = "http://127.0.0.1/callback";
const DOUGBOT_INSTANCE_PREFIX = "dougbot-";

/** T3 Code's driver per account kind; a kind it has no driver for (Devin, Kiro) is not mirrored. */
const DRIVER_BY_KIND: Partial<Record<AccountKind, string>> = {
  claude_code: "claudeAgent",
  codex: "codex",
  antigravity: "antigravity",
  opencode: "opencode",
  cursor: "cursor",
  grok: "grok",
};

const BIN_BY_KIND: Partial<Record<AccountKind, string>> = {
  claude_code: "claude",
  codex: "codex",
  antigravity: AGY_BIN,
  opencode: OPENCODE_BIN,
  cursor: CURSOR_BIN,
};

export interface T3ProviderEnvVar {
  name: string;
  value: string;
  sensitive: boolean;
}

export interface T3ProviderInstanceEntry {
  driver: string;
  displayName: string;
  enabled: boolean;
  environment: T3ProviderEnvVar[];
  config: Record<string, unknown>;
}

export interface BuiltProviderInstances {
  instances: Record<string, T3ProviderInstanceEntry>;
  synced: T3CodeSyncedProvider[];
  secrets: string[];
  releases: Array<() => void>;
  fingerprint: string;
}

export interface T3CodeDeps {
  accounts?: AccountFolders;
  toolsDir?: string;
  idleMs?: number;
  log?: (line: string) => void;
  /** Tests/overrides: resolve or install the `t3` binary path cleanly without touching global PATH. */
  findBinary?: () => string | null;
  installBinary?: (toolsDir: string, signal?: AbortSignal) => Promise<string | null>;
  versionOf?: (binaryPath: string) => Promise<string | undefined>;
  allocatePort?: () => Promise<number>;
  spawnServer?: (
    binaryPath: string,
    baseDir: string,
    port: number,
  ) => {
    child: ChildProcess;
    origin: string;
  };
  createPairing?: (binaryPath: string, baseDir: string, signal?: AbortSignal) => Promise<string>;
  fetch?: typeof fetch;
  now?: () => number;
}

export interface T3RequestContext {
  agentId: string;
  workspaceReal: string;
  grants?: (kind: AccountKind, id: string) => AccountGrant | undefined;
  signal?: AbortSignal;
}

interface ManagedServer {
  agentId: string;
  workspaceReal: string;
  baseDir: string;
  binaryPath: string;
  version?: string;
  origin: string;
  child: ChildProcess;
  exited: boolean;
  exitError?: string;
  stderrTail: string[];
  fingerprint: string;
  synced: T3CodeSyncedProvider[];
  secrets: string[];
  releases: Array<() => void>;
  accessToken?: string;
  accessTokenExpiresAt: number;
  mcpInitialized: boolean;
  mcpSessionId?: string;
  idleTimer?: ReturnType<typeof setTimeout>;
  rpcSeq: number;
}

/** Deterministic, schema-safe providerInstance ID in T3 Code's `settings.json`. */
export function t3ProviderInstanceId(kind: AccountKind, accountId: string): string {
  return `${DOUGBOT_INSTANCE_PREFIX}${kind.replace(/_/g, "-")}-${accountId}`;
}

function redactAll(text: string, secrets: readonly string[]): string {
  let out = redactCommon(text);
  const items = secrets.filter((s) => s.length >= 4).map((value, i) => ({ name: `T3_SECRET_${i}`, value }));
  if (items.length > 0) out = redactSecrets(out, items);
  return out;
}

function redactDeep(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string") return redactAll(value, secrets);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, secrets));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v, secrets);
    return out;
  }
  return value;
}

function cutText(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return { text: `${text.slice(0, Math.max(0, max - 12))}\n[truncated]`, truncated: true };
}

function combineAbortSignals(
  parent: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (parent?.aborted) {
    controller.abort();
    return { signal: controller.signal, cleanup: () => undefined };
  }
  parent?.addEventListener("abort", onParentAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onParentAbort);
    },
  };
}

function toEnvPairs(env: Record<string, string | undefined>, sensitive: boolean): T3ProviderEnvVar[] {
  const out: T3ProviderEnvVar[] = [];
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined) out.push({ name, value, sensitive });
  }
  return out;
}

function resolveCliBinary(kind: AccountKind): string | undefined {
  const bin = BIN_BY_KIND[kind];
  if (!bin) return undefined;
  const resolved = resolveCommand(bin);
  return isExecutable(resolved) ? resolved : undefined;
}

function sanitizeLabel(ref: T3CodeAccountRef, fallback: string): string {
  const raw = typeof ref.label === "string" ? ref.label.trim() : "";
  return (raw || fallback).slice(0, T3_CODE_LIMITS.label);
}

/**
 * Mirrors authorized DougBot AI accounts into T3 Code `providerInstances` entries, preserving each account's own
 * home directory, environment variables, keys, or tokens while holding shared refresh watches until released.
 */
export async function buildProviderInstances(
  accounts: readonly T3CodeAccountRef[],
  deps: {
    folders?: AccountFolders;
    grants?: (kind: AccountKind, id: string) => AccountGrant | undefined;
    resolveCli?: (kind: AccountKind) => string | undefined;
  },
): Promise<BuiltProviderInstances> {
  const instances: Record<string, T3ProviderInstanceEntry> = {};
  const synced: T3CodeSyncedProvider[] = [];
  const secrets: string[] = [];
  const releases: Array<() => void> = [];
  const seen = new Set<string>();
  const cliLookup = deps.resolveCli ?? resolveCliBinary;

  for (const raw of accounts.slice(0, T3_CODE_LIMITS.accounts)) {
    if (!isAccountKind(raw.kind) || !isAccountId(raw.id)) continue;
    const dedupeKey = `${raw.kind}:${raw.id}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const instanceId = t3ProviderInstanceId(raw.kind, raw.id);
    const driver = DRIVER_BY_KIND[raw.kind];
    if (!driver) continue;

    if (raw.kind === "grok") {
      synced.push({
        instanceId,
        accountId: raw.id,
        kind: raw.kind,
        driver,
        displayName: sanitizeLabel(raw, `Grok (${raw.id})`),
        mode: "skipped",
        reason: "unsupported_in_t3_code",
      });
      continue;
    }

    const grant = deps.grants?.(raw.kind, raw.id);
    if (grant?.kind === "hosted") {
      synced.push({
        instanceId,
        accountId: raw.id,
        kind: raw.kind,
        driver,
        displayName: sanitizeLabel(raw, `Claude Code (${raw.id})`),
        mode: "skipped",
        reason: "shared_host_only",
      });
      continue;
    }

    const signIn: AccountSignIn | "signed_out" | "missing" = await accountSignIn(deps.folders, raw.kind, raw.id, grant);
    if (signIn === "signed_out" || signIn === "missing") {
      synced.push({
        instanceId,
        accountId: raw.id,
        kind: raw.kind,
        driver,
        displayName: sanitizeLabel(raw, `${driver} (${raw.id})`),
        mode: "skipped",
        reason: signIn,
      });
      continue;
    }

    const binaryPath = cliLookup(raw.kind);
    const built = await buildProviderEntry(raw, signIn, binaryPath, secrets);
    if (!built.ok) {
      signIn.release?.();
      synced.push({
        instanceId,
        accountId: raw.id,
        kind: raw.kind,
        driver,
        displayName: sanitizeLabel(raw, `${driver} (${raw.id})`),
        mode: "skipped",
        reason: built.reason,
      });
      continue;
    }

    if (signIn.release) releases.push(signIn.release);
    instances[instanceId] = built.entry;
    synced.push({
      instanceId,
      accountId: raw.id,
      kind: raw.kind,
      driver,
      displayName: built.entry.displayName,
      mode: "synced",
    });
  }

  const fingerprint = createHash("sha256").update(JSON.stringify({ instances, synced })).digest("hex");

  return { instances, synced, secrets, releases, fingerprint };
}

async function buildProviderEntry(
  ref: T3CodeAccountRef,
  signIn: AccountSignIn,
  binaryPath: string | undefined,
  secrets: string[],
): Promise<{ ok: true; entry: T3ProviderInstanceEntry } | { ok: false; reason: string }> {
  if (ref.kind === "claude_code") {
    if (signIn.planKey) {
      const plan = planOf(signIn.planKey.provider);
      if (!plan) return { ok: false, reason: "unsupported_plan" };
      secrets.push(signIn.planKey.key);
      const settingsEnv = accountSettingsEnv(plan, undefined);
      const environment: T3ProviderEnvVar[] = [
        ...toEnvPairs(settingsEnv, false),
        { name: "CLAUDE_CONFIG_DIR", value: signIn.home, sensitive: false },
        { name: plan.claudeCode.tokenEnv, value: signIn.planKey.key, sensitive: true },
      ];
      const customModels = plan.claudeCode.models.map((m) => ({ slug: m.id, displayName: m.label }));
      return {
        ok: true,
        entry: {
          driver: "claudeAgent",
          displayName: sanitizeLabel(ref, `${plan.name} (${ref.id})`),
          enabled: true,
          environment,
          config: {
            enabled: true,
            ...(binaryPath ? { binaryPath } : {}),
            homePath: signIn.home,
            ...(customModels.length > 0 ? { customModels } : {}),
          },
        },
      };
    }

    const settingsEnv = accountSettingsEnv(undefined, undefined);
    const environment: T3ProviderEnvVar[] = [
      ...toEnvPairs(settingsEnv, false),
      { name: "CLAUDE_CONFIG_DIR", value: signIn.home, sensitive: false },
    ];
    if (signIn.token) {
      secrets.push(signIn.token);
      environment.push({ name: "CLAUDE_CODE_OAUTH_TOKEN", value: signIn.token, sensitive: true });
    }
    return {
      ok: true,
      entry: {
        driver: "claudeAgent",
        displayName: sanitizeLabel(ref, `Claude Code (${ref.id})`),
        enabled: true,
        environment,
        config: {
          enabled: true,
          ...(binaryPath ? { binaryPath } : {}),
          homePath: signIn.home,
        },
      },
    };
  }

  if (ref.kind === "codex") {
    return {
      ok: true,
      entry: {
        driver: "codex",
        displayName: sanitizeLabel(ref, `Codex (${ref.id})`),
        enabled: true,
        environment: toEnvPairs(accountEnv("codex", signIn.home, {}), false),
        config: {
          enabled: true,
          setupMode: "existing",
          ...(binaryPath ? { binaryPath } : {}),
          homePath: signIn.home,
        },
      },
    };
  }

  if (ref.kind === "antigravity") {
    const agyEnv = { ...accountEnv("antigravity", signIn.home, {}), ...AGY_NO_UPDATE_ENV };
    return {
      ok: true,
      entry: {
        driver: "antigravity",
        displayName: sanitizeLabel(ref, `Antigravity / Gemini (${ref.id})`),
        enabled: true,
        environment: toEnvPairs(agyEnv, false),
        config: {
          enabled: true,
          authMethod: "login",
          ...(binaryPath ? { binaryPath } : {}),
        },
      },
    };
  }

  if (ref.kind === "opencode") {
    const key = await opencodeKeyOf(signIn.home);
    if (!key) return { ok: false, reason: "signed_out" };
    secrets.push(key);
    const environment = [
      ...toEnvPairs(accountEnv("opencode", signIn.home, {}), false),
      { name: "OPENCODE_API_KEY", value: key, sensitive: true },
    ];
    return {
      ok: true,
      entry: {
        driver: "opencode",
        displayName: sanitizeLabel(ref, `OpenCode (${ref.id})`),
        enabled: true,
        environment,
        config: {
          enabled: true,
          ...(binaryPath ? { binaryPath } : {}),
        },
      },
    };
  }

  if (ref.kind === "cursor") {
    const key = await cursorKeyOf(signIn.home);
    if (key) secrets.push(key);
    const environment = [
      ...toEnvPairs(accountEnv("cursor", signIn.home, {}), false),
      ...(key ? [{ name: "CURSOR_API_KEY", value: key, sensitive: true }] : []),
    ];
    return {
      ok: true,
      entry: {
        driver: "cursor",
        displayName: sanitizeLabel(ref, `Cursor (${ref.id})`),
        enabled: true,
        environment,
        config: {
          enabled: true,
          ...(binaryPath ? { binaryPath } : {}),
        },
      },
    };
  }

  return { ok: false, reason: "unsupported" };
}

/**
 * Writes synced `dougbot-*` `providerInstances` into `<baseDir>/userdata/settings.json` atomically (`0600`).
 * When `instances` is omitted, existing `providerInstances` (including previously synced `dougbot-*` entries)
 * remain intact while ensuring the base directory and default headless settings exist.
 */
export function syncT3SettingsFile(
  baseDir: string,
  instances?: Record<string, T3ProviderInstanceEntry>,
): { settingsPath: string } {
  const userdataDir = path.join(baseDir, "userdata");
  mkdirSync(baseDir, { recursive: true, mode: 0o700 });
  mkdirSync(userdataDir, { recursive: true, mode: 0o700 });
  chmodSync(baseDir, 0o700);
  chmodSync(userdataDir, 0o700);

  const settingsPath = path.join(userdataDir, "settings.json");
  let existing: Record<string, unknown> = {};
  try {
    const raw = readFileSync(settingsPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) existing = parsed as Record<string, unknown>;
  } catch {
    existing = {};
  }

  const prevInstances =
    existing.providerInstances &&
    typeof existing.providerInstances === "object" &&
    !Array.isArray(existing.providerInstances)
      ? (existing.providerInstances as Record<string, unknown>)
      : {};

  const mergedInstances: Record<string, unknown> = {};
  if (instances === undefined) {
    Object.assign(mergedInstances, prevInstances);
  } else {
    for (const [key, value] of Object.entries(prevInstances)) {
      if (!key.startsWith(DOUGBOT_INSTANCE_PREFIX)) mergedInstances[key] = value;
    }
    for (const [key, value] of Object.entries(instances)) {
      mergedInstances[key] = value;
    }
  }

  const nextSettings: Record<string, unknown> = {
    ...existing,
    enableProviderUpdateChecks: false,
    defaultRuntimeMode: typeof existing.defaultRuntimeMode === "string" ? existing.defaultRuntimeMode : "auto",
    providerInstances: mergedInstances,
  };

  const tmp = `${settingsPath}.tmp.${process.pid}.${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(tmp, JSON.stringify(nextSettings, null, 2), { encoding: "utf8", mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, settingsPath);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // Best-effort cleanup of temp settings file on write failure.
    }
    throw err;
  }
  return { settingsPath };
}

function defaultFindT3Binary(toolsDir: string): string | null {
  const override = process.env.T3_CODE_BIN?.trim();
  if (override && isExecutable(override)) return override;

  const onPath = resolveCommand("t3");
  if (isExecutable(onPath)) return onPath;

  const candidates = [
    path.join(toolsDir, "node_modules", ".bin", T3_BINARY_NAME),
    path.join(toolsDir, "node_modules", ".bin", T3_EXE_NAME),
    path.join(os.homedir(), ".local", "bin", T3_BINARY_NAME),
    path.join(os.homedir(), ".local", "bin", T3_EXE_NAME),
    path.join(os.homedir(), ".npm-global", "bin", T3_BINARY_NAME),
    "/usr/local/bin/t3",
    "/opt/homebrew/bin/t3",
  ];
  for (const c of candidates) {
    if (isExecutable(c)) return c;
  }
  return null;
}

function runCliCapture(
  command: readonly string[],
  args: readonly string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal },
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const launch = cliSpawn(command, args);
    const child = spawn(launch.file, launch.args, {
      cwd: opts.cwd,
      env: opts.env,
      windowsHide: true,
      windowsVerbatimArguments: launch.windowsVerbatimArguments,
      detached: PROVIDER_PROCESS_GROUP,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const keep = 64 * 1024;
    child.stdout?.on("data", (d: Buffer) => {
      if (stdout.length < keep) stdout += d.toString("utf8");
    });
    child.stderr?.on("data", (d: Buffer) => {
      if (stderr.length < keep) stderr += d.toString("utf8");
    });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => {
      killTree(child, "SIGTERM");
      finish(() => reject(new RunnerError("internal", "Cancelled")));
    };
    const timer = setTimeout(() => {
      killTree(child, "SIGKILL");
      finish(() => resolve({ code: 124, stdout, stderr: `${stderr}\ntimed out` }));
    }, opts.timeoutMs);
    if (opts.signal?.aborted) {
      onAbort();
      return;
    }
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const emitter = child as unknown as EventEmitter;
    emitter.once("error", (err: Error) => finish(() => reject(err)));
    emitter.once("exit", (code: number | null) => finish(() => resolve({ code: code ?? 1, stdout, stderr })));
  });
}

async function defaultInstallT3Binary(toolsDir: string, signal?: AbortSignal): Promise<string | null> {
  if (process.env.T3_CODE_AUTO_INSTALL === "0") return null;
  if (typeof process.getuid === "function" && process.getuid() === 0) return null;

  mkdirSync(toolsDir, { recursive: true, mode: 0o755 });
  const npm = resolveCommand("npm");
  if (isExecutable(npm)) {
    const res = await runCliCapture([npm], ["install", "--prefix", toolsDir, "--no-audit", "--no-fund", "t3@latest"], {
      cwd: toolsDir,
      timeoutMs: T3_INSTALL_TIMEOUT_MS,
      signal,
    });
    if (res.code === 0) {
      const bin = defaultFindT3Binary(toolsDir);
      if (bin) return bin;
    }
  }
  const bun = resolveCommand("bun");
  if (isExecutable(bun)) {
    const res = await runCliCapture([bun], ["add", "--cwd", toolsDir, "t3@latest"], {
      cwd: toolsDir,
      timeoutMs: T3_INSTALL_TIMEOUT_MS,
      signal,
    });
    if (res.code === 0) {
      const bin = defaultFindT3Binary(toolsDir);
      if (bin) return bin;
    }
  }
  return null;
}

async function defaultVersionOf(binaryPath: string): Promise<string | undefined> {
  try {
    const r = await runCliCapture([binaryPath], ["--version"], {
      env: { ...withoutSignIns(process.env), T3CODE_TELEMETRY_ENABLED: "false" },
      timeoutMs: 5000,
    });
    if (r.code !== 0) return undefined;
    const line = r.stdout.trim().split(/\r?\n/)[0]?.trim();
    return line ? line.slice(0, 64) : undefined;
  } catch {
    return undefined;
  }
}

async function defaultAllocatePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    (srv as unknown as EventEmitter).once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      srv.close((err) => {
        if (err) reject(err);
        else if (!port) reject(new Error("Could not allocate local port for t3 serve"));
        else resolve(port);
      });
    });
  });
}

function defaultSpawnServer(binaryPath: string, baseDir: string, port: number) {
  const launch = cliSpawn(
    [binaryPath],
    ["serve", "--base-dir", baseDir, "--host", "127.0.0.1", "--port", String(port)],
  );
  const child = spawn(launch.file, launch.args, {
    cwd: baseDir,
    env: { ...withoutSignIns(process.env), T3CODE_TELEMETRY_ENABLED: "false" },
    windowsHide: true,
    windowsVerbatimArguments: launch.windowsVerbatimArguments,
    detached: PROVIDER_PROCESS_GROUP,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return { child, origin: `http://127.0.0.1:${port}` };
}

function extractCredential(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const credential = (parsed as { credential?: unknown }).credential;
  return typeof credential === "string" && credential.trim() ? credential.trim() : null;
}

/** Parses `t3 auth pairing create --json` output whether emitted as pretty multi-line JSON, prefixed text, or NDJSON. */
export function parsePairingJson(stdout: string): string | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;

  try {
    const direct = extractCredential(JSON.parse(trimmed));
    if (direct) return direct;
  } catch {
    // Fall through to object slice and NDJSON line scanning.
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const sliced = extractCredential(JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)));
      if (sliced) return sliced;
    } catch {
      // Fall through to reverse line-by-line scan.
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line) continue;
    try {
      const cred = extractCredential(JSON.parse(line));
      if (cred) return cred;
    } catch {
      // Ignore non-JSON lines preceding CLI output.
    }
  }
  return null;
}

async function defaultCreatePairing(binaryPath: string, baseDir: string, signal?: AbortSignal): Promise<string> {
  const r = await runCliCapture(
    [binaryPath],
    ["auth", "pairing", "create", "--base-dir", baseDir, "--json", "--ttl", "5m"],
    {
      cwd: baseDir,
      env: { ...withoutSignIns(process.env), T3CODE_TELEMETRY_ENABLED: "false" },
      timeoutMs: T3_PAIRING_TIMEOUT_MS,
      signal,
    },
  );
  if (r.code !== 0) {
    throw new RunnerError(
      "internal",
      redactCommon(r.stderr.trim() || r.stdout.trim() || `t3 auth pairing create failed (exit ${r.code})`),
    );
  }
  const credential = parsePairingJson(r.stdout);
  if (!credential) throw new RunnerError("internal", "t3 auth pairing create returned no pairing credential");
  return credential;
}

async function waitForServerReady(
  origin: string,
  state: Pick<ManagedServer, "exited" | "exitError" | "stderrTail">,
  fetchFn: typeof fetch,
  secrets: readonly string[],
  now: () => number,
  signal?: AbortSignal,
): Promise<void> {
  const deadline = now() + T3_SERVER_STARTUP_MS;
  while (now() < deadline) {
    if (signal?.aborted) throw new RunnerError("internal", "Cancelled");
    if (state.exited) {
      const tail = state.stderrTail.slice(-5).join(" | ");
      throw new RunnerError(
        "internal",
        redactAll(`t3 serve exited before becoming ready${tail ? `: ${tail}` : ""}`, secrets),
      );
    }
    const probe = combineAbortSignals(signal, 1500);
    try {
      const res = await fetchFn(origin, { method: "GET", signal: probe.signal });
      await res.body?.cancel().catch(() => undefined);
      if (res.status < 500 || res.status === 404 || res.status === 401) return;
    } catch {
      // Retry until startup deadline.
    } finally {
      probe.cleanup();
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new RunnerError(
    "internal",
    redactAll(`t3 serve did not become ready within ${T3_SERVER_STARTUP_MS / 1000}s`, secrets),
  );
}

/** Completes dynamic OAuth PKCE pairing exchange against `t3 serve`'s `/oauth/mcp/*` endpoints. */
async function authenticateMcp(
  origin: string,
  credential: string,
  fetchFn: typeof fetch,
  secrets: readonly string[],
  now: () => number,
  signal?: AbortSignal,
): Promise<{ accessToken: string; expiresAt: number }> {
  const regRes = await fetchFn(`${origin}/oauth/mcp/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "dougbot-runner",
      redirect_uris: [T3_REDIRECT_URI],
      token_endpoint_auth_method: "none",
    }),
    signal,
  });
  if (!regRes.ok) {
    const body = redactAll(await regRes.text().catch(() => ""), [...secrets, credential]);
    throw new RunnerError("internal", `T3 Code OAuth client registration failed (${regRes.status}): ${body}`);
  }
  const regJson = (await regRes.json()) as { client_id?: string };
  if (!regJson.client_id) throw new RunnerError("internal", "T3 Code OAuth register omitted client_id");

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("hex");
  const resource = `${origin}/mcp`;

  const decRes = await fetchFn(`${origin}/oauth/mcp/decision`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      authorization: {
        response_type: "code",
        client_id: regJson.client_id,
        redirect_uri: T3_REDIRECT_URI,
        code_challenge: challenge,
        code_challenge_method: "S256",
        state,
        resource,
      },
      decision: {
        _tag: "pairing-code",
        access: "full-access",
        code: credential,
      },
    }),
    signal,
  });
  if (!decRes.ok) {
    const body = redactAll(await decRes.text().catch(() => ""), [...secrets, credential]);
    throw new RunnerError("internal", `T3 Code pairing approval failed (${decRes.status}): ${body}`);
  }
  const decJson = (await decRes.json()) as { redirectTo?: string };
  if (!decJson.redirectTo) throw new RunnerError("internal", "T3 Code OAuth decision returned no redirectTo");

  const parsedRedirect = new URL(decJson.redirectTo);
  if (parsedRedirect.searchParams.get("state") !== state) {
    throw new RunnerError("internal", "T3 Code OAuth state mismatch");
  }
  const authCode = parsedRedirect.searchParams.get("code");
  if (!authCode) throw new RunnerError("internal", "T3 Code OAuth redirect omitted authorization code");

  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: authCode,
    redirect_uri: T3_REDIRECT_URI,
    client_id: regJson.client_id,
    code_verifier: verifier,
    resource,
  });
  const tokRes = await fetchFn(`${origin}/oauth/mcp/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
    signal,
  });
  if (!tokRes.ok) {
    const body = redactAll(await tokRes.text().catch(() => ""), [...secrets, credential, authCode]);
    throw new RunnerError("internal", `T3 Code OAuth token exchange failed (${tokRes.status}): ${body}`);
  }
  const tokJson = (await tokRes.json()) as { access_token?: string; expires_in?: number };
  if (!tokJson.access_token) throw new RunnerError("internal", "T3 Code OAuth token response omitted access_token");

  const expiresInMs =
    typeof tokJson.expires_in === "number" && tokJson.expires_in > 0 ? tokJson.expires_in * 1000 : 3600_000;
  return {
    accessToken: tokJson.access_token,
    expiresAt: now() + Math.max(30_000, expiresInMs - 60_000),
  };
}

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

function parseSseJsonRpc(body: string, rpcId: number): JsonRpcMessage | null {
  let fallback: JsonRpcMessage | null = null;
  const blocks = body.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    const dataLines = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length === 0) continue;
    const raw = dataLines.join("\n").trim();
    if (!raw || raw === "[DONE]") continue;
    try {
      const msg = JSON.parse(raw) as JsonRpcMessage;
      if (msg.id === rpcId) return msg;
      if (msg.result !== undefined || msg.error !== undefined) fallback = msg;
    } catch {
      // Ignore malformed SSE comment/event chunks.
    }
  }
  return fallback;
}

async function postMcpRpc(
  server: ManagedServer,
  method: string,
  params: Record<string, unknown> | undefined,
  opts: { notification?: boolean; fetchFn: typeof fetch; signal?: AbortSignal },
): Promise<{ status: number; sessionId?: string; message?: JsonRpcMessage; errorBody?: string }> {
  const id = opts.notification ? undefined : ++server.rpcSeq;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${server.accessToken}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (server.mcpSessionId) headers["Mcp-Session-Id"] = server.mcpSessionId;

  const res = await opts.fetchFn(`${server.origin}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      ...(id !== undefined ? { id } : {}),
      method,
      ...(params !== undefined ? { params } : {}),
    }),
    signal: opts.signal,
  });

  const sessionId = res.headers.get("mcp-session-id") ?? res.headers.get("Mcp-Session-Id") ?? undefined;
  if (!res.ok) {
    const errorBody = await res.text().catch(() => "");
    return { status: res.status, sessionId, errorBody };
  }
  if (opts.notification || res.status === 202 || res.status === 204) {
    return { status: res.status, sessionId };
  }

  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("text/event-stream")) {
    const text = await res.text();
    const message = id !== undefined ? parseSseJsonRpc(text, id) : null;
    if (!message) {
      throw new RunnerError("internal", `T3 Code MCP SSE response contained no JSON-RPC payload for ${method}`);
    }
    return { status: res.status, sessionId, message };
  }

  const text = await res.text();
  if (!text.trim()) return { status: res.status, sessionId };
  const message = JSON.parse(text) as JsonRpcMessage;
  return { status: res.status, sessionId, message };
}

function extractMcpToolOutcome(
  tool: T3CodeToolName,
  result: unknown,
  secrets: readonly string[],
  syncedProviders: T3CodeSyncedProvider[],
): T3CodeCallReply {
  const rec = result && typeof result === "object" ? (result as Record<string, unknown>) : {};
  const isError = rec.isError === true;
  let data = rec.structuredContent !== undefined ? redactDeep(rec.structuredContent, secrets) : undefined;
  const rawParts: string[] = [];
  if (Array.isArray(rec.content)) {
    for (const item of rec.content) {
      if (item && typeof item === "object" && (item as { type?: unknown }).type === "text") {
        const txt = (item as { text?: unknown }).text;
        if (typeof txt === "string" && txt.trim()) rawParts.push(txt);
      }
    }
  }
  const combinedRaw = redactAll(rawParts.join("\n"), secrets);
  if (data === undefined && combinedRaw.trim()) {
    try {
      const parsed = JSON.parse(combinedRaw);
      if (parsed && typeof parsed === "object") data = redactDeep(parsed, secrets);
    } catch {
      // Plain text tool output stays in `text`.
    }
  }
  const bounded = combinedRaw ? cutText(combinedRaw, T3_CODE_LIMITS.maxTextChars) : { text: "", truncated: false };
  return {
    ok: !isError,
    tool,
    ...(data !== undefined ? { data } : {}),
    ...(bounded.text ? { text: bounded.text } : {}),
    ...(isError ? { isError: true, error: bounded.text || `T3 Code tool ${tool} failed` } : {}),
    ...(bounded.truncated ? { truncated: true } : {}),
    syncedProviders,
  };
}

/**
 * Manages per-agent headless `t3 serve` processes, account credential mirroring (`providerInstances`),
 * PKCE OAuth pairing authentication, and bounded Streamable HTTP MCP calls.
 */
export class T3CodeManager {
  private readonly servers = new Map<string, ManagedServer>();
  private readonly lastSync = new Map<
    string,
    { synced: T3CodeSyncedProvider[]; secrets: string[]; fingerprint: string }
  >();
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly versionCache = new Map<string, string>();
  private installPromise: Promise<string | null> | null = null;

  constructor(private readonly deps: T3CodeDeps = {}) {}

  private log(msg: string) {
    this.deps.log?.(`t3-code: ${redactCommon(msg)}`);
  }

  private now() {
    return (this.deps.now ?? Date.now)();
  }

  private fetchFn() {
    return this.deps.fetch ?? fetch;
  }

  private toolsDirFor(workspaceReal: string) {
    return this.deps.toolsDir ?? path.join(workspaceReal, ".t3-code", "cli");
  }

  private withAgentLock<T>(agentId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(agentId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tail = next.then(
      () => {
        if (this.locks.get(agentId) === tail) this.locks.delete(agentId);
      },
      () => {
        if (this.locks.get(agentId) === tail) this.locks.delete(agentId);
      },
    );
    this.locks.set(agentId, tail);
    return next;
  }

  private touchIdle(server: ManagedServer) {
    if (server.idleTimer) clearTimeout(server.idleTimer);
    const idleMs = this.deps.idleMs ?? T3_DEFAULT_IDLE_MS;
    if (idleMs <= 0) return;
    server.idleTimer = setTimeout(() => {
      void this.stop(server.agentId);
    }, idleMs);
    server.idleTimer.unref?.();
  }

  private async ensureBinary(
    workspaceReal: string,
    installIfMissing: boolean,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const toolsDir = this.toolsDirFor(workspaceReal);
    const found = this.deps.findBinary ? this.deps.findBinary() : defaultFindT3Binary(toolsDir);
    if (found) return found;
    if (!installIfMissing) return null;

    if (!this.installPromise) {
      const installer = this.deps.installBinary ?? defaultInstallT3Binary;
      this.installPromise = installer(toolsDir, signal).finally(() => {
        this.installPromise = null;
      });
    }
    return this.installPromise;
  }

  private async versionFor(binaryPath: string): Promise<string | undefined> {
    const cached = this.versionCache.get(binaryPath);
    if (cached !== undefined) return cached || undefined;
    const version = await (this.deps.versionOf ?? defaultVersionOf)(binaryPath);
    this.versionCache.set(binaryPath, version ?? "");
    return version;
  }

  private stopServerSync(server: ManagedServer): void {
    if (server.idleTimer) {
      clearTimeout(server.idleTimer);
      server.idleTimer = undefined;
    }
    for (const release of server.releases) {
      try {
        release();
      } catch {
        // Ignore release errors on shutdown.
      }
    }
    server.releases = [];
    if (!server.exited) {
      server.exited = true;
      try {
        killTree(server.child, "SIGTERM");
        setTimeout(() => {
          if (server.child.exitCode === null && server.child.signalCode === null) {
            killTree(server.child, "SIGKILL");
          }
        }, 2000).unref?.();
      } catch {
        // Ignore already-dead process errors.
      }
    }
  }

  private async ensureServer(
    ctx: T3RequestContext,
    accounts: readonly T3CodeAccountRef[] | undefined,
    allowInstall: boolean,
  ): Promise<ManagedServer> {
    const baseDir = path.join(ctx.workspaceReal, ".t3-code");
    const binaryPath = await this.ensureBinary(ctx.workspaceReal, allowInstall, ctx.signal);
    if (!binaryPath) {
      throw new RunnerError(
        "unsupported",
        "T3 Code CLI (`t3`) is not installed and automatic installation failed. Install `t3` (`npm i -g t3` or `curl -fsSL https://t3.codes/install.sh | sh`) or set T3_CODE_BIN.",
      );
    }

    const built =
      accounts !== undefined
        ? await buildProviderInstances(accounts, {
            folders: this.deps.accounts,
            grants: ctx.grants,
          })
        : null;

    if (built) {
      this.lastSync.set(ctx.agentId, {
        synced: built.synced,
        secrets: built.secrets,
        fingerprint: built.fingerprint,
      });
    }

    const existing = this.servers.get(ctx.agentId);
    const shouldReuse =
      existing &&
      !existing.exited &&
      existing.workspaceReal === ctx.workspaceReal &&
      existing.binaryPath === binaryPath &&
      (!built || existing.fingerprint === built.fingerprint);

    if (shouldReuse) {
      if (built) {
        for (const release of built.releases) release();
      }
      this.touchIdle(existing);
      return existing;
    }

    if (existing) {
      this.servers.delete(ctx.agentId);
      this.stopServerSync(existing);
    }

    try {
      syncT3SettingsFile(baseDir, built?.instances);
    } catch (err) {
      if (built) {
        for (const release of built.releases) release();
      }
      throw err;
    }

    const prior = this.lastSync.get(ctx.agentId);
    const port = await (this.deps.allocatePort ?? defaultAllocatePort)();
    const spawned = (this.deps.spawnServer ?? defaultSpawnServer)(binaryPath, baseDir, port);
    const version = await this.versionFor(binaryPath);

    const server: ManagedServer = {
      agentId: ctx.agentId,
      workspaceReal: ctx.workspaceReal,
      baseDir,
      binaryPath,
      version,
      origin: spawned.origin,
      child: spawned.child,
      exited: false,
      stderrTail: [],
      fingerprint: built?.fingerprint ?? prior?.fingerprint ?? "",
      synced: built?.synced ?? prior?.synced ?? [],
      secrets: [...(built?.secrets ?? prior?.secrets ?? [])],
      releases: built?.releases ?? [],
      accessTokenExpiresAt: 0,
      mcpInitialized: false,
      rpcSeq: 0,
    };

    const appendTail = (chunk: Buffer) => {
      const text = redactAll(chunk.toString("utf8"), server.secrets);
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        server.stderrTail.push(trimmed.slice(0, 400));
        if (server.stderrTail.length > 24) server.stderrTail.shift();
      }
    };
    spawned.child.stderr?.on("data", appendTail);
    spawned.child.stdout?.on("data", appendTail);
    (spawned.child as unknown as EventEmitter).once("exit", (code: number | null, sig: NodeJS.Signals | null) => {
      server.exited = true;
      server.exitError = `exited (${code ?? sig ?? "unknown"})`;
      if (this.servers.get(ctx.agentId) === server) {
        this.servers.delete(ctx.agentId);
      }
      this.stopServerSync(server);
    });

    this.servers.set(ctx.agentId, server);
    try {
      await waitForServerReady(server.origin, server, this.fetchFn(), server.secrets, () => this.now(), ctx.signal);
    } catch (err) {
      this.servers.delete(ctx.agentId);
      this.stopServerSync(server);
      throw err;
    }
    this.touchIdle(server);
    return server;
  }

  private async ensureMcpSession(server: ManagedServer, signal?: AbortSignal, forceReauth = false): Promise<void> {
    if (forceReauth) {
      server.accessToken = undefined;
      server.accessTokenExpiresAt = 0;
      server.mcpInitialized = false;
      server.mcpSessionId = undefined;
    }
    if (!server.accessToken || this.now() >= server.accessTokenExpiresAt) {
      const credential = await (this.deps.createPairing ?? defaultCreatePairing)(
        server.binaryPath,
        server.baseDir,
        signal,
      );
      server.secrets.push(credential);
      const auth = await authenticateMcp(
        server.origin,
        credential,
        this.fetchFn(),
        server.secrets,
        () => this.now(),
        signal,
      );
      server.accessToken = auth.accessToken;
      server.accessTokenExpiresAt = auth.expiresAt;
      server.secrets.push(auth.accessToken);
      server.mcpInitialized = false;
      server.mcpSessionId = undefined;
    }

    if (!server.mcpInitialized) {
      const init = await postMcpRpc(
        server,
        "initialize",
        {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "dougbot-runner", version: "1.0.0" },
        },
        { fetchFn: this.fetchFn(), signal },
      );
      if (init.status === 401 || init.status === 403) {
        if (!forceReauth) {
          await this.ensureMcpSession(server, signal, true);
          return;
        }
        throw new RunnerError("internal", `T3 Code MCP initialize unauthorized (${init.status})`);
      }
      if (init.status >= 400 || init.message?.error) {
        throw new RunnerError(
          "internal",
          redactAll(
            init.message?.error?.message ?? init.errorBody ?? `T3 Code MCP initialize failed (${init.status})`,
            server.secrets,
          ),
        );
      }
      server.mcpInitialized = true;
      server.mcpSessionId = init.sessionId;

      await postMcpRpc(
        server,
        "notifications/initialized",
        {},
        {
          notification: true,
          fetchFn: this.fetchFn(),
          signal,
        },
      ).catch(() => undefined);
    }
  }

  private async invokeMcpTool(
    ctx: T3RequestContext,
    initialServer: ManagedServer,
    tool: T3CodeToolName,
    args: Record<string, unknown>,
    accounts: readonly T3CodeAccountRef[] | undefined,
    signal?: AbortSignal,
  ): Promise<T3CodeCallReply> {
    let server = initialServer;
    for (let attempt = 0; attempt < 2; attempt++) {
      const sendArgs = { ...args };
      const callRes = await postMcpRpc(
        server,
        "tools/call",
        { name: tool, arguments: sendArgs },
        {
          fetchFn: this.fetchFn(),
          signal,
        },
      );
      if (callRes.sessionId) server.mcpSessionId = callRes.sessionId;

      if ((callRes.status === 401 || callRes.status === 404) && attempt === 0) {
        const refreshStatus = callRes.status;
        server = await this.withAgentLock(ctx.agentId, async () => {
          const active = await this.ensureServer({ ...ctx, signal }, accounts, true);
          active.mcpInitialized = false;
          active.mcpSessionId = undefined;
          if (refreshStatus === 401) active.accessToken = undefined;
          await this.ensureMcpSession(active, signal, true);
          return active;
        });
        continue;
      }

      if (callRes.status >= 400) {
        throw new RunnerError(
          "internal",
          redactAll(callRes.errorBody || `T3 Code MCP HTTP ${callRes.status} on ${tool}`, server.secrets),
        );
      }
      if (callRes.message?.error) {
        const msg = redactAll(callRes.message.error.message ?? `MCP error calling ${tool}`, server.secrets);
        return {
          ok: false,
          tool,
          isError: true,
          error: msg,
          syncedProviders: server.synced,
        };
      }
      return extractMcpToolOutcome(tool, callRes.message?.result, server.secrets, server.synced);
    }

    throw new RunnerError("internal", `T3 Code MCP authorization failed repeatedly on ${tool}`);
  }

  /** Inspects or starts the agent's headless `t3 serve` process, syncs accounts, and optionally queries capabilities. */
  async status(
    ctx: T3RequestContext,
    req: { accounts?: T3CodeAccountRef[]; ensureRunning?: boolean; includeCapabilities?: boolean },
  ): Promise<T3CodeStatusReply> {
    let capServer: ManagedServer | undefined;
    const early = await this.withAgentLock(ctx.agentId, async () => {
      const existing = this.servers.get(ctx.agentId);
      const ensure = req.ensureRunning !== false;

      if (!ensure && (!existing || existing.exited)) {
        const bin = await this.ensureBinary(ctx.workspaceReal, false, ctx.signal);
        const built = await buildProviderInstances(req.accounts ?? [], {
          folders: this.deps.accounts,
          grants: ctx.grants,
        });
        for (const release of built.releases) release();
        return {
          installed: Boolean(bin),
          running: false,
          ...(bin ? { binaryPath: bin, version: await this.versionFor(bin) } : {}),
          baseDir: path.join(ctx.workspaceReal, ".t3-code"),
          syncedProviders: built.synced,
        } satisfies T3CodeStatusReply;
      }

      try {
        const server = await this.ensureServer(ctx, req.accounts, ensure);
        if (req.includeCapabilities) {
          await this.ensureMcpSession(server, ctx.signal);
        }
        capServer = server;
        return null;
      } catch (err) {
        const bin = await this.ensureBinary(ctx.workspaceReal, false, ctx.signal).catch(() => null);
        return {
          installed: Boolean(bin),
          running: false,
          ...(bin ? { binaryPath: bin } : {}),
          baseDir: path.join(ctx.workspaceReal, ".t3-code"),
          syncedProviders: [],
          error: redactCommon(err instanceof Error ? err.message : String(err)),
        } satisfies T3CodeStatusReply;
      }
    });

    if (early || !capServer) {
      return (
        early ?? {
          installed: false,
          running: false,
          baseDir: path.join(ctx.workspaceReal, ".t3-code"),
          syncedProviders: [],
        }
      );
    }

    let capabilities: unknown;
    let error: string | undefined;
    if (req.includeCapabilities) {
      try {
        const capCall = await this.invokeMcpTool(
          ctx,
          capServer,
          "orchestrator_capabilities",
          {},
          req.accounts,
          ctx.signal,
        );
        capabilities = capCall.data ?? capCall.text;
        if (!capCall.ok) error = capCall.error;
      } catch (err) {
        error = redactAll(err instanceof Error ? err.message : String(err), capServer.secrets);
      }
    }
    this.touchIdle(capServer);
    return {
      installed: true,
      running: !capServer.exited,
      ...(capServer.version ? { version: capServer.version } : {}),
      binaryPath: capServer.binaryPath,
      baseDir: capServer.baseDir,
      endpoint: capServer.origin,
      syncedProviders: capServer.synced,
      ...(capabilities !== undefined ? { capabilities } : {}),
      ...(error ? { error } : {}),
    };
  }

  /** Runs an allowlisted MCP tool inside the agent's managed T3 Code instance, syncing accounts first if provided. */
  async call(
    ctx: T3RequestContext,
    req: {
      tool: T3CodeToolName;
      arguments?: Record<string, unknown>;
      accounts?: T3CodeAccountRef[];
      timeoutMs?: number;
    },
  ): Promise<T3CodeCallReply> {
    if (!isT3CodeToolName(req.tool)) {
      throw new RunnerError("bad_request", `T3 Code tool "${String(req.tool)}" is not allowed`);
    }
    const args = req.arguments ?? {};
    const serialized = JSON.stringify(args);
    if (serialized.length > T3_CODE_LIMITS.maxArgsChars) {
      throw new RunnerError("too_large", `T3 Code tool arguments exceed ${T3_CODE_LIMITS.maxArgsChars} characters`);
    }

    const boundedTimeout = Math.min(
      T3_MAX_CALL_TIMEOUT_MS,
      Math.max(
        1000,
        typeof req.timeoutMs === "number" && Number.isFinite(req.timeoutMs)
          ? req.timeoutMs
          : T3_DEFAULT_CALL_TIMEOUT_MS,
      ),
    );
    const timeout = combineAbortSignals(ctx.signal, boundedTimeout);

    try {
      const server = await this.withAgentLock(ctx.agentId, async () => {
        const active = await this.ensureServer({ ...ctx, signal: timeout.signal }, req.accounts, true);
        await this.ensureMcpSession(active, timeout.signal);
        this.touchIdle(active);
        return active;
      });

      try {
        const reply = await this.invokeMcpTool(ctx, server, req.tool, args, req.accounts, timeout.signal);
        this.touchIdle(server);
        return reply;
      } catch (err) {
        this.log(`call ${req.tool} failed: ${err instanceof Error ? err.message : String(err)}`);
        throw err instanceof RunnerError
          ? err
          : new RunnerError("internal", redactAll(err instanceof Error ? err.message : String(err), server.secrets));
      }
    } finally {
      timeout.cleanup();
    }
  }

  /** Stops the agent's headless `t3 serve` process and releases held account watchers. */
  async stop(agentId: string): Promise<T3CodeStopReply> {
    return this.withAgentLock(agentId, async () => {
      const server = this.servers.get(agentId);
      if (!server) return { stopped: false };
      this.servers.delete(agentId);
      this.stopServerSync(server);
      return { stopped: true };
    });
  }

  /** Stops every managed `t3 serve` instance on runner shutdown. */
  closeAll(): void {
    for (const [id, server] of this.servers) {
      this.servers.delete(id);
      this.stopServerSync(server);
    }
  }
}
