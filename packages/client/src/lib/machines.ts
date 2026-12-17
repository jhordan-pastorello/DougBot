import type { TFunction } from "i18next";
import type {
  AccountLoginFailure,
  AccountLoginStatus,
  CliInstall,
  DeviceLocation,
  InstallableCli,
  Machine,
  MachineAccess,
  MachineAccount,
  MachineAccountKind,
  MachineFolderGrant,
  MachinePause,
  MachineTool,
  MachineToolName,
} from "../api/types";
import { formatUserCode, normalizeUserCode } from "./device-code";
import { errorCode, errorText, sendWaits } from "./errors";
import { formatBytes } from "./files";
import { clockAt, firstName } from "./format";

/**
 * Connected computers (ADR 0025, ADR 0036): the device code, the commands the
 * site shows, and what a machine allows. Platform-neutral (web and phone).
 */

export { formatUserCode, normalizeUserCode };

/** "Curitiba, PR, Brasil" from the server's best-effort location; null when there is nothing to say. */
export function locationText(loc: DeviceLocation | null | undefined): string | null {
  if (!loc) return null;
  if (typeof loc === "string") return loc.trim() || null;
  const parts = [loc.city, loc.region, loc.country].map((p) => (typeof p === "string" ? p.trim() : "")).filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/** Quotes a path for a POSIX shell only when it needs it. */
export function shellQuote(value: string): string {
  return /^[\w@%+=:,./~-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

/** The terminal installer (servers, Linux): no code; it prints one to confirm in the browser. */
export const installCommand = (origin: string) =>
  `curl -fsSL ${origin.replace(/\/+$/, "")}/api/machines/install.sh | sh`;

/** Granting happens on the machine: the fallback command for people without the app. */
export const allowFolderCommand = (path: string, handle?: string) =>
  `dougbot-runner folders allow ${shellQuote(path)}${handle ? ` --agent ${handle}` : ""}`;

/**
 * Why a computer can't run its agent browser or desktop use yet, in the person's words (`machines.reasons.<code>`).
 * A runner from before reason codes says it in its own English: with `install`, the code its reason means when it
 * carries a command to run (the command shows in its own block, `commandInReason`), else its English.
 */
export function machineReasonText(
  t: TFunction,
  info: { reason: string | null; code?: string | null } | null | undefined,
  install?: string,
): string | null {
  const code = info?.code ?? (install && commandInReason(info?.reason) ? install : null);
  if (!code) return info?.reason ?? null;
  const tt = t as unknown as (key: string, options: { defaultValue: string }) => string;
  return tt(`machines.reasons.${code}`, { defaultValue: info?.reason ?? "" }) || (info?.reason ?? null);
}

/** The first command in a runner's own words ("…run `agentes-runner browser install --with-deps`"), to copy. */
export function commandInReason(reason: string | null | undefined): string | null {
  const m = reason ? /`([^`]+)`/.exec(reason) : null;
  return m?.[1] ?? null;
}

/**
 * Turns a tool on at the computer (`desktop`: the agents' screens): its runner's settings, which are root's in system
 * mode (ADR 0057).
 */
export const toolOnCommand = (m: Pick<Machine, "mode">, tool: keyof MachineAccess["tools"]) =>
  `${m.mode === "system" ? "sudo " : ""}dougbot-runner tools enable ${tool}`;

/** A Mac or a PC: folders and tools are allowed in the DougBot app there. Any other may be a server without it. */
export const allowsInApp = (os: string | null | undefined) => os === "darwin" || os === "windows";

/** The switch of the program a brain runs on its computer: Claude Code's is "claude". */
export const brainTool = (kind: MachineAccountKind): MachineToolName => (kind === "claude_code" ? "claude" : kind);

/**
 * What one click does where a tool is off on `m`, for the person `meId`: `allow` turns it on there (they paired it),
 * `ask` sends whoever paired it the same button, `outdated` means its app must update first; null where nobody can
 * from here (the workspace's own computer, or one with nobody behind it).
 */
export type ToolOneClick =
  | { kind: "allow" }
  | { kind: "ask"; ownerId: string; ownerName: string }
  | { kind: "outdated" };
export function toolOneClick(
  m: Pick<Machine, "kind" | "pairedBy" | "accessAllow"> | null | undefined,
  meId: string | null | undefined,
): ToolOneClick | null {
  if (!m || m.kind === "managed" || !m.pairedBy) return null;
  if (m.pairedBy.id === meId) return m.accessAllow ? { kind: "allow" } : { kind: "outdated" };
  return { kind: "ask", ownerId: m.pairedBy.id, ownerName: m.pairedBy.name };
}

/** How often a screen asks where an install of a coding CLI stands while it runs. */
export const CLI_INSTALL_POLL_MS = 1500;

/** `Machine.cliErrors`' word for Claude Code on Windows without Git for Windows (mirror of `CLI_GIT_MISSING`). */
export const CLI_GIT_MISSING = "git_missing";

/** Where Git for Windows is downloaded, which Claude Code needs on Windows. */
export const GIT_FOR_WINDOWS_URL = "https://git-scm.com/downloads/win";

/** The coding CLI a brain runs, when the computer installs it from the apps (`INSTALLABLE_CLIS`); null otherwise. */
export const installableCli = (kind: string): InstallableCli | null =>
  kind === "claude_code"
    ? "claude"
    : kind === "claude" || kind === "codex" || kind === "opencode" || kind === "antigravity"
      ? kind
      : null;

/** The account kind a CLI answers for, which names it in words (`brain.card.*`). */
export const cliKind = (cli: InstallableCli) => (cli === "claude" ? "claude_code" : cli);

/** Why an install of a coding CLI failed, in words, with the installer's own line; null when it didn't fail. */
export function cliInstallFailure(
  t: TFunction,
  install: CliInstall | null | undefined,
  words: { program: string; computer: string },
): string | null {
  if (install?.state !== "failed") return null;
  if (install.cause === "git_missing") return t("connectAi.cli.gitMissing", words);
  if (install.cause === "still_missing") return t("connectAi.cli.stillMissing", words);
  return t("connectAi.cli.failed", { computer: words.computer, message: install.message ?? "" });
}

/**
 * What one click does where a coding CLI isn't on `m`, for the person `meId`, as `toolOneClick` for a switch: `allow`
 * installs it there (they paired it), `ask` sends whoever paired it the same button, `outdated` means its app must
 * update first. Null where nobody installs from here (the workspace's own computer installs its own, or nobody is
 * behind it), and only Claude Code has an installer on Windows. A computer says which ones it installs (`cliInstalls`);
 * an older server doesn't, and then they are Claude Code and Codex, never where each agent is a user of its own.
 * The server's own computer has no app to update and asks nobody: it is `outdated` to everyone (`serverCliCommand`).
 */
export function cliOneClick(
  m: Pick<Machine, "kind" | "pairedBy" | "cliInstall" | "cliInstalls" | "os" | "mode"> | null | undefined,
  meId: string | null | undefined,
  cli: InstallableCli,
): ToolOneClick | null {
  if (!m || m.kind === "managed" || !m.pairedBy) return null;
  if (cli !== "claude" && m.os === "windows") return null;
  const older: InstallableCli[] = m.cliInstall && m.mode !== "system" ? ["claude", "codex"] : [];
  const installs = (m.cliInstalls ?? older).includes(cli);
  if (!installs && onlyFromTerminal(m)) return { kind: "outdated" };
  if (m.pairedBy.id !== meId) return { kind: "ask", ownerId: m.pairedBy.id, ownerName: m.pairedBy.name };
  return installs ? { kind: "allow" } : { kind: "outdated" };
}
/** The server's own computer, or one where each agent is a user of its own: a service nobody updates from an app. */
const onlyFromTerminal = (m: Pick<Machine, "kind" | "mode">) => m.kind === "host" || m.mode === "system";

/**
 * The line that installs `cli` for every agent of the server's own computer (or of one in system mode), pasted in its
 * terminal (as root on Linux), where its runner is too old to do it from here (`outdated`): its service keeps the
 * runner it was set up with. The server's installer puts it in `/usr/local/bin`, which agents of any user see; one
 * installed by hand in root's home they never do. Null anywhere else: a person's computer updates its app.
 */
export const serverCliCommand = (
  m: Pick<Machine, "kind" | "mode">,
  oneClick: ToolOneClick | null,
  cli: InstallableCli,
  origin: string,
) =>
  onlyFromTerminal(m) && oneClick?.kind === "outdated" ? `${installCommand(origin)} -s -- --requirements ${cli}` : null;

/**
 * "Prefiro no Terminal" under the one-click button: the same switches as a command, for the person who turns them on
 * themselves on a computer that may have no app (a server). Null where the button is all there is.
 */
export function oneClickTerminal(
  m: Pick<Machine, "mode" | "os">,
  oneClick: ToolOneClick | null,
  tools: readonly (keyof MachineAccess["tools"])[],
) {
  if (oneClick?.kind !== "allow" || allowsInApp(m.os) || tools.length === 0) return null;
  return tools.map((tool) => toolOnCommand(m, tool)).join(" && ");
}

/** The tool off behind a refused "Fazer login" (`browser_profile.tool_off`), with what this person can do about it. */
export interface ProfileToolOff {
  machineId: string;
  machineName: string;
  tool: MachineTool;
  oneClick: ToolOneClick | null;
}
export function profileToolOff(err: unknown): ProfileToolOff | null {
  const e = err as { code?: unknown; params?: Record<string, unknown> } | null;
  if (e?.code !== "browser_profile.tool_off" || !e.params) return null;
  const p = e.params;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  if (!str(p.machineId)) return null;
  const ownerId = str(p.ownerId);
  return {
    machineId: str(p.machineId),
    machineName: str(p.machineName),
    tool: (str(p.tool) || "browser") as MachineTool,
    oneClick:
      p.mayAllow === true
        ? { kind: "allow" }
        : p.outdated === true
          ? { kind: "outdated" }
          : ownerId
            ? { kind: "ask", ownerId, ownerName: str(p.ownerName) }
            : null,
  };
}

/** "Fazer login" refused for another cause (`browser_profile.unavailable`), on which computer. */
export function profileUnavailable(err: unknown): { machineName: string } | null {
  const e = err as { code?: unknown; params?: Record<string, unknown> } | null;
  if (e?.code !== "browser_profile.unavailable") return null;
  return { machineName: typeof e.params?.machineName === "string" ? e.params.machineName : "" };
}

/** A tool in a sentence: "o navegador", "os comandos", "o Claude Code". */
export const toolWords = (t: TFunction, tool: MachineTool) => t(`machines.oneClick.tools.${tool}`);

/** The runner said the browser is off there (every runner version words it so). */
export const browserOffMessage = (message: string | null | undefined) =>
  /\bbrowser is turned off\b/i.test(message ?? "");

/** The runner's own timeout: the browser took no command in time ("The browser didn't answer within 15 s"). */
export const browserNoAnswerMessage = (message: string | null | undefined) =>
  /\bbrowser didn't answer\b/i.test(message ?? "");

/**
 * A refused "Fazer login" in one line: the browser off there (whose computer it is when not this person's), the
 * computer's own words for another cause, else the plain failure.
 */
export function profileRefusalLine(t: TFunction, err: unknown): string {
  const off = profileToolOff(err);
  if (off)
    return off.oneClick?.kind === "ask"
      ? t("browser.profiles.toolOffOther", { name: firstName(off.oneClick.ownerName) })
      : t("browser.profiles.toolOff");
  // The computer's own words are English: the person's language says what happened.
  const other = profileUnavailable(err);
  if (other) return t("browser.profiles.notOpened", { machine: other.machineName });
  if (errorCode(err) === "browser_profile.busy") return t("browser.profiles.busy");
  return errorText(t, err);
}

/** The last part of a path: "/Users/you/Projects/loja-v5" → "loja-v5". */
export function folderName(path: string): string {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export const MACHINE_TOOLS: MachineToolName[] = [
  "claude",
  "codex",
  "cursor",
  "opencode",
  "grok",
  "antigravity",
  "devin",
  "kiro",
  "commands",
];

/** The folders of a machine an agent may use (beyond its own folder). */
export const foldersOfAgent = (access: MachineAccess | null | undefined, agentId: string): MachineFolderGrant[] =>
  (access?.folders ?? []).filter((f) => f.agents.includes(agentId));

/** Agents of the grant every agent on the computer has (`ALL_AGENTS` in the machine protocol). */
const ALL_AGENTS = "*";

/** The computer's shared folder (ADR 0115): its folder granted to every agent; null when its runner has none. */
export const sharedFolderOf = (access: MachineAccess | null | undefined): string | null =>
  access?.folders.find((f) => f.agents.includes(ALL_AGENTS))?.path ?? null;

/** The folders people allowed, without the shared folder (a row of its own that nobody removes). */
export const allowedFolders = (access: MachineAccess | null | undefined): MachineFolderGrant[] =>
  (access?.folders ?? []).filter((f) => !f.agents.includes(ALL_AGENTS));

/** The shared folder row's facts: its size (or not measured yet) and what is free on the disk. */
export function sharedFolderFacts(t: TFunction, locale: string, disk: Machine["disk"]): string {
  const gb = (n: number) => formatBytes(locale, n * 2 ** 30);
  return [
    disk?.sharedGb != null ? t("machines.shared.size", { size: gb(disk.sharedGb) }) : t("machines.shared.measuring"),
    ...(disk ? [t("machines.shared.free", { free: gb(disk.freeGb) })] : []),
  ].join(" · ");
}

/** Paused now: `until` absent or still ahead. */
export function isPaused(m: Pick<Machine, "paused">, now = Date.now()): boolean {
  const p = m.paused;
  // The server sends `{ until }` while paused and null otherwise; `paused: false` means not paused too.
  if (!p || p.paused === false) return false;
  if (!p.until) return true;
  const end = Date.parse(p.until);
  return Number.isNaN(end) || end > now;
}

/** A pause's length, as the desktop's tray and the apps offer it. */
export type PauseChoice = "1h" | "tomorrow" | "manual";
export const PAUSE_CHOICES: readonly PauseChoice[] = ["1h", "tomorrow", "manual"];

/** `until` for a choice: an hour from now, tomorrow at 9:00 local time, or null (until resumed). */
export function pauseUntil(choice: PauseChoice, now: Date = new Date()): string | null {
  if (choice === "manual") return null;
  if (choice === "1h") return new Date(now.getTime() + 60 * 60 * 1000).toISOString();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0, 0).toISOString();
}

const PAUSE_KEYS = {
  "1h": "machines.remotePause.oneHour",
  tomorrow: "machines.remotePause.tomorrow",
  manual: "machines.remotePause.manual",
} as const;

/** "For 1 hour", "Until tomorrow at 9 AM", "Until I resume". */
export const pauseChoiceText = (t: TFunction, choice: PauseChoice) => t(PAUSE_KEYS[choice]);

/** "Paused by you." when someone paused it from the apps; null when it was paused on the computer. */
export function pausedByText(
  t: TFunction,
  locale: string,
  pause: MachinePause | null | undefined,
  meId: string,
  now = new Date(),
): string | null {
  const by = pause?.by;
  if (!by) return null;
  const time = pause.until ? clockAt(locale, pause.until, now) : null;
  if (by.id === meId) return time ? t("machines.remotePause.byYouUntil", { time }) : t("machines.remotePause.byYou");
  return time
    ? t("machines.remotePause.byNameUntil", { name: by.name, time })
    : t("machines.remotePause.byName", { name: by.name });
}

/** The download link as given, or on `origin` when the server sends a path. */
export const downloadHref = (url: string, origin = "") => (/^https?:\/\//.test(url) ? url : `${origin}${url}`);

/**
 * A download button's link to a desktop build: the one with no version in it when the server gives one, so it brings
 * the newest build whenever it is clicked (a page left open, a link passed on), else the release's own.
 */
export const latestDownloadHref = (file: { url: string; latestUrl?: string | null }, origin = "") =>
  downloadHref(file.latestUrl || file.url, origin);

/** The systems the desktop app runs on (`window.__agentesDesktop.platform` on the site, `{{device}}` in the copy). */
export type Platform = "mac" | "windows" | "linux";

/** From a user agent: WKWebView or a Mac's browser, WebView2 or a Windows browser, and everything else as Linux. */
export function platformOf(userAgent: string): Platform {
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "mac";
  return "linux";
}

/** A phone or a tablet, from its browser's user agent: the app is for computers. */
export const isHandheld = (userAgent: string) => /Android|iPhone|iPad|iPod/i.test(userAgent);

/**
 * Which phone app a browser's device takes: "ios" for an iPhone or an iPad (one saying it is a Mac has a touch screen,
 * which no Mac has), "android" for Android, null on a computer.
 */
export function phoneOf(userAgent: string, touchPoints = 0): "ios" | "android" | null {
  if (/Android/i.test(userAgent)) return "android";
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "ios";
  return /Macintosh/i.test(userAgent) && touchPoints > 1 ? "ios" : null;
}

/** A desktop build, as `/api/desktop/latest` asks for it. */
export interface DesktopBuild {
  target: "darwin" | "windows" | "linux";
  arch: "aarch64" | "x86_64";
}

/**
 * The app's build for the computer a browser runs on: Apple Silicon (`aarch64`) on Macs unless `cpu` reports `"x86"`;
 * x64 or ARM64 on Windows and Linux. A Windows browser says x64 even on ARM (Windows runs x64 apps there, emulated),
 * unless `cpu` (the browser's own `userAgentData` architecture, `desktopCpu`) says "arm". Safari and Firefox omit
 * `userAgentData`, so Macs default to Apple Silicon (`aarch64`) when `cpu` is absent. Null where none fits: a phone
 * or a tablet, or a Linux on another chip.
 */
export function desktopTargetOf(userAgent: string, cpu?: string | null): DesktopBuild | null {
  const platform = platformOf(userAgent);
  if (isHandheld(userAgent)) return null;
  if (platform === "mac") return { target: "darwin", arch: cpu === "x86" ? "x86_64" : "aarch64" };
  const arm = cpu === "arm" || /\b(aarch64|arm64)\b/i.test(userAgent);
  if (platform === "linux" && !arm && !/x86_64|x64|amd64/i.test(userAgent)) return null;
  return { target: platform, arch: arm ? "aarch64" : "x86_64" };
}

/** Display name for a desktop build given the localized OS name (`system`) and ARM template (`armLabel`). */
export function desktopBuildDisplayName(
  target: DesktopBuild["target"],
  arm: boolean,
  system: string,
  armLabel: string,
): string {
  if (target === "darwin") return `${system} (${arm ? "Apple Silicon" : "Intel"})`;
  return arm ? armLabel : system;
}

/**
 * The computer's architecture as a Chromium browser reports it (`navigator.userAgentData`, "arm" or "x86"): the one
 * way to tell a Windows on ARM. Null where the browser doesn't say (Safari, Firefox).
 */
export async function desktopCpu(): Promise<string | null> {
  const data = (
    globalThis.navigator as
      | { userAgentData?: { getHighEntropyValues?(hints: string[]): Promise<{ architecture?: string }> } }
      | undefined
  )?.userAgentData;
  if (!data?.getHighEntropyValues) return null;
  try {
    return (await data.getHighEntropyValues(["architecture"])).architecture ?? null;
  } catch {
    return null;
  }
}

/** Which portrait a computer gets; same names as `ComputerKind` in @dougbot/ui. */
export type ComputerKind = "mac" | "windows" | "linux";
export type ComputerState = "online" | "paused" | "offline";

/** A machine's `os` → its portrait: Macs, Windows PCs, and everything else drawn as a Linux server. */
export function computerKind(os: string | null | undefined): ComputerKind {
  const v = (os ?? "").toLowerCase();
  if (v === "darwin" || v === "macos" || v === "mac") return "mac";
  if (v === "windows" || v === "win32") return "windows";
  return "linux";
}

/**
 * Who may turn a tool off or take a folder away here: an admin or whoever connected it, never on the
 * workspace's own computer, where nobody in the workspace could turn them back on (ADR 0056 §10).
 */
export const canReduceAccess = (m: Pick<Machine, "canManage" | "kind">) => m.canManage && m.kind !== "managed";

/** Paused wins over online (a paused machine is still connected); otherwise online or offline. */
export function computerState(m: Pick<Machine, "online" | "paused">, now = Date.now()): ComputerState {
  if (isPaused(m, now)) return "paused";
  return m.online ? "online" : "offline";
}

/**
 * Which `machines.host.*` line says what the server's own computer is: one
 * user per agent on Linux (the runner's system mode there), the installer's
 * own user on a Mac, neither said until it first connects.
 */
export function hostDescKey(os: string): "descUsers" | "descShared" | "desc" {
  if (os === "linux") return "descUsers";
  return os === "darwin" ? "descShared" : "desc";
}

/** What a computer is called on screen: its name, or `hostLabel` for the server's own until its runner names it. */
export const machineTitle = (m: Pick<Machine, "name" | "kind">, hostLabel: string) =>
  m.name || (m.kind === "host" ? hostLabel : "");

/**
 * Whether a line about where something runs names the computer (`GET …/machines`, every member's list): only
 * where the workspace has more than one. The Cloud's own computer, or a server's only one, tells nothing.
 */
export const namesComputers = (machines: readonly unknown[] | null | undefined) => (machines?.length ?? 0) > 1;

/** Opaque handle in Claude Code's short authorize link (`https://claude.ai/oauth/authorize?<token>`). */
const SHORT_AUTH_TOKEN = /^[A-Za-z0-9_-]{20,}$/;
/** Pasted Claude code shape when the sign-in link has no `state=`: `<code>#<state>` or one long opaque token. */
const CLAUDE_CODE_PAIR = /^[A-Za-z0-9._~+/=-]{16,}#[A-Za-z0-9._~+/=-]{16,}$/;
const CLAUDE_CODE_TOKEN = /^[A-Za-z0-9._~+/=-]{24,}$/;

function signInUrlTokens(signInUrl: string): { valid: boolean; state: string | null; shortTokens: string[] } {
  let url: URL;
  try {
    url = new URL(signInUrl);
  } catch {
    return { valid: false, state: null, shortTokens: [] };
  }
  const state = url.searchParams.get("state");
  if (state) return { valid: true, state, shortTokens: [] };
  // Newer Claude Code CLIs print `https://claude.ai/oauth/authorize?<token>` (with optional `&login_hint=…`),
  // where the bare query key is an opaque handle instead of `state=`.
  const shortTokens: string[] = [];
  for (const [k, v] of url.searchParams) {
    if (v === "" && SHORT_AUTH_TOKEN.test(k)) {
      shortTokens.push(k);
      if (k.startsWith("z-") && k.length >= 22) shortTokens.push(k.slice(2));
      break;
    }
  }
  return { valid: true, state: null, shortTokens };
}

/**
 * A code pasted for a Claude sign-in is this sign-in's when it ends with `#<state>` of its link (or `#<token>` of a
 * short authorize link). Only then does a paste go to the computer without a tap: anything else from the clipboard
 * (a password) waits for the person.
 */
export function isSignInCode(text: string, signInUrl: string): boolean {
  const { valid, state, shortTokens } = signInUrlTokens(signInUrl);
  if (!valid) return false;
  const code = text.trim();
  if (!code || /\s/.test(code) || /^https?:\/\//i.test(code)) return false;
  if (state) return code.length > state.length + 1 && code.endsWith(`#${state}`);
  return shortTokens.some((token) => code.length > token.length + 1 && code.endsWith(`#${token}`));
}

/**
 * Whether `text` looks like a Claude sign-in code for `signInUrl`, so the UI doesn't falsely warn "not Claude's code".
 * When the link carries `state=`, it must match that exact state; when Claude Code prints a short link without
 * `state=`, any non-URL opaque code (not an `sk-ant-` key) is accepted without a warning while still waiting for Send
 * unless `isSignInCode` matches.
 */
export function looksLikeSignInCode(text: string, signInUrl: string): boolean {
  const { valid, state } = signInUrlTokens(signInUrl);
  if (!valid) return false;
  if (state) return isSignInCode(text, signInUrl);
  const code = text.trim();
  if (!code || /\s/.test(code) || /^https?:\/\//i.test(code) || /^sk-ant-/i.test(code)) return false;
  return CLAUDE_CODE_PAIR.test(code) || CLAUDE_CODE_TOKEN.test(code);
}

/**
 * A pasted address that carries no sign-in code (no `code` in its query): Google's page shows the code and takes it
 * out of its own address, so that address signs nobody in. Said before sending, never sent.
 */
export function isUrlWithoutCode(text: string): boolean {
  const value = text.trim();
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    return !new URL(value).searchParams.get("code");
  } catch {
    return true;
  }
}

/** The failures with a sentence of their own (`agentPage.work.brain.add.why.<code>`). */
const WORDED_LOGIN_FAILURES = [
  "not_installed",
  "no_tty",
  "network",
  "bad_code",
  "cli_exit",
  "not_signed_in_after_login",
  "status_unknown",
  "no_token",
  "not_kept",
  "sandbox",
] as const satisfies readonly AccountLoginFailure[];

/**
 * How a sign-in that ended on the computer is said (`AccountLoginStatus.code`): its sentence's key, and whether the
 * CLI's own words (`message`) go under it. `key` null: no line at all (the person canceled, the flow starts over). A
 * code this app doesn't know, or none (an older runner): the plain line.
 */
export function loginFailureLine(code: string | null | undefined) {
  if (code === "canceled") return { key: null, detail: false };
  if (code === "timeout") return { key: "agentPage.work.brain.add.expired" as const, detail: false };
  const worded = WORDED_LOGIN_FAILURES.find((c) => c === code);
  return {
    key: worded ? (`agentPage.work.brain.add.why.${worded}` as const) : ("agentPage.work.brain.add.failed" as const),
    detail: worded === "cli_exit" || worded === "not_signed_in_after_login" || worded === "sandbox",
  };
}

/** What starts a sign-in on the computer (`beginAccountLogin`'s options). */
export interface AccountLoginInput {
  accountId?: string;
  email?: string;
  provider?: string;
}

/**
 * Starts a sign-in on the computer: again to `again` (signed out), or a coding plan's key account (`provider`). Claude
 * takes `hint`, the email of the account it should be, as its CLI's login hint: the account's own when it signs in
 * again, never asked of the person. A hint the server refuses only steered Claude's page, so it starts without one.
 */
export async function beginLogin<T>(
  begin: (input: AccountLoginInput) => Promise<T>,
  kind: MachineAccountKind,
  { again, provider, hint }: { again?: string | undefined; provider?: string | undefined; hint?: string | null },
): Promise<T> {
  const input: AccountLoginInput = { ...(again ? { accountId: again } : {}), ...(provider ? { provider } : {}) };
  if (kind !== "claude_code" || provider || !hint) return begin(input);
  try {
    return await begin({ ...input, email: hint });
  } catch (error) {
    if (errorCode(error) !== "account.invalid_email") throw error;
    return begin(input);
  }
}

/**
 * The account a sign-in came back as when its person already has it on that computer (the new sign-in is removed
 * there): theirs to think with instead, while it is signed in and no agent thinks with it, or it thinks for all of
 * their agents there (`shared`).
 */
export function freeDuplicate(status: AccountLoginStatus | undefined): MachineAccount | null {
  const account = status?.duplicate?.account;
  return account?.status === "active" && (account.usedBy.length === 0 || account.shared === true) ? account : null;
}

/**
 * A Gemini sign-in for all agents the computer couldn't hand to each of them (`not_kept`: its copy didn't sign in, or
 * the CLI kept it where no copy can be made). Signing in again ends the same way, so the way out is a Gemini API key.
 */
export const geminiNotShared = (kind: MachineAccountKind, status: AccountLoginStatus | undefined): boolean =>
  kind === "antigravity" && status?.code === "not_kept";

/**
 * A new sign-in came back as another account than its hint (Claude's login hint only steers Claude's page): the
 * person's to use or not, never thought with on its own.
 */
export const otherThanHint = (hint: string | null | undefined, account: Pick<MachineAccount, "email">): boolean =>
  Boolean(hint && account.email && account.email.toLowerCase() !== hint.toLowerCase());

/**
 * How long a sign-in's status reads may keep failing before it fails: a server restart and the runner's reconnect.
 * After a drop the runner dials again 1, 2, 4, 8, 16, then 32 s apart (`backoffDelay` in the runner, ±20 %). A restart
 * of up to about 30 s (deploy/deploy.sh) can miss the fifth dial, at 25 to 37 s, and wait for the sixth, at up to
 * 76 s; this covers it and the next read.
 */
export const LOGIN_RECONNECT_MS = 90_000;

/** A read of a sign-in's status that failed while the server restarts or the computer reconnects. */
export const loginReadPasses = (error: unknown) => {
  const code = errorCode(error);
  return sendWaits(error) || code === "machine.offline" || code === "machine.timeout";
};

/**
 * A read that failed in a way that passes (`loginReadPasses`), and when this run of failed reads began: counted from
 * its first failure, so a page back from the background isn't failed by the time it spent there.
 */
export class LoginReadError extends Error {
  constructor(
    cause: unknown,
    readonly since: number,
  ) {
    super("The sign-in can't be read for now", { cause });
    this.name = "LoginReadError";
  }
}

/** Where reading a sign-in's status stands (`loginRead`); null while it reads. */
export type LoginRead = "reconnecting" | "noAnswer" | "failed" | null;

/**
 * `reconnecting` while the reads fail in a way that passes, up to `LOGIN_RECONNECT_MS` from the first of them;
 * `noAnswer` past that; `failed` at once on any other error. The sign-in goes on on the computer meanwhile, and the
 * next answer picks it up.
 */
export function loginRead(status: { isError: boolean; error: unknown; errorUpdatedAt: number }): LoginRead {
  if (!status.isError) return null;
  if (!(status.error instanceof LoginReadError)) return "failed";
  return status.errorUpdatedAt - status.error.since < LOGIN_RECONNECT_MS ? "reconnecting" : "noAnswer";
}

/** ADR 0237: "Agents use the internet of Ana's laptop" while a person's computer lends its internet; else null. */
export function egressViaText(t: TFunction, m: Pick<Machine, "kind" | "online" | "egressVia">): string | null {
  const via = m.online ? m.egressVia : null;
  return via ? t("machines.egress.via", { name: via.name }) : null;
}

/**
 * `egressViaText` as the words around the lending computer's name, in the language's order, so a screen can give the
 * name alone a tip: who connected it ("Connected by Ana"), or null when nobody is named.
 */
export function egressViaParts(t: TFunction, m: Pick<Machine, "kind" | "online" | "egressVia">) {
  const via = m.online ? m.egressVia : null;
  if (!via) return null;
  const [before = "", after = ""] = t("machines.egress.via", { name: "\u0000" }).split("\u0000");
  return { before, name: via.name, after, by: via.userName ? t("machines.pairedBy", { name: via.userName }) : null };
}
