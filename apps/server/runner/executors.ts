import { createHash } from "node:crypto";
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, win32 } from "node:path";
import {
  CLI_ERROR_MAX,
  CLI_GIT_MISSING,
  type CursorModelInfo,
  OWN_SIGN_IN_SALT,
  parseExecutors,
  providerOrgIdOf,
  type RunnerExecutorInfo,
  type RunnerInfo,
} from "@dougbot/adapters/machine-protocol";
import { isOpencodeFreeModel, OPENCODE_FREE_MODELS, opencodeKeyReaches } from "@dougbot/providers/plans";
import { readSmallJson, writeJson } from "./json-file";
import { usualDirs } from "./login-path";
import { SHARED_BIN_ENV } from "./shared-folder";
import { execFile } from "./spawn";

/**
 * Which coding CLIs this machine has (protocol 7, ADR 0029): `claude` and
 * `codex` on the PATH the runner (and so its tasks) sees, with the first line
 * of `--version`. Best effort and cached: `hello` carries the last known list
 * at once, a fresh look happens in the background at most every
 * `EXECUTORS_TTL_MS`, and a list that changed goes out as `executors.changed`.
 */
export const EXECUTORS_TTL_MS = 10 * 60_000;
/** After a look that couldn't tell (a CLI timed out or failed), the next one comes this soon, then doubles up to the TTL. */
export const EXECUTORS_RETRY_MS = 30_000;
/** A CLI whose `--version` keeps failing this many looks in a row is gone (a broken shim, a launcher left behind). */
export const EXECUTORS_EXIT_STRIKES = 3;

type Executors = NonNullable<RunnerInfo["executors"]>;
type RunResult = { status: number | null; stdout: string; stderr?: string; error?: unknown };
export type ExecutorRun = (command: string, args: string[]) => RunResult | Promise<RunResult>;
type Run = ExecutorRun;

/**
 * A CLI's `--version` answer, kept while its file is the same one (its size and modification time): each look runs
 * every CLI's `--version` again, which takes seconds for some (a Node launcher), and an unchanged file says the same.
 * Only a good answer is kept, only for a file found on disk, and only for the real spawn (`defaultRun`): a stand-in
 * `run` answers what it likes for the same file. Nothing about sign-in is kept: `claudeAuth` and every models list
 * run on each look as before.
 */
export type VersionReads = Map<string, { stamp: string; result: RunResult }>;
const realVersionReads: VersionReads = new Map();
const VERSION_READS_MAX = 32;

/** The file's identity for the kept reads, or null when it can't be read (a bare name, a file gone). */
export function fileStamp(file: string): string | null {
  if (!isAbsolute(file)) return null;
  try {
    const st = statSync(file);
    return st.isFile() ? `${st.size}:${st.mtimeMs}` : null;
  } catch {
    return null;
  }
}

/** `<bin> --version`, from `reads` when the file didn't change. */
export async function readVersion(
  run: Run,
  bin: string,
  reads: VersionReads | null = run === defaultRun ? realVersionReads : null,
): Promise<RunResult> {
  if (!reads) return run(bin, ["--version"]);
  const file = isAbsolute(bin) ? bin : resolveCommand(bin);
  const key = `${bin}\u0000${file}`;
  const stamp = fileStamp(file);
  const kept = stamp ? reads.get(key) : undefined;
  if (kept && kept.stamp === stamp) return kept.result;
  const result = await run(bin, ["--version"]);
  // Stamped before the run: a file replaced while it answered is read again next time.
  if (stamp && !result.error && result.status === 0) {
    if (reads.size >= VERSION_READS_MAX) reads.clear();
    reads.set(key, { stamp, result });
  }
  return result;
}

/** Shells' "command not found" (127), "not executable" (126) and cmd.exe's (9009). */
const NOT_FOUND_EXITS = new Set([126, 127, 9009]);

/**
 * cmd.exe's "is not recognized as an internal or external command" in the languages Windows ships it in: the shell
 * answers in the person's own, so an English-only match read a Portuguese PC's "não é reconhecido como um comando
 * interno ou externo" as a CLI that is there and won't start. The words are matched without accents because the
 * console's code page (CP850) reaches us as UTF-8, where "não" and "é" turn into replacement characters.
 */
const NOT_RECOGNIZED = [
  /is not recognized as an internal or external command/i, // en
  /n.o . reconhecido como um comando interno/i, // pt
  /no se reconoce como un comando interno o externo/i, // es
  /n.est pas reconnu en tant que commande interne/i, // fr
  /wird nicht als interner oder externer Befehl/i, // de
  /non . riconosciuto come comando interno o esterno/i, // it
  /is niet herkend als een interne of externe opdracht/i, // nl
  /nie jest rozpoznawana jako polecenie wewn/i, // pl
  /nu este recunoscut ca/i, // ro
];

/** cmd.exe's own "not found" line, whatever language Windows speaks (the message wraps, so the lines are joined). */
export const shellNotRecognized = (stderr: string) => {
  const text = stderr.replace(/\s+/g, " ");
  return NOT_RECOGNIZED.some((re) => re.test(text));
};

/**
 * Only a binary that isn't there is missing: not found, or a shell saying so (Windows runs CLIs through cmd.exe, an
 * npm shim whose `node` is gone exits 127). A timeout or a crash (a busy machine, a CLI mid-update) says nothing
 * about what is installed, so the last good look stands.
 */
export const commandMissing = (r: RunResult, platform: NodeJS.Platform = process.platform) =>
  (r.error as { code?: unknown } | undefined)?.code === "ENOENT" ||
  (r.status !== null && NOT_FOUND_EXITS.has(r.status)) ||
  (platform === "win32" && r.status !== 0 && shellNotRecognized(`${r.stderr ?? ""}\n${r.stdout}`));

const missing = (r: RunResult) => commandMissing(r);

export const isExecutable = (file: string) => {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * `command`'s full path on the current `process.env.PATH`, or the bare name. The app mode adopts the login
 * shell's PATH after start (`adoptLoginPath`); a compiled runner still looks commands up on the PATH it
 * started with (macOS's bare one from Finder) unless told otherwise, so we resolve it ourselves.
 */
export function resolveCommand(
  command: string,
  pathList = process.env.PATH ?? "",
  sharedBin = process.env[SHARED_BIN_ENV],
): string {
  if (process.platform === "win32" || command.includes("/")) return command;
  const picked = command === "codex" ? pickedCodex() : undefined;
  if (picked) return picked;
  const dirs = pathList.split(delimiter).filter((dir) => dir && dir !== sharedBin);
  for (const dir of dirs) {
    const full = join(dir, command);
    if (isExecutable(full)) return full;
  }
  // A bare name would be looked up on the PATH again, shared `bin/` included: a path that isn't there fails the same.
  return sharedBin && dirs[0] ? join(dirs[0], command) : command;
}

/**
 * One argument on cmd.exe's command line, read back by the program as it was: in quotes, so an empty one stays an
 * argument and a space, `&` or `|` stays text; backslashes doubled only where they come before a quote; a quote
 * doubled. `%NAME%` still expands there, so what a person typed goes through its own check first.
 */
export const winQuote = (arg: string) => `"${arg.replace(/(\\*)"/g, '$1$1""').replace(/(\\+)$/, "$1$1")}"`;

/** A file that is there (a folder isn't). */
export const isFile = (file: string) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/** An environment variable as Windows reads it, whatever its case (`Path` is how Windows spells `PATH`); elsewhere exactly. */
export function envValue(
  env: Record<string, string | undefined>,
  name: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (env[name] !== undefined || platform !== "win32") return env[name];
  const upper = name.toUpperCase();
  const key = Object.keys(env).find((k) => k.toUpperCase() === upper);
  return key === undefined ? undefined : env[key];
}

/** The extensions of a program the runner starts on Windows, in PATHEXT's order (never a script host's `.js` or `.vbs`). */
const RUNNABLE = [".com", ".exe", ".bat", ".cmd"];

/**
 * A program's full path on Windows: each PATH folder in order, the name with each PATHEXT extension (`claude.exe`,
 * `codex.cmd`…). Never the current folder, which cmd.exe and a bare name's spawn search before the PATH: a turn's is
 * the agent's own folder, where the agent writes, so a `claude.cmd` there would run in place of the CLI, as the person
 * and outside every policy. Nor a PATH entry that isn't a full path (it reads from the current folder too). A name
 * with a folder is checked as given. Null: not there.
 */
export function findOnWindowsPath(
  name: string,
  pathList: string,
  pathExt = "",
  exists: (file: string) => boolean = isFile,
): string | null {
  const listed = (pathExt || ".COM;.EXE;.BAT;.CMD").split(";").map((e) => e.trim().toLowerCase());
  const exts = [...new Set(listed.filter((e) => RUNNABLE.includes(e)))];
  const own = win32.extname(name).toLowerCase();
  const candidates = (base: string) => [...(RUNNABLE.includes(own) ? [base] : []), ...exts.map((e) => base + e)];
  if (/[\\/]/.test(name)) return candidates(name).find((file) => exists(file)) ?? null;
  for (const entry of pathList.split(";")) {
    const dir = entry.trim().replace(/^"(.*)"$/, "$1");
    if (!/^(?:[a-zA-Z]:[\\/]|\\\\)/.test(dir)) continue;
    const hit = candidates(win32.join(dir, name)).find((file) => exists(file));
    if (hit) return hit;
  }
  return null;
}

/**
 * In a Windows program's env: neither cmd.exe nor CreateProcess looks for a program in the current folder (a launcher's
 * bare `node`, npm's and Bun's alike), which they search before the PATH otherwise.
 */
export const NO_CWD_LOOKUP: Readonly<Record<string, string>> = { NoDefaultCurrentDirectoryInExePath: "1" };

/** cmd.exe by its full path (`ComSpec`, else System32's): a bare `cmd.exe` would be looked for in the current folder first. */
export function windowsShell(env: Record<string, string | undefined> = process.env): string {
  const spec = envValue(env, "ComSpec", "win32");
  if (spec && win32.isAbsolute(spec) && /^(?:[a-zA-Z]:|\\\\)/.test(spec)) return spec;
  return win32.join(envValue(env, "SystemRoot", "win32") || "C:\\Windows", "System32", "cmd.exe");
}

/**
 * `program` and `args` as one cmd.exe line (a `.cmd` or `.bat` launcher runs only there): every argument quoted
 * (`winQuote`), delayed expansion off (`/v:off`, whatever the registry says), no AutoRun (`/d`), and `NO_CWD_LOOKUP`
 * in its env.
 */
export function windowsShellLine(
  program: string,
  args: readonly string[],
): { file: string; args: string[]; windowsVerbatimArguments: true; env: Record<string, string> } {
  // A `%` stays text, as the lab's launcher writes it (`%%cd:~,%`): cmd.exe would expand `%NAME%` even in quotes.
  const line = [program, ...args].map((a) => winQuote(a).replaceAll("%", "%%cd:~,%")).join(" ");
  return {
    file: windowsShell(),
    args: ["/d", "/v:off", "/s", "/c", `"${line}"`],
    windowsVerbatimArguments: true,
    env: { ...NO_CWD_LOOKUP },
  };
}

/**
 * The program npm's Windows launcher runs, when that launcher only starts a native binary in its own folder (npm writes
 * `"%dp0%\node_modules\<package>\bin\<name>.exe" %*` for a package whose `bin` is an `.exe`, as OpenCode's): started
 * directly, it takes its argv as given and dies with the tree `killTree` stops, with no cmd.exe between. Any other
 * launcher (a Node script's, one edited by hand) or a binary that isn't there: null, and it runs through cmd.exe.
 */
export function npmNativeLauncher(
  launcher: string,
  read: (file: string) => string | null = (file) => {
    try {
      return statSync(file).size < 4096 ? readFileSync(file, "utf8") : null;
    } catch {
      return null;
    }
  },
  exists: (file: string) => boolean = isFile,
): string | null {
  if (win32.extname(launcher).toLowerCase() !== ".cmd") return null;
  const lines = (read(launcher) ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  // npm's preamble finds its own folder (`%dp0%`); the last line runs the binary with every argument.
  if (lines[0]?.toLowerCase() !== "@echo off" || !lines.includes("SET dp0=%~dp0")) return null;
  const target = /^"%dp0%\\([^"%]+\.exe)"\s+%\*$/i.exec(lines.at(-1) ?? "")?.[1];
  if (!target || target.split("\\").includes("..")) return null;
  const exe = win32.join(win32.dirname(launcher), target);
  return exists(exe) ? exe : null;
}

/**
 * The Node script npm's Windows launcher runs, and the node it runs it with, as that launcher would pick them: npm
 * writes `"%_prog%"  "%dp0%\node_modules\<package>\cli.js" %*` with `_prog` the `node.exe` next to it, else the one
 * on the PATH (or a path it names). Started directly (`node cli.js …`, as the lab starts npm's Claude Code launcher),
 * nothing goes through cmd.exe: no line limit, no `%` or quote to read again, and the tree `killTree` stops is the
 * CLI's own. Not npm's, a script out of its folder or a node that isn't there: null, and it runs through cmd.exe.
 */
export function npmNodeLauncher(
  launcher: string,
  pathList: string,
  read: (file: string) => string | null = (file) => {
    try {
      return statSync(file).size < 4096 ? readFileSync(file, "utf8") : null;
    } catch {
      return null;
    }
  },
  exists: (file: string) => boolean = isFile,
): { node: string; script: string } | null {
  if (win32.extname(launcher).toLowerCase() !== ".cmd") return null;
  const text = read(launcher) ?? "";
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines[0]?.toLowerCase() !== "@echo off" || !lines.some((l) => /^SET dp0=%~dp0$/i.test(l))) return null;
  const target = /"%_prog%"\s+"%dp0%\\([^"%]+\.(?:js|cjs|mjs))"\s+%\*$/i.exec(lines.at(-1) ?? "")?.[1];
  if (!target || target.split("\\").includes("..")) return null;
  const dir = win32.dirname(launcher);
  const script = win32.join(dir, target);
  if (!exists(script)) return null;
  const beside = win32.join(dir, "node.exe");
  let node: string | null = null;
  if (/IF EXIST "%dp0%\\node\.exe"/i.test(text) && exists(beside)) node = beside;
  else {
    // The `_prog` it falls back to (the one beside it, `%dp0%\node.exe`, was looked at above).
    const named = [...text.matchAll(/SET "?_prog=([^"\r\n]+)"?/gi)]
      .map((m) => m[1]?.trim() ?? "")
      .find((v) => !/^%dp0%/i.test(v));
    if (named && /^(?:[a-zA-Z]:[\\/]|\\\\)/.test(named)) node = exists(named) ? named : null;
    else if (named === undefined || /^node(?:\.exe)?$/i.test(named))
      node = findOnWindowsPath("node", pathList, ".EXE", exists);
  }
  return node ? { node, script } : null;
}

/** How a CLI starts: the file, its argv, and what to add to its env (Windows: `windowsShellLine`'s). */
export interface CliRun {
  file: string;
  args: string[];
  windowsVerbatimArguments?: true;
  env?: Record<string, string>;
  /**
   * Windows: the bare name is on no folder of the PATH, so there is nothing to start. Said by looking at the PATH, never
   * by what cmd.exe prints, which is in the person's own language.
   */
  absent?: true;
}

/**
 * How a CLI (`command`: a bare name, or a launcher and what it runs) starts with `args`. On Windows a bare name is
 * found on the PATH (`findOnWindowsPath`, never the current folder): an `.exe` starts as it is, with its argv (and
 * `NO_CWD_LOOKUP`: it may be a launcher too, as Bun's are); a
 * `.cmd` launcher (npm's `claude.cmd`) through cmd.exe with every argument quoted (`windowsShellLine`), since Node's own
 * `shell: true` joins them as they are, so an empty one (`--setting-sources ""`) vanished and the next flag became its
 * value, and a path with a space split in two; unless the launcher only starts a native binary (`npmNativeLauncher`),
 * which then starts as an `.exe`. One not found still goes to cmd.exe, which says it isn't there (exit 9009).
 * Elsewhere, and for a launcher: the file and its argv, no shell.
 */
export function cliSpawn(
  command: readonly string[],
  args: readonly string[],
  pathList?: string,
  platform: NodeJS.Platform = process.platform,
  lookup: {
    pathExt?: string;
    exists?: (file: string) => boolean;
    read?: (file: string) => string | null;
  } = {},
): CliRun {
  const [file = "", ...pre] = command;
  if (platform === "win32" && command.length === 1) {
    const found = findOnWindowsPath(
      file,
      pathList ?? envValue(process.env, "PATH", platform) ?? "",
      lookup.pathExt ?? envValue(process.env, "PATHEXT", platform),
      lookup.exists,
    );
    const exe = !found
      ? null
      : /\.(?:exe|com)$/i.test(found)
        ? found
        : npmNativeLauncher(found, lookup.read, lookup.exists);
    if (exe) return { file: exe, args: [...args], env: { ...NO_CWD_LOOKUP } };
    const viaNode =
      found &&
      npmNodeLauncher(found, pathList ?? envValue(process.env, "PATH", platform) ?? "", lookup.read, lookup.exists);
    if (viaNode) return { file: viaNode.node, args: [viaNode.script, ...args], env: { ...NO_CWD_LOOKUP } };
    if (!found) return { ...windowsShellLine(file, args), absent: true };
    return windowsShellLine(found, args);
  }
  return { file: resolveCommand(file, pathList), args: [...pre, ...args] };
}

/**
 * The Antigravity CLI updates itself on any launch (`agy --version`, `agy models`) unless told not to: the look below
 * runs it every few minutes, and a new version broke the right hand's lock on 2026-11-17 (ADR 0143, addendum
 * 2026-11-17). Every launch of it here goes with this, as turns' do (`AGY_QUIET_ENV`).
 */
export const AGY_NO_UPDATE_ENV: Readonly<Record<string, string>> = { AGY_CLI_DISABLE_AUTO_UPDATE: "true" };

/** The env a look at `command` runs with: the runner's, plus what its launcher needs and `AGY_NO_UPDATE_ENV`. */
export function probeEnv(command: string, launcher: NodeJS.ProcessEnv | undefined, base: NodeJS.ProcessEnv) {
  const own = command === AGY_BIN ? AGY_NO_UPDATE_ENV : undefined;
  return launcher || own ? { ...base, ...launcher, ...own } : base;
}

const defaultRun: Run = (command, args) =>
  new Promise((resolve) => {
    const run = cliSpawn([command], args);
    if (run.absent) {
      // Not on the PATH: missing, whatever language cmd.exe would have said so in.
      resolve({
        status: null,
        stdout: "",
        error: Object.assign(new Error(`${command} is not on the PATH`), { code: "ENOENT" }),
      });
      return;
    }
    execFile(
      run.file,
      run.args,
      {
        encoding: "utf8",
        timeout: 8000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
        env: probeEnv(command, run.env, process.env),
        windowsVerbatimArguments: run.windowsVerbatimArguments,
      },
      (err, stdout, stderr) => {
        const code = (err as { code?: unknown } | null)?.code;
        const out = `${stdout ?? ""}`;
        resolve(
          typeof code === "number"
            ? { status: code, stdout: out, stderr: `${stderr ?? ""}` }
            : err
              ? { status: null, stdout: out, error: err }
              : // A CLI may answer on stderr (`codex login status` does).
                { status: 0, stdout: out, stderr: `${stderr ?? ""}` },
        );
      },
    );
  });

const word = (v: unknown) => (typeof v === "string" && /^[\w.-]{1,40}$/.test(v) ? v : undefined);

/**
 * The rate-limit tier of the plan Anthropic sold as Max 20x, called Ultra since 2026-10-30 (claude.com/pricing);
 * the old Max 5x, now Max, is `default_claude_max_5x`.
 */
const ULTRA_TIER = "default_claude_max_20x";
/** `.claude.json` also holds the CLI's projects: one larger than this isn't read. */
const CLAUDE_CONFIG_MAX_BYTES = 4 * 1024 * 1024;
/** Claude Code's `subscriptionType` for each organization type, as the CLI maps them. */
const CLAUDE_ORG_PLANS = new Map([
  ["claude_pro", "pro"],
  ["claude_max", "max"],
  ["claude_team", "team"],
  ["claude_enterprise", "enterprise"],
]);

/**
 * Claude's plan as Anthropic names it (`pro`, `max`, `ultra`, `team`, `enterprise`): Claude Code's
 * `subscriptionType`, which says `max` for both Max and Ultra, told apart by the organization's rate-limit tier
 * (`tier`, read only for a `max`). A `max` whose tier is unknown stays `max`.
 */
export function claudePlan(subscriptionType: unknown, tier: () => unknown): string | undefined {
  const plan = word(subscriptionType);
  return plan === "max" && tier() === ULTRA_TIER ? "ultra" : plan;
}

/**
 * The organization Claude Code is signed in to, as the CLI keeps it in its config folder's `.claude.json`
 * (`oauthAccount`): its type and rate-limit tier, which `auth status` doesn't say. Its sign-in writes both, and they
 * are missing only where its bootstrap call there failed or was skipped (offline, nonessential traffic off, another
 * provider). `own`: the computer's own config, read through a link as Claude Code reads it; an account folder's never
 * is.
 */
function claudeOrganization(configDir: string, own = false) {
  const config = readSmallJson(join(configDir, ".claude.json"), CLAUDE_CONFIG_MAX_BYTES, own) as {
    oauthAccount?: { organizationType?: unknown; organizationRateLimitTier?: unknown };
  } | null;
  return config?.oauthAccount;
}

/** The rate-limit tier of the organization Claude Code is signed in to (`claudeOrganization`). */
export const claudeTier = (configDir: string, own = false): unknown =>
  claudeOrganization(configDir, own)?.organizationRateLimitTier;

/** The plan as `claudePlan` names it from `.claude.json` alone, for a folder where no CLI may run. */
export function claudeKeptPlan(configDir: string): string | undefined {
  const org = claudeOrganization(configDir);
  const type = typeof org?.organizationType === "string" ? CLAUDE_ORG_PLANS.get(org.organizationType) : undefined;
  return claudePlan(type, () => org?.organizationRateLimitTier);
}

/** A fingerprint of the computer's own sign-in (`RunnerExecutorInfo.account`): never the value itself. */
export const ownSignInPrint = (value: string) =>
  createHash("sha256").update(`${OWN_SIGN_IN_SALT}:${value}`).digest("hex").slice(0, 32);

/**
 * Protocol 8: whether Claude Code is logged in (`claude auth status --json`:
 * `loggedIn`, `authMethod`, `subscriptionType`, the plan as `claudePlan` names
 * it). Of the email and the organization only fingerprints leave the machine (`ownSignInPrint`), which the server
 * matches against the accounts it keeps, so this sign-in and an account added for the same Claude account are one
 * (docs/adr/doug-0009-own-sign-in-falls-to-an-account.md, addendum 2026-11-27). Unknown on any failure; null when
 * the CLI couldn't answer (timed out, failed to start).
 */
export async function claudeAuth(
  run: Run = defaultRun,
  tier: () => unknown = () => claudeTier(process.env.CLAUDE_CONFIG_DIR || homedir(), true),
): Promise<Pick<RunnerExecutorInfo, "loggedIn" | "authMethod" | "plan" | "account" | "accountOrg"> | null> {
  try {
    const r = await run("claude", ["auth", "status", "--json"]);
    if (r.error) return missing(r) ? {} : null;
    const json = JSON.parse(r.stdout.trim() || "null") as Record<string, unknown> | null;
    if (!json || typeof json !== "object") return r.status !== 0 ? { loggedIn: false } : {};
    const authMethod = word(json.authMethod);
    const plan = claudePlan(json.subscriptionType, tier);
    const email = typeof json.email === "string" ? json.email.trim().toLowerCase() : "";
    const org = providerOrgIdOf(json.orgId);
    const signedIn = json.loggedIn === true && email.includes("@");
    return {
      ...(typeof json.loggedIn === "boolean" ? { loggedIn: json.loggedIn } : {}),
      ...(authMethod ? { authMethod } : {}),
      ...(plan ? { plan } : {}),
      ...(signedIn ? { account: ownSignInPrint(email) } : {}),
      ...(signedIn && org ? { accountOrg: ownSignInPrint(org) } : {}),
    };
  } catch {
    return {};
  }
}

/** Cursor's CLI, named `agent` since it was renamed from `cursor-agent`. */
export const CURSOR_BIN = "agent";

/**
 * `agent models` → the models its sign-in lists. One per line, `<id> - <label>` (or the id alone); a line that says
 * the plan includes it (`included`) marks it `inPlan`. Headers and anything that isn't a model id are skipped.
 */
export function parseCursorModels(output: string): CursorModelInfo[] {
  const out: CursorModelInfo[] = [];
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the CLI's colors
  const clean = output.replace(/\u001b\[[0-9;]*m/g, "");
  for (const raw of clean.split("\n")) {
    const line = raw.replace(/^[\s*•>-]+/, "").trim();
    const m = /^([a-z0-9][\w.:/-]{0,79})(?:\s+[-–—:]\s+(.+))?$/i.exec(line);
    if (!m?.[1] || !/[\d-]/.test(m[1]) || out.some((x) => x.id === m[1])) continue;
    const rest = m[2]?.trim() ?? "";
    const inPlan = /\bincluded\b/i.test(rest);
    const label = rest
      .replace(/\(?\s*(?:current|default|included(?: in (?:your )?plan)?)\s*\)?/gi, "")
      .trim()
      .slice(0, 80);
    out.push({ id: m[1], ...(label ? { label } : {}), ...(inPlan ? { inPlan: true } : {}) });
    if (out.length >= 60) break;
  }
  return out;
}

/** Cursor's CLI versions are dated (`2026.10.28-1a2b3c4`): an `agent` on the PATH that isn't Cursor's is skipped. */
const CURSOR_VERSION = /^\d{4}\.\d{1,2}\.\d{1,2}\b/;

/**
 * Protocol 36 (ADR 0114): Cursor's CLI (`agent`) and the models its sign-in lists (`agent models`, which asks
 * Cursor: none when signed out or offline).
 */
function detectCursor(run: Run): Promise<Probe> {
  return detectWithModels(run, CURSOR_BIN, CURSOR_VERSION, parseCursorModels);
}

/** OpenCode's CLI (`opencode-ai` on npm). */
export const OPENCODE_BIN = "opencode";

/**
 * `opencode models` → the models it can run: one `provider/model` per line (its own sort, OpenCode's first). With no
 * key that is OpenCode's free tier and whatever providers the computer's own config signs in; `free` marks the free
 * tier's. Anything that isn't a `provider/model` id is skipped.
 */
export function parseOpencodeModels(output: string): CursorModelInfo[] {
  const out: CursorModelInfo[] = [];
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the CLI's colors
  for (const raw of output.replace(/\u001b\[[0-9;]*m/g, "").split("\n")) {
    const id = raw.trim();
    if (!/^[\w.-]{1,40}\/[\w.:-]{1,79}$/.test(id) || id.length > 80 || out.some((x) => x.id === id)) continue;
    const label = OPENCODE_FREE_MODELS.find((m) => m.id === id)?.label;
    out.push({ id, ...(label ? { label } : {}), ...(isOpencodeFreeModel(id) ? { free: true } : {}) });
  }
  // OpenCode's own models first: OpenCode 2 lists the providers alphabetically, and a computer whose environment shows
  // one with a hundred models (Cloudflare's) would otherwise fill the 60 with it and leave OpenCode's out.
  return out.sort((a, b) => Number(opencodeKeyReaches(b.id)) - Number(opencodeKeyReaches(a.id))).slice(0, 60);
}

/**
 * OpenCode's versions are plain semver (`1.19.5`), behind its name since 2.2 (`opencode v2.2.7`): an `opencode` on the
 * PATH that says anything else is skipped.
 */
const OPENCODE_VERSION = /^(?:opencode\s+)?v?\d+\.\d+\.\d+\b/;

/**
 * `opencode models`' argv for a version line: OpenCode 2 answers on a private server of its own (`--standalone`), as
 * it otherwise starts the person's background service and leaves it running; 1.x has no such flag (nor service).
 */
export const opencodeModelsArgs = (version: string) =>
  Number(/^(?:opencode\s+)?v?(\d+)\./.exec(version)?.[1] ?? 0) >= 2 ? ["models", "--standalone"] : ["models"];

/**
 * Protocol 39 (ADR 0132): OpenCode's CLI and the models it lists (`opencode models`: the free tier with no key). Its
 * version is kept without the name.
 */
async function detectOpencode(run: Run): Promise<Probe> {
  const probe = await detectWithModels(run, OPENCODE_BIN, OPENCODE_VERSION, parseOpencodeModels, opencodeModelsArgs);
  if (probe.entry) probe.entry = { ...probe.entry, version: probe.entry.version.replace(/^opencode\s+/, "") };
  return probe;
}

/** xAI's Grok Build CLI. Always `grok`: its installer also makes `~/.local/bin/agent`, which is Cursor's name. */
export const GROK_BIN = "grok";

/**
 * `grok models` → the models it lists: `  * grok-4.6 (default)` and `  - grok-4.5` under "Available models" (Grok Build
 * 1.0.34). Anything else (its "Default model:" line, a sign-in notice) is skipped.
 */
export function parseGrokModels(output: string): CursorModelInfo[] {
  const out: CursorModelInfo[] = [];
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the CLI's colors
  for (const raw of output.replace(/\u001b\[[0-9;]*m/g, "").split("\n")) {
    const id = /^\s*[*-]\s+([a-z0-9][\w.:/-]{0,79})(?:\s|$)/i.exec(raw)?.[1];
    if (!id || out.some((x) => x.id === id)) continue;
    out.push({ id });
    if (out.length >= 60) break;
  }
  return out;
}

/** Grok Build's version line: `grok 1.0.34 (3736acbc8658) [stable]`; a `grok` that says anything else is skipped. */
const GROK_VERSION = /^grok \d+\.\d+\.\d+\b/;

/** Protocol 43 (ADR 0142): Grok Build and the models it lists (`grok models`). */
function detectGrok(run: Run): Promise<Probe> {
  return detectWithModels(run, GROK_BIN, GROK_VERSION, parseGrokModels);
}

/** Google's Antigravity CLI (ADR 0143). */
export const AGY_BIN = "agy";

/**
 * `agy models` → its slugs and names, one per line, split by a tab in 1.5.0 (`gemini-4-argon-high\tGemini 4 Argon
 * (High)`) or by spaces. A line without a slug and a name (a sign-in notice, `...`) is skipped.
 */
export function parseAgyModels(output: string): CursorModelInfo[] {
  const out: CursorModelInfo[] = [];
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the CLI's colors
  for (const raw of output.replace(/\u001b\[[0-9;]*m/g, "").split("\n")) {
    const m = /^\s*([a-z0-9][\w.:/-]{0,79})(?:\t\s*| {2,})(\S.{0,79}?)\s*$/i.exec(raw);
    if (!m?.[1] || !m[2] || out.some((x) => x.id === m[1])) continue;
    out.push({ id: m[1], label: m[2] });
    if (out.length >= 60) break;
  }
  return out;
}

/**
 * The list with the models the computer's signed-in Gemini accounts offer (`AccountManager.agyModels`) as the
 * Antigravity CLI's, where it is installed and listed none itself: it has no sign-in of its own here (ADR 0143 §3).
 */
export function withAccountModels(found: Executors, models: readonly CursorModelInfo[]): Executors {
  const agy = found.antigravity;
  if (!agy || agy.models?.length || !models.length) return found;
  return { ...found, antigravity: { ...agy, models: [...models] } };
}

/** Cognition's Devin CLI (docs/adr/doug-0170-devin-brain.md). */
export const DEVIN_BIN = "devin";

/** The Devin CLI's version line: `devin 3000.17.16 (fd34b432f577)`; a `devin` that says anything else is skipped. */
const DEVIN_VERSION = /^devin \d+\.\d+\.\d+\b/;

const MODEL_ID = /^[\w.:/-]{1,80}$/;

/**
 * `devin models list --format json` → the models an account offers. Its shape isn't documented: an array, or an
 * object holding one (`models`, `data`), of ids or of objects naming one (`uid`, `model_uid`, `id`, `slug`, `name`)
 * and maybe a label (`display_name`, `label`, `name`). Anything else is skipped.
 */
export function parseDevinModels(output: string): CursorModelInfo[] {
  let data: unknown;
  try {
    data = JSON.parse(output);
  } catch {
    return [];
  }
  const rec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  const list = Array.isArray(data) ? data : rec(data) ? (data.models ?? data.data ?? data.items) : null;
  if (!Array.isArray(list)) return [];
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const out: CursorModelInfo[] = [];
  for (const item of list) {
    const id = rec(item)
      ? text(item.uid) ||
        text(item.model_uid) ||
        text(item.modelUid) ||
        text(item.id) ||
        text(item.slug) ||
        text(item.name)
      : text(item);
    if (!MODEL_ID.test(id) || out.some((m) => m.id === id)) continue;
    const label = rec(item)
      ? text(item.display_name) || text(item.displayName) || text(item.label) || text(item.name)
      : "";
    out.push({ id, ...(label && label !== id ? { label: label.slice(0, 80) } : {}) });
    if (out.length >= 60) break;
  }
  return out;
}

/** Amazon's Kiro CLI (docs/adr/doug-0174-kiro-brain.md). */
export const KIRO_BIN = "kiro-cli";

/** The Kiro CLI's version line: `kiro-cli 3.11.1`; a `kiro-cli` that says anything else is skipped. */
const KIRO_VERSION = /^kiro-cli \d+\.\d+\.\d+\b/;

/**
 * `kiro-cli chat --list-models --format json` → the models an account offers: `{ "models": [{ "model_id", "model_name",
 * … }], "default_model" }` (3.11.1). An array of the same, or of ids, is read too. Anything else is skipped.
 */
export function parseKiroModels(output: string): CursorModelInfo[] {
  let data: unknown;
  try {
    data = JSON.parse(output);
  } catch {
    return [];
  }
  const rec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  const list = Array.isArray(data) ? data : rec(data) ? data.models : null;
  if (!Array.isArray(list)) return [];
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const out: CursorModelInfo[] = [];
  for (const item of list) {
    const id = rec(item)
      ? text(item.model_id) || text(item.modelId) || text(item.id) || text(item.model_name)
      : text(item);
    if (!MODEL_ID.test(id) || out.some((m) => m.id === id)) continue;
    const label = rec(item) ? text(item.model_name) || text(item.name) : "";
    out.push({ id, ...(label && label !== id ? { label: label.slice(0, 80) } : {}) });
    if (out.length >= 60) break;
  }
  return out;
}

/**
 * Protocol 87: the Kiro CLI. Only its version: its models need a sign-in, and the computer's own isn't the one an
 * agent thinks with (each account lists its own, `AccountManager.kiroModels`).
 */
async function detectKiro(run: Run): Promise<Probe> {
  const r = await readVersion(run, KIRO_BIN);
  if (r.error || r.status !== 0) return versionFailed(r);
  const version = firstLine(r);
  return KIRO_VERSION.test(version) ? { entry: { version } } : {};
}

/**
 * Protocol 85: the Devin CLI. Only its version: its models need a sign-in, and the computer's own isn't the one an
 * agent thinks with (each account lists its own, `AccountManager.devinModels`).
 */
async function detectDevin(run: Run): Promise<Probe> {
  const r = await readVersion(run, DEVIN_BIN);
  if (r.error || r.status !== 0) return versionFailed(r);
  const version = firstLine(r);
  return DEVIN_VERSION.test(version) ? { entry: { version } } : {};
}

/** The Antigravity CLI's version line has its version in it (`agy 1.4.12`, `1.4.12`); anything else is skipped. */
const AGY_VERSION = /^(?:agy|antigravity(?: cli)?)?[\s:v]*\d+\.\d+\.\d+\b/i;

/**
 * Protocol 44 (ADR 0143): the Antigravity CLI and the models it lists (`agy models`). Protocol 81: `loggedIn`, whether
 * the computer's own sign-in thinks (it listed models), where a turn can take a copy of it (`agy-own.ts`: macOS and
 * Linux, ADR 0143 addendum 2026-12-07). A look that couldn't tell says nothing.
 */
async function detectAntigravity(run: Run, platform: NodeJS.Platform = process.platform): Promise<Probe> {
  const probe = await detectWithModels(run, AGY_BIN, AGY_VERSION, parseAgyModels);
  if (!probe.entry || probe.unsure || (platform !== "darwin" && platform !== "linux")) return probe;
  return { ...probe, entry: { ...probe.entry, loggedIn: Boolean(probe.entry.models?.length) } };
}

/**
 * One CLI's look: what it found, and whether it couldn't tell (then the last good look stands). `exited`: unsure
 * because `--version` failed with an exit code, counted toward `EXECUTORS_EXIT_STRIKES`.
 */
type Probe = { entry?: RunnerExecutorInfo; unsure?: boolean; exited?: boolean; said?: string };

/** The last line a failing CLI wrote (its error), else its exit code. */
const errorLine = (r: RunResult) =>
  `${r.stderr ?? ""}\n${r.stdout}`
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1)
    ?.slice(0, CLI_ERROR_MAX) || `exit code ${r.status}`;

const versionFailed = (r: RunResult): Probe =>
  missing(r) ? {} : r.error ? { unsure: true } : { unsure: true, exited: true, said: errorLine(r) };

const firstLine = (r: RunResult) => r.stdout.trim().split("\n")[0]?.trim().slice(0, 80) ?? "";

/** A version anywhere in a `--version` output: a warning may come first, or the CLI may write it to stderr. */
const VERSION = /\d+\.\d+\.\d+[\w.+-]*/;

/** The `--version` line that holds a version, else its first line; "unknown" when it printed nothing. */
export function versionLine(r: Pick<RunResult, "stdout" | "stderr">): string {
  const lines = `${r.stdout}\n${r.stderr ?? ""}`
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return (lines.find((l) => VERSION.test(l)) ?? lines[0] ?? "unknown").slice(0, 80);
}

/** `a` is a newer version than `b`; a line with no version in it is older than any. */
export function newerVersion(a: string, b: string): boolean {
  const parts = (s: string) => VERSION.exec(s)?.[0].split(/\D+/).slice(0, 3).map(Number) ?? [-1];
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/**
 * Every `codex` this runner could start, each once: the PATH in order, then the usual install folders. Never one in
 * the shared `bin/` (the agents write there) or in a folder that isn't a full path.
 */
export function codexCandidates(
  pathList = process.env.PATH ?? "",
  platform: NodeJS.Platform = process.platform,
  sharedBin = process.env[SHARED_BIN_ENV],
): string[] {
  if (platform === "win32") return [];
  const dirs = [...pathList.split(delimiter), ...usualDirs()].filter((d) => isAbsolute(d) && d !== sharedBin);
  return [...new Set(dirs.map((d) => join(d, "codex")))].filter((f) => isFile(f) && isExecutable(f));
}

/**
 * The `codex` the last look chose (`detectCodex`): `resolveCommand` starts this one, so a turn runs the Codex whose
 * version was reported, never an older copy earlier on the PATH.
 */
let codexPick: string | undefined;

/** The `codex` the last look chose, while it is still there. */
export function pickedCodex(): string | undefined {
  return codexPick && isExecutable(codexPick) ? codexPick : undefined;
}

/** Each copy's `--version`; the newest that answers wins (the first on the PATH among equals), with its path. */
async function detectCodex(run: Run, bins: string[]): Promise<Probe> {
  const looks = await Promise.all(bins.map(async (path) => ({ path, r: await readVersion(run, path) })));
  const ok = looks
    .filter(({ r }) => !r.error && r.status === 0)
    .map(({ path, r }) => ({ path, version: versionLine(r) }));
  const best = ok.reduce<(typeof ok)[number] | undefined>(
    (a, b) => (!a || newerVersion(b.version, a.version) ? b : a),
    undefined,
  );
  codexPick = best?.path;
  if (best) {
    // Protocol 81: whether the computer's own sign-in thinks (`codex login status`); absent when it couldn't tell.
    const status = await run(best.path, ["login", "status"]);
    const said = `${status.stdout}\n${status.stderr ?? ""}`;
    const loggedIn = status.error ? undefined : status.status === 0 && /logged in using/i.test(said);
    return { entry: { ...best, ...(loggedIn === undefined ? {} : { loggedIn }) } };
  }
  return looks[0] ? versionFailed(looks[0].r) : detectVersion(run, "codex");
}

/** `<bin> --version` checked against `shape`, then `<bin> models` (none when signed out or offline). */
async function detectWithModels(
  run: Run,
  bin: string,
  shape: RegExp,
  parse: (output: string) => CursorModelInfo[],
  modelsArgs: (version: string) => string[] = () => ["models"],
): Promise<Probe> {
  const r = await readVersion(run, bin);
  if (r.error || r.status !== 0) return versionFailed(r);
  const version = firstLine(r);
  if (!shape.test(version)) return {};
  const m = await run(bin, modelsArgs(version));
  const models = !m.error && m.status === 0 ? parse(m.stdout) : [];
  return {
    entry: { version, ...(models.length ? { models } : {}) },
    ...(m.error && !missing(m) ? { unsure: true } : {}),
  };
}

async function detectVersion(run: Run, name: "claude" | "codex"): Promise<Probe> {
  const r = await readVersion(run, name);
  if (r.error || r.status !== 0) return versionFailed(r);
  const version = versionLine(r);
  if (name !== "claude") return { entry: { version } };
  const auth = await claudeAuth(run);
  return auth ? { entry: { version, ...auth } } : { entry: { version }, unsure: true };
}

/**
 * Every CLI looked up at once. One that couldn't tell keeps its entry from `prev` (the last good look), and the
 * whole look is `unsure`, so it is retried soon instead of cached. `strikes` counts each CLI's failing exits in a
 * row across looks (the caller keeps it). A CLI whose `--version` fails with no good look to keep, or past its
 * strikes, is `broken` with its error line: it is there and can't start, which is not missing. Claude Code on Windows
 * says why only through `gitMissing`: without Git for Windows it can't start at all.
 */
export async function detectExecutors(
  run: Run = defaultRun,
  prev: Executors = {},
  strikes: Partial<Record<string, number>> = {},
  gitMissing: () => boolean = () => false,
  codexBins: () => string[] = run === defaultRun ? codexCandidates : () => [],
): Promise<{ found: Executors; unsure: boolean }> {
  const safe = (p: () => Promise<Probe>) => p().catch((): Probe => ({ unsure: true }));
  const names = ["claude", "codex", "cursor", "opencode", "grok", "antigravity", "devin", "kiro"] as const;
  const probes = await Promise.all([
    safe(() => detectVersion(run, "claude")),
    safe(() => detectCodex(run, codexBins())),
    safe(() => detectCursor(run)),
    safe(() => detectOpencode(run)),
    safe(() => detectGrok(run)),
    safe(() => detectAntigravity(run)),
    safe(() => detectDevin(run)),
    safe(() => detectKiro(run)),
  ]);
  const found: Executors = {};
  const broken: NonNullable<Executors["broken"]> = {};
  let unsure = false;
  names.forEach((name, i) => {
    let p = probes[i] ?? {};
    strikes[name] = p.exited ? (strikes[name] ?? 0) + 1 : 0;
    const struck = (strikes[name] ?? 0) >= EXECUTORS_EXIT_STRIKES;
    if (p.said && (struck || !prev[name])) broken[name] = name === "claude" && gitMissing() ? CLI_GIT_MISSING : p.said;
    if (struck) p = {};
    const entry = p.unsure ? (prev[name] ?? p.entry) : p.entry;
    if (entry) found[name] = entry;
    if (p.unsure) unsure = true;
  });
  if (Object.keys(broken).length) found.broken = broken;
  return { found, unsure };
}

/** The last list kept on disk, believed only as far as `hello` would carry it; null when there is none. */
function keptExecutors(file: string): Executors | null {
  const kept = readSmallJson(file, 1024 * 1024);
  return kept && typeof kept === "object" && !Array.isArray(kept)
    ? parseExecutors(kept as Record<string, unknown>)
    : null;
}

export interface ExecutorsCache {
  /** The last known list, at once; a look starts in the background when it is due. */
  (): Executors;
  /** False until a list is known (kept on disk or looked up): an empty list then means "not looked yet", not "none". */
  readonly known: boolean;
  /** The list, waiting for the first look when none is known yet. */
  ready(): Promise<Executors>;
  /** A look now, whatever the TTL says (the app's "Check again" after an install). */
  fresh(): Promise<Executors>;
}

/**
 * `detectExecutors` in the background, looked up again only after the TTL (sooner after an unsure look). `file`
 * keeps the last list across restarts, so the first `hello` after one already has it; `onChange` hears of a list
 * that changed.
 */
export function cachedExecutors(
  opts: {
    now?: () => number;
    run?: Run;
    file?: string;
    onChange?: (found: Executors) => void;
    /** Before each look (Windows: the PATH read again, so a CLI installed since is found). */
    before?: () => void;
    gitMissing?: () => boolean;
  } = {},
): ExecutorsCache {
  const now = opts.now ?? Date.now;
  const kept = opts.file ? keptExecutors(opts.file) : null;
  let value: Executors = kept ?? {};
  let known = kept !== null;
  let at = Number.NEGATIVE_INFINITY;
  let wait = EXECUTORS_TTL_MS;
  let retry = 0;
  let running: Promise<Executors> | null = null;
  const strikes: Partial<Record<string, number>> = {};
  const look = (): Promise<Executors> =>
    (running ??= Promise.resolve()
      .then(() => opts.before?.())
      .catch(() => undefined)
      .then(() => detectExecutors(opts.run, value, strikes, opts.gitMissing))
      .then(({ found, unsure }) => {
        at = now();
        retry = unsure ? Math.min(retry ? retry * 2 : EXECUTORS_RETRY_MS, EXECUTORS_TTL_MS) : 0;
        wait = retry || EXECUTORS_TTL_MS;
        if (unsure) setTimeout(() => void look(), wait).unref?.();
        const changed = !known || JSON.stringify(found) !== JSON.stringify(value);
        value = found;
        known = true;
        if (changed) {
          if (opts.file) {
            try {
              writeJson(opts.file, found);
            } catch {}
          }
          try {
            opts.onChange?.(found);
          } catch {}
        }
        return value;
      })
      .finally(() => {
        running = null;
      }));
  const get = (() => {
    if (now() - at >= wait) void look();
    return value;
  }) as ExecutorsCache;
  get.ready = () => (known ? Promise.resolve(get()) : look());
  get.fresh = look;
  Object.defineProperty(get, "known", { get: () => known });
  return get;
}

/**
 * `codex --version` alone, for a Codex turn: a good answer is kept for the TTL; null when it couldn't tell (timed
 * out, failed), never cached.
 */
export function cachedCodexVersion(
  run: Run = defaultRun,
  now: () => number = Date.now,
  codexBins: () => string[] = run === defaultRun ? codexCandidates : () => [],
) {
  let kept: { version?: string; at: number } | undefined;
  return async (): Promise<string | undefined | null> => {
    if (kept && now() - kept.at < EXECUTORS_TTL_MS) return kept.version;
    const p = await detectCodex(run, codexBins()).catch((): Probe => ({ unsure: true }));
    if (p.unsure) return null;
    kept = { ...(p.entry ? { version: p.entry.version } : {}), at: now() };
    return kept.version;
  };
}
