import type { MergeDone } from "./command-policy";
/**
 * The wire protocol between our server and the runner on a connected
 * computer (ADR 0025). JSON text frames over one WebSocket the runner opens
 * to `/api/machines/connect`. Shared by the server and the runner bundle, so
 * this file imports nothing.
 */

/** Bumped on breaking changes; the server refuses runners older than `MIN_RUNNER_PROTOCOL`. */
export const MACHINE_PROTOCOL_VERSION = 87;
export const MIN_RUNNER_PROTOCOL = 1;
/** Protocol 76 (ADR doug-0100): native macOS automation ops (`mac.*`) and macOS ScreenSurface desktop use. */
export const MAC_AUTOMATION_PROTOCOL = 76;
export const MAC_DESKTOP_PROTOCOL = 76;
export const MAC_AUTOMATION_LIMITS = {
  app: 120,
  shortcut: 160,
  urlOrFile: 2048,
  script: 16_000,
  input: 16_000,
  clipboard: 200_000,
  output: 64_000,
  maxTimeoutSeconds: 60,
} as const;
/** From this protocol on, requests carry `agent` and each agent works in its own folder. */
export const AGENT_FOLDERS_PROTOCOL = 2;
/** From this protocol on, the runner keeps secrets for each agent (`op: "secret"`, ADR 0027). */
export const SECRETS_PROTOCOL = 3;
/** Staged ciphertext and a separate activation after the server commits delivery. */
export const SECRET_ACTIVATE_PROTOCOL = 26;
/** From this protocol on, the runner runs background tasks that outlive a request (`task.*`, ADR 0029). */
export const TASKS_PROTOCOL = 4;
/**
 * From this protocol on, a task can belong to a mission: the runner gives the
 * executor the local `agentes` MCP server and relays its calls (`mcp.call` /
 * `mcp.result`, ADR 0029).
 */
export const MISSION_PROTOCOL = 5;
/**
 * From this protocol on, the runner answers `task.output` (the last human
 * lines of a task's log, ADR 0029) and reports pull requests it sees in a
 * task's output (`task.event` `prUrl`). Older runners ignore unknown ops, so
 * the server only asks runners at this protocol or later.
 */
export const TASK_OUTPUT_PROTOCOL = 6;
/**
 * From this protocol on, `hello` says which coding CLIs the machine has
 * (`executors`), and a mission task carries its permission profile
 * (`mission.mode`, `mission.branchPrefix`): Claude Code gets a generated
 * `--settings` file with what it may run without asking (ADR 0029).
 */
export const EXECUTORS_PROTOCOL = 7;
/**
 * From this protocol on, the `agentes` MCP server is a bridge (ADR 0032): a
 * mission task (or a computer-brain run) carries a server-issued token
 * (`mission.mcpToken`), the runner sends it with every `mcp.call`, and
 * `tools/list` is asked from the server (`mcp.list` / `mcp.tools`): the
 * tools are the run's Tool Gateway tools, not a fixed list.
 */
export const BRIDGE_PROTOCOL = 8;
/** Server-issued run tool tokens (ADR 0032): `agr_` + 32 random bytes in base64url. */
export const RUN_TOOL_TOKEN_PREFIX = "agr_";
export const isRunToolToken = (v: unknown): v is string =>
  typeof v === "string" && v.length <= 100 && /^agr_[A-Za-z0-9_-]{20,96}$/.test(v);
/**
 * From this protocol on, the runner runs conversational brain turns
 * (`brain.turn`, ADR 0032): Claude Code thinks for an agent on the machine,
 * streaming `brain.event` frames, and keeps one process per thread alive.
 * `hello.executors.claude` also says whether Claude Code is logged in. The
 * server never sends `brain.turn` to an older runner.
 */
export const BRAIN_PROTOCOL = 8;
/**
 * From this protocol on (ADR 0036): requests carry the agent's display name
 * (`agent.name`, for the runner's local activity log), and the owner can
 * pause the computer. `hello.paused` and `runner.state` say whether it is
 * paused and until when; the server sends no new work to a paused machine
 * (it refuses with `machine_paused`), and the runner refuses new work with
 * `paused` too, as a guard. Work already running finishes.
 */
export const PAUSE_PROTOCOL = 9;
/**
 * From this protocol on (ADR 0036, v0.2): access lives on the machine. The
 * runner reports which folders outside the agents' own folders are allowed,
 * for which agents, and which tools are on (`hello.access`, `access.changed`).
 * Request paths may be absolute when they fall inside a folder allowed for
 * that agent. An agent asks for a folder with `access.request`; the person
 * decides on the machine and the runner sends `access.decided`. The server
 * can never widen access; it only shows it and asks the runner to reduce it
 * (`access.reduce`).
 */
export const ACCESS_PROTOCOL = 10;

/**
 * From this protocol on (ADR 0024 addendum): `git.sync` clones or updates an
 * agent's checkouts of GitHub repositories inside its own folder
 * (`repos/<owner>/<name>`), through our git proxy. The request carries our
 * short-lived proxy credential (never a GitHub token); the runner keeps it
 * outside the agent's folder and points each checkout's remote and
 * credential helper at it. The server never sends `git.sync` to an older runner.
 */
export const GIT_PROTOCOL = 11;

/**
 * From this protocol on (ADR 0040): the agent browser. The runner drives
 * `agent-browser` (pinned below), one headless session per agent with its
 * profile in the agent's folder, when the person turned `access.tools.browser`
 * on. `hello.browser` says whether it can serve. `browser.act` runs one
 * `agent-browser` command; `browser.stream.*` relays its JPEG stream as
 * `browser.frame` frames only while someone watches, and `browser.input` sends
 * a person's input back. The server never sends `browser.*` to an older runner.
 */
export const BROWSER_PROTOCOL = 12;

/**
 * From this protocol on (ADR 0041): accounts and effort for the computer
 * brains. An account is a folder in `<runner home>/accounts/<kind>/<id>`,
 * used as `CLAUDE_CONFIG_DIR` (Claude Code) or `CODEX_HOME` (Codex); the CLI
 * keeps its own sign-in there and the runner never reads it. `op: "account"`
 * starts a sign-in (`begin`), takes the Claude code sealed to the machine
 * (`code`), reports it (`status`), cancels it, lists and removes accounts.
 * `hello.accounts` lists them; `brain.turn` carries `account` and `effort`.
 * The server never sends these to an older runner.
 */
export const ACCOUNTS_PROTOCOL = 13;
/**
 * From this protocol on (ADR 0044): a mission has one worktree and one
 * branch (`mission.worktree`: `ensure` creates or checks it and copies the
 * files git ignores, `remove` takes the folder away). A task can end in a
 * commit (`TaskStart.commit`, `TaskDone.startSha` / `endSha`) and can check
 * how far the mission's base moved (`TaskStart.baseCheck`). The server never
 * starts a mission on an older runner.
 */
export const MISSION_WORKTREE_PROTOCOL = 14;
/**
 * From this protocol on (live steering): `brain.steer` hands messages to a
 * Claude Code turn in progress (stream-json user lines on its stdin, read at
 * its next tool boundary), and the turn reports which it read
 * (`brain.event` `steer_read`). Older runners would drop the unknown op: the
 * server never sends it to them (their turns read new messages at the end).
 * A Codex turn on the runner's `codex app-server` takes them too (`turn/steer`,
 * read at its next model request); one run by `codex exec` answers
 * `unsupported` (no new protocol number: the reply already says what it can).
 */
export const STEER_PROTOCOL = 15;
/**
 * From this protocol on (ADR 0053 §3): a Codex `brain.turn` honours
 * `permissions` and `keepAlive`. `plan`: a read-only sandbox without network;
 * `work`: a workspace sandbox without network where each command or file
 * approval Codex asks (`approvalPolicy: "untrusted"`) is answered by the same
 * command policy as Claude Code's permission prompt. `keepAlive: false` (a
 * background turn) leaves no app-server behind. Claude Code's `plan` turns read
 * only on our prompt tool, with no settings files. An older runner would run
 * Codex with no approvals and the network on, and its Claude Code `plan` reads
 * secrets and loads the project's settings files: the server never sends it a
 * Codex turn nor a Claude Code `plan` turn (`runner_outdated`).
 */
export const BRAIN_PROFILES_PROTOCOL = 16;
/**
 * From this protocol on (ADR 0054): `browser.batch` runs several browser
 * commands in one round trip (an action, the wait for the page to settle and
 * the look after it), and `browser.capture` returns the page as a JPEG with
 * its elements numbered and boxed. Older runners get the same commands one
 * `browser.act` at a time, and no images: targets are then found on the
 * page's text only.
 */
export const BROWSER_FAST_PROTOCOL = 17;
/**
 * From this protocol on (ADR 0058): the agent's desktop and a terminal on its
 * computer. `hello.desktop` and `hello.terminal` say whether the runner can
 * serve them; the person turns them on on the machine (`access.tools.desktop`,
 * `access.tools.terminal`). `desktop.session.*` starts, stops and reports an
 * agent's desktop. `stream.open` makes the runner dial one data socket
 * (`/api/machines/stream`) for one viewer of a desktop (raw RFB) or one
 * terminal (its bytes), so a busy screen never delays this socket. The server
 * never sends these to an older runner.
 */
export const DESKTOP_PROTOCOL = 18;

/**
 * Every agent desktop's size: viewers scale it, they never resize it. 900 tall
 * so the agent's Chrome, maximized under the panel, still shows a page about
 * 800 tall, like the headless one the screen layer was measured on (ADR 0054).
 */
export const DESKTOP_SIZE = { width: 1280, height: 900 } as const;

/** Protocol 21: the largest parts of a `desktop.act`. */
export const DESKTOP_LIMITS = {
  /** Characters typed or filled in one action. */
  text: 4000,
  /** A key combination (`ctrl+shift+t`). */
  key: 64,
  /** A path to open, or an app's desktop entry id. */
  path: 1024,
  pauseMs: 10_000,
} as const;

/** Protocol 21: where a desktop action lands: an element of the last look, or a point on the screen (pixels). */
export type DesktopPoint = { ref: string } | { x: number; y: number };

/** Protocol 21: one action on the agent's desktop. */
export type DesktopAction =
  | { kind: "click" | "double_click" | "right_click" | "hover" | "focus" | "check" | "uncheck"; at: DesktopPoint }
  | { kind: "drag"; from: DesktopPoint; to: DesktopPoint }
  /** The element's whole text: set and read back where it takes text that way, else selected and typed over. */
  | { kind: "fill"; at: DesktopPoint; text: string }
  /** Into the element (clicked first), or wherever the focus is. */
  | { kind: "type"; text: string; at?: DesktopPoint }
  /** Opens the element's list and picks the option named `value`. */
  | { kind: "select"; at: { ref: string }; value: string }
  /** Key names joined by `+`: `ctrl+s`, `Enter`, `alt+F4`. */
  | { kind: "press"; key: string }
  /** Over the element, else over the active window. */
  | { kind: "scroll"; direction: "up" | "down" | "left" | "right"; pixels: number; at?: DesktopPoint }
  /** An app by its desktop entry id (`thunar.desktop`, as `desktop.apps` lists it). */
  | { kind: "launch"; app: string }
  /** A file in the agent's folder (a relative path), or an absolute one in its home or a folder allowed for it. */
  | { kind: "open_file"; path: string }
  | { kind: "pause"; ms: number };

/** Protocol 21: a part of the screen, in pixels. */
export interface DesktopRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Protocol 21: the agent's desktop as screen text (lines `observeSnapshot` reads), its refs, app and window. */
export interface DesktopLookReply {
  snapshot: string;
  refs: Record<string, { role: string; name: string }>;
  /** `desktop://<app>/<main|dialog>`: the app in front, and whether its window is a dialog. */
  address: string;
  /** The active window's title. */
  title: string;
  screen: { width: number; height: number };
}

/** Protocol 21: the attribute of the agent browser's window in a look (one line: `browser_do` drives it). */
export const DESKTOP_AGENT_BROWSER = "agent browser: use browser_do";

/** The screens of an agent that people watch and take over: one open handoff per agent and screen. */
export const SCREEN_KINDS = ["browser", "desktop"] as const;
export type ScreenKind = (typeof SCREEN_KINDS)[number];
/**
 * From this protocol on: plan usage, read by the CLIs without touching any
 * token. Accounts carry `usage` (`RunnerAccountInfo.usage`); `hello` and
 * `accounts.changed` carry the computer's own sign-ins' (`ownUsage`). It comes
 * from the turns (`rate_limit_event`, Codex's `account/rateLimits/updated`)
 * and from probes `list` asks for (`fresh`). The server never sends `fresh`
 * to an older runner.
 */
export const PLAN_USAGE_PROTOCOL = 19;
/**
 * From this protocol on, `list.recheck`: a Claude setup-token account the server sees stuck at its plan's limit is
 * checked with one call on the cheapest model (refused while still full, so free), at most every
 * `TOKEN_RECHECK_MS`, since a token can't read its usage any other way. Older runners ignore it.
 */
export const PLAN_RECHECK_PROTOCOL = 62;
/** How often a plan stuck at its limit is read again: a free probe (a CLI login, a key) and a token's check. */
export const PLAN_RECHECK_MS = 5 * 60_000;
export const TOKEN_RECHECK_MS = 10 * 60_000;
/**
 * From this protocol on: coding plans as key accounts on Claude Code (ADR
 * 0059). `begin` with `provider` (a plan of `@dougbot/providers/plans`)
 * starts no CLI: the runner makes the folder and a key the browser seals the
 * plan's key to, and `code` hands it over (kept in the folder,
 * `provider.json`, mode 600). Turns in that folder think through the
 * endpoint the runner's own copy of the plans names. Accounts say their
 * `provider` and the key's last 4 (`keyHint`); a key its maker refused reads
 * as signed out. In system mode `agents` names each agent's `account`, whose
 * folder belongs to that agent's user only while it thinks with it. The
 * server never sends `provider` to an older runner.
 */
export const PLAN_KEYS_PROTOCOL = 20;
/**
 * From this protocol on (ADR 0062): the agent uses its own desktop.
 * `desktop.look` reads what it shows as screen text, `desktop.act` does one
 * action, waits for the screen to settle and looks again, `desktop.capture`
 * returns a JPEG with the look's elements boxed, `desktop.apps` lists the apps
 * it can start. `hello.desktopUse` says whether the runner serves it: only
 * where each agent works as its own OS user. The server never sends these to
 * an older runner.
 */
export const DESKTOP_USE_PROTOCOL = 21;
/**
 * From this protocol on: how big the computer is and how busy it gets.
 * `hello.size` gives the machine's logical CPUs and memory, the disk of its
 * workspace, and `limit` when the runner may use less (a container's limits);
 * a `pong` carries `load`, the last day's summary, after each new sample (every
 * `LOAD_SAMPLE_MS`). Nothing new goes to the runner, so an older one simply
 * sends neither: its size and load are unknown.
 */
export const MACHINE_STATS_PROTOCOL = 22;

/**
 * Protocol 22: a computer's size (`hello.size`), rounded: the whole machine's, which its load is
 * measured against, and `limit` when the process may use less of it (a container's CPU or memory limit).
 */
export interface MachineSize {
  cpus: number;
  memoryGb: number;
  diskGb: number;
  limit?: { cpus: number; memoryGb: number };
}

/**
 * Protocol 22: how busy a computer got over the last day (`pong.load`): the 5-minute load average per
 * logical CPU (1 = every CPU busy) and the share of memory in use (0 to 1), average and highest over
 * `hours` of samples.
 */
export interface MachineLoad {
  loadAvg: number;
  loadPeak: number;
  memoryAvg: number;
  memoryPeak: number;
  hours: number;
  /**
   * Processes the kernel stopped for running out of memory in the agents' slices (system mode under systemd,
   * `agents.slice`'s `memory.events`) over those hours. Absent where agents have no slices, or from an older
   * runner: the server needs to know nothing new, so no protocol number.
   */
  oomKills?: number;
  /**
   * Free space on the workspace's disk (GB) and the share of it in use (0 to 1), and the shared folder's size (GB,
   * measured hourly), ADR 0115. Absent from an older runner: no protocol number, as `oomKills`.
   */
  diskFreeGb?: number;
  diskUse?: number;
  sharedGb?: number;
}

/** How often a computer's load is sampled (protocol 22). */
export const LOAD_SAMPLE_MS = 5 * 60_000;

/**
 * From this protocol on: how much data the agents' browsers send and receive.
 * A `pong` carries `browserTraffic`, the last day's sum, after each new sample
 * (every `LOAD_SAMPLE_MS`), counted from the network events of the Chromes the
 * runner started, never from the rest of the machine. Nothing new goes to the
 * runner, so an older one simply never says.
 */
export const BROWSER_TRAFFIC_PROTOCOL = 23;

/** Protocol 23: what the agents' browsers sent (`up`) and received (`down`), in bytes, over the last `hours`. */
export interface BrowserTraffic {
  up: number;
  down: number;
  hours: number;
}

/**
 * From this protocol on (ADR 0076): `desktop.text`, the text on an agent's
 * screen, read on the computer (tesseract, as the agent's own user) from a
 * capture like `desktop.capture`'s, for screening a person in control on
 * agentes.chat Cloud. The image never leaves the computer. A screen whose
 * capture didn't change since the last read answers `same`. Served where
 * desktop use is (`desktop_unavailable` without tesseract). The server never
 * sends it to an older runner.
 */
export const DESKTOP_TEXT_PROTOCOL = 25;
/** The most text one `desktop.text` answers (characters). */
export const DESKTOP_TEXT_MAX = 16_000;

/**
 * From this protocol on (ADR 0040 §11): `browser.warm` starts the agent's
 * Chrome ahead of its first command, where that command would start it, on a
 * blank page with no stream; it does nothing while a person has the agent's
 * browser, while its Chrome runs or starts, or when it would take the
 * computer's last free browser. The answers of `browser.act`, `browser.batch`
 * and `browser.warm` say what they waited on before running (`setup`). The
 * server never sends `browser.warm` to an older runner, whose answers carry
 * no `setup`.
 */
export const BROWSER_WARM_PROTOCOL = 27;

/**
 * Protocol 35 (ADR 0116): `git.sync` repos may carry `github`, a short-lived single-repository GitHub App token
 * (contents: read). The checkout then fetches straight from github.com with it and pushes through our proxy
 * (`remote.origin.pushurl`). A clone outlives its request: past `timeoutSeconds` the answer is `cloning` and the
 * download goes on (at most two at once per computer, the rest wait); a later `git.sync` of the same folder waits
 * for it again. The server gives older runners the full clone deadline, and sends `github` only from
 * `GIT_STATELESS_TOKEN_PROTOCOL` on.
 */
export const GIT_DIRECT_PROTOCOL = 35;

/**
 * Protocol 53: `git.sync`'s `github` may also be GitHub's stateless installation token (`ghs_<app id>_<JWT>`, about
 * 520 characters, with dots and dashes), the only kind GitHub mints since its rollout ended on 2026-10-02 (GitHub
 * changelog, "Stateless GitHub App installation tokens rolled out"). Runners 35 to 52 take only the old 40-character
 * kind and refuse the whole `git.sync` on any other, so the server sends them no `github`: their checkouts fetch
 * through the proxy.
 */
export const GIT_STATELESS_TOKEN_PROTOCOL = 53;
/**
 * A GitHub App installation token of either kind (GitHub's own pattern, `ghs_[A-Za-z0-9._-]{36,}`, bounded). Never a
 * person's: OAuth (`gho_`), personal (`ghp_`, `github_pat_`) and user-to-server (`ghu_`) tokens don't match.
 */
export const GITHUB_APP_TOKEN = /^ghs_[A-Za-z0-9._-]{36,4096}$/;

/**
 * Protocol 34: browser profiles (ADR 0110). Every `browser.*` op may carry `profile: { id }`: it runs in that
 * profile's session (one Chrome per profile, in `<runner home>/browser-profiles/<id>`, always headless) instead of
 * the agent's; `agent` still says who acts. `browser.profile.delete` stops its Chrome and removes its folder. Frames
 * of a profile's stream carry `agentId: "profile:<id>"`. A system-mode runner refuses profiles (phase 2).
 */
export const BROWSER_PROFILE_PROTOCOL = 34;

/**
 * From this protocol on: `brain.turn` carries `contextTokens`, the most context the agent's model reads
 * (Claude Code compacts there, `CLAUDE_CODE_AUTO_COMPACT_WINDOW`; Codex too, `model_auto_compact_token_limit`).
 * An older runner never sees it.
 */
export const CONTEXT_LIMIT_PROTOCOL = 28;

/**
 * Protocol 27: what an agent's browser request waited on before it ran, in
 * milliseconds, each only when it happened: its worker starting (system mode),
 * `agent-browser` being found or downloaded, the
 * requests ahead of it in the agent's queue, the agent's desktop starting, and
 * Chrome starting.
 */
export interface BrowserSetup {
  worker?: number;
  install?: number;
  queued?: number;
  desktop?: number;
  launch?: number;
}

/** A runner's `setup` as the server keeps it: the known steps, whole milliseconds up to an hour; null when none. */
export function browserSetupOf(v: unknown): BrowserSetup | null {
  if (typeof v !== "object" || v === null) return null;
  const out: BrowserSetup = {};
  for (const key of ["worker", "install", "queued", "desktop", "launch"] as const) {
    const ms = (v as Record<string, unknown>)[key];
    if (typeof ms === "number" && Number.isInteger(ms) && ms >= 0 && ms <= 3_600_000) out[key] = ms;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * From this protocol on (ADR 0059 §2, amended 2026-10-30): one sign-in thinks
 * for every agent its owner gives it on the computer. Accounts say so
 * (`RunnerAccountInfo.shared`): where every agent is the runner's own user,
 * all of them; where each agent is its own OS user (system mode), those made
 * for all agents (`begin` with `shared`), which root keeps and never lends: a
 * Claude sign-in there is `claude setup-token`'s token, and root hands each
 * turn what its CLI needs over the agent's worker link. The server never
 * sends `shared` to an older runner.
 */
export const SHARED_ACCOUNTS_PROTOCOL = 29;
/**
 * From this protocol on, a Codex turn's `cwd` is read in the agent's own folder. An older runner read it in a
 * folder nested there, so a turn sent into one of the agent's checkouts was refused ("The folder … doesn't
 * exist"): the server sends an older runner's Codex turns to the agent's own folder, never a checkout.
 */
export const CODEX_FOLDER_PROTOCOL = 32;

/**
 * From this protocol on (ADR 0058 §17): a desktop stream changes mode in place, on its own data socket, when its
 * person takes control or hands it back. The server sends `{"type":"mode","mode"}` there; the runner logs in to the
 * desktop again with that mode's password, sends the same frame back where the old session's bytes end, and a new
 * RFB session follows on the same sockets. The server never sends it to an older runner, whose streams close and
 * open again in the new mode.
 */
export const DESKTOP_SWITCH_PROTOCOL = 30;

/**
 * From this protocol on (ADR 0114): the Cursor brain. `brain.turn` takes `kind: "cursor"` (Cursor's CLI, `agent -p`,
 * one process per turn), `account` takes `kind: "cursor"` (a browser sign-in, or a Cursor API key sealed to the
 * machine: `begin` with `provider: "cursor"`), `hello.executors.cursor` reports the CLI with the models its sign-in
 * lists, and `access.tools.cursor` turns it on or off. The server never sends any of these to an older runner.
 */
export const CURSOR_PROTOCOL = 36;
/** `account` `begin`'s `provider` for a Cursor account made with an API key (`CURSOR_API_KEY`) instead of a sign-in. */
export const CURSOR_KEY_PROVIDER = "cursor";
/**
 * From this protocol on (ADR 0057): in system mode the agents share the computer, none with memory or CPUs of its
 * own, and `agentes-runner computer` shows who uses it. Agents are told so only from here; an older runner still caps
 * each agent and has no such command.
 */
export const SHARED_COMPUTER_PROTOCOL = 37;
/**
 * From this protocol on, in system mode a ChatGPT sign-in is made for all of its owner's agents there too (`begin`'s
 * `shared` for `codex`): root keeps its `auth.json`, hands each turn a copy and takes refreshed copies back.
 */
export const SHARED_CODEX_PROTOCOL = 38;
/**
 * From this protocol on (ADR 0132): the OpenCode brain. `brain.turn` takes `kind: "opencode"` (OpenCode's CLI, one
 * process per turn; over ACP since `OPENCODE_ACP_PROTOCOL`), `account` takes `kind: "opencode"` (only an OpenCode key sealed
 * to the machine: `begin` with `provider: "zen"`), `hello.executors.opencode` reports the CLI with the models it lists
 * (`free` on OpenCode's free tier), and `access.tools.opencode` turns it on or off. The server never sends any of these
 * to an older runner.
 */
export const OPENCODE_PROTOCOL = 39;
/**
 * From this protocol on: a Claude Code `brain.turn` takes `conversation`, what holds for its conversation only. The
 * runner leaves it out of the appended system text and puts it at the head of the session's first message (again on
 * the first turn after the CLI compacts its history), so the system text is the same in every session of the agent
 * in one folder: `system` with that folder's CLAUDE.md and AGENTS.md at its end (the first runners of this protocol
 * put those in the first message too). An older runner gets both in `system`, as before.
 */
export const CONVERSATION_PROTOCOL = 40;
/**
 * From this protocol on (ADR 0137 §4, amended 2026-11-04): every CLI's `brain.turn` takes `permissions.mode: "chat"`,
 * the team's right hand thinking on a person's plan. The CLI gets none of its own tools it can switch off, only our
 * MCP bridge, no settings files, plugins, skills or slash commands, no folder but the agent's own (Codex and Cursor:
 * an empty one), none of the agent's secrets and no permission prompt. The runner checks the tools Claude Code and
 * OpenCode list (`init`, `debug agent`) before the turn can use one, and kills any CLI at the first call of a tool
 * that isn't our bridge's (Codex and Cursor list none: their output is all there is), ending the turn with
 * `tools_not_locked`. An older runner reads any mode but `plan` as `work`: the server never sends it a `chat` turn.
 */
export const LOCKED_BRAIN_PROTOCOL = 41;

/**
 * From this protocol on, the runner sends `executors.changed` when the coding CLIs it finds change mid-session (its
 * looks run in the background, so `hello` carries the last known list). An older server ignores the frame and learns
 * the list at the next `hello`; an older runner never sends it.
 */
export const EXECUTORS_CHANGED_PROTOCOL = 42;
/** `account` `begin`'s `provider` for an OpenCode account: an OpenCode (Zen / Go) API key, its only sign-in. */
export const OPENCODE_KEY_PROVIDER = "zen";
/**
 * From this protocol on (ADR 0142): the Grok brain. `brain.turn` takes `kind: "grok"` (xAI's Grok Build CLI,
 * `grok -p --output-format streaming-messages-json`, one process per turn), `account` takes `kind: "grok"` (a
 * device-code sign-in to a SuperGrok or X Premium+ plan in the account's own `GROK_HOME`), `hello.executors.grok`
 * reports the CLI with the models it lists, and `access.tools.grok` turns it on or off. A `chat` turn is checked on
 * the CLI's `init` like Claude Code's. The server never sends any of these to an older runner.
 */
export const GROK_PROTOCOL = 43;
/**
 * From this protocol on (ADR 0143): the Antigravity brain. `brain.turn` takes `kind: "antigravity"` (Google's
 * Antigravity CLI, `agy -p --output-format stream-json`, one process per turn), `account` takes `kind: "antigravity"`
 * (a Google sign-in by a pasted code, `agy acp --login`, in the account's own home: a Google AI Pro or Ultra plan, or
 * Gemini Enterprise with `provider: "enterprise"`, `GEMINI_ENTERPRISE_PROVIDER`), `hello.executors.antigravity` reports the CLI with the models it
 * lists, and `access.tools.antigravity` turns it on or off. A `chat` turn is checked on the CLI's `init`. The server
 * never sends any of these to an older runner.
 */
export const ANTIGRAVITY_PROTOCOL = 44;
/**
 * From this protocol on (ADR 0144): the Vault. `vault.key` makes a one-use key pair in the agent's process (its
 * worker in system mode) and answers its public key; the private key lives only in that process's memory, for two
 * minutes, and goes at its first use. Sealed to it: a login's password, typed by the browser command
 * `agentes:type_vault [ref, rule, boxJson]` only into a password field of a frame the rule allows (refusals answer a
 * `code`, `VAULT_TYPE_REFUSALS`), and keys for one command (`exec`'s `vault`, never `task.start`). A `request_secret`
 * code is typed one character per field (`agentes:type_secret [ref, NAME, site, ...moreRefs]`). Site passwords from
 * `request_secret` stay in memory only, every value opened is redacted from what leaves the computer, and a page
 * that tries to send a typed password in an address is stopped. The server sends none of these to an older runner.
 */
export const VAULT_PROTOCOL = 45;
/**
 * From this protocol on (ADR 0149): `brain.turn` carries `speed`, and a Codex turn that failed at that speed before
 * anything happened goes again at standard speed, with a `speed_fallback` event right before its `done`. An older
 * runner never sees it.
 */
export const SPEED_PROTOCOL = 46;
/**
 * From this protocol on: `pull`. A file too big for a `write` is fetched by the computer itself from a one-use URL of
 * ours and lands whole or not at all. An older runner takes files up to `MAX_INLINE_FILE_BYTES` only.
 */
export const FILE_PULL_PROTOCOL = 47;
/**
 * From this protocol on (ADR 0144 §8): `vault.password` makes a password in the agent's process (its worker in system
 * mode) and answers it sealed to the one-use public key the request carries, so it reaches the Vault as a box: no
 * command line, log or relay on the way reads it. The server sends it to no older runner.
 */
export const VAULT_PASSWORD_PROTOCOL = 48;
/** What a password is made of. */
export const PASSWORD_CLASSES = ["lower", "upper", "digits", "symbols"] as const;
export type PasswordClass = (typeof PASSWORD_CLASSES)[number];
/** The shape of a password `vault.password` makes: a site's own rules, as the agent read them. */
export interface PasswordRules {
  length: number;
  classes: PasswordClass[];
}
export const PASSWORD_LENGTH = { min: 8, max: 128, default: 20 } as const;
/**
 * From this protocol on: how each account signs in. Accounts carry `authMethod` (from what the runner keeps beside
 * and in the folder, never guessed), `statusUnknown` when the last look at their status said nothing for sure, and
 * Claude's `providerOrgId` / `orgName`; `hello` says which methods a new Claude sign-in for all agents can use here
 * (`claudeLoginMethods`); `begin` may name the `method` of a Claude subscription sign-in; a turn's `error` may say
 * its `cause` and the provider's `httpStatus`. The server sends `method` to no older runner, and reads an older
 * runner's missing `claudeLoginMethods` as `claudeLoginMethodsOf` says.
 */
export const CLAUDE_AUTH_PROTOCOL = 50;
/**
 * From this protocol on: a system-mode runner may list `cli_login` in `claudeLoginMethods`. Its turns on such a sign-in
 * run in root, as the sign-in's own OS user, with no tool of the CLI's that touches files or runs code; each agent's
 * worker serves those tools over its bridge. Root and worker speak of them on their link: `bridge.token`, `turn.cancel`
 * and `turn.detach` from root, `turn.context` (`TurnContext`) and `tool.notice` (`ToolNotice`) from the worker; a
 * background task's CLI is root's too, its worker hearing `task.out` and `task.exit` and asking `task.stop`. On the
 * server's side of the wire only the `agents` frame changes: its `deleted` says which agents are gone for good, what an
 * archived or moved agent, which also leaves the list, isn't. An older runner just never lists the method.
 */
export const CLAUDE_SHARED_PROTOCOL = 51;
/**
 * From this protocol on: the page size of an agent's (or a profile's) browser. `browser.act` takes
 * `agentes:viewport [device, width?, height?]`: `phone` or `tablet` emulate that device on every tab of its Chrome (CDP
 * `Emulation.setDeviceMetricsOverride` with `mobile`, touch, and an Android Chrome user agent of the same version),
 * `desktop` with a size emulates a window of that size, `desktop` alone ends it. It holds across its Chrome's restarts
 * until changed back or the agent closes its browser. Frames carry `emulated` meanwhile, and so do `browser.act` and
 * `browser.batch` replies, so an agent in a later run (or on a profile another set) is told. An older runner refuses the
 * command ("The browser doesn't take agentes:viewport"): the server asks no older runner.
 */
export const BROWSER_VIEWPORT_PROTOCOL = 52;
/**
 * Bring your own devices: `hello.phones` and `phones.changed` (the phones this computer reaches: Android over adb, an
 * iPhone through `devicectl`, its own emulators and simulators), `hello.toolchains`, and the `phone.*` ops. Each phone
 * op names one phone and the holder it runs for; the runner keeps the phone's lock and answers `phone_busy` for
 * another holder. Older runners report no phones, so nothing asks them.
 */
export const PHONES_PROTOCOL = 54;
/**
 * A phone's screen live, a stream (`stream.open` with `kind: "phone"`): the runner sends its pictures as binary frames
 * (a PNG or a JPEG each, at most `PHONE_VIEW.window` the viewer hasn't acknowledged), and a viewer in control sends
 * `tap`, `swipe`, `text` and `key` text frames. Control takes the phone for the person (`phone.holder`); an agent
 * holding it waits until they give it back, and what it was doing on the phone stops. Older runners don't know the
 * stream: the server refuses it as `runner_outdated`.
 */
export const PHONE_SCREEN_PROTOCOL = 55;
/** Pairing an Android phone over Wi-Fi (`phone.pair.*`): the server asks no older runner. */
export const PHONE_PAIRING_PROTOCOL = 55;
/**
 * iPhones over Wi-Fi (`phone.wifi`): a Mac lists the iPhones on its network that already trust it, and uses one only
 * once its owner picks it (`allow`), through CoreDevice's own tunnel. The server asks no older runner.
 */
export const IPHONE_WIFI_PROTOCOL = 56;
/**
 * `pause.set`: a person who may manage the computer pauses or resumes it from the apps. The runner applies it as its
 * own pause (stored, `runner.state` sent) and keeps `by`, the person who did it, until the next local change.
 */
export const REMOTE_PAUSE_PROTOCOL = 57;
/**
 * From this protocol on, in system mode a Gemini sign-in is made for all of its owner's agents there too (`begin`'s
 * `shared` for `antigravity`): root's Antigravity CLI keeps the Google sign-in and each turn gets a copy (`agy_auth`
 * grant). Older runners lend it to one agent.
 */
export const SHARED_GEMINI_PROTOCOL = 58;
/**
 * Codex brain turns on Windows (ADR 0032 "Codex"): the native `codex.exe`, a `plan` or `work` turn only inside MXC.
 * A Windows runner before it refuses every Codex turn, so the server reads it as too old for Codex there.
 */
export const CODEX_WINDOWS_PROTOCOL = 60;
/**
 * `keep_running` (ADR 0176): `keep.start` and `keep.end` take and end an agent's hold, the computer's standard "don't go
 * idle" lock, bound to one of its programs, its browser or a time; `hello.holds` says which live and which ended since,
 * and `keep.ended` says one ended. The server asks no older runner.
 */
export const KEEP_RUNNING_PROTOCOL = 61;
/**
 * OpenCode turns over the Agent Client Protocol (ADR 0132 §ACP): `opencode acp` instead of `opencode run`, so they run
 * on OpenCode 1.x and 2.x alike, on Windows too, and an OpenCode 2 turn takes `brain.steer`. A Windows runner before it
 * refuses every OpenCode turn, so the server reads it as too old for OpenCode there.
 */
export const OPENCODE_ACP_PROTOCOL = 64;
/** Why a hold ended on the computer: its program or browser went away (or its lock did), or its time ran out. */
export type HoldEnd = "exited" | "expired";
/**
 * From this protocol on, `mcp.result` carries `images` (pictures and PDFs a tool returned, base64) and the runner hands
 * them to the CLI as MCP `image` and embedded `resource` content. An older runner shows only the text: the server tells
 * the agent there that the picture can't reach it until the app on that computer is updated.
 */
export const MCP_IMAGES_PROTOCOL = 62;
/**
 * `xcode.fix`: a Mac fixes its own Xcode for an iPhone's setup, started from the apps. `select` points the developer
 * folder at Xcode, accepts its license and installs its first-launch packages behind macOS's own password window;
 * `update` gets the device support files for a newer iOS (no password). The server sends no command: the runner holds
 * the script. Older runners answer `bad_request`, and the apps show the Terminal command instead.
 */
export const XCODE_FIX_PROTOCOL = 62;
/**
 * `access.allow`: the person who paired the computer turns one of its tools on from the apps (ADR 0036 §8). The runner
 * applies it as its own switch (`access.changed` follows) and tells whoever is at the computer, with a way to undo it.
 * Older runners answer `bad_request`: the server asks none of them.
 */
export const ACCESS_ALLOW_PROTOCOL = 62;
/**
 * `brain.route` with `kind: "antigravity"`: one answer from a Gemini plan, `agy` in a home made for it alone with no
 * tool and no MCP server (docs/adr/doug-0004-whatsapp-bridge.md, a WhatsApp number answering with Gemini). `model` is
 * the slug `agy models` lists. Older runners answer `bad_request`: the server asks none of them.
 */
export const GEMINI_ROUTE_PROTOCOL = 63;

/**
 * The iPhone guide's Developer Mode step: `phone.look` on a Mac reads its iPhones again before it answers (one turned
 * on the mode, or came back from its restart), and `xcode.open` opens Xcode there, which shows the Developer Mode
 * switch on a plugged iPhone that hides it. Older runners answer `phone.look` at once and `xcode.open` `bad_request`.
 */
export const IPHONE_DEV_MODE_PROTOCOL = 65;
/**
 * From this protocol on, in system mode a Grok Build sign-in is made for all of its owner's agents there too
 * (`begin`'s `shared` for `grok`): root's `GROK_HOME` keeps the sign-in (`auth.json`, never lent) and each agent's
 * turn gets a copy in its own folder for the account (`grok_auth` grant), a copy its Grok refreshed going back to
 * root (`grok.auth`). An older runner lends the account's folder to one agent, so the server reads it as one login
 * per agent, as before.
 */
export const SHARED_GROK_PROTOCOL = 67;

/**
 * `clis.check`: the coding CLIs looked up again now, the PATH read again first (the apps' "I installed it, check again").
 * `cli.install`: the person who paired the computer installs a coding CLI there from the apps, through its vendor's
 * official installer, run as that person. The server sends a program id from `INSTALLABLE_CLIS`, never a command: the
 * runner holds the installers. Older runners answer `bad_request`: the server asks none of them.
 */
export const CLI_INSTALL_PROTOCOL = 66;
/** From this protocol on, a Claude Code turn's cancel can interrupt it and keep its process (`interruptOnCancel`). */
export const INTERRUPT_PROTOCOL = 68;
/**
 * Gemini plans on macOS and Windows computers (ADR 0143, addendum 2026-11-27): the runner runs every Antigravity CLI
 * process of an account with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE` and the account's folder as its whole home there, so
 * each sign-in lands in its own file instead of the user's one keychain. A runner before it refuses Gemini sign-ins and
 * turns off Linux, so the server reads it as too old for Gemini there.
 */
export const GEMINI_ANY_OS_PROTOCOL = 69;
/** The coding CLIs `cli.install` installs: Claude Code, Codex, OpenCode and the Antigravity CLI (Gemini plans). */
export const INSTALLABLE_CLIS = ["claude", "codex", "opencode", "antigravity"] as const;
export type InstallableCli = (typeof INSTALLABLE_CLIS)[number];
export const isInstallableCli = (v: unknown): v is InstallableCli =>
  (INSTALLABLE_CLIS as readonly unknown[]).includes(v);
/**
 * From this protocol on (docs/adr/doug-0196-every-plan-installs-its-program.md): `cli.install` takes OpenCode and the
 * Antigravity CLI too, and a Linux computer in system mode installs all four, for every agent (`/usr/local/bin`). An
 * older runner is asked for Claude Code and Codex alone, and never in system mode.
 */
export const CLI_INSTALL_ALL_PROTOCOL = 86;
/** Which of them a computer installs when the apps ask: by its runner, its system and its mode. */
export function cliInstallsOn(m: { protocol: number; os: string; system: boolean }): InstallableCli[] {
  const all = m.protocol >= CLI_INSTALL_ALL_PROTOCOL;
  if (m.protocol < CLI_INSTALL_PROTOCOL || (m.system && !all)) return [];
  // On Windows only Anthropic's installer is one we run.
  if (m.os === "windows") return ["claude"];
  return all ? [...INSTALLABLE_CLIS] : ["claude", "codex"];
}
export const CLI_INSTALL_STATES = ["running", "done", "failed", "canceled", "unsupported"] as const;
/** Why an install failed before or after its installer ran, as a code the apps word (`message` has the rest). */
export const CLI_INSTALL_CAUSES = ["git_missing", "still_missing"] as const;
/**
 * Where an install stands: `running`, `done` (the look after it found the CLI), `failed` (`message`: the installer's
 * own last line; `cause`: `git_missing`, Claude Code on Windows without Git for Windows, so nothing was installed, or
 * `still_missing`, the installer ended well and the look after it still doesn't find the CLI), `canceled`,
 * `unsupported` (this runner can't: system mode, a system it has no installer for).
 */
export interface CliInstall {
  tool: InstallableCli;
  state: (typeof CLI_INSTALL_STATES)[number];
  message?: string;
  cause?: (typeof CLI_INSTALL_CAUSES)[number];
}

/**
 * `machine.calibrate` (docs/adr/doug-0076-computer-calibration.md): the person who connected a Mac measures what it
 * handles (processor, GPU, memory, disk, video export, network, the local AI models already there) and gets a level
 * per kind of work, with each task's estimated time. The runner holds the measuring scripts; the server names an area
 * and a length from the lists below, never a command. `apply` sets the runner's own limits (`maxConcurrentTasks`,
 * `brainMaxProcesses`) and answers what they were. Older runners answer `bad_request`: the server asks none of them.
 */
export const CALIBRATE_PROTOCOL = 72;
/**
 * From this protocol on (docs/adr/doug-0093-stable-cli-session.md): pre-turn compaction (`compactFirst`,
 * `compactionTimeoutMs`) on `brain.turn`, real context telemetry (`lastContextTokens`, `contextWindow` on `usage`),
 * provider retry notifications (`provider_retry`) and compaction lifecycle events (`compaction`). Older runners never
 * receive `compactFirst` and continue working as before.
 */
export const SESSION_COMPACTION_PROTOCOL = 73;
export const BRAIN_COMPACTION_STATUSES = ["started", "completed", "failed", "timed_out", "unsupported"] as const;
export type BrainCompactionStatus = (typeof BRAIN_COMPACTION_STATUSES)[number];
export const BRAIN_COMPACTION_TRIGGERS = ["requested", "native"] as const;
export type BrainCompactionTrigger = (typeof BRAIN_COMPACTION_TRIGGERS)[number];
/** The kinds of work a measurement recommends for (the measuring scripts' `dados/areas.json`). */
export const CALIBRATION_AREAS = ["video", "design", "audio", "texto", "codigo", "ia_local", "pesquisa"] as const;
export type CalibrationArea = (typeof CALIBRATION_AREAS)[number];
export const isCalibrationArea = (v: unknown): v is CalibrationArea =>
  (CALIBRATION_AREAS as readonly unknown[]).includes(v);
/** How long it measures: about 30 s, 1 to 3 min, about 5 min (with the warm-up test). */
export const CALIBRATION_MODES = ["rapido", "padrao", "completo"] as const;
export type CalibrationMode = (typeof CALIBRATION_MODES)[number];
export const isCalibrationMode = (v: unknown): v is CalibrationMode =>
  (CALIBRATION_MODES as readonly unknown[]).includes(v);
export const CALIBRATION_STATES = ["running", "done", "failed", "canceled", "unsupported"] as const;
/**
 * Why a measurement failed, as a code the apps word (`message` has the rest): `tools_missing`, no Python or no
 * compiler without Apple's command line tools (the runner never starts the system's install window for them).
 */
export const CALIBRATION_CAUSES = ["tools_missing", "too_long"] as const;
/** The largest recommendation the runner sends back (it drops the published sources' list past it). */
export const CALIBRATION_RESULT_MAX = 768 * 1024;
/**
 * Where a measurement stands: `running`, `done` (`result`: the scripts' recommendation, as they wrote it), `failed`,
 * `canceled`, `unsupported` (not a Mac, or system mode: root measures nobody's work).
 */
export interface CalibrationRun {
  /** The server's id for it, sent with `start` as `calibrationId`: a later `status` answers about this one or another. */
  id: string;
  state: (typeof CALIBRATION_STATES)[number];
  area: CalibrationArea;
  mode: CalibrationMode;
  startedAt: string;
  message?: string;
  cause?: (typeof CALIBRATION_CAUSES)[number];
  result?: Record<string, unknown>;
}
/** The runner's limits a level sets, and what they were before. */
export interface CalibrationLimits {
  maxConcurrentTasks: number;
  brainMaxProcesses: number;
}

/**
 * From this protocol on (ADR 0255): the OS permissions the computer waits on (`hello.permissions`,
 * `permissions.changed`, whole each time), and `exec`'s `permission` when a command failed for want of one. Older
 * servers drop both.
 */
export const OS_PERMISSIONS_PROTOCOL = 77;

/**
 * The OS permissions agents' work on a computer may wait on, one name for both systems where Windows has one too:
 * macOS's App Management, Screen Recording, Accessibility, Full Disk Access, Local Network, Camera, Microphone and
 * Automation; Windows's camera, microphone and screen capture privacy switches.
 */
export const OS_PERMISSIONS = [
  "app_management",
  "screen",
  "accessibility",
  "disk",
  "network",
  "camera",
  "microphone",
  "automation",
] as const;
export type OsPermission = (typeof OS_PERMISSIONS)[number];
export const isOsPermission = (v: unknown): v is OsPermission =>
  typeof v === "string" && (OS_PERMISSIONS as readonly string[]).includes(v);

/** Each permission as macOS's System Settings names it, for the agent's words (the apps word their own). */
export const OS_PERMISSION_LABELS: Record<OsPermission, string> = {
  app_management: "App Management",
  screen: "Screen Recording",
  accessibility: "Accessibility",
  disk: "Full Disk Access",
  network: "Local Network",
  camera: "Camera",
  microphone: "Microphone",
  automation: "Automation",
};

/**
 * What the agent reads after a command that failed for want of `permission` on the computer `name`: it waits, the
 * person was asked there, and it goes on once they allow it. Never a workaround: the permission is the person's call.
 */
export const permissionWaitText = (name: string, permission: OsPermission) =>
  `Waiting for the person to allow ${OS_PERMISSION_LABELS[permission]} on ${name}: the DougBot app there is asking them now. Don't ask them in chat and don't run it again: you'll be told here once it is allowed, then run the same command again. Say in one line what it is waiting on. Don't look for a way around it.`;

/** What the agent that waited is told once the person allowed `permission` on the computer `name`. */
export const permissionAllowedText = (name: string, permission: OsPermission) =>
  `${OS_PERMISSION_LABELS[permission]} is allowed on ${name} now: run the command that waited on it again and go on.`;

/** At most this many waits are kept and told; a trigger is cut to `PERMISSION_TRIGGER_CHARS`. */
export const PERMISSION_NEEDS_MAX = OS_PERMISSIONS.length;
export const PERMISSION_TRIGGER_CHARS = 200;

/** A permission the computer waits on: one per permission, the first thing that asked for it. */
export interface PermissionNeed {
  permission: OsPermission;
  /** What asked, as the person reads it: the command (redacted) or the step. */
  trigger: string;
  /** The agent whose work asked, when one did. */
  agentId?: string;
  /** When it was first seen (ISO). */
  since: string;
}

/** `hello.permissions` and `permissions.changed`: known permissions only, one each. */
export function parsePermissionNeeds(v: unknown): PermissionNeed[] {
  if (!Array.isArray(v)) return [];
  const out: PermissionNeed[] = [];
  for (const n of v.slice(0, PERMISSION_NEEDS_MAX)) {
    if (!isObject(n) || !isOsPermission(n.permission) || out.some((o) => o.permission === n.permission)) continue;
    const since = isString(n.since) && !Number.isNaN(Date.parse(n.since)) ? n.since : null;
    if (!since) continue;
    out.push({
      permission: n.permission,
      trigger: isString(n.trigger) ? n.trigger.slice(0, PERMISSION_TRIGGER_CHARS) : "",
      ...(isString(n.agentId) && n.agentId.length <= 64 ? { agentId: n.agentId } : {}),
      since,
    });
  }
  return out;
}

/**
 * From this protocol on (ADR 0258): agents use the apps on the person's own computer through the pinned
 * `agent-desktop` CLI, which reads an app's accessibility tree and acts on its elements by ref without the person's
 * pointer or keyboard. `apps.run` runs one command of `APPS_COMMANDS`; the runner adds its own flags and refuses the
 * rest. `hello.apps` says whether it can run here: a computer where agents work as the person's own user (never
 * system mode). The server never sends `apps.run` to an older runner.
 */
export const PERSON_APPS_PROTOCOL = 77;
/** The `agent-desktop` release the runner and the desktop app ship (ADR 0258). */
export const AGENT_DESKTOP_VERSION = "1.3.1";
/** Targets of `agent-desktop`'s release archives (`agent-desktop-v<version>-<target>.tar.gz`). */
export type AgentDesktopTarget =
  | "aarch64-apple-darwin"
  | "x86_64-apple-darwin"
  | "aarch64-pc-windows-msvc"
  | "x86_64-pc-windows-msvc"
  | "aarch64-unknown-linux-gnu"
  | "x86_64-unknown-linux-gnu";
/** SHA-256 (hex) of each release archive of `AGENT_DESKTOP_VERSION` (its `checksums.txt`), checked before unpacking. */
export const AGENT_DESKTOP_SHA256: Record<AgentDesktopTarget, string> = {
  "aarch64-apple-darwin": "9b7b7cfc74892eab46c2c85d6cb7dc4863bf8dab0a222cfcfb8ae4604c69c86c",
  "x86_64-apple-darwin": "469da10cfb68928c58caff88b92b30526e0ca895ac06bc86b7f533b1d9b309b3",
  "aarch64-pc-windows-msvc": "805f1f61890f9983fceaf38cda94a37a049c379435d65607db5cedd22c8ef97b",
  "x86_64-pc-windows-msvc": "6ee4b1e078f4e78792e79f16e32e4a78b9919464aa3c55629b7e27ed53a08c13",
  "aarch64-unknown-linux-gnu": "438990a703fbeb19775596c341c3701435e80adbfa1b2f64b82ff17567d5573b",
  "x86_64-unknown-linux-gnu": "ca77b6b75034eeb12e537dd8c0a4f2a3424119253f38b7e6bd79ba0d2fef1264",
};
/** Where the pinned release archive for `target` is downloaded from. */
export const agentDesktopUrl = (target: AgentDesktopTarget) =>
  `https://github.com/vercel-labs/agent-desktop/releases/download/v${AGENT_DESKTOP_VERSION}/agent-desktop-v${AGENT_DESKTOP_VERSION}-${target}.tar.gz`;
/**
 * The `agent-desktop` commands an `apps.run` may name: reads, and actions on a ref that go through the
 * accessibility API. Pointer and held-key commands, the clipboard, sessions, sandboxes and the MCP server are not
 * here: they take the person's input or reach past one app.
 */
export const APPS_COMMANDS = [
  "list-apps",
  "list-windows",
  "snapshot",
  "find",
  "get",
  "is",
  "click",
  "double-click",
  "right-click",
  "type",
  "set-value",
  "clear",
  "focus",
  "select",
  "toggle",
  "check",
  "uncheck",
  "expand",
  "collapse",
  "scroll",
  "scroll-to",
  "press",
  "launch",
  "close-app",
] as const;
export type AppsCommand = (typeof APPS_COMMANDS)[number];
export const isAppsCommand = (v: unknown): v is AppsCommand =>
  typeof v === "string" && (APPS_COMMANDS as readonly string[]).includes(v);
/** The largest parts of an `apps.run`. */
export const APPS_LIMITS = {
  /** Arguments in one command. */
  args: 16,
  /** Characters of one argument. */
  arg: 500,
  /** Characters typed or set in one action (`agent-desktop` takes 10,000 bytes for `type`). */
  text: 4000,
} as const;
/** `apps.run`'s answer: `agent-desktop`'s own result, or its failure as it said it (`retry`: whether repeating is safe). */
export type AppsRunReply =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: string; message: string; retry?: "safe" | "unsafe" | "unknown" } };

/**
 * From this protocol on (ADR doug-0137): coding agents (`junin` and `isCoderRole`) can orchestrate engineering work
 * through a headless T3 Code server (`t3 serve`) managed per-agent by the runner, over T3 Code's MCP server. Logged-in
 * DougBot machine accounts are mirrored into T3 Code `providerInstances` so the person's existing subscriptions and
 * keys work seamlessly without desktop app changes or re-authentication.
 */
export const T3_CODE_PROTOCOL = 78;
/**
 * From this protocol on: `brain.prewarm` starts an agent's Claude Code process for a session while a person types in
 * its conversation, as the session's last turn launched it, so the next turn finds it warm (no cold start). Never
 * sent to an older runner.
 */
export const BRAIN_PREWARM_PROTOCOL = 79;
/**
 * From this protocol on (additive): the desktop app lists the agents using this computer's screen or a browser here
 * (`computerUse.list`, `ComputerUseAgent`) and stops one of them (`computerUse.stop`, by `agentId`). The runner lets go
 * of that agent's screen and refuses its next screen, browser and person's-apps commands for `COMPUTER_USE_STOP_MS`
 * with `not_allowed` and `COMPUTER_USE_STOPPED`: its process, its turn and every other agent go on. An app that meets
 * an older runner (a lower `hello.protocol`) offers no per-agent stop.
 */
export const COMPUTER_USE_STOP_PROTOCOL = 80;

/**
 * From this protocol on (ADR 0143, addendum 2026-12-07): the computer's own sign-ins of Codex and the Antigravity CLI.
 * `hello.executors.codex.loggedIn` says what `codex login status` said, `hello.executors.antigravity.loggedIn` whether
 * `agy models` listed models at the computer's own sign-in (macOS and Linux only), and a `brain.turn` with
 * `kind: "antigravity"` and no `account` thinks with a copy of that sign-in in a home of the runner's, outside an
 * agent's worker. An older runner refuses such a turn.
 */
export const OWN_SIGN_INS_PROTOCOL = 81;
/**
 * From this protocol on (docs/adr/doug-0152-cli-mcps.md): the coding CLIs' own MCP servers on the computer, for the
 * apps' MCPs section. `cli_mcp.list` says which servers Claude Code, Codex and OpenCode load there and where each comes
 * from (never a value of `env`, `headers` or a URL's query), `cli_mcp.add` and `cli_mcp.remove` write the computer's
 * own config files, and a `brain.turn` of a `work` profile may carry `cliMcp`: the servers turned off for the
 * workspace's turns there. An older runner gets none of them.
 */
export const CLI_MCP_PROTOCOL = 84;
/**
 * From this protocol on (docs/adr/doug-0170-devin-brain.md): the Devin brain. `brain.turn` takes `kind: "devin"`
 * (Cognition's Devin CLI over ACP, `devin acp`, one process per turn), `account` takes `kind: "devin"` (a sign-in to
 * a Devin plan by a pasted code, `devin auth login --force-manual-token-flow`, in the account's own data folder),
 * `hello.executors.devin` reports the CLI with the models it lists, and `access.tools.devin` turns it on or off. The
 * server never sends any of these to an older runner.
 */
export const DEVIN_PROTOCOL = 85;
/**
 * From this protocol on (docs/adr/doug-0174-kiro-brain.md): the Kiro brain. `brain.turn` takes `kind: "kiro"` (the Kiro
 * CLI over ACP, `kiro-cli acp`, one process per turn), `account` takes `kind: "kiro"` (a sign-in to a Kiro plan,
 * `kiro-cli login --use-device-flow`, in a home folder of the account's own), `hello.executors.kiro` reports the CLI
 * with the models its accounts list, and `access.tools.kiro` turns it on or off. The server never sends any of these to
 * an older runner.
 */
export const KIRO_PROTOCOL = 87;
/** The CLIs whose MCP servers the apps list and manage. */
export const CLI_MCP_ENGINES = ["claude", "codex", "opencode"] as const;
export type CliMcpEngine = (typeof CLI_MCP_ENGINES)[number];
/**
 * Where a server comes from: `claude_ai` (the Claude account's connectors, no file), `plugin` (a Claude Code plugin),
 * `user` (the computer's own config file) or `project` (a project's file, read only).
 */
export const CLI_MCP_SOURCES = ["claude_ai", "plugin", "user", "project"] as const;
export type CliMcpSource = (typeof CLI_MCP_SOURCES)[number];
export const CLI_MCP_STATUSES = ["connected", "needs_auth", "failed", "unchecked", "disabled"] as const;
export type CliMcpStatus = (typeof CLI_MCP_STATUSES)[number];
export const CLI_MCP_TRANSPORTS = ["stdio", "http", "sse"] as const;
export type CliMcpTransport = (typeof CLI_MCP_TRANSPORTS)[number];
/** Bounds on what a runner may say about the CLIs' servers. */
export const CLI_MCP_LIMITS = { servers: 100, error: 400, name: 120, target: 300, id: 200 } as const;
/** The only page a server's `manageUrl` may open: the Claude account's connectors. */
export const CLI_MCP_MANAGE_PREFIX = "https://claude.ai/";
/** What may differ when the same `user` server lives in more than one CLI's config on the computer. */
export const CLI_MCP_DIFF_FIELDS = [
  "transport",
  "command",
  "args",
  "url",
  "url_query",
  "env_keys",
  "env_values",
  "header_keys",
  "header_values",
  "disabled_in_file",
] as const;
export type CliMcpDiffField = (typeof CLI_MCP_DIFF_FIELDS)[number];
/** Ephemeral equivalence labels for differing secret values (`A` matches `A`, never a secret or hash). */
export const CLI_MCP_DIFF_GROUPS = ["A", "B", "C"] as const;
export type CliMcpDiffGroup = (typeof CLI_MCP_DIFF_GROUPS)[number];

const DIFF_ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const DIFF_HEADER_KEY = /^[A-Za-z0-9-]{1,64}$/;
const DIFF_GROUP_KEY = /^(?:env:[A-Za-z_][A-Za-z0-9_]{0,63}|header:[A-Za-z0-9-]{1,64}|url_query|args)$/;

/** One MCP server a CLI loads on this computer, as the apps may show it: no secret leaves the computer. */
export interface CliMcpServer {
  /** Stable within its engine: `claude.ai Linear`, `plugin:github:github`, or the config's name. */
  id: string;
  name: string;
  source: CliMcpSource;
  transport: CliMcpTransport;
  /** The command (no token-like argument) or the URL (no userinfo, query or fragment). */
  target: string;
  status: CliMcpStatus;
  /** A failure's words, with no token in them. */
  error?: string;
  /** `plugin`: the plugin's name. */
  plugin?: string;
  /** The command a person runs on the computer to sign the server in. */
  authCommand?: string;
  /** `claude_ai`: where the account's connectors are managed (only `https://claude.ai/…`). */
  manageUrl?: string;
  /** In the computer's own config file, so `cli_mcp.remove` can take it out. */
  removable?: boolean;
}

/** One engine's servers: `installed` false when its CLI isn't on this computer. */
export interface CliMcpEngineSnapshot {
  engine: CliMcpEngine;
  installed: boolean;
  /** The config file it reads, as the person knows it (`~/.claude.json`). */
  configPath?: string;
  servers: CliMcpServer[];
  /** ISO: when the statuses were last checked by running the CLI; absent: never. */
  checkedAt?: string;
}

/** One engine's summary of a diverging `user` server (secret values represented only by ephemeral `valueGroup`). */
export interface CliMcpEngineConfigSummary {
  transport: CliMcpTransport;
  target: string;
  envKeys: string[];
  headerKeys: string[];
  disabledInFile?: boolean;
  valueGroup?: Record<string, CliMcpDiffGroup>;
}

/** One `user` MCP server configured differently across two or more installed CLIs on this computer. */
export interface CliMcpDivergence {
  name: string;
  engines: CliMcpEngine[];
  fields: CliMcpDiffField[];
  byEngine: Partial<Record<CliMcpEngine, CliMcpEngineConfigSummary>>;
  diffEnvKeys?: string[];
  diffHeaderKeys?: string[];
}

/** What `cli_mcp.list` answers. `supported` false: this computer can't list them (`unsupportedReason`). */
export interface CliMcpSnapshot {
  supported: boolean;
  unsupportedReason?: "system_mode";
  /** `darwin`, `linux`, `win32`…: the apps say "Deste Mac" or "Deste PC". */
  platform?: string;
  engines: CliMcpEngineSnapshot[];
  /** `user` servers configured differently across installed CLIs (absent when everything matches). */
  divergences?: CliMcpDivergence[];
  /** ISO: when this snapshot was made. */
  at: string;
}

/** A server to add to one or more CLIs' own config files. */
export interface CliMcpAddInput {
  name: string;
  engines: CliMcpEngine[];
  transport: CliMcpTransport;
  /** `stdio`: the program and its arguments. */
  command?: string;
  args?: string[];
  /** `http`/`sse`: the address. */
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
}

/** A server to take out of the CLIs' own config files (a `user` one only). */
export interface CliMcpRemoveInput {
  name: string;
  engines: CliMcpEngine[];
}

/** Match one `user` server across CLIs by copying `fromEngine`'s local config into `toEngines` on the computer. */
export interface CliMcpSyncInput {
  name: string;
  fromEngine: CliMcpEngine;
  toEngines: CliMcpEngine[];
}

/** What each engine said to a write: `ok`, or why not (`error` with no secret). */
export interface CliMcpWriteResult {
  results: { engine: CliMcpEngine; ok: boolean; error?: string }[];
  snapshot?: CliMcpSnapshot;
}

/**
 * The workspace's turns on this computer (`brain.turn` of a `work` profile): `enabled` loads the computer's own CLI
 * servers on them, less `disabled` (ids as `cli_mcp.list` gave them).
 */
export interface CliMcpTurnPolicy {
  enabled: boolean;
  disabled?: string[];
}

const pickOf = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined;
const cutText = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

const keyList = (v: unknown, pattern: RegExp) =>
  Array.isArray(v)
    ? [...new Set(v.filter((k): k is string => typeof k === "string" && pattern.test(k)))].slice(0, 50)
    : [];

function parseCliMcpDivergences(raw: unknown): CliMcpDivergence[] {
  if (!Array.isArray(raw)) return [];
  const out: CliMcpDivergence[] = [];
  const seenNames = new Set<string>();
  for (const item of raw) {
    if (out.length >= CLI_MCP_LIMITS.servers) break;
    if (!isObject(item)) continue;
    const name = cutText(item.name, CLI_MCP_LIMITS.name);
    if (!name || seenNames.has(name)) continue;
    const rawEngines = Array.isArray(item.engines) ? item.engines : [];
    const engines: CliMcpEngine[] = [];
    for (const e of rawEngines) {
      const picked = pickOf(CLI_MCP_ENGINES, e);
      if (picked && !engines.includes(picked)) engines.push(picked);
    }
    const rawFields = Array.isArray(item.fields) ? item.fields : [];
    const fields: CliMcpDiffField[] = [];
    for (const f of rawFields) {
      const picked = pickOf(CLI_MCP_DIFF_FIELDS, f);
      if (picked && !fields.includes(picked)) fields.push(picked);
    }
    if (engines.length < 2 || fields.length === 0 || !isObject(item.byEngine)) continue;
    const byEngine: Partial<Record<CliMcpEngine, CliMcpEngineConfigSummary>> = {};
    const validEngines: CliMcpEngine[] = [];
    for (const engine of engines) {
      const summary = item.byEngine[engine];
      if (!isObject(summary)) continue;
      const transport = pickOf(CLI_MCP_TRANSPORTS, summary.transport);
      if (!transport) continue;
      let valueGroup: Record<string, CliMcpDiffGroup> | undefined;
      if (isObject(summary.valueGroup)) {
        const parsedGroup: Record<string, CliMcpDiffGroup> = {};
        for (const [k, val] of Object.entries(summary.valueGroup)) {
          if (Object.keys(parsedGroup).length >= 50) break;
          if (!DIFF_GROUP_KEY.test(k)) continue;
          const group = pickOf(CLI_MCP_DIFF_GROUPS, val);
          if (group) parsedGroup[k] = group;
        }
        if (Object.keys(parsedGroup).length > 0) valueGroup = parsedGroup;
      }
      byEngine[engine] = {
        transport,
        target: cutText(summary.target, CLI_MCP_LIMITS.target),
        envKeys: keyList(summary.envKeys, DIFF_ENV_KEY),
        headerKeys: keyList(summary.headerKeys, DIFF_HEADER_KEY),
        ...(summary.disabledInFile === true ? { disabledInFile: true } : {}),
        ...(valueGroup ? { valueGroup } : {}),
      };
      validEngines.push(engine);
    }
    if (validEngines.length < 2) continue;
    seenNames.add(name);
    const diffEnvKeys = keyList(item.diffEnvKeys, DIFF_ENV_KEY);
    const diffHeaderKeys = keyList(item.diffHeaderKeys, DIFF_HEADER_KEY);
    out.push({
      name,
      engines: validEngines,
      fields,
      byEngine,
      ...(diffEnvKeys.length ? { diffEnvKeys } : {}),
      ...(diffHeaderKeys.length ? { diffHeaderKeys } : {}),
    });
  }
  return out;
}

/** A runner's `cli_mcp.list` answer, checked: enums known, sizes bounded, `manageUrl` only claude.ai's. */
export function parseCliMcpSnapshot(raw: unknown): CliMcpSnapshot | null {
  if (!isObject(raw) || typeof raw.supported !== "boolean") return null;
  const engines: CliMcpEngineSnapshot[] = [];
  const seen = new Set<string>();
  for (const e of Array.isArray(raw.engines) ? raw.engines : []) {
    if (!isObject(e)) continue;
    const engine = pickOf(CLI_MCP_ENGINES, e.engine);
    if (!engine || seen.has(engine)) continue;
    seen.add(engine);
    const servers: CliMcpServer[] = [];
    for (const s of Array.isArray(e.servers) ? e.servers : []) {
      if (servers.length >= CLI_MCP_LIMITS.servers) break;
      if (!isObject(s)) continue;
      const source = pickOf(CLI_MCP_SOURCES, s.source);
      const status = pickOf(CLI_MCP_STATUSES, s.status) ?? "unchecked";
      const transport = pickOf(CLI_MCP_TRANSPORTS, s.transport) ?? "stdio";
      const id = cutText(s.id, CLI_MCP_LIMITS.id);
      const name = cutText(s.name, CLI_MCP_LIMITS.name);
      if (!source || !id || !name) continue;
      const error = cutText(s.error, CLI_MCP_LIMITS.error);
      const plugin = cutText(s.plugin, CLI_MCP_LIMITS.name);
      const authCommand = cutText(s.authCommand, CLI_MCP_LIMITS.target);
      const manageUrl = typeof s.manageUrl === "string" ? s.manageUrl : "";
      servers.push({
        id,
        name,
        source,
        transport,
        target: cutText(s.target, CLI_MCP_LIMITS.target),
        status,
        ...(error ? { error } : {}),
        ...(plugin ? { plugin } : {}),
        ...(authCommand ? { authCommand } : {}),
        ...(manageUrl.startsWith(CLI_MCP_MANAGE_PREFIX) && manageUrl.length <= CLI_MCP_LIMITS.target
          ? { manageUrl }
          : {}),
        ...(s.removable === true ? { removable: true } : {}),
      });
    }
    const configPath = cutText(e.configPath, CLI_MCP_LIMITS.target);
    engines.push({
      engine,
      installed: e.installed === true,
      ...(configPath ? { configPath } : {}),
      servers,
      ...(typeof e.checkedAt === "string" && !Number.isNaN(Date.parse(e.checkedAt)) ? { checkedAt: e.checkedAt } : {}),
    });
  }
  const platform = cutText(raw.platform, 20);
  const divergences = parseCliMcpDivergences(raw.divergences);
  return {
    supported: raw.supported,
    ...(raw.unsupportedReason === "system_mode" ? { unsupportedReason: "system_mode" as const } : {}),
    ...(platform ? { platform } : {}),
    engines,
    ...(divergences.length ? { divergences } : {}),
    at: typeof raw.at === "string" && !Number.isNaN(Date.parse(raw.at)) ? raw.at : new Date().toISOString(),
  };
}

/**
 * From this protocol on (additive; docs/adr/doug-0153-skills-from-the-computer.md): the person who connected a computer
 * brings the skills its own Claude Code and Codex already have. `skills.find` lists the skill folders under
 * `COMPUTER_SKILL_ROOTS` in the runner's home (each one's `SKILL.md` head, up to `COMPUTER_SKILL_HEAD_BYTES`), and
 * `skills.read` returns one of them whole, up to `COMPUTER_SKILL_BYTES`. A system-mode runner answers neither: its home
 * is root's, nobody's skills. Older runners answer `bad_request`: the server asks none of them.
 */
export const COMPUTER_SKILLS_PROTOCOL = 82;
/** The folders of the runner's home a skill is looked for in, one skill per folder inside: what each CLI reads. */
export const COMPUTER_SKILL_ROOTS = [
  { root: ".claude/skills", cli: "claude" },
  { root: ".codex/skills", cli: "codex" },
  { root: ".agents/skills", cli: "agents" },
] as const;
export type ComputerSkillCli = (typeof COMPUTER_SKILL_ROOTS)[number]["cli"];
/** How much of a `SKILL.md` `skills.find` sends: its frontmatter, where the name and description are. */
export const COMPUTER_SKILL_HEAD_BYTES = 8 * 1024;
/** At most this many skill folders listed: the frame stays small. */
export const COMPUTER_SKILLS_MAX = 200;
/** A skill folder `skills.read` sends, all files together, inside one frame (`MAX_FRAME_BYTES`, base64). */
export const COMPUTER_SKILL_BYTES = 5 * 1024 * 1024;
/** A skill folder of the computer: `folder` from the runner's home (`<root>/<name>`). */
export interface ComputerSkillFolder {
  folder: string;
  cli: ComputerSkillCli;
  /** The start of its `SKILL.md`, or null when it has none it can read. */
  head: string | null;
  /** Its files and their bytes together, as far as it looked. */
  files: number;
  bytes: number;
}
/** The test for a `skills.read` folder: one folder straight under one of `COMPUTER_SKILL_ROOTS`, nothing else. */
export function isComputerSkillFolder(folder: unknown): folder is string {
  if (typeof folder !== "string") return false;
  const at = COMPUTER_SKILL_ROOTS.find((r) => folder.startsWith(`${r.root}/`));
  if (!at) return false;
  const name = folder.slice(at.root.length + 1);
  return /^[^/\\\0]{1,128}$/.test(name) && name !== "." && name !== ".." && !name.startsWith(".");
}
/**
 * From this protocol on (docs/adr/doug-0159-images-from-a-plan.md): `brain.route` with `image` makes one picture on a
 * ChatGPT plan (`kind: "codex"`, Codex's own image tool) or a Gemini plan (`kind: "antigravity"`, the Antigravity CLI's
 * `generate_image`), with every other tool off, in a temporary folder, and answers it inline (`image`), at most
 * `PLAN_IMAGE_MAX_BYTES`. An older runner would read it as a plain route: the server never sends it one.
 */
export const PLAN_IMAGE_PROTOCOL = 83;
/** The largest picture a plan's `brain.route` answers inline. */
export const PLAN_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** How long a plan may take to draw one picture. */
export const PLAN_IMAGE_TIMEOUT_MS = 240_000;
/** How long a stopped agent's screen and browser commands are refused (a person can always ask it again later). */
export const COMPUTER_USE_STOP_MS = 10 * 60_000;
/** How recently an agent must have used the screen or a browser to be listed as using it. */
export const COMPUTER_USE_RECENT_MS = 60_000;
/** The words a stopped agent reads, so it neither retries nor reads the refusal as a fault. */
export const COMPUTER_USE_STOPPED =
  "The person at this computer stopped you from using its screen and browser. Don't try again unless they ask you to; tell them what you were doing instead.";

/** An agent using this computer's screen (`computer`) or a browser here, as the tray lists it. */
export interface ComputerUseAgent {
  agentId: string;
  /** Its name as this computer knows it (absent: unknown here). */
  agentName?: string;
  /** What it used lately, most recent first. */
  using: ("computer" | "browser")[];
  /** When it last did (ISO). */
  usingAt: string;
}
/** Bounds on T3 Code status sync and MCP tool invocations across the runner wire. */
export const T3_CODE_LIMITS = {
  accounts: 64,
  maxArgsChars: 256 * 1024,
  maxTextChars: 120 * 1024,
  label: 120,
  id: 120,
} as const;
/**
 * Allowlisted T3 Code MCP tools exposed to DougBot coding agents (destructive/host-wide admin tools such as
 * `t3_project_delete`, `t3_environment_preferences_update`, `t3_theme_set`, `request_secret`, `pull_request_merge` are
 * omitted intentionally).
 */
export const T3_CODE_ALLOWED_TOOLS = [
  "orchestrator_capabilities",
  "t3_environment_read",
  "t3_project_list",
  "t3_project_read",
  "t3_project_create",
  "t3_project_clone",
  "t3_thread_launch",
  "t3_thread_list",
  "t3_thread_read",
  "t3_thread_send",
  "t3_thread_wait",
  "t3_thread_interrupt",
  "t3_thread_search",
  "t3_thread_configure",
  "t3_thread_transfer",
  "t3_thread_organize",
  "t3_pending_request",
  "t3_worktree_list",
  "pull_request_read",
  "pull_request_list",
  "pull_request_create",
  "ci_logs",
  "ci_rerun",
] as const;
export type T3CodeToolName = (typeof T3_CODE_ALLOWED_TOOLS)[number];
export const isT3CodeToolName = (v: unknown): v is T3CodeToolName =>
  typeof v === "string" && (T3_CODE_ALLOWED_TOOLS as readonly string[]).includes(v);

/** Metadata for one authorized DougBot AI account requested for mirroring into T3 Code. */
export interface T3CodeAccountRef {
  kind: AccountKind;
  id: string;
  label?: string;
  provider?: string;
  mode?: string;
}

/** Result of attempting to mirror one DougBot AI account into a T3 Code `providerInstance`. */
export interface T3CodeSyncedProvider {
  instanceId: string;
  accountId: string;
  kind: AccountKind;
  driver: string;
  displayName: string;
  mode: "synced" | "skipped";
  reason?: string;
}

/** `t3.status` answer: runner install/runtime state, synced provider instances, and optional capabilities. */
export interface T3CodeStatusReply {
  installed: boolean;
  running: boolean;
  version?: string;
  binaryPath?: string;
  baseDir?: string;
  endpoint?: string;
  syncedProviders: T3CodeSyncedProvider[];
  capabilities?: unknown;
  error?: string;
}

/** `t3.call` answer: parsed MCP tool payload or concise redacted text from T3 Code. */
export interface T3CodeCallReply {
  ok: boolean;
  tool: T3CodeToolName;
  data?: unknown;
  text?: string;
  isError?: boolean;
  truncated?: boolean;
  error?: string;
  syncedProviders: T3CodeSyncedProvider[];
}

/** `t3.stop` answer: whether a running per-agent T3 Code instance was stopped. */
export interface T3CodeStopReply {
  stopped: boolean;
}

export type PhonePlatform = "android" | "ios";
export type PhoneKind = "device" | "emulator" | "simulator";
/** A phone the host sees; one it doesn't see isn't reported (the server marks it offline). */
export type PhoneState = "ready" | "needs_you" | "preparing" | "unsupported";
/** Why a phone isn't ready, as a code the apps word. */
export type PhoneReason =
  /** The screen is locked (iPhone), or the phone asks to be unlocked to trust the computer. */
  | "locked"
  /** Android: USB debugging isn't allowed for this computer yet (tap Allow on the phone). */
  | "unauthorized"
  /** iPhone: the phone doesn't trust this Mac yet (tap Trust on the phone). */
  | "untrusted"
  /** iPhone: Developer Mode is off (Settings › Privacy & Security › Developer Mode). */
  | "developer_mode_off"
  /** iPhone: Settings › Developer › Enable UI Automation is off. */
  | "ui_automation_off"
  /** iPhone: no Xcode on the Mac, or its iPhone SDK is older than the phone's iOS (`xcode_too_old`). */
  | "xcode_missing"
  | "xcode_too_old"
  /** iPhone: its iOS is older than the Mac's iPhone SDK and the test helper is stuck: the iPhone needs an update. */
  | "ios_behind_xcode"
  /** iPhone: the Mac is preparing the phone (device support download, needs internet). */
  | "device_support"
  /** iPhone: the test helper isn't built yet, or its free signature ran out (`helper_expired`). */
  | "helper_missing"
  | "helper_expired"
  /** iPhone: Xcode on the Mac is signed in to no Apple Account (Xcode › Settings › Apple Accounts), so nothing signs the helper. */
  | "apple_account_missing"
  /** iPhone: Xcode lists an Apple Account but no team yet (it shows one after its first build for an iPhone). */
  | "apple_team_missing"
  /** iPhone: the phone refused UI actions (unlocked, so its daily passcode grant or UI Automation). */
  | "ui_not_authorized"
  /** iPhone: a free Apple Account's limit (3 apps of its own per phone, 10 app ids a week) stops the helper. */
  | "team_limit"
  /** iPhone: the phone doesn't trust the helper's developer yet (Settings › General › VPN & Device Management). */
  | "helper_untrusted"
  /** An emulator or simulator still starting. */
  | "booting"
  /** Windows sees no driver for this phone (install its maker's USB driver). */
  | "no_driver"
  /** Too old an OS for the tools (`unsupported`): Android before 5, iOS before 17. */
  | "os_too_old"
  /** adb reports the phone `offline` (replug it, or it is restarting). */
  | "adb_offline"
  /** iPhone over Wi-Fi: not on the Mac's network now. */
  | "wifi_away"
  /** iPhone over Wi-Fi: on the network, but its tunnel didn't come up (locked or asleep). */
  | "wifi_asleep"
  /** iPhone over Wi-Fi: its tunnel dropped, or its address couldn't be read for certain. */
  | "tunnel_down"
  /** iPhone over Wi-Fi: it doesn't trust this Mac (it never did over a cable, or the pairing was removed). */
  | "wifi_untrusted";

/** `IPHONE_WIFI_PROTOCOL`: an iPhone on the Mac's network that trusts it, not used until its owner picks it. */
export interface WifiIphone {
  /** Its UDID, as `RunnerPhone.serial` once picked. */
  serial: string;
  model: string;
  name?: string;
  osVersion: string;
}

/** Who holds a phone: the run and agent, and the person it works for. */
export interface PhoneHolder {
  runId: string | null;
  agentId: string | null;
  userId: string | null;
  /** What it is doing, in the agent's words ("Recording a test video"). */
  label?: string;
  /** ISO; when it first took the phone. */
  since: string;
}

/** One phone in `hello.phones` / `phones.changed`. */
export interface RunnerPhone {
  platform: PhonePlatform;
  /** adb's serial, or the UDID. */
  serial: string;
  kind: PhoneKind;
  /** The maker's model name ("Pixel 8", "iPhone 16"). */
  model: string;
  /** The name the phone itself carries, when it has one ("Sam's iPhone"). */
  name?: string;
  osVersion: string;
  state: PhoneState;
  reason?: PhoneReason;
  transport?: "usb" | "wifi" | "local";
  screen?: { width: number; height: number };
  abi?: string;
  power?: "ac" | "battery";
  battery?: number;
  /** Who holds it now; null or absent: free. */
  holder?: PhoneHolder | null;
}

/** `PHONES_PROTOCOL`: where pairing an Android phone over Wi-Fi (Wireless debugging) stands on its computer. */
export type PhonePairState = "waiting" | "pairing" | "connecting" | "connected" | "failed";
/** Why a Wi-Fi pairing failed, as a code the apps word. */
export type PhonePairFailure =
  /** adb's mDNS is off on the computer, so it can't find phones on the network. */
  | "mdns_off"
  /** The phone couldn't be reached (another network, or one that keeps devices apart). */
  | "same_wifi"
  /** The phone didn't take the pairing (a wrong code, or its pairing screen closed). */
  | "refused"
  /** Nothing scanned the code, or nothing answered, in 2 minutes. */
  | "timed_out"
  /** Under Android 14, or a security patch before 2026-05-01 (CVE-2026-0073): disconnected again. */
  | "outdated"
  | "adb_missing"
  | "canceled"
  | "failed";

export interface PhonePairing {
  id: string;
  way: "qr" | "code";
  state: PhonePairState;
  reason?: PhonePairFailure;
  /** Only in `phone.pair.start`'s answer: the QR text, `WIFI:T:ADB;S:<service>;P:<password>;;`. */
  qr?: string;
  /** Connected: the phone's own serial, as `phones.changed` reports it. */
  serial?: string;
  /** ISO: when it stops waiting for the phone. */
  expiresAt: string;
}

/** `192.168.1.20:37099` (or `[fe80::1]:37099`) as the phone shows it under Pair device with pairing code. */
export function pairAddress(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const text = input.trim();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{1,5})$/.exec(text);
  const v6 = /^\[([0-9a-fA-F:%.\w]{2,60})\]:(\d{1,5})$/.exec(text);
  const port = Number((v4 ? v4[5] : v6?.[2]) ?? 0);
  if (port < 1 || port > 65535) return null;
  if (v4?.slice(1, 5).every((o) => Number(o) <= 255)) return text;
  return v6?.[1]?.includes(":") ? text : null;
}

export const XCODE_BLOCKED = ["command_line_tools", "license"] as const;
export type XcodeBlocked = (typeof XCODE_BLOCKED)[number];

/** `select`: Xcode in use, its license and first-launch packages (asks the Mac's password); `update`: `ddis update`. */
export type XcodeFixKind = "select" | "update";
export const XCODE_FIX_STATES = [
  "asking",
  "running",
  "done",
  "canceled",
  "no_answer",
  "failed",
  "unsupported",
] as const;
/**
 * Where a fix stands: `asking` (macOS's password window is open on the Mac), `running` (`step` of 3 commands done),
 * `done`, `canceled` (Cancel in that window, or from the apps), `no_answer` (nobody typed the password in 3 minutes),
 * `failed` (`message`: the command's own last line), `unsupported` (this runner can't: not a Mac, a system-mode runner,
 * no Xcode in /Applications).
 */
export interface XcodeFix {
  kind: XcodeFixKind;
  state: (typeof XCODE_FIX_STATES)[number];
  step: number;
  message?: string;
  /** `failed` after a `select` whose commands all ran: the look after it still finds Xcode blocked, and why. */
  still?: XcodeBlocked;
}

/** What this computer can build and drive with (versions found, best effort; absent: not found). */
export interface RunnerToolchains {
  git?: string;
  java?: string;
  /** The Android SDK's folder was found (`ANDROID_HOME`, the usual places). */
  androidSdk?: string;
  adb?: string;
  scrcpy?: string;
  maestro?: string;
  /** Xcode's version (macOS). */
  xcode?: string;
  /** The Apple Account team that signs the iPhone test helper, as Xcode names it ("Sam Rivera (Personal Team)"). */
  appleTeam?: string;
  /** What Xcode's Apple Accounts give: a team, an account with no team yet, or no account. */
  appleAccount?: "team" | "no_team" | "none";
  /** The iPhone SDK's version (`xcrun --sdk iphoneos --show-sdk-version`, "26.2"): the newest iOS it drives. */
  xcodeSdk?: string;
  /**
   * Xcode is installed but its tools don't answer, for a reason one command fixes: the developer folder is still the
   * Command Line Tools (`xcode-select -s`), or Xcode's license isn't agreed to. Absent with `xcode`.
   */
  xcodeBlocked?: XcodeBlocked;
  node?: string;
  /** Podman's version: with the runner in system mode, the agents' containers (ADR 0169). */
  podman?: string;
}

/** The phone a `phone.*` op is for. */
export interface PhoneTarget {
  platform: PhonePlatform;
  serial: string;
  /** Whom it runs for: the call takes the phone, or renews the lock, as this holder. */
  holder: PhoneHolder;
}

/** The keys a person presses on a phone's screen from the apps. */
export const PHONE_KEYS = [
  "home",
  "back",
  "enter",
  "delete",
  "app_switch",
  "volume_up",
  "volume_down",
  "power",
] as const;
export type PhoneKey = (typeof PHONE_KEYS)[number];

/** A phone's screen live (`stream.open` with `kind: "phone"`). */
export const PHONE_VIEW = {
  /** Pictures on their way that the viewer hasn't acknowledged (`{"type":"ack"}` once it drew one). */
  window: 2,
  /** The shortest time between two pictures: about 8 a second at most. */
  frameMs: 120,
  /** How often an unchanged screen is looked at again. */
  idleMs: 400,
  /** A swipe's length, in milliseconds. */
  swipeMs: [1, 5000] as [number, number],
  /** Characters typed in one `text` frame. */
  text: 2000,
} as const;
export const BROWSER_DEVICES = ["phone", "tablet", "desktop"] as const;
export type BrowserDevice = (typeof BROWSER_DEVICES)[number];
/** A phone's and a tablet's size when none is given, in CSS pixels, and their pixel ratio. */
export const BROWSER_DEVICE_SIZES = {
  phone: { width: 390, height: 844, scale: 3 },
  tablet: { width: 820, height: 1180, scale: 2 },
} as const;
/** An exact page size's bounds, each side, in CSS pixels. */
export const BROWSER_VIEWPORT_SIDE = { min: 200, max: 3840 } as const;
export const isBrowserDevice = (v: unknown): v is BrowserDevice => BROWSER_DEVICES.includes(v as BrowserDevice);
/** A page size to emulate: a device at a size, or null (`desktop` alone: the window's own size, no emulation). */
export type BrowserViewport = { device: BrowserDevice; width: number; height: number } | null;
/** `agentes:viewport [device, width?, height?]`'s arguments, checked; undefined when they aren't. */
export function browserViewportOf(args: readonly string[]): BrowserViewport | undefined {
  const [device, w, h] = args;
  if (!isBrowserDevice(device) || (args.length !== 1 && args.length !== 3)) return undefined;
  if (args.length === 1) {
    if (device === "desktop") return null;
    const { width, height } = BROWSER_DEVICE_SIZES[device];
    return { device, width, height };
  }
  const side = (v: string | undefined) => {
    const n = /^\d{1,5}$/.test(v ?? "") ? Number(v) : Number.NaN;
    return n >= BROWSER_VIEWPORT_SIDE.min && n <= BROWSER_VIEWPORT_SIDE.max ? n : undefined;
  };
  const width = side(w);
  const height = side(h);
  return width && height ? { device, width, height } : undefined;
}
/** A reply's `emulated` (protocol 52), checked; undefined when there is none or it isn't one. */
export function emulatedOf(v: unknown): NonNullable<BrowserViewport> | undefined {
  return isObject(v)
    ? (browserViewportOf([String(v.device), String(v.width), String(v.height)]) ?? undefined)
    : undefined;
}
/**
 * Protocol 45 (ADR 0144 §6): how long a runner keeps a site's password or code from `request_secret`, in its memory
 * only, from the moment it got it (never across its own restart). The server counts a `site` delivery older than this
 * as gone too: it doesn't tell the agent it holds it, nor list it on the agent's page.
 */
export const SITE_SECRET_TTL_MS = 15 * 60_000;
/**
 * From this protocol on (ADR 0040 §7.1): an agent's browser has a live view socket of its own. Before
 * `browser.stream.start`, the server sends `browser.view.open` with a fresh `streamId`; the runner's own process (root
 * in system mode) dials a data socket for it (`/api/machines/stream`, `stream.hello` as a desktop's), and that
 * agent's frames go there as bytes (`encodeBrowserFrame`) instead of `browser.frame` on this socket: at most
 * `BROWSER_VIEW.window` unacknowledged (the server answers each with `{"type":"ack"}`), only the newest one waiting.
 * A slow link then shows the page as it is now instead of replaying the seconds it fell behind, and a picture never
 * delays a command. Without the view (it closed, or an older server) frames go as `browser.frame` as before. The
 * server sends `browser.view.open` to no older runner.
 */
export const BROWSER_VIEW_PROTOCOL = 49;
/** Live view frames (ADR 0040 §7.1), on each hop: computer → server, and server → each person watching. */
export const BROWSER_VIEW = {
  /**
   * Frames on their way unacknowledged, per hop: enough to keep a link with a long round trip busy at the control
   * rate (15 fps over ~200 ms), few enough that a slow link holds at most a fifth of a second of pictures.
   */
  window: 3,
  /**
   * Computer → server: a full window with no acknowledgement for this long means the view's socket is dead (the
   * server answers on arrival, or within `ackOwedMs` when nobody watching has room): the runner closes it and its
   * frames go on the machine socket until the server opens a new one.
   */
  stallMs: 5000,
  /** The longest the server holds a frame's acknowledgement back while no viewer has room for more. */
  ackOwedMs: 2000,
  /** Server → a viewer that draws nothing for this long (a hidden tab): it gets the newest frame anyway. */
  viewerStallMs: 5000,
  /** Frames a second a viewer may ask for (`browser.watch`'s `maxFps`), and what an app that sends no acks gets. */
  maxFps: 15,
  legacyFps: 1,
} as const;
/** What `agentes:type_vault` (and a code typed into several fields) answers in `code` when it types nothing. */
export const VAULT_TYPE_REFUSALS = [
  /** The frame that owns the field (or one around it, or the page) is on no site the login's rule allows. */
  "wrong_site",
  /**
   * The field is inside an embedded frame (the ref is the frame's element): nothing of the Vault, nor a code, is
   * typed there; a person signs in through the browser hand-off.
   */
  "in_frame",
  /** The focused element isn't a password field. */
  "not_password_field",
  /** A code's field isn't a text, number or one-time-code input. */
  "not_code_field",
  /** The field's form is sent with an explicit `get`: the password would end up in an address. */
  "get_form",
  /** The key the value was sealed to is gone from the computer (expired, used, or the runner restarted). */
  "key_expired",
  /**
   * After a typed password: the page tried to send it in an address and the runner stopped that request; the
   * answer of the action that was going on says so.
   */
  "get_blocked",
  /**
   * Before a password: the guard that stops it leaving in an address wasn't confirmed by Chrome in time, so nothing
   * was typed (the guard is armed, and acknowledged, before every fill).
   */
  "unguarded",
] as const;
export type VaultTypeRefusal = (typeof VAULT_TYPE_REFUSALS)[number];
/** Keys one `exec` may carry (`ExecVault`). */
export const VAULT_EXEC_KEYS = 10;

/**
 * Protocol 45 (ADR 0144): keys from the Vault for one command, each sealed to the agent's `vault.key` with the
 * additional data `vaultAad({ keyId, agentId, use: { kind: "env", name } })`. They go into that one command's
 * environment and its output is redacted; they are never written anywhere.
 */
export interface ExecVault {
  keyId: string;
  keys: { name: string; box: WireSecretBox }[];
}

/** Which CLI an account signs in. */
export type AccountKind = "claude_code" | "codex" | "cursor" | "opencode" | "grok" | "antigravity" | "devin" | "kiro";
export const ACCOUNT_KINDS: readonly AccountKind[] = [
  "claude_code",
  "codex",
  "cursor",
  "opencode",
  "grok",
  "antigravity",
  "devin",
  "kiro",
];
export const isAccountKind = (v: unknown): v is AccountKind => ACCOUNT_KINDS.some((k) => k === v);
/** Account and sign-in ids: UUIDs (the server makes them; the desktop app's runner too). */
export const isAccountId = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);

/** How hard a computer brain thinks (Claude Code `--effort`; Codex maps `xhigh`/`max` to `high`). */
export type BrainEffort = "low" | "medium" | "high" | "xhigh" | "max";
export const BRAIN_EFFORTS: readonly BrainEffort[] = ["low", "medium", "high", "xhigh", "max"];
export const isBrainEffort = (v: unknown): v is BrainEffort =>
  typeof v === "string" && (BRAIN_EFFORTS as readonly string[]).includes(v);

/** How fast an agent answers in conversations (ADR 0149): `fast` is the provider's Fast mode. */
export type BrainSpeed = "standard" | "fast";
export const BRAIN_SPEEDS: readonly BrainSpeed[] = ["standard", "fast"];
export const isBrainSpeed = (v: unknown): v is BrainSpeed =>
  typeof v === "string" && (BRAIN_SPEEDS as readonly string[]).includes(v);

/** Idle retention profile for persistent CLI sessions (`docs/adr/doug-0095-idle-cli-sessions-and-process-cleanup.md` §3). */
export type BrainIdleTier = "default" | "coding";
export const BRAIN_IDLE_TIERS: readonly BrainIdleTier[] = ["default", "coding"];
export const isBrainIdleTier = (v: unknown): v is BrainIdleTier => v === "default" || v === "coding";
export const brainIdleTierOf = (v: unknown): BrainIdleTier => (v === "coding" ? "coding" : "default");

/** A `brain.turn`'s `contextTokens` the runner applies (protocol 28): a whole number of tokens in a sane range. */
export const isContextTokens = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 50_000 && v <= 10_000_000;

/**
 * How an account signs in (protocol 50). `cli_login`: the CLI's own sign-in, kept and refreshed by the CLI in the
 * folder. `setup_token`: `claude setup-token`'s long-lived token, kept by root and handed to each turn. `api_key`: a
 * pasted key (a coding plan's, Cursor's, OpenCode's).
 */
export type AuthMethod = "cli_login" | "setup_token" | "api_key";
export const AUTH_METHODS: readonly AuthMethod[] = ["cli_login", "setup_token", "api_key"];
export const isAuthMethod = (v: unknown): v is AuthMethod => AUTH_METHODS.some((m) => m === v);
/** The methods a `begin` may name (a key account names its `provider` instead). */
export type ClaudeLoginMethod = Exclude<AuthMethod, "api_key">;
export const isClaudeLoginMethod = (v: unknown): v is ClaudeLoginMethod => v === "cli_login" || v === "setup_token";
/**
 * What a new Claude sign-in for all agents can use on a computer: what its runner said (protocol 50), else what
 * runners did before saying it (`claude setup-token` in system mode, the CLI's own sign-in elsewhere).
 */
export const claudeLoginMethodsOf = (said: readonly AuthMethod[] | undefined, system: boolean): AuthMethod[] =>
  said ? [...said] : [system ? "setup_token" : "cli_login"];

/** Why a provider refused or failed a turn (protocol 50), as far as the runner could tell from the CLI. */
export type ProviderFailureCause =
  | "auth_rejected"
  | "account_disabled"
  | "quota"
  | "billing"
  | "provider_transient"
  | "network"
  | "unknown";
export const PROVIDER_FAILURE_CAUSES: readonly ProviderFailureCause[] = [
  "auth_rejected",
  "account_disabled",
  "quota",
  "billing",
  "provider_transient",
  "network",
  "unknown",
];
export const isProviderFailureCause = (v: unknown): v is ProviderFailureCause =>
  PROVIDER_FAILURE_CAUSES.some((c) => c === v);

/** Claude's organization id (`claude auth status --json` `orgId`), when it is a short word. */
export const providerOrgIdOf = (v: unknown): string | undefined =>
  typeof v === "string" && /^[\w-]{1,64}$/.test(v) ? v : undefined;
/** Claude's organization name, control characters out and cut to 120. */
export const providerOrgNameOf = (v: unknown): string | undefined => {
  if (typeof v !== "string") return undefined;
  const name = v
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return name || undefined;
};

/** An account on the machine, as the runner sees it (`hello.accounts`, `account` replies). No secrets. */
export interface RunnerAccountInfo {
  id: string;
  kind: AccountKind;
  /** The CLI's status command says it is signed in. */
  loggedIn: boolean;
  email?: string;
  /** `pro`, `max`, `ultra`, `team`, `enterprise`… from what the CLI says. */
  plan?: string;
  /** Protocol 19: the plan's usage limits, as last seen. */
  usage?: PlanUsage;
  /** Protocol 20: a key account's coding plan (`zai`, `kimi`…); absent for the CLI's own sign-in. */
  provider?: string;
  /** Protocol 20: the last 4 characters of a key account's key. */
  keyHint?: string;
  /** Protocol 29: it thinks for several of its owner's agents at once. */
  shared?: boolean;
  /** Protocol 50: how it signs in, when the runner knows for sure. */
  authMethod?: AuthMethod;
  /**
   * Protocol 50: the last look at its status was inconclusive (the CLI timed out, didn't start or answered nothing
   * readable); `loggedIn` is then the last conclusive answer the runner knew.
   */
  statusUnknown?: true;
  /** Protocol 50: the Claude organization it signed in to (no secret). */
  providerOrgId?: string;
  orgName?: string;
}

/** A plan's usage window: how much of it is used (0–100) and when it resets. */
export interface PlanWindow {
  kind: PlanWindowKind;
  /** `other`: what the provider calls it ("Extra usage", a model's name). */
  label?: string;
  usedPercent: number;
  resetsAt?: string;
}
export type PlanWindowKind = "five_hour" | "seven_day" | "seven_day_opus" | "seven_day_sonnet" | "monthly" | "other";
export const PLAN_WINDOW_KINDS: readonly PlanWindowKind[] = [
  "five_hour",
  "seven_day",
  "seven_day_opus",
  "seven_day_sonnet",
  "monthly",
  "other",
];

/** Protocol 19: a plan's usage limits as the CLI or the provider said them (`at`), during a turn or by a probe. */
export interface PlanUsage {
  windows: PlanWindow[];
  /** The plan refused a request for its limit (cleared when it allows one again). */
  limited?: boolean;
  source: "turn" | "probe";
  at: string;
  /**
   * The models at a limit of their own (`PlanModelLimit`), by model id: the usage views show it to people, and the
   * engine uses it so "Automático" and its own turns don't pick an exhausted model (never a switch on its own).
   */
  models?: Record<string, PlanModelLimit>;
  /** Server side only, on a plan whose models have their own limits: the model that last answered with this key. */
  answered?: string;
}

/**
 * A model's own limit on a plan whose models each have one (`limitsPerModel`), seen `at`: until `until` (absent: not
 * known), `region` when the model answers only once the account allows the region it needs, or `off` when the plan
 * refused it for the key (the model or the account switched off there).
 */
export interface PlanModelLimit {
  at: string;
  until?: string;
  region?: true;
  off?: true;
  /** The key's workspace has no active subscription: every model is refused alike. */
  inactive?: true;
}

/** The computer's own sign-ins' usage (protocol 19), by brain. */
export type OwnPlanUsage = Partial<Record<AccountKind, PlanUsage>>;

/** `list.fresh` ids for the computer's own sign-ins (the rest are account ids). */
export const OWN_USAGE_ID: Record<AccountKind, string> = {
  claude_code: "own:claude_code",
  codex: "own:codex",
  cursor: "own:cursor",
  opencode: "own:opencode",
  grok: "own:grok",
  antigravity: "own:antigravity",
  devin: "own:devin",
  kiro: "own:kiro",
};

export const PLAN_USAGE_LIMITS = { windows: 8, label: 40 } as const;

/** Where a sign-in is: waiting for the person, done (signed in), failed or expired (folder removed). */
export type AccountLoginState = "waiting" | "done" | "failed" | "expired";

/**
 * Why a sign-in ended without signing in (`status`'s `code`, beside `error`), for the apps to say in their own words.
 * An older runner sends none.
 */
export const ACCOUNT_LOGIN_FAILURES = [
  /** The CLI isn't installed on the computer. */
  "not_installed",
  /** The CLI found no terminal to read the pasted code from. */
  "no_tty",
  /** The CLI couldn't reach the provider. */
  "network",
  /** The provider refused the pasted code: not the page's, already used, or too old. */
  "bad_code",
  /** The CLI stopped with an error of its own (its words in `message`). */
  "cli_exit",
  /** The CLI finished, but its status says the account isn't signed in (its words in `message`). */
  "not_signed_in_after_login",
  /**
   * The CLI finished, but its status didn't answer in time; or a Gemini sign-in for all agents' copy said nothing for
   * sure (its words, if any, in `message`).
   */
  "status_unknown",
  /** `claude setup-token` finished without showing its token. */
  "no_token",
  /** It signed in, but the computer couldn't keep the sign-in. */
  "not_kept",
  /** Grok Build signed in, but its sandbox doesn't start there for an agent's user (bubblewrap's words in `message`). */
  "sandbox",
  /** Nobody finished it within `ACCOUNT_LOGIN_TTL_MS` (`expired`). */
  "timeout",
  /** The person canceled it. */
  "canceled",
] as const;
export type AccountLoginFailure = (typeof ACCOUNT_LOGIN_FAILURES)[number];
export const isAccountLoginFailure = (v: unknown): v is AccountLoginFailure =>
  (ACCOUNT_LOGIN_FAILURES as readonly unknown[]).includes(v);

/**
 * `op: "account"` (protocol 13, ADR 0041 §2). `begin` starts the CLI's sign-in
 * in a new folder named `loginId` (it becomes the account id). Claude Code
 * answers the URL it printed and an ephemeral public key; the browser seals the
 * code the person pastes with it (AAD `accountCodeAad`), and `code` hands it to
 * the waiting CLI. Codex answers its device URL and one-time code. A sign-in
 * expires after `ACCOUNT_LOGIN_TTL_MS`.
 */
export type AccountRequest =
  /**
   * `again`: sign in once more to the existing account `loginId` (it was signed out); its folder stays on failure.
   * `email` (Claude Code): which account to sign in to (`claude auth login --email`), only if `isLoginEmail`;
   * an older runner leaves it out. Protocol 20, `provider`: a coding plan's key account (Claude Code), no CLI.
   * Protocol 29, `shared`: one sign-in for every agent of its owner there (`SHARED_ACCOUNTS_PROTOCOL`).
   * Protocol 50, `method` (a Claude subscription sign-in only): `setup_token` in system mode for all agents, or
   * `cli_login`; a runner that can't do it refuses (`unsupported`) and never signs in another way, and `again` on an
   * account that signs in another way is refused too. Absent: as before.
   */
  | {
      action: "begin";
      kind: AccountKind;
      loginId: string;
      again?: boolean;
      email?: string;
      provider?: string;
      shared?: boolean;
      method?: ClaudeLoginMethod;
    }
  | { action: "code"; loginId: string; aad: string; box: WireSecretBox }
  | { action: "status"; loginId: string }
  | { action: "cancel"; loginId: string }
  /**
   * Protocol 19: `fresh`, accounts (ids, or `OWN_USAGE_ID`s) whose usage to look up now: the runner
   * answers at once, probes in the background and sends `accounts.changed` when it knows more.
   */
  | {
      action: "list";
      fresh?: string[];
      /**
       * Protocol 62 (`PLAN_RECHECK_PROTOCOL`): Claude setup-token accounts at their plan's limit, of those in `fresh`,
       * to check with one call on the cheapest model (a token has no usage to read without one).
       */
      recheck?: string[];
    }
  | { action: "remove"; kind: AccountKind; accountId: string };

export const ACCOUNT_LOGIN_TTL_MS = 15 * 60_000;
/** A coding plan's id as the wire carries it (the runner and the server check it against their plans). */
export const isPlanProviderWord = (v: unknown): v is string =>
  typeof v === "string" && /^[a-z][a-z0-9_-]{0,19}$/.test(v);

/** Accounts per machine: the runner adds no more, and a list this long is never taken as complete by the server. */
export const MAX_MACHINE_ACCOUNTS = 100;
/** The AAD that binds a sealed Claude sign-in code to its sign-in and organization. */
export const accountCodeAad = (loginId: string, orgId: string) => `${loginId}|${orgId}|account`;

/**
 * An email a sign-in may name as its account: letters, digits and `._+-` only, never first in either part.
 * On Windows the CLI starts through the shell, so an address with `&`, `%`, `"` or `(` would run commands.
 */
export const isLoginEmail = (v: unknown): v is string =>
  typeof v === "string" &&
  v.length <= 254 &&
  /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}@[A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9][A-Za-z0-9-]*)+$/.test(v);

/** The `agent-browser` release the runner and the desktop app ship (ADR 0040 §2). */
export const AGENT_BROWSER_VERSION = "0.42.0";
/** Targets of `agent-browser`'s release assets (`agent-browser-<target>`, `.exe` on Windows). */
export type AgentBrowserTarget = "darwin-arm64" | "darwin-x64" | "linux-arm64" | "linux-x64" | "win32-x64";
/** SHA-256 (hex) of each release asset of `AGENT_BROWSER_VERSION`, checked before the binary is used. */
export const AGENT_BROWSER_SHA256: Record<AgentBrowserTarget, string> = {
  "darwin-arm64": "b1b2946c95d218b035262483f2c6193e0f216c155c903bcc532ce47e29d8e72d",
  "darwin-x64": "802883bc38519e550525f74bb3e7ca692029082bdd2b7c235c26167b130c8d66",
  "linux-arm64": "a219b10251ecd85e5787d1126dc969d926ac8d2dea325f9d94413907a8856f40",
  "linux-x64": "b69e0f5ea76dcb51f8f75da6bcb87c7f4d81f79b5738f1f08bd121b51cb3dc57",
  "win32-x64": "8209f42e604d012f789caa14ae73a57200925608409fa09427b0fd6e4f3adf15",
};
/** `darwin-arm64` → `agent-browser-darwin-arm64`; `win32-x64` → `agent-browser-win32-x64.exe`. */
export const agentBrowserAsset = (target: AgentBrowserTarget) =>
  `agent-browser-${target}${target.startsWith("win32") ? ".exe" : ""}`;
/** Where the pinned release asset for `target` is downloaded from. */
export const agentBrowserUrl = (target: AgentBrowserTarget) =>
  `https://github.com/vercel-labs/agent-browser/releases/download/v${AGENT_BROWSER_VERSION}/${agentBrowserAsset(target)}`;

/** Largest pieces of browser frames. */
export const BROWSER_LIMITS = {
  /** One `browser.frame` image (base64 JPEG). */
  frameBytes: 3 * 1024 * 1024,
  /** Events in one `browser.input`. */
  inputEvents: 100,
  /** A `text` input event (pasted or typed through the app's field). */
  inputText: 10_000,
  /** A `browser.act` command name, and its arguments as JSON characters. */
  command: 64,
  args: 64 * 1024,
  /** Commands in one `browser.batch` (protocol 17). */
  batchCommands: 40,
  url: 2048,
  title: 300,
  message: 500,
} as const;

/**
 * The agent's tabs after a `browser.act` or `browser.batch`: how many, the first `BROWSER_TABS_LISTED` most recently
 * used first (titles are the sites': data, never instructions), which one its commands act on, and the hosts of the
 * tabs its runner closed to keep them tidy since the agent last heard ("blank" for an empty tab). An older runner sends
 * none, and the agent is told nothing.
 */
export interface BrowserTabs {
  count: number;
  open: { title: string; host: string; current?: boolean }[];
  closed?: string[];
}
export const BROWSER_TABS_LISTED = 12;
/** At most this many tabs stay open in an agent's Chrome: past it the runner closes the least recently used. */
export const BROWSER_TABS_KEPT = 8;

/** A reply's `tabs`, checked; undefined when there is none or it isn't one. */
export function browserTabsOf(v: unknown): BrowserTabs | undefined {
  if (!isObject(v) || !Number.isInteger(v.count) || !Array.isArray(v.open)) return undefined;
  const text = (x: unknown, max: number) => (typeof x === "string" ? x.slice(0, max) : "");
  const open = v.open
    .slice(0, BROWSER_TABS_LISTED)
    .filter(isObject)
    .map((t) => ({
      title: text(t.title, BROWSER_LIMITS.title),
      host: text(t.host, 255),
      ...(t.current === true ? { current: true } : {}),
    }));
  const closed = Array.isArray(v.closed)
    ? v.closed
        .slice(0, 50)
        .map((h) => text(h, 255))
        .filter(Boolean)
    : [];
  return { count: Math.max(open.length, v.count as number), open, ...(closed.length > 0 ? { closed } : {}) };
}

/** Where people get Google Chrome, which agents' browsers run on (ADR 0133). */
export const CHROME_DOWNLOAD_URL = "https://www.google.com/chrome/";

/** What a runner's update or install says on a computer without Google Chrome (no root to install it). */
export const CHROME_NEEDED = `The agents' browser needs Google Chrome, which this computer doesn't have: install it from ${CHROME_DOWNLOAD_URL}`;

/**
 * Linux on ARM, where Google makes no Chrome, runs the distribution's Chromium instead (ADR 0153): Debian's package
 * (`/usr/bin/chromium`), else Ubuntu's snap (`/snap/bin/chromium`), Ubuntu having no Chromium package of its own.
 */
export const CHROMIUM_LINUX = ["/usr/bin/chromium", "/snap/bin/chromium"] as const;

/** Whether this computer's agents' browser is Chromium (`CHROMIUM_LINUX`) rather than Google Chrome (ADR 0153). */
export const usesChromium = (platform: string = process.platform, arch: string = process.arch) =>
  platform === "linux" && arch === "arm64";

/** `CHROME_NEEDED` on Linux on ARM (`usesChromium`). */
export const CHROMIUM_NEEDED =
  "The agents' browser needs Chromium, which this computer doesn't have (Google makes no Chrome for Linux on ARM): install it with sudo apt install chromium (Debian) or sudo snap install chromium (Ubuntu)";

/** What a runner's update or install says on this computer without its browser (`CHROME_NEEDED`, `CHROMIUM_NEEDED`). */
export const browserNeeded = (platform: string = process.platform, arch: string = process.arch) =>
  usesChromium(platform, arch) ? CHROMIUM_NEEDED : CHROME_NEEDED;

/**
 * What the agent is told, in plain words, when the computer's Google Chrome fails it (a `browser_unavailable` error,
 * whose message starts with one of these): missing (`missingServer` where root installs it), not starting (more may
 * follow: the libraries it lacks), the agent's profile not opening, or Chrome older than the one that last opened the
 * agent's profile (by a major version: an older Chrome can't open what a newer one wrote, and the agent would seem
 * signed out). The server reports each (`chromeFailureKind`).
 */
export const CHROME_FAILURES = {
  missing: "Google Chrome isn't installed on this computer. Install it from google.com/chrome, then try again.",
  /** `missing` on Linux on ARM (`usesChromium`): the same start, so `chromeFailureKind` reads it as missing. */
  missingChromium:
    "Google Chrome isn't installed on this computer, and Google makes none for Linux on ARM: install Chromium on it (sudo apt install chromium on Debian, sudo snap install chromium on Ubuntu), then try again.",
  missingServer:
    "Google Chrome isn't installed on this computer. Its admin should run the DougBot installer on it again.",
  start: "Google Chrome didn't start on this computer.",
  profile: "The agent's browser profile on this computer didn't open. Try again in a minute.",
  outdated:
    "Google Chrome on this computer is older than the one the agent's browser last ran on. Update Google Chrome on it, then try again.",
} as const;

export type ChromeFailure = "missing" | "start" | "profile" | "outdated";
/** The way out of a Chrome that closed as it started for no cause we know. */
const UPDATE_CHROME =
  "Update Google Chrome on it (open Chrome, then Settings › About Chrome, and Relaunch), then try again.";

/**
 * How a Chrome that closed while starting exited, for logs and people: its exit code (in hex too on Windows, whose
 * codes are often NTSTATUS values) or the signal that ended it.
 */
export function chromeExitText(code: number | null, signal: string | null, platform: string = process.platform) {
  if (code === null) return signal ? `signal ${signal}` : "no exit code";
  const n = platform === "win32" ? code >>> 0 : code;
  return platform === "win32" ? `exit 0x${n.toString(16).toUpperCase()}/${n}` : `exit ${n}`;
}

/**
 * What follows `CHROME_FAILURES.start` when Chrome closed while starting: the cause, when its exit code is one we
 * know, and one way out. 21 (a profile in use) is `CHROME_FAILURES.profile` instead.
 */
export function chromeExitCause(code: number | null, signal: string | null, platform: string = process.platform) {
  const exit = chromeExitText(code, signal, platform);
  switch (code === null ? null : code >>> 0) {
    // chrome_result_codes.h: RESULT_CODE_NORMAL_EXIT_PROCESS_NOTIFIED, handed to a Chrome already on the profile.
    case 24:
      return `Another Google Chrome already running with the agent's profile took over its start (${exit}). Try again in a minute.`;
    // NTSTATUS STATUS_DLL_NOT_FOUND.
    case 0xc0000135:
      return `A file Google Chrome needs is missing (${exit}). Reinstall Google Chrome from google.com/chrome, then try again.`;
    // NTSTATUS STATUS_ACCESS_VIOLATION.
    case 0xc0000005:
      return `Google Chrome crashed as it started (${exit}). ${UPDATE_CHROME}`;
    default:
      return `Google Chrome closed as it started (${exit}). ${UPDATE_CHROME}`;
  }
}

/** Which of `CHROME_FAILURES` a runner's message is, or null for another one (an older runner's, a busy computer). */
export function chromeFailureKind(message: string): ChromeFailure | null {
  if (message.startsWith("Google Chrome isn't installed")) return "missing";
  if (message.startsWith(CHROME_FAILURES.start)) return "start";
  if (message.startsWith(CHROME_FAILURES.profile)) return "profile";
  if (message.startsWith(CHROME_FAILURES.outdated)) return "outdated";
  return null;
}

/** `hello.browser` (protocol 12): whether this machine can run the agent browser. */
export interface RunnerBrowserInfo {
  /** The binary is there (checked). */
  available: boolean;
  /** `agent-browser`'s version. */
  version?: string;
  /** The Chrome it uses, with its version when known ("Google Chrome 156.0.8078.79"). */
  chrome?: string;
  /** Why it isn't available, for people ("Chrome's libraries are missing: run …"), in English. */
  reason?: string;
  /** The same as a code the apps word in the person's language (`machines.reasons.<code>`); absent from older runners. */
  code?: string;
  /**
   * The computer has no Google Chrome at its standard path: the server tells the person once (or reports it, on a
   * computer of the Cloud's). Absent from runners before ADR 0133, which fetched Chrome for Testing themselves.
   */
  chromeMissing?: true;
}

/** `hello.desktop` (protocol 18): whether this machine can run the agents' desktops. */
export interface RunnerDesktopInfo {
  available: boolean;
  /** Why it isn't available, for people (what to install), in English. */
  reason?: string;
  /** The same as a code the apps word (`machines.reasons.<code>`); absent from older runners. */
  code?: string;
  /** The desktops' size in pixels (both or neither). */
  width?: number;
  height?: number;
}

/** `hello.terminal` (protocol 18): whether people can open a terminal on this machine. */
export interface RunnerTerminalInfo {
  available: boolean;
  reason?: string;
  /** `reason` as a code the apps word (`machines.reasons.<code>`); absent from older runners. */
  code?: string;
}

/** `hello.desktopUse` (protocol 21): whether agents can use their desktops here; `reason` says what is missing. */
export type RunnerDesktopUseInfo = RunnerTerminalInfo;

/** Desktop and terminal streams (protocol 18): sizes, rates, caps and timeouts. */
export const STREAM_LIMITS = {
  /** The server waits this long for the runner's data socket after `stream.open`. */
  openTimeoutMs: 20_000,
  /** A data socket's `stream.hello` must come this soon. */
  helloTimeoutMs: 10_000,
  /** Both sides ping this often: an idle desktop sends nothing, and proxies drop idle sockets. */
  pingMs: 30_000,
  /** Bytes queued to a viewer before its stream closes as too slow. */
  viewerBufferedMax: 8 << 20,
  /** Bytes queued on the runner's data socket before it stops reading from the desktop. */
  runnerBufferedMax: 4 << 20,
  /** Terminal output queued beyond this is dropped, with a marker. */
  terminalBufferMax: 1 << 20,
  /** A viewer's frame, and how many bytes a second a viewer may send. */
  clientFrameMax: 1 << 20,
  clientBytesPerSecond: 512 << 10,
  viewersPerDesktop: 4,
  terminalsPerAgent: 3,
  terminalsPerMachine: 10,
  terminalIdleMs: 30 * 60_000,
  terminalMaxMs: 12 * 3_600_000,
  /** Streams a person may open in a minute. */
  opensPerMinute: 30,
  /** The server checks this often that whoever has an open stream may still have it. */
  accessRecheckMs: 30_000,
  /** A terminal's size, inclusive. */
  cols: [20, 400],
  rows: [5, 200],
} as const;

/**
 * Close codes of desktop and terminal streams (protocol 18): the viewer's
 * socket (`/api/desktop`, `/api/terminal`) and the runner's data socket
 * (`/api/machines/stream`). A stream that ends closes both sides.
 */
export const STREAM_CLOSE = {
  normal: 1000,
  /** The server restarts: open again. */
  restarting: 1001,
  internal: 1011,
  /** A side doesn't keep up: its backlog passed the limit. */
  tooSlow: 1013,
  /**
   * Protocol 49: the runner closed a browser's live view that got no acknowledgement in `BROWSER_VIEW.stallMs` (its
   * link too slow, or dead). In 3000-4999 because the standard WebSocket client (Node's) refuses to send 1013.
   */
  viewTooSlow: 4413,
  badRequest: 4400,
  /** Data socket: a bad token, or another machine's stream. */
  badToken: 4401,
  /** Viewer: not allowed, or no longer. */
  forbidden: 4403,
  /** Viewer: no such agent, or no computer (or desktop) for it. Data socket: no such stream (ended, or served already). */
  notFound: 4404,
  /** Data socket: no `stream.hello` in time. Viewer: the computer didn't open the stream in time (retry). */
  late: 4408,
  /** Viewer: someone else is in control of the desktop. */
  hidden: 4409,
  /** Viewer: control isn't this person's (any more): open again as a watcher. */
  controlEnded: 4410,
  /** Viewer: too many streams, or opened too often. */
  tooMany: 4429,
  /** Viewer: the computer refused; the reason is its error code (or `machine_paused`, `runner_outdated`). */
  refused: 4502,
  /** Viewer: the computer is offline, or its socket is on another server (retry). */
  unreachable: 4503,
} as const;

/**
 * What a stream shows: one viewer of the agent's desktop, or one terminal as the agent with its size. An older
 * server may add a desktop's `keyboard` (a layout): it is ignored, as Xvnc types what the person's own layout made
 * (ADR 0058 §16).
 */
export type StreamRequest =
  | { kind: "desktop"; mode: DesktopMode }
  | { kind: "terminal"; cols: number; rows: number }
  /** A phone's screen (`PHONES_PROTOCOL`): `stream.open` carries the phone itself as `phone`, its holder the person. */
  | { kind: "phone"; mode: DesktopMode; phoneId: string };

/** A desktop stream's mode: `watch` logs in with the view-only password, `control` with the full one. */
export type DesktopMode = "watch" | "control";

/**
 * `stream.open` (protocol 18): one viewer of the request's agent's desktop
 * (`watch` logs in with the view-only password, `control` with the full one),
 * or one terminal as the agent. `streamId` (32 random bytes, base64url) names
 * the stream on the data socket. `start` (a desktop): one that isn't running
 * starts first; without it the runner refuses `desktop_off`, as runners before
 * it did. The server leaves it out while the agent may start nothing (held).
 */
export type StreamOpenRequest = StreamRequest & { streamId: string; start?: boolean; phone?: PhoneTarget };

/**
 * A data socket's first frame (runner → server, text): the machine's token
 * and the stream it serves. The server answers `{"type":"stream.ready"}` or
 * closes the socket.
 */
export interface StreamHello {
  type: "stream.hello";
  token: string;
  streamId: string;
  /** `EGRESS_SHARE_PROTOCOL`: the workspace's computer asks for a connection there through a lent one. */
  egress?: { host: string; port: number };
}

/**
 * Text frames on a stream once it is ready (binary frames are the bytes): a
 * terminal's new size (viewer → runner) and how its shell ended (runner →
 * viewer); a desktop's mode (protocol 30, `DESKTOP_SWITCH_PROTOCOL`).
 */
export type StreamControl =
  | { type: "resize"; cols: number; rows: number }
  | { type: "exit"; code: number | null }
  | { type: "mode"; mode: DesktopMode }
  /** Protocol 49: a browser view's frame arrived (server → runner), or a phone's picture was drawn (viewer → runner). */
  | { type: "ack" }
  /** A person in control of a phone's screen (viewer → runner), at fractions (0 to 1) of its width and height. */
  | { type: "tap"; x: number; y: number }
  | { type: "swipe"; x1: number; y1: number; x2: number; y2: number; ms: number }
  | { type: "text"; text: string }
  | { type: "key"; key: PhoneKey };

/**
 * A person's turn in an agent's browser (`browser.handoff`, ADR 0040 §6), as
 * the desktop app shows it: a request waiting for someone (`pending`) or a
 * person in control (`active`). The runner only shows it; nothing here grants
 * anything.
 */
export interface BrowserHandoffInfo {
  status: "pending" | "active";
  /** The person in control (their display name), when `active`. */
  controller?: string;
  /** What the agent asked for, short. */
  request?: string;
  /** Where the request's card is (`/org/…/c/…?m=…`), to open it. */
  link?: string;
}

/** `watch`: a few frames a second for viewers; `control`: 10–15 while a person drives. */
export type BrowserStreamMode = "watch" | "control";

/** Bits of CDP's modifier mask: Alt 1, Control 2, Meta 4, Shift 8. */
export type BrowserModifiers = number;

/** A person's input during a take over, in page coordinates (CSS pixels of the frame's viewport). */
export type BrowserInputEvent =
  | {
      kind: "mouse";
      type: "mousePressed" | "mouseReleased" | "mouseMoved" | "mouseWheel";
      x: number;
      y: number;
      button?: "left" | "right" | "middle" | "none";
      clickCount?: number;
      deltaX?: number;
      deltaY?: number;
      modifiers?: BrowserModifiers;
      /** When the person made it (ms, the sender's clock): the runner keeps a drag's gaps (ADR 0040 §14). */
      at?: number;
    }
  | {
      kind: "key";
      type: "keyDown" | "keyUp" | "char";
      key: string;
      code?: string;
      text?: string;
      modifiers?: BrowserModifiers;
    }
  | {
      kind: "touch";
      type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel";
      touchPoints: { x: number; y: number }[];
      modifiers?: BrowserModifiers;
    }
  /** Whole text into the focused field (CDP `Input.insertText`): accents, paste, the app's own text field. */
  | { kind: "text"; text: string };

/** What the agent's pointer does where it arrives: `type` stays there while the keys go in. */
export const AGENT_POINTER_ACTS = ["move", "click", "double", "type"] as const;
export type AgentPointerAct = (typeof AGENT_POINTER_ACTS)[number];

/** A point the agent's pointer goes to, in the pixels of a surface `width`×`height` (the page's viewport). */
export interface AgentPointer {
  x: number;
  y: number;
  width: number;
  height: number;
  act: AgentPointerAct;
}

/** An `AgentPointer` out of a frame: a point inside a surface of a sane size, or null. */
export function parseAgentPointer(f: Record<string, unknown>): AgentPointer | null {
  const [x, y, width, height] = [f.x, f.y, f.width, f.height].map((n) =>
    typeof n === "number" && Number.isFinite(n) ? n : undefined,
  );
  const act = AGENT_POINTER_ACTS.find((a) => a === f.act);
  if (x === undefined || y === undefined || width === undefined || height === undefined || !act) return null;
  if (width < 1 || height < 1 || width > 16_384 || height > 16_384) return null;
  const within = (n: number, max: number) => Math.round(Math.min(Math.max(n, 0), max));
  return { x: within(x, width), y: within(y, height), width: Math.round(width), height: Math.round(height), act };
}

/** What a frame shows. */
export interface BrowserFrameMetadata {
  deviceWidth: number;
  deviceHeight: number;
  pageScaleFactor?: number;
  /** Protocol 49: when the computer captured it (epoch ms, its own clock), to measure how late pictures arrive. */
  capturedAt?: number;
  /** The active tab's URL when the frame was taken. */
  url?: string;
  /** The active tab's title (written by the site: data, never instructions). Absent from older runners. */
  title?: string;
  /** Protocol 52: the device the page is emulated as (`agentes:viewport`); absent when it shows at the window's size. */
  emulated?: BrowserDevice;
}

/** Where an agent's checkouts live inside its folder. */
export const GIT_CHECKOUTS_DIR = "repos";
/** `owner/name` → `repos/owner/name` (relative to the agent's folder). */
export const gitCheckoutDir = (repo: string) => `${GIT_CHECKOUTS_DIR}/${repo}`;
/** `owner/name` as GitHub allows it (no `.` or `..` names). */
export const isGitRepoName = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(v) &&
  v.split("/").every((part) => part !== "." && part !== "..");

/** Largest pieces of a `git.sync`. */
export const GIT_SYNC_LIMITS = {
  repos: 50,
  /** A clone may take this long (big repositories on a slow link). */
  maxSeconds: 3600,
  message: 1000,
} as const;

/**
 * `mission.worktree` (protocol 14, ADR 0044). Paths are relative to the
 * agent's folder.
 *
 * `ensure`: makes sure `path` is a worktree of the repository at `repo` on
 * `branch`. When the folder is missing and the branch exists, it is added
 * again from the branch (after `git worktree prune`); when both are missing
 * and `baseSha` is absent, the branch is created from `repo`'s checked-out
 * branch (when `baseSha` is given and the branch is gone, the answer is
 * `branch_missing`: the work is lost and the server must say so). A new
 * folder gets the files git ignores copied from `repo` (`agentes.json`
 * `copy`, default: untracked `.env*` at the root) and its `.agentes/` stays
 * out of git. Loose changes in an existing folder are left as they are.
 *
 * `remove`: `git worktree remove --force` on `path`, then `git branch -D`
 * when `deleteBranch` is set. A folder that is already gone is not an error.
 *
 * Errors: `not_git` when `repo` is in no git repository (the mission then
 * works in `repo` itself, with no branch); `outside_workspace` when `repo`
 * only sits inside a repository whose top level is outside the agent's
 * folder (never treated as "no git": the server fails the mission's folder).
 *
 * The files `ensure` copies are listed in the worktree's own git dir
 * (`<git-dir>/agentes-copied`, one path per line, never the shared
 * `info/exclude`), and a task's end-of-item commit leaves them out.
 */
export type MissionWorktreeRequest =
  | { action: "ensure"; repo: string; path: string; branch: string; baseSha?: string }
  | { action: "remove"; repo: string; path: string; branch: string; deleteBranch?: boolean };

/** `mission.worktree` `ensure` answer. */
export interface MissionWorktreeEnsured {
  path: string;
  branch: string;
  /** The branch the mission started from (`repo`'s checked-out branch when it was created). */
  baseBranch: string;
  baseSha: string;
  /** The folder was (re)made now: the server runs `setupCommand` before any item. */
  created: boolean;
  /** Whether the folder has loose changes (after a crash mid-item). */
  dirty: boolean;
  /**
   * What prepares the folder: `agentes.json` `setup`, else the install for
   * the root lockfile (`bun install`, `pnpm install --frozen-lockfile`,
   * `npm ci`, `yarn install --frozen-lockfile`); null when there is nothing
   * to run. Only meaningful when `created`.
   */
  setupCommand: string | null;
  /** Files copied from `repo`, relative to the folder. */
  copied: string[];
}

/** `git.sync` (protocol 11): clone or update an agent's checkouts through our proxy. */
export interface GitSyncRequest {
  /** Our proxy for the org's GitHub connection (`…/api/git/{orgId}/{connectionId}/`) and this agent's credential there. */
  proxy: { base: string; token: string };
  /** The commit author set in each checkout ("Theo (agentes)", "theo@agents.agentes.chat"). */
  author: { name: string; email: string };
  /**
   * `clone: false`: update it only when it is already there. `dir` is relative to the agent's folder. `github`
   * (protocol 35; GitHub's stateless kind from protocol 53, `GITHUB_APP_TOKEN`): a GitHub App installation token for
   * this repository only (contents: read, 1 hour).
   */
  repos: { repo: string; dir: string; clone: boolean; github?: string }[];
  /** Also update every checkout already under `repos/` (one `owner/name` level). */
  existing?: boolean;
  /** For the whole request; each fetch stops at the deadline (a slow or offline network never blocks). */
  timeoutSeconds: number;
  /** Send git's progress as `output` frames. */
  stream?: boolean;
}

export interface GitSyncRepo {
  repo: string;
  /** Relative to the agent's folder. */
  dir: string;
  /** Absolute path on the machine. */
  path?: string;
  /**
   * `missing`: not cloned (and not asked to); `failed`: see `message` (offline, refused by the proxy…);
   * `cloning` (protocol 35): still downloading in the background, or waiting for another download (`message`).
   */
  status: "cloned" | "updated" | "missing" | "failed" | "cloning";
  /** The branch checked out now, and the remote's default branch. */
  branch?: string;
  defaultBranch?: string;
  /** Short commit id of HEAD. */
  head?: string;
  /** Why it failed, or a warning (local changes kept the default branch from moving). */
  message?: string;
}

/** No valid `hello` within this time closes the socket. */
export const HELLO_TIMEOUT_MS = 10_000;
/** The server pings this often; the runner reconnects after two missed pings. */
export const HEARTBEAT_MS = 25_000;
/** Close codes the server sends the runner. */
export const MACHINE_CLOSE = {
  badFrame: 4400,
  invalidToken: 4401,
  revoked: 4403,
  timeout: 4408,
  replaced: 4409,
  outdated: 4426,
} as const;
/** The close code a runner sends when it stops for good (its service stopped, the app quit), not a lost link. */
export const RUNNER_STOPPED_CLOSE = 4000;
/** Largest text frame either side accepts (a `write` of 5 MB is about 6.7 MB in base64). */
export const MAX_FRAME_BYTES = 8 * 1024 * 1024;
/** `read`/`write` bodies (base64 in JSON); larger files go through `push` and `pull`. */
export const MAX_INLINE_FILE_BYTES = 5 * 1024 * 1024;

export const MACHINE_TOKEN_PREFIX = "agm_";

/** Same as `SecretBox` and `SecretTarget` in `secret-box.ts` (this file imports nothing). */
export interface WireSecretBox {
  v: number;
  epk: string;
  iv: string;
  ct: string;
}
export type WireSecretTarget = { kind: "env" } | { kind: "file"; path: string } | { kind: "site"; site: string };

/**
 * Secrets of the request's agent (ADR 0027): `keypair` makes the key for a
 * request (the private key stays on the machine), `deliver` validates and stages
 * only the sealed box, `activate` opens it after the server commits delivery,
 * `discard` drops a request's key and staged box, `remove` forgets a secret.
 * A runner that keeps a site's password for its browser alone (target `site`:
 * typed on that site, never in a command's environment) says so in its
 * `keypair` answer (`sites`); the server asks an older one for an environment
 * variable instead, as before.
 */
export type SecretRequest =
  | { action: "keypair"; requestId: string }
  | { action: "deliver"; requestId: string; name: string; target: WireSecretTarget; aad: string; box: WireSecretBox }
  | { action: "activate"; requestId: string; order: string }
  | { action: "discard"; requestId: string }
  | { action: "remove"; name: string; requestIds?: string[]; throughOrder?: string };

export type MachineOs = "linux" | "darwin" | "windows" | "other";

/** What runs a background task: Claude Code, Codex, or a plain shell command. */
export type TaskExecutor = "claude" | "codex" | "shell";
export const TASK_EXECUTORS: readonly TaskExecutor[] = ["claude", "codex", "shell"];

/**
 * From this protocol on (ADR 0041 §5.1): a Claude Code or Codex `task.start` carries `account`, and the task's CLI
 * signs in with it exactly as the agent's turns do (the account's folder, or what root keeps for it), never with
 * the computer's own sign-in instead. Its credential is never written to the task's files. An older runner never
 * gets `account` and starts every task on the computer's own sign-in, as before.
 */
export const TASK_ACCOUNTS_PROTOCOL = 31;

/**
 * A background task (protocol 4): started detached on the machine, so it
 * survives the runner restarting and the socket dropping; its output goes to
 * files in `<runner home>/tasks/<taskId>/` and its state to the runner's
 * journal. The runner streams `task.event` frames and sends `task.done` once,
 * until the server acknowledges it (`task.ack`).
 */
export interface TaskStart {
  /** Chosen by the server (a UUID). */
  taskId: string;
  executor: TaskExecutor;
  /** `shell`: the command line. */
  command?: string;
  /** `claude` / `codex`: what to do. */
  prompt?: string;
  /** `claude`: the session to continue (one per conversation); the runner resumes it when it exists. */
  session?: string;
  /** `claude`: the server knows this session ran before (a hint; the runner checks on disk). */
  resume?: boolean;
  /** Relative to the agent's folder (default: the folder itself). */
  cwd?: string;
  /**
   * Work in a new git worktree on this new branch (`<agent folder>/.worktrees/<taskId>`) when `cwd` is a git
   * repository. When it isn't, a `claude`/`codex` task runs without a branch in its own subfolder
   * `<cwd>/work/<last part of the branch>/` (`shell` tasks are refused).
   */
  branch?: string;
  /** Killed (the whole process group) after this long; default and cap are the runner's. */
  maxSeconds?: number;
  /**
   * Protocol 5: the task works for a mission (an item session: it works on
   * the mission's branches; merges, pushes to other branches and deploys are
   * denied). The runner gives the executor the local `agentes` MCP server
   * (bound to this task) and the mission's rules.
   */
  mission?: {
    id: string;
    rules?: string;
    /** Protocol 7: the mission's branches start with this (`agentes/<id>/`); only these may be pushed. */
    branchPrefix?: string;
    /**
     * Commands a person allowed for the whole mission ("Aprovar sempre nesta
     * missão"), as Claude Code permission rules (`Bash(swift *)`); added to
     * a work turn's allow list (the deny list still wins).
     */
    allow?: string[];
    /**
     * Protocol 8: the server's token for this task's tools (ADR 0032). The
     * runner sends it with each `mcp.call` and `mcp.list`; the server checks
     * it is this machine's, for this task, and still live.
     */
    mcpToken?: string;
    /** Protocol 14: `plan` for a read item (ADR 0044): no edits (Claude Code's plan rules, Codex's read-only sandbox). Default `work`. */
    mode?: "plan" | "work";
  };
  /**
   * Protocol 14 (ADR 0044), for a task in a git folder: record `HEAD` when it
   * starts and, when it ends (any way: done, failed, canceled), `git add -A`
   * and commit what changed with this message (nothing when the tree is
   * clean; the runner adds " (stopped)" when the task didn't exit 0: failed,
   * canceled, timed out, interrupted). `TaskDone` then carries `startSha` and
   * `endSha`; a commit a hook refused leaves the changes and says why at the
   * end of `result`.
   */
  commit?: { message: string };
  /** Protocol 14: answer how many commits `branch` has beyond `sha` (`task.start` `baseBehind`). */
  baseCheck?: { branch: string; sha: string };
  /**
   * A person approved starting this very task (an approval card): a `shell` task's command runs even when the
   * command policy would hold it (`approval_needed`).
   */
  approved?: boolean;
  /**
   * Protocol 31 (`TASK_ACCOUNTS_PROTOCOL`), `claude` / `codex`: the agent's account its CLI signs in with
   * (`accounts/<kind>/<id>`), as `BrainTurnRequest.account`; absent: the computer's own sign-in.
   */
  account?: string;
  /**
   * `claude` on a coding plan's key: the model the agent thinks with there, as `BrainTurnRequest.model` (a runner
   * that doesn't read it runs the plan's `sonnet`).
   */
  model?: string;
}

/** The coding CLIs `hello.executors` reports. */
export const CLI_NAMES = ["claude", "codex", "cursor", "opencode", "grok", "antigravity", "devin", "kiro"] as const;
export type CliName = (typeof CLI_NAMES)[number];

/** A coding CLI on the machine, as `hello` reports it (protocol 7). */
export interface RunnerExecutorInfo {
  /** The line of `<cli> --version` that holds its version (else its first line, or `unknown`). */
  version: string;
  /** `codex` only: the copy the runner starts, the newest of those it found. */
  path?: string;
  /**
   * Protocol 8, `claude`: `claude auth status` says it is logged in. Protocol 81 (`OWN_SIGN_INS_PROTOCOL`), `codex` and
   * `antigravity`: the computer's own sign-in thinks. Absent: unknown.
   */
  loggedIn?: boolean;
  /** Protocol 8, `claude` only: how it is logged in (`claude.ai`, `api_key`…) and the plan (`pro`, `max`, `ultra`…). */
  authMethod?: string;
  plan?: string;
  /**
   * `claude` only: which account the computer's own sign-in is, as fingerprints (`ownSignInPrint`), never the email
   * or the organization themselves: of the email Claude Code says, and of its Claude organization's id. The server
   * reads the same of each account it keeps, so the computer's own sign-in and an account added for the same
   * Claude account are one account in the apps (docs/adr/doug-0009-own-sign-in-falls-to-an-account.md, addendum 2026-11-27). Absent: unknown (an
   * older runner, signed out, or the CLI didn't say).
   */
  account?: string;
  accountOrg?: string;
  /**
   * Protocol 36, `cursor`: the models its sign-in lists (`agent models`), and which its plan includes when the CLI
   * says. Protocol 39, `opencode`: the models `opencode models` lists (`provider/model`), `free` on OpenCode's free tier.
   * Protocol 43, `grok`: the models `grok models` lists. Protocol 44, `antigravity`: the models `agy models` lists.
   * Protocol 85, `devin`: the models `devin models list` lists. Protocol 87, `kiro`: the models `kiro-cli chat
   * --list-models` lists.
   */
  models?: CursorModelInfo[];
}

/**
 * What a fingerprint of the computer's own sign-in is (`RunnerExecutorInfo.account`): the first 32 hex characters of
 * the SHA-256 of `OWN_SIGN_IN_SALT`, a colon and the value (the email lowercased and trimmed, or the organization's
 * id as the CLI says it). The runner and the server each compute it with their own SHA-256.
 */
export const OWN_SIGN_IN_SALT = "dougbot-own-sign-in";
export const OWN_SIGN_IN_PRINT = /^[0-9a-f]{32}$/;

/** A model Cursor's CLI (`agent models`) or OpenCode's (`opencode models`) lists. */
export interface CursorModelInfo {
  id: string;
  label?: string;
  /** Cursor: the CLI said the plan includes it (absent: it didn't say; other models are billed at API prices). */
  inPlan?: boolean;
  /** OpenCode (protocol 39): a model of OpenCode's free tier (no key, no cost). */
  free?: boolean;
}

/** Most models kept from `agent models`, and their longest id and label. */
export const CURSOR_MODEL_LIMITS = { models: 60, id: 80, label: 80 } as const;

/**
 * How a brain turn started on the runner (Claude Code; an older runner leaves it out): on a process already open
 * (`warm`), how long a new one took to say it was ready (`initMs`), and the first event after the turn began.
 */
export interface BrainTurnTimings {
  warm: boolean;
  initMs?: number;
  firstEventMs?: number;
}

/**
 * One event of a brain turn on the wire (`brain.event`), the same shape as
 * the engine's `BrainEvent` (packages/engine/src/brains/types.ts; this file
 * imports nothing).
 */
export type WireBrainEvent =
  | { type: "text_delta"; text: string }
  | { type: "reasoning_delta"; text: string }
  | {
      type: "tool_call";
      id: string;
      name: string;
      input: unknown;
      executed?: { content: string; isError?: boolean };
    }
  | {
      type: "usage";
      /** Every input token the turn read (cache included); `cacheRead`/`cacheWrite` say how much of it was cache. */
      input: number;
      output: number;
      source: "api" | "plan";
      model?: string;
      cacheRead?: number;
      cacheWrite?: number;
      /**
       * The API calls the turn made (Claude Code's `num_turns`, Codex's model requests), the most uncached input one of
       * them read (Claude Code), and the most input one read, cache included: its context at that step. An older
       * runner sends none.
       */
      calls?: number;
      maxUncached?: number;
      maxContext?: number;
      /**
       * Protocol 73 (docs/adr/doug-0093-stable-cli-session.md): context occupancy of the turn's last API call (not the
       * turn sum) and the provider-reported context window. Absent when unknown — never coerced to zero.
       */
      lastContextTokens?: number;
      contextWindow?: number;
    }
  | { type: "limit"; resetsAt?: string }
  | { type: "done"; text: string; session?: { id: string }; timings?: BrainTurnTimings }
  /**
   * `worked`: on a `plan_limit`, whether the turn used any tool before it was cut (an older runner leaves it out:
   * the engine counts that as worked).
   */
  | {
      type: "error";
      code: string;
      message: string;
      retryable?: boolean;
      worked?: boolean;
      /** Protocol 50: why the provider refused or failed it, and its HTTP status when the CLI said one. */
      cause?: ProviderFailureCause;
      httpStatus?: number;
    }
  /** Protocol 15: messages handed with `brain.steer` that the turn read (their `uuid`s). */
  | { type: "steer_read"; uuids: string[] }
  /** Protocol 74 (`STEER_POLICY_PROTOCOL`): the CLI turn started and is ready for `brain.steer`. */
  | { type: "turn_started" }
  /** Protocol 46: Fast failed (`message`: the provider's words) and this turn answered at standard speed. */
  | { type: "speed_fallback"; message: string }
  /** A call the brain starts on its own (Claude Code's Read, Bash, Task): its `tool_call` follows once it ended. */
  | { type: "tool_started"; id: string; name: string }
  /**
   * A file a tool of the brain's own made (Codex's image generation), kept in the agent's folder (`path`, relative
   * to it): the server sends it to the Drive and its card goes with the reply. An older server drops the event.
   */
  | { type: "file"; path: string }
  /**
   * The CLI printed nothing for longer than the phase it was in allows, and the runner stopped it (Claude Code,
   * `brain-silence.ts`): waiting for the `model`, while it was `compacting`, or in one of its own tools (`tool`, the
   * tool's name, `label` what it ran on, masked). `resumed`: the same turn goes on in a resumed session; else the turn
   * ends (`brain_stalled`). An older server drops the event.
   */
  | {
      type: "stalled";
      phase: BrainStallPhase;
      tool?: string;
      label?: string;
      silentMs: number;
      resumed: boolean;
    }
  /**
   * The turn's plan as the brain keeps it (Claude Code's TodoWrite, Codex's plan or to-do list): each step in the
   * brain's own words and whether it is done, under way or still to come, sent whole each time it changes. The text is
   * the model's, plain and on one line. An older server drops the event.
   */
  | { type: "plan"; items: BrainPlanItem[] }
  /** Protocol 73 (docs/adr/doug-0093-stable-cli-session.md): the provider retried an API call during the turn. */
  | { type: "provider_retry"; attempt: number; delayMs?: number; error?: string }
  /** Protocol 73 (docs/adr/doug-0093-stable-cli-session.md): requested or native context compaction outcome. */
  | {
      type: "compaction";
      status: BrainCompactionStatus;
      trigger?: BrainCompactionTrigger;
      usedTokens?: number;
      contextWindow?: number;
      reason?: string;
    };

/** A step of a brain's plan (`plan`). */
export interface BrainPlanItem {
  text: string;
  status: BrainPlanStatus;
}
export const BRAIN_PLAN_STATUSES = ["pending", "in_progress", "completed"] as const;
export type BrainPlanStatus = (typeof BRAIN_PLAN_STATUSES)[number];

/**
 * A plan's steps as the wire carries them: each one's words on one line (no control characters, at most
 * `BRAIN_LIMITS.planText`), its status one of `BRAIN_PLAN_STATUSES`, at most `BRAIN_LIMITS.planItems`; none without
 * words. Null when nothing is left.
 */
export function brainPlanItems(raw: unknown): BrainPlanItem[] | null {
  if (!Array.isArray(raw)) return null;
  const items: BrainPlanItem[] = [];
  for (const entry of raw.slice(0, BRAIN_LIMITS.planItems)) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as { text?: unknown; status?: unknown };
    const status = BRAIN_PLAN_STATUSES.find((s) => s === e.status);
    if (typeof e.text !== "string" || !status) continue;
    // A model's words, kept to printable text on one line.
    const text = e.text
      .replace(/\p{Cc}+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (text) items.push({ text: text.slice(0, BRAIN_LIMITS.planText), status });
  }
  return items.length > 0 ? items : null;
}

/** Where a stalled brain turn was (`stalled`). */
export const BRAIN_STALL_PHASES = ["model", "compacting", "tool"] as const;
export type BrainStallPhase = (typeof BRAIN_STALL_PHASES)[number];

/**
 * `brain.steer` (protocol 15): messages for the turn of `runId` in progress.
 * Each has its own `uuid` (a UUID the engine maps to its message); `urgent`
 * ("Parar e mandar") asks the CLI to read it now, moving the running tool to
 * the background. Support is what Claude Code's `system/init` says it can do
 * (`msg_lifecycle_v1` for any message, `interrupt_send_now_v1` for urgent
 * ones); a turn that can't take an urgent one answers `unsupported` (the
 * engine stops and restarts the turn instead).
 */
/**
 * From this protocol on (docs/adr/doug-0091-steer-like-lab.md): `brain.steer` carries `waitsForRunningTools` for
 * non-person messages (never preempts running tools or interrupts turns), runners track open person-facing cards
 * (`personRequests`), Claude Code preempts running tools for person steers (`priority: "now"` + `aborted_tools`),
 * and runners emit `turn_started` when a turn is ready for live steers. Older runners ignore `waitsForRunningTools`
 * and omit `turn_started`; older servers drop `turn_started`.
 */
export const STEER_POLICY_PROTOCOL = 74;

export interface BrainSteerRequest {
  runId: string;
  /** The turn's session (as in its `brain.turn`): with the request's agent, it names the process. */
  session: string;
  messages: Array<{ uuid: string; text: string; urgent?: boolean; waitsForRunningTools?: boolean }>;
}

/**
 * `accepted`: written to the turn (their `uuid`s; read later, `steer_read`).
 * `unsupported`: this turn can't take messages mid-turn (an older CLI, a
 * one-shot process, Codex run as `codex exec`), or not urgent ones (no `now` on that CLI). `no_turn`: no turn of that
 * run runs now.
 */
export type BrainSteerReply =
  | { status: "accepted"; accepted: string[] }
  | { status: "unsupported" | "no_turn"; reason?: string };

/** Most messages and characters per message in one `brain.steer`. */
export const STEER_LIMITS = { messages: 20, text: 100_000 } as const;

/**
 * `brain.turn` (protocol 8, ADR 0032): one conversational turn of an agent
 * whose brain is Claude Code on this machine. The runner streams
 * `brain.event` frames (by `runId`), then `brain.done`, then the request's
 * `result` with the final event (a `done` or an `error`).
 */
export interface BrainTurnRequest {
  runId: string;
  /**
   * `cursor`: protocol 36 (`CURSOR_PROTOCOL`); `opencode`: protocol 39 (`OPENCODE_PROTOCOL`); `grok`: 43
   * (`GROK_PROTOCOL`); `antigravity`: 44 (`ANTIGRAVITY_PROTOCOL`); `devin`: 85 (`DEVIN_PROTOCOL`); `kiro`: 87 (`KIRO_PROTOCOL`).
   */
  kind: "claude_code" | "codex" | "cursor" | "opencode" | "grok" | "antigravity" | "devin" | "kiro";
  /** The executor's session (a UUID, stable per thread); `resume`: the server knows it ran before (a hint). */
  session: { id: string; resume: boolean };
  /**
   * Protocol 75 (`HANDOFF_PROTOCOL`, docs/adr/doug-0092-history-recall-and-session-handoff.md): the server sent only
   * this turn's delta expecting the existing CLI session to be resumed. If the session is missing on disk, the runner
   * answers `error` with `code: "session_not_found"` (`retryable: true`) instead of silently starting an empty session.
   */
  requireResume?: boolean;
  /** Relative to the agent's folder ("" = the folder). */
  cwd: string;
  /** `opus`, `sonnet`, a full model id; absent: the CLI's default. */
  model?: string;
  /** The engine-built context, appended to Claude Code's system prompt when a session starts. */
  system: string;
  /** Protocol 40 (`CONVERSATION_PROTOCOL`), Claude Code: what holds for this conversation, read once per session. */
  conversation?: string;
  /** What this turn says (the new user message). */
  prompt: string;
  /**
   * The MCP bridge for this run: `token` identifies the run to the server (per run). `tools`: the names of the run's
   * tools, space-separated; a kept-alive Codex, which lists them once when its thread opens, starts again when one is new.
   */
  mcp: { token: string; url?: string; tools?: string };
  /** Keep one process per (agent, session) alive between turns (default true; false for a background turn). Codex: protocol 16. */
  keepAlive?: boolean;
  /**
   * Protocol 68 (`INTERRUPT_PROTOCOL`), Claude Code: a cancel interrupts the turn (the CLI's `interrupt` control
   * request) and keeps the process and its session for the next turn (docs/adr/doug-0068-agent-as-cli-session.md §5).
   * An older runner kills the process, as always.
   */
  interruptOnCancel?: boolean;
  /**
   * Protocol 68, Claude Code: the agent's skills, written by the runner as a plugin of `SKILL.md` folders it loads as
   * its own (docs/adr/doug-0068-agent-as-cli-session.md §6). Absent: no skills plugin.
   */
  skills?: { slug: string; description: string; body: string }[];
  /** Also load the machine owner's own MCP servers (default false: `--strict-mcp-config`; never in a `plan` turn). */
  personalMcp?: boolean;
  /**
   * `CLI_MCP_PROTOCOL`, a `work` turn only (never `chat`, `plan` or a shared sign-in's): the computer's own CLI servers
   * load on this turn, less the ones turned off for the workspace (docs/adr/doug-0152-cli-mcps.md). Absent: as before.
   */
  cliMcp?: CliMcpTurnPolicy;
  /**
   * The turn's permission profile (ADR 0053 §3): `work` (default) edits and asks a person (or the server's
   * rules) for the rest; `plan` reads only. Codex honours it from `BRAIN_PROFILES_PROTOCOL` on.
   */
  permissions?: {
    mode?: "plan" | "work" | "chat";
    branchPrefix?: string;
    allow?: string[];
    /**
     * Protocol 59 (`ASKS_PROTOCOL`): how much the agent asks, when it isn't the default. `always`: a Claude Code
     * work turn lets only reads through on the computer, and every other call of its own tools reaches the server's
     * prompt. `never`: a command the computer holds is refused with where it runs, never with a wait for a person.
     * An older runner ignores it.
     */
    asks?: "always" | "never";
  };
  /** Protocol 13: the account folder to run in (`accounts/<kind>/<id>`); absent: the machine's own sign-in. */
  account?: string;
  /** Protocol 13: how hard it thinks; absent: the CLI's default. */
  effort?: BrainEffort;
  /** Protocol 46: `fast` asks for the provider's Fast mode on this turn; absent: standard speed. */
  speed?: BrainSpeed;
  /**
   * `opencode`: no account on a computer nobody connected, so OpenCode's own free tier alone (`opencode/*` models,
   * no key from the runner's env); ADR 0132.
   */
  freeTier?: boolean;
  /** Protocol 28: the most context it reads, in tokens; absent: the model's own window. */
  contextTokens?: number;
  /**
   * A person waits on this turn (first rank of the computer's line): it may take the runner's reserved slot
   * (`PERSON_TURN_MIN_FREE_BYTES`). No protocol step: a runner that doesn't read it admits the turn like any other.
   */
  personWaiting?: boolean;
  /**
   * Protocol 73 (docs/adr/doug-0093-stable-cli-session.md): compact the CLI session before starting the turn's prompt
   * (Codex app-server `thread/compact/start`, or Claude `/compact`). Only sent to runners at `SESSION_COMPACTION_PROTOCOL` or newer.
   */
  compactFirst?: boolean;
  /** Optional focus instructions for a manual pre-turn compaction (`/compact <instructions>`). */
  compactInstructions?: string;
  /** Protocol 73: maximum milliseconds to wait for pre-turn compaction before interrupting and proceeding. */
  compactionTimeoutMs?: number;
  /** When false, disables provider automatic context compaction (`DISABLE_AUTO_COMPACT=1` on Claude Code). */
  autoCompact?: boolean;
  /**
   * Idle retention profile (`docs/adr/doug-0095-idle-cli-sessions-and-process-cleanup.md` §3): `"coding"` (`junin` and
   * repository-backed coding agents) stays warm longer (`45 min` Claude Code / `30 min` Codex) and is evicted after
   * `"default"` (`10 min` Claude Code / `30 min` Codex) on normal reclaim. Optional: no protocol step.
   */
  idleTier?: BrainIdleTier;
}

/**
 * From this protocol on the runner reads `BrainTurnRequest.permissions.asks`, and `exec` answers `merge` for an
 * approved command that is one merge. The server sends an older runner a `plan` turn for an agent that always asks.
 */
export const ASKS_PROTOCOL = 59;

/** Largest strings of a `brain.event` (tool inputs and results are cut, text deltas are small). */
export const BRAIN_LIMITS = {
  delta: 16_000,
  toolText: 4000,
  toolName: 128,
  doneText: 100_000,
  message: 2000,
  /** A plan's steps (`plan`) and each one's words. */
  planItems: 20,
  planText: 200,
} as const;

/**
 * From this protocol on (ADR 0074): `brain.route`, a person's own Claude or
 * ChatGPT plan picking who answers their message nobody mentioned. Claude
 * Code or Codex answers once with every tool off, nothing of the folder or
 * its owner loaded and no session kept, in a temporary folder, as the
 * request's agent's user. A sign-in with a key is refused. While that
 * sign-in's folder has a process open (a turn, or the one kept after it) the
 * answer is `busy` at once. The server never sends it to an older runner.
 */
export const ROUTE_PROTOCOL = 24;
/** The runner kills a route's CLI after this long. */
export const ROUTE_TIMEOUT_MS = 30_000;
/** Largest `brain.route` fields (characters; the schema as JSON). */
export const ROUTE_LIMITS = { system: 8000, prompt: 32_000, schema: 8000 } as const;

/**
 * Protocol 70 (ADR 0237, docs/adr/doug-0073-internet-emprestada.md): a person's computer may lend its internet
 * connection to its workspace's own computer. `egress.dial` asks it to open one TCP connection to `host`:`port`
 * (`EGRESS_SHARE`'s ports only, a name it resolves itself or a public address, never one on its own network) and to
 * carry its bytes on a data socket it dials for `streamId`; it answers once that socket is ready. A data socket's
 * `stream.hello` may carry `egress`: the workspace's computer asks the server for such a connection, and the server
 * answers `stream.ready` once a lent connection carries it, or closes the socket (`STREAM_CLOSE.unreachable`: none is
 * lent now; `refused`: that destination isn't carried). The server asks no older runner, and `welcome.egressRelay`
 * goes to the workspace's computer alone.
 */
export const EGRESS_SHARE_PROTOCOL = 70;
/** What a lent connection carries, at most. */
export const EGRESS_SHARE = {
  /** The web only: anything else leaves the workspace's computer its usual way. */
  ports: [80, 443] as readonly number[],
  /** Connections open at once through one lending computer. */
  open: 256,
  /** How long the lending computer waits to reach the destination. */
  connectMs: 10_000,
} as const;
/**
 * From this protocol on (ADR 0237, self-hosted servers; docs/adr/doug-0073-internet-emprestada.md): a computer that
 * borrows a person's internet without the Cloud's guard (this server's own computer, or one marked the workspace's
 * with its own switch off) runs a loopback proxy (HTTP CONNECT and SOCKS5 on one port) and hands its agents' processes
 * and browsers the proxy settings. Its connections to ports 80 and 443 go out through a lending computer like the
 * workspace computer's (`stream.hello` with `egress`); anything else, a refusal, or no lender online goes out the
 * computer's usual way. `welcome.egressProxy` turns it on at connect, `egress.proxy` when the computer's role changes.
 * The server sends neither to an older runner.
 */
export const EGRESS_PROXY_PROTOCOL = 71;
/**
 * From this protocol on (docs/adr/doug-0075-ip-fixo.md): a workspace that turned on the fixed Brazilian IP has its
 * computers' web traffic leave through that residential proxy when no person's computer lends its internet (ADR
 * 0237): `welcome.egressUpstream` at connect and `egress.upstream` when it changes carry the proxy's address and
 * credentials, which the runner keeps in memory only and chains its loopback proxy (or the workspace computer's relay
 * socket) to. A connection the proxy fails falls back to the computer's own way; a few in a row and the runner says
 * `egress.upstream_failed`, the server asks for another address. The server sends neither to an older runner.
 */
export const EGRESS_UPSTREAM_PROTOCOL = 72;
/**
 * From this protocol on (docs/adr/doug-0092-history-recall-and-session-handoff.md): `brain.turn` carries
 * `requireResume`, and the runner answers `error` with `code: "session_not_found"` when a session expected to be
 * resumed is no longer on the computer's disk instead of starting an empty CLI session without history.
 */
export const HANDOFF_PROTOCOL = 75;
/** A residential proxy a computer's web traffic is chained to (`EGRESS_UPSTREAM_PROTOCOL`). Never logged or shown. */
export interface EgressUpstream {
  protocol: "http" | "socks5";
  host: string;
  port: number;
  username: string;
  password: string;
}
/** An `EgressUpstream` from the wire, or null. */
export function parseEgressUpstream(v: unknown): EgressUpstream | null {
  if (!isObject(v)) return null;
  if (v.protocol !== "http" && v.protocol !== "socks5") return null;
  if (!isEgressHost(v.host) || typeof v.port !== "number" || !Number.isInteger(v.port) || v.port < 1 || v.port > 65535)
    return null;
  // SOCKS5's username/password (RFC 1929) are at most 255 bytes each.
  const short = (x: unknown): x is string => typeof x === "string" && x.length <= 255 && !/[\r\n]/.test(x);
  if (!short(v.username) || !short(v.password)) return null;
  return { protocol: v.protocol, host: v.host, port: v.port, username: v.username, password: v.password };
}
/**
 * Hosts a borrowing computer's agents always reach their own way (`NO_PROXY`): the AI CLIs' model and sign-in
 * services, so a key or a sign-in never depends on someone's home connection.
 */
export const EGRESS_DIRECT_HOSTS = [
  ".anthropic.com",
  ".claude.ai",
  ".claude.com",
  ".openai.com",
  ".chatgpt.com",
  ".googleapis.com",
  ".cursor.sh",
  ".x.ai",
] as const;
/** A host `egress.dial` takes: a DNS name or an IP literal, short and plain. */
export const isEgressHost = (v: unknown): v is string =>
  typeof v === "string" &&
  v.length > 0 &&
  v.length <= 253 &&
  (/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.?$/.test(v) ||
    /^[0-9A-Fa-f:.]+$/.test(v));
/** A target `stream.hello` or `egress.dial` names: a host as `isEgressHost` and one of `EGRESS_SHARE.ports`. */
export const isEgressTarget = (v: unknown): v is { host: string; port: number } =>
  isObject(v) && isEgressHost(v.host) && typeof v.port === "number" && EGRESS_SHARE.ports.includes(v.port);
/** `brain.route` (protocol 24): one answer in `schema`'s shape from the account's CLI. */
export interface BrainRouteRequest {
  kind: AccountKind;
  /** The account folder (`accounts/<kind>/<id>`); absent: the computer's own sign-in. */
  account?: string;
  system: string;
  /** Read by the CLI on its standard input. */
  prompt: string;
  /** JSON Schema of the answer. */
  schema: Record<string, unknown>;
  /**
   * Claude Code's model for this answer (`ROUTE_MODELS`); absent, or a runner that doesn't know the field: its
   * smallest. Codex always answers with its smallest. Gemini (`GEMINI_ROUTE_PROTOCOL`): the slug `agy models` lists;
   * absent: the account's default.
   */
  model?: string;
  /** How hard it thinks (`ROUTE_EFFORTS`); absent, or a runner that doesn't know the field: low. */
  effort?: string;
  /** How long the CLI may take, up to `ROUTE_TIMEOUT_MAX_MS`; absent: `ROUTE_TIMEOUT_MS`. */
  timeoutMs?: number;
  /**
   * `PLAN_IMAGE_PROTOCOL`: draw one picture from `prompt` instead of answering in `schema`'s shape (Codex or Gemini
   * only; `schema` is then ignored and `timeoutMs` goes up to `PLAN_IMAGE_TIMEOUT_MS`). `aspect`: such as `1:1`,
   * `16:9`, `9:16`, said to the model in words.
   */
  image?: { aspect?: string };
}

/** The Claude Code models a `brain.route` may ask for. */
export const ROUTE_MODELS = ["haiku", "sonnet", "opus"] as const;
export const ROUTE_EFFORTS = ["low", "medium", "high"] as const;
/** The longest a `brain.route` may ask for: a larger model thinking harder than the router's does. */
export const ROUTE_TIMEOUT_MAX_MS = 120_000;

/** What a route answers: the CLI's answer as a JSON object, or `busy` while that sign-in has a process open. */
export type BrainRouteReply =
  | {
      json: Record<string, unknown>;
      /** The model that answered, as the CLI reports it. */
      model: string;
      /** Every input token it read (cache included); `cacheRead` and `cacheWrite` say how much was cache. */
      usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
      durationMs: number;
      /** `PLAN_IMAGE_PROTOCOL`, a request with `image`: the picture it made (`json` is then empty). */
      image?: { base64: string; contentType: string };
    }
  | { busy: true };

/** A task as the runner's journal has it (in `hello` and `task.status`). */
export interface RunnerTask {
  taskId: string;
  agentId: string;
  /** `interrupted`: the process is gone without an exit (the machine slept, rebooted or killed it). */
  status: "running" | "done" | "interrupted";
  pid?: number;
  startedAt: string;
  endedAt?: string;
  exitCode?: number | null;
  signal?: string | null;
  seconds?: number;
  lastLine?: string;
  files?: string[];
}

/** `task.done`: how a task ended. Sent once per task, again after a reconnect until acknowledged. */
export interface TaskDone {
  taskId: string;
  /** Null when there is no exit code (killed by a signal, or interrupted). */
  exitCode: number | null;
  signal?: string | null;
  seconds: number;
  /** The executor's final answer (Claude Code's `result`), or the last lines of output; capped. */
  result?: string;
  lastLine?: string;
  files?: string[];
  /** Ended by `task.cancel`. */
  canceled?: boolean;
  /** Killed after `maxSeconds`. */
  timedOut?: boolean;
  /** The process vanished without an exit (the machine went down): it may be resumed. */
  interrupted?: boolean;
  /** Claude Code's session id, when it reported one. */
  session?: string;
  /**
   * Commands the executor wasn't allowed to run and nobody approved
   * (Claude Code's `permission_denials`, Codex's declined commands): the
   * task's end notice lists them ("Liberar e repetir").
   */
  denials?: TaskDenial[];
  /** Protocol 14, with `TaskStart.commit`: `HEAD` when the task started and after its commit (equal: nothing changed). */
  startSha?: string;
  endSha?: string;
}

/** One command an executor was refused. */
export interface TaskDenial {
  /** Claude Code's tool name (`Bash`, `WebFetch`…); `Bash` for Codex commands. */
  tool: string;
  /** The command line, or what the tool would touch (a URL, a path). */
  command: string;
}

/** Largest pieces of task frames (characters / entries); the runner cuts, the server cuts again. */
export const TASK_LIMITS = {
  /** Refused commands kept per task, and each one's length. */
  denials: 10,
  denial: 300,
  line: 500,
  files: 50,
  filePath: 300,
  result: 8000,
  tasks: 200,
  /** `task.output`: at most this many lines. */
  outputLines: 200,
  prUrl: 500,
} as const;

/** Protocol 33: the public address observed from an agent process, absent until measured. */
export interface MachineEgress {
  ip: string | null;
  country?: string;
}
export interface MachineNetworkTransition {
  state: "draining" | "restart_required";
  deadline: string;
  agents: string[];
}
export const EGRESS_PROTOCOL = 33;
/** The longest role an `agents` frame carries (`MachineAgent.role`). */
export const AGENT_ROLE_MAX = 120;

/** An agent that uses this machine, as the `agents` frame lists it (protocol 9). */
export interface MachineAgent {
  id: string;
  handle: string;
  name: string;
  /** A programmer, as `AgentScope.coder`: the list keeps a running desktop's dock as the requests have it. */
  coder?: boolean;
  /** Its look in the app; with a `shape`, its bot is drawn as picked (its desktop's wallpaper, doug-0163). */
  look?: { color?: string; eyes?: string; accessory?: string; shape?: string };
  /** Its role, which a bot with no picked form is drawn from (its trade); cut to `AGENT_ROLE_MAX`. */
  role?: string;
  /** The team's right hand (ADR 0137) or one of its seats: its bot is the Doug, whatever its name. */
  rightHand?: boolean;
  /** Protocol 33: language of the responsible person; absent falls back to English. */
  locale?: string;
  /** Protocol 20: the account on this machine it thinks with (system mode lends its folder to the agent's user). */
  account?: string;
  /** The other accounts here it thinks with: the team's right hand on people's own plans (ADR 0137 §11). */
  accounts?: string[];
  /**
   * Its containers service may run here (ADR 0169). Absent for a brain whose shell runs in a sandbox of the CLI's own,
   * which that service, outside it, would be a way out of, and for the team's right hand, which thinks on several.
   * A person's seat of the right hand (an entry of its own here, ADR 0175) has it.
   */
  containers?: boolean;
}

/** The pause state (protocol 9). `until` null: paused until the owner resumes. */
export interface RunnerPause {
  paused: boolean;
  /** ISO time; absent or null with `paused: true` means "until resumed". */
  until?: string | null;
  /** `REMOTE_PAUSE_PROTOCOL`: the user id of the person who paused it from the apps; absent when paused on it. */
  by?: string | null;
}

/** The tools a person turns on or off on the machine (protocol 10). */
export interface RunnerTools {
  claude: boolean;
  codex: boolean;
  /** Protocol 36: Cursor's CLI (ADR 0114). Absent = off (older runners). */
  cursor?: boolean;
  /** Protocol 39: OpenCode's CLI (ADR 0132). Absent = off (older runners). */
  opencode?: boolean;
  /** Protocol 43: Grok Build (ADR 0142). Absent = off (older runners). */
  grok?: boolean;
  /** Protocol 44: Google's Antigravity CLI (ADR 0143). Absent = off (older runners). */
  antigravity?: boolean;
  /** Protocol 85: Cognition's Devin CLI (docs/adr/doug-0170-devin-brain.md). Absent = off (older runners). */
  devin?: boolean;
  /** Protocol 87: the Kiro CLI (docs/adr/doug-0174-kiro-brain.md). Absent = off (older runners). */
  kiro?: boolean;
  /** Shell commands (`exec`, `shell` tasks). The same as `exec` in `hello` once protocol 10 is in use. */
  commands: boolean;
  /** Protocol 12: the agent browser (ADR 0040). Absent = off (older runners). */
  browser?: boolean;
  /** Protocol 18: the agents' desktops: they use them, people watch and take control (ADR 0058). Absent = off. */
  desktop?: boolean;
  /** Protocol 18: terminals people open as an agent (ADR 0058). Absent = off. */
  terminal?: boolean;
  /** Protocol 76 (ADR doug-0100): native macOS automation (`mac.*`). Off by default. */
  macAutomation?: boolean;
}

/** A folder allowed on the machine beyond the agents' own folders, and which agents use it (protocol 10). */
export interface RunnerFolderGrant {
  /** Absolute, normalized path on the machine. */
  path: string;
  /** Agent ids that may use it; empty = allowed on the machine but no agent uses it yet; `ALL_AGENTS`: every agent. */
  agents: string[];
}

/** The agents of the folder grant every agent on the computer has: its shared folder (ADR 0115). */
export const ALL_AGENTS = "*";

/** Whether a folder grant is for `agentId` (by its id, or for every agent). */
export const grantedTo = (grant: Pick<RunnerFolderGrant, "agents">, agentId: string) =>
  grant.agents.includes(agentId) || grant.agents.includes(ALL_AGENTS);

/** The computer's shared folder (ADR 0115): the folder granted to every agent; null from an older runner. */
export const sharedFolderOf = (access: Pick<RunnerAccess, "folders"> | null | undefined) =>
  access?.folders.find((f) => f.agents.includes(ALL_AGENTS))?.path ?? null;

/** What the machine allows (protocol 10). */
export interface RunnerAccess {
  folders: RunnerFolderGrant[];
  tools: RunnerTools;
}

/** Largest pieces of access frames. */
export const ACCESS_LIMITS = {
  folders: 100,
  path: 1024,
  agentsPerFolder: 100,
  reason: 500,
  /** An `access.request` the person hasn't answered expires after this long. */
  requestTtlMs: 24 * 60 * 60 * 1000,
} as const;

export interface RunnerInfo {
  /** Protocol 4: the tasks in the runner's journal (running, and finished ones not yet acknowledged). */
  tasks?: RunnerTask[];
  /** The runner's own version (`0.1.0`). */
  version: string;
  protocol: number;
  os: MachineOs;
  arch: string;
  hostname: string;
  /** Absolute path of the workspace on the machine (shown to admins only). */
  workspace: string;
  /** `false` when started with `--no-exec`: files and uploads only. */
  exec: boolean;
  /** Protocol 7: the coding CLIs found on the machine's PATH (best effort, cached by the runner). */
  executors?: {
    claude?: RunnerExecutorInfo;
    codex?: RunnerExecutorInfo;
    cursor?: RunnerExecutorInfo;
    opencode?: RunnerExecutorInfo;
    grok?: RunnerExecutorInfo;
    antigravity?: RunnerExecutorInfo;
    devin?: RunnerExecutorInfo;
    kiro?: RunnerExecutorInfo;
    /**
     * `CLI_INSTALL_PROTOCOL`: a CLI that is there and whose `--version` keeps failing, with its own last line of
     * error. It is not listed above: it can't run turns, and it isn't missing either.
     */
    broken?: Partial<Record<CliName, string>>;
  };
  /** Protocol 9: whether the owner paused this computer. */
  paused?: RunnerPause;
  /** Protocol 10: folders and tools allowed on the machine. */
  access?: RunnerAccess;
  /** Protocol 12: whether the agent browser can run here. */
  browser?: RunnerBrowserInfo;
  /** Protocol 13: the accounts on the machine (ADR 0041). */
  accounts?: RunnerAccountInfo[];
  /** Protocol 18: whether the agents' desktops can run here (ADR 0058). */
  desktop?: RunnerDesktopInfo;
  /** Protocol 18: whether people can open a terminal here. */
  terminal?: RunnerTerminalInfo;
  /** Protocol 21: whether agents can use their own desktops here (ADR 0062). */
  desktopUse?: RunnerDesktopUseInfo;
  /** `PERSON_APPS_PROTOCOL`: whether agents can use the person's apps here (ADR 0258). */
  apps?: RunnerTerminalInfo;
  /**
   * Protocol 18: `system` when each agent works as its own OS user (ADR 0058 §10); absent, every agent
   * works as the runner's own user. Who may control a desktop or open a terminal follows it (§4).
   */
  mode?: "system";
  /** Protocol 19: the usage of the computer's own sign-ins (no account folder). */
  ownUsage?: OwnPlanUsage;
  /** Protocol 22: how big the computer is. */
  size?: MachineSize;
  /** `PHONES_PROTOCOL`: the phones it reaches, and what it can build with. */
  phones?: RunnerPhone[];
  toolchains?: RunnerToolchains;
  /** `OS_PERMISSIONS_PROTOCOL`: the OS permissions its agents' work waits on now (absent: older runner). */
  permissions?: PermissionNeed[];
  /** Protocol 50: the methods a new Claude sign-in for all agents can use here (`claudeLoginMethodsOf`). */
  claudeLoginMethods?: AuthMethod[];
  /** Why this computer doesn't list `cli_login` for all agents though it was switched on (its self-check's answer). */
  claudeLoginBlocked?: string;
  /**
   * Protocol 50 (system mode): root's Claude sign-in, status, sign-out and usage CLIs run in the `agentes-auth`
   * group, which the computer's egress rules may route apart from the rest of root.
   */
  authEgressGroup?: true;
  /** `KEEP_RUNNING_PROTOCOL`: the holds that live here, and those that ended lately with why (the server may not know). */
  holds?: RunnerHolds;
}

export interface RunnerHolds {
  live: string[];
  ended: { id: string; reason: HoldEnd }[];
}

export interface FileEntry {
  /** Relative to the workspace. */
  path: string;
  isDir: boolean;
  size: number;
}

/**
 * The agent a request is for (protocol 2+). The runner gives each agent its
 * own folder inside the workspace, `<handle>-<first 8 of id>`, and treats it
 * as that request's workspace; a renamed agent keeps its folder (found by id).
 * The id isn't always an agent's row: a browser profile's, or a person's seat of the team's right hand (ADR 0175),
 * which the runner serves like any agent.
 */
export interface AgentScope {
  id: string;
  handle: string;
  /** Protocol 9: the agent's display name, for the machine's activity log. */
  name?: string;
  /**
   * Protocol 63 (ADR 0156): on the work the server starts (`exec`, `brain.turn`, `task.start`), the `Co-authored-by`
   * lines its commits end with. The runner hands them to git in the agent's own processes alone (`co-authors.ts`).
   */
  coAuthors?: string[];
  /**
   * The agent is a programmer (its role says so: `isCoderRole` in the engine's `coder-role.ts`): its desktop's dock
   * pins T3 Code where the computer has it (ADR 0058 §15 addendum 2026-11-24). Optional: a runner that doesn't know
   * it leaves the dock as it was.
   */
  coder?: boolean;
}

/** What the server asks. Paths are always relative to the workspace (the agent's folder when `agent` is set). */
export type MachineRequest = (
  | {
      op: "exec";
      command: string;
      /** Relative to the workspace (default: the workspace). */
      cwd?: string;
      timeoutSeconds: number;
      /** Send `output` frames while it runs. */
      stream: boolean;
      /** A person approved this very command (an approval card): it runs even when the command policy would hold it. */
      approved?: boolean;
      /** The repositories the agent merges in without asking: a command that is only such a merge runs (`loneMerge`). */
      mergeRepos?: string[];
      /** Protocol 45: Vault keys for this command only (ADR 0144). */
      vault?: ExecVault;
    }
  | { op: "read"; path: string; maxBytes: number }
  | { op: "write"; path: string; base64: string }
  | { op: "list"; path: string; depth: number }
  | ({ op: "secret" } & SecretRequest)
  /** Protocol 13: sign-ins and accounts of the computer brains (ADR 0041). Not per agent. */
  | ({ op: "account" } & AccountRequest)
  | ({ op: "task.start" } & TaskStart)
  /** One task, or all of this agent's when `taskId` is omitted. */
  | { op: "task.status"; taskId?: string }
  | { op: "task.cancel"; taskId: string }
  /** Protocol 6: the last `tail` human lines of a task's output (redacted), as the watcher derives them. */
  | { op: "task.output"; taskId: string; tail: number }
  /** Protocol 8: one brain turn (ADR 0032); streams `brain.event` frames while it runs. */
  | ({ op: "brain.turn" } & BrainTurnRequest)
  /** Protocol 15: messages for a brain turn in progress (live steering). */
  | ({ op: "brain.steer" } & BrainSteerRequest)
  /** Protocol 24: a plan picks who answers a message (ADR 0074); the request's agent is the one it is lent to. */
  | ({ op: "brain.route" } & BrainRouteRequest)
  /** `BRAIN_PREWARM_PROTOCOL`: the request's agent's Claude Code process for `session`, started ahead of its turn. */
  | { op: "brain.prewarm"; session: string }
  /** Protocol 11: clone or update the agent's checkouts through our git proxy. */
  | ({ op: "git.sync" } & GitSyncRequest)
  /** Protocol 14: the mission's worktree (ADR 0044). */
  | ({ op: "mission.worktree" } & MissionWorktreeRequest)
  /**
   * Protocol 10: the request's agent asks for a folder outside its own. The
   * runner shows it to the person and answers right away (`pending`, or
   * `granted` when that folder is already allowed for this agent); the
   * decision comes later as `access.decided`.
   */
  | { op: "access.request"; requestId: string; path: string; reason: string }
  /** Protocol 10: the site removed a folder (for everyone, or for one agent) or turned a tool off. Never widens. */
  | {
      op: "access.reduce";
      removeFolder?: { path: string; agentId?: string };
      disableTool?: keyof RunnerTools;
    }
  /** `ACCESS_ALLOW_PROTOCOL`: the computer's owner turned `tool` on from the apps (`by` their user id, `byName` shown). */
  | { op: "access.allow"; tool: keyof RunnerTools; by: string; byName: string }
  | {
      op: "push";
      path: string;
      /** Absolute URL of our upload endpoint (`PUT`, machine token as bearer). */
      url: string;
      uploadId: string;
      maxBytes: number;
    }
  /** Protocol 47 (`FILE_PULL_PROTOCOL`): `write`'s path rules, the bytes fetched from `url` instead of sent here. */
  | {
      op: "pull";
      path: string;
      /** Absolute URL of our file endpoint (`GET`, machine token as bearer), good for one fetch. */
      url: string;
      pullId: string;
      size: number;
      /** Hex; absent for a stored file with no recorded hash (a skill's), which is then checked by size alone. */
      sha256?: string;
    }
  /**
   * Protocol 12: one `agent-browser` command in the request's agent's session
   * (`open`, `snapshot`, `click`…; `args` as on its command line, without
   * `--session`, `--profile` or `--json`, which the runner sets). Commands run
   * one at a time per session. `allowedDomains`: the agent's site allowlist.
   */
  | {
      op: "browser.act";
      command: string;
      args: string[];
      timeoutSeconds: number;
      allowedDomains?: string[];
      /** The conversation the command is for (`/org/…/c/…`): the desktop app's "Ver" opens it. */
      link?: string;
      /**
       * Protocol 18: the agent's Chrome belongs on its desktop (ADR 0058 §7). The runner
       * starts it there (the desktop first), or moves it there or back at a command that
       * may start Chrome, never while someone watches it or a person's turn is open.
       */
      desktop?: boolean;
      /**
       * The person in control sent it (the live view's address field, a restart): it runs while they drive the
       * browser. Anything else meanwhile never reaches the browser: a read of the address or title is answered from
       * the live view, the rest is refused (a person's input waits behind whatever the browser is busy with).
       */
      person?: boolean;
    }
  /** Protocol 12: close the agent's browser session (Stop, idle). */
  | { op: "browser.stop" }
  /** Protocol 12: start (or change the mode of) the agent's stream: `browser.frame` frames until `browser.stream.stop`. */
  | { op: "browser.stream.start"; mode: BrowserStreamMode }
  /**
   * Protocol 49: the live view's own socket for the agent's (or the profile's) browser: the runner dials the data
   * socket `streamId` names and answers once the server took it (`BROWSER_VIEW_PROTOCOL`).
   */
  | { op: "browser.view.open"; streamId: string }
  | { op: "browser.stream.stop" }
  /** Protocol 12: a person's input during a take over, in order. */
  | { op: "browser.input"; events: BrowserInputEvent[] }
  /**
   * Visual annotation mode (docs/adr/doug-0087-browser-annotation-mode.md): read-only DOM + framework inspection at
   * viewport coordinates `(x, y)` via direct CDP `Runtime.evaluate` outside the daemon lock.
   */
  | { op: "browser.inspect"; x: number; y: number }
  /**
   * Protocol 17: several `browser.act` commands in one round trip, run back to
   * back in the agent's session (nothing else in between), each with the
   * same checks. Stops at the first failure of a command without `tolerate`.
   */
  | {
      op: "browser.batch";
      commands: BrowserBatchCommand[];
      allowedDomains?: string[];
      link?: string;
      /** Protocol 18: as on `browser.act`. */
      desktop?: boolean;
    }
  /** Protocol 17: a JPEG of the page with its elements numbered and boxed (for a judge that sees images). */
  | { op: "browser.capture"; allowedDomains?: string[] }
  /** Protocol 27: start the agent's Chrome before its first command (`desktop`: as on `browser.act`). */
  | { op: "browser.warm"; desktop?: boolean }
  /** Protocol 34: stops a browser profile's Chrome and removes its folder (the profile was deleted). */
  | { op: "browser.profile.delete" }
  /** Protocol 18: starts the agent's desktop; when it runs already, only marks it used (idempotent). */
  | { op: "desktop.session.start" }
  /** Protocol 18: ends the agent's desktop, and its browser on it. */
  | { op: "desktop.session.stop" }
  | { op: "desktop.session.status" }
  /** Protocol 18: answered once the data socket for `streamId` got `stream.ready`. */
  | ({ op: "stream.open" } & StreamOpenRequest)
  /** Protocol 21: what the agent's desktop shows now (it starts when it isn't running). */
  | { op: "desktop.look" }
  /** Protocol 21: one action on the agent's desktop; with `settle`, the screen settles and the answer has a look. */
  | { op: "desktop.act"; action: DesktopAction; settle: boolean }
  /** Protocol 21: a JPEG of the screen, or of a region of it at its own size. */
  | { op: "desktop.capture"; region?: DesktopRegion }
  /** Protocol 21: the apps the agent can start. */
  | { op: "desktop.apps" }
  /** Protocol 25: the text on the agent's screen, read on the computer. */
  | { op: "desktop.text" }
  /** `PERSON_APPS_PROTOCOL`: one `agent-desktop` command on the person's apps; `text` goes in on its stdin. */
  | { op: "apps.run"; command: AppsCommand; args: string[]; text?: string }
  /** Protocol 45: a one-use key the request's agent's Vault values are sealed to (ADR 0144). */
  | { op: "vault.key" }
  /** `requestId` and `publicKey`: what the answer is sealed to (`madePasswordAad`). */
  | { op: "vault.password"; requestId: string; publicKey: string; rules: PasswordRules }
  /** `PHONES_PROTOCOL`: take the phone (or renew the lock) for `holder`, doing nothing else. */
  | ({ op: "phone.claim" } & PhoneTarget)
  /** Let the phone go: `holder.runId`'s lock only, or anyone's with `force` (its owner pressed Stop). */
  | ({ op: "phone.release" } & PhoneTarget & { force?: boolean })
  /** Install an app from `path` (an `.apk`, `.aab`, `.app` or `.ipa` in the agent's folder) and say its id. */
  | ({ op: "phone.install" } & PhoneTarget & { path: string })
  /** Start an installed app by its id (Android package, iOS bundle id). */
  | ({ op: "phone.launch" } & PhoneTarget & { app: string })
  /**
   * Run a Maestro flow (YAML text) on the phone, recording the screen around it with `record`. The video and the
   * log land in the agent's folder (`.agentes/phone/`).
   */
  | ({ op: "phone.flow" } & PhoneTarget & {
        flow: string;
        record?: boolean;
        timeoutSeconds: number;
        env?: Record<string, string>;
      })
  /** Record the screen for `seconds` (at most 170) into the agent's folder. */
  | ({ op: "phone.record" } & PhoneTarget & { seconds: number })
  /** A PNG of the screen into the agent's folder. */
  | ({ op: "phone.screenshot" } & PhoneTarget)
  /** The phone's log: the last `lines`, only `app`'s when given. */
  | ({ op: "phone.logs" } & PhoneTarget & { app?: string; lines: number })
  /**
   * `PHONES_PROTOCOL`: pair an Android phone over Wi-Fi. `start` answers the QR the phone scans (Wireless debugging ›
   * Pair device with QR code); `code` pairs with the six digits and the address the phone shows instead. Either goes
   * on by itself until connected, failed or 2 minutes; `status` says where it is. One at a time: a new one ends the last.
   */
  | { op: "phone.pair.start" }
  | { op: "phone.pair.code"; address: string; code: string }
  | { op: "phone.pair.status"; pairingId: string }
  | { op: "phone.pair.cancel"; pairingId: string }
  /** `REMOTE_PAUSE_PROTOCOL`: pause (until `until`, null: until resumed) or resume, for the person `by`. */
  | { op: "pause.set"; paused: boolean; until?: string | null; by: string }
  /**
   * A phone guide is open and waits for a phone: for the next minute, a Windows runner also looks for a plugged phone
   * Windows has no USB driver for (adb never lists one) and reports it as `no_driver`. From `IPHONE_DEV_MODE_PROTOCOL`
   * a Mac reads its iPhones again and answers once `phones.changed` went out. Older runners answer `bad_request`,
   * which the server ignores.
   */
  | { op: "phone.look" }
  /**
   * `IPHONE_WIFI_PROTOCOL`: the iPhones on this Mac's network that trust it and aren't used yet (`list`), or use one
   * over Wi-Fi from now on (`allow`) or no longer (`forget`). Each answers the list as it is then.
   */
  | { op: "phone.wifi"; action: "list" | "allow" | "forget"; serial?: string }
  /**
   * `KEEP_RUNNING_PROTOCOL`: takes hold `holdId` for the request's agent, or again with these bounds: bound to its
   * program `pid` (one of its own), to its browser (`browser`, open now, always with `until`), and with `until` (ISO)
   * ending then at the latest; `until` alone binds it to that time.
   */
  | { op: "keep.start"; holdId: string; pid?: number; browser?: boolean; until?: string }
  /** Ends hold `holdId`; with `stop`, what it holds too: its program (SIGTERM, SIGKILL 10 s later) or the browser. */
  | { op: "keep.end"; holdId: string; stop?: boolean }
  /** `XCODE_FIX_PROTOCOL`: start a fix (`kind`), or say where the last one stands, or stop it. One at a time. */
  | { op: "xcode.fix"; action: "start" | "status" | "cancel"; kind?: XcodeFixKind }
  /** `CLI_INSTALL_PROTOCOL`: the PATH and the coding CLIs looked up now; `executors.changed` follows a change. */
  | { op: "clis.check" }
  /** `CLI_INSTALL_PROTOCOL`: start an install of `tool`, or say where the last one stands, or stop it. One at a time. */
  | { op: "cli.install"; action: "start" | "status" | "cancel"; tool?: InstallableCli }
  /** `IPHONE_DEV_MODE_PROTOCOL`: open Xcode on this Mac (it shows Developer Mode on a plugged iPhone). */
  | { op: "xcode.open" }
  /** `COMPUTER_SKILLS_PROTOCOL`: the skill folders of the CLIs in the runner's home. */
  | { op: "skills.find" }
  /** `COMPUTER_SKILLS_PROTOCOL`: one of them whole (`isComputerSkillFolder`). */
  | { op: "skills.read"; folder: string }
  /** Protocol 72: measure this computer, see where it stands, stop it, or set the limits a level asks for. */
  | {
      op: "machine.calibrate";
      action: "start" | "status" | "cancel" | "apply";
      /** `start`: the server's id for the measurement (`CalibrationRun.id`); the frame's own `id` is the request's. */
      calibrationId?: string;
      area?: CalibrationArea;
      mode?: CalibrationMode;
      limits?: CalibrationLimits;
    }
  /** `EGRESS_SHARE_PROTOCOL`: one connection to `host`:`port`, its bytes on the data socket `streamId`. */
  | { op: "egress.dial"; streamId: string; host: string; port: number }
  /** `EGRESS_PROXY_PROTOCOL`: this computer now borrows a person's internet (`on`) or no longer does. */
  | { op: "egress.proxy"; on: boolean }
  /**
   * `EGRESS_UPSTREAM_PROTOCOL`: the fixed IP's proxy this computer's web traffic chains to now, or none. Filled by the
   * hub just before it is sent on the socket (never stored in `machine_rpc`).
   */
  | { op: "egress.upstream"; upstream: EgressUpstream | null }
  /** Protocol 76 (ADR doug-0100): native macOS automation (darwin only, behind `access.tools.macAutomation`). */
  | { op: "mac.open_app"; app: string; urlOrFile?: string }
  | { op: "mac.run_shortcut"; name: string; input?: string; timeoutSeconds?: number }
  | { op: "mac.applescript"; app: string; script: string; timeoutSeconds?: number }
  | { op: "mac.clipboard_read" }
  | { op: "mac.clipboard_write"; text: string }
  /** `T3_CODE_PROTOCOL` (ADR doug-0137): headless per-agent T3 Code runtime, account sync, and MCP orchestration. */
  | { op: "t3.status"; accounts?: T3CodeAccountRef[]; ensureRunning?: boolean; includeCapabilities?: boolean }
  | {
      op: "t3.call";
      tool: T3CodeToolName;
      arguments?: Record<string, unknown>;
      accounts?: T3CodeAccountRef[];
      timeoutMs?: number;
    }
  | { op: "t3.stop" }
  /** `CLI_MCP_PROTOCOL`: the coding CLIs' own MCP servers here; `check` runs the CLIs to read each one's state. */
  | { op: "cli_mcp.list"; check?: boolean }
  | ({ op: "cli_mcp.add" } & CliMcpAddInput)
  | ({ op: "cli_mcp.remove" } & CliMcpRemoveInput)
  | ({ op: "cli_mcp.sync" } & CliMcpSyncInput)
) & {
  agent?: AgentScope;
  /** Protocol 34: a `browser.*` op in this browser profile's session instead of the agent's (ADR 0110). */
  profile?: { id: string };
};

/** One command of a `browser.batch` (protocol 17). */
export interface BrowserBatchCommand {
  command: string;
  args: string[];
  timeoutSeconds: number;
  /** Its failure doesn't stop the batch (a wait that may time out, a settle check). */
  tolerate?: boolean;
}

export type MachineOp = MachineRequest["op"];

export const MACHINE_OPS: readonly MachineOp[] = [
  "exec",
  "read",
  "write",
  "list",
  "push",
  "pull",
  "secret",
  "account",
  "task.start",
  "task.status",
  "task.cancel",
  "task.output",
  "brain.turn",
  "brain.steer",
  "brain.route",
  "brain.prewarm",
  "git.sync",
  "mission.worktree",
  "access.request",
  "access.reduce",
  "access.allow",
  "browser.act",
  "browser.stop",
  "browser.stream.start",
  "browser.stream.stop",
  "browser.input",
  "browser.inspect",
  "browser.batch",
  "browser.capture",
  "browser.warm",
  "browser.profile.delete",
  "desktop.session.start",
  "desktop.session.stop",
  "desktop.session.status",
  "stream.open",
  "browser.view.open",
  "desktop.look",
  "desktop.act",
  "desktop.capture",
  "desktop.apps",
  "desktop.text",
  "apps.run",
  "vault.key",
  "vault.password",
  "phone.claim",
  "phone.release",
  "phone.install",
  "phone.launch",
  "phone.flow",
  "phone.record",
  "phone.screenshot",
  "phone.logs",
  "phone.pair.start",
  "phone.pair.code",
  "phone.pair.status",
  "phone.pair.cancel",
  "pause.set",
  "phone.look",
  "phone.wifi",
  "keep.start",
  "keep.end",
  "xcode.fix",
  "clis.check",
  "cli.install",
  "xcode.open",
  "skills.find",
  "skills.read",
  "machine.calibrate",
  "egress.dial",
  "egress.proxy",
  "egress.upstream",
  "mac.open_app",
  "mac.run_shortcut",
  "mac.applescript",
  "mac.clipboard_read",
  "mac.clipboard_write",
  "t3.status",
  "t3.call",
  "t3.stop",
  "cli_mcp.list",
  "cli_mcp.add",
  "cli_mcp.remove",
  "cli_mcp.sync",
];

/** One element inspected in the agent's browser at `(x, y)` (docs/adr/doug-0087-browser-annotation-mode.md). */
export interface BrowserInspectElement {
  tag: string;
  id?: string;
  classes?: string[];
  role?: string;
  accessibleName?: string;
  dataTestId?: string;
  selector: string;
  ancestorChain?: string[];
  text?: string;
  outerHtmlSnippet?: string;
  rect: { x: number; y: number; width: number; height: number };
  styles?: Record<string, string>;
  framework?: {
    kind?: "react" | "vue" | "svelte" | "angular" | "solid" | "web-component" | "unknown";
    component?: string;
    ancestors?: string[];
    source?: { file: string; line?: number; col?: number };
  };
}

/** What each op answers with `ok: true`. */
export interface MachineReplies {
  exec: {
    exitCode: number;
    stdout: string;
    stderr: string;
    timedOut: boolean;
    canceled?: { killed: boolean };
    /** It ran as one merge with no card of its own: in `mergeRepos`, or approved (a saved rule, an agent that never asks). */
    merge?: MergeDone;
    /** `OS_PERMISSIONS_PROTOCOL`: it failed for want of this OS permission, now asked on the computer. */
    permission?: OsPermission;
  };
  /** `base64: null`: no such file. */
  read: { base64: string | null; size: number };
  write: { size: number };
  list: { entries: FileEntry[] };
  /** What was sent: the uploaded name (`report.pdf`, or `folder.zip`), bytes and SHA-256 (hex). */
  push: { name: string; size: number; sha256: string; contentType: string };
  /** What landed at the path: its bytes and SHA-256 (hex). */
  pull: { size: number; sha256: string };
  /**
   * `keypair`: public key, and `sites` from a runner that keeps a `site` target out of its commands; `deliver`/
   * `activate`: size; an older activation may be superseded.
   */
  secret: { publicKey?: string; sites?: boolean; size?: number; superseded?: boolean };
  /**
   * `begin`: what the person needs (`url`; Claude Code: `publicKey`; Codex: `userCode`);
   * `status`: `state` and, when done, `account`; `list`: `accounts`; `code`, `cancel`, `remove`: `{}`.
   */
  account: {
    url?: string;
    userCode?: string;
    publicKey?: string;
    state?: AccountLoginState;
    account?: RunnerAccountInfo;
    accounts?: RunnerAccountInfo[];
    /** `failed`: why, for people. */
    error?: string;
    /** `failed` or `expired`: why, as a code (`ACCOUNT_LOGIN_FAILURES`). */
    code?: AccountLoginFailure;
    /** With `code`: what the CLI itself said, without tokens or the pasted code, cut at a word. */
    message?: string;
  };
  /** `cwd`: where it runs, relative to the agent's folder (`.worktrees/<taskId>` with a branch). */
  "task.start": {
    taskId: string;
    pid: number;
    startedAt: string;
    cwd: string;
    branch?: string;
    command: string;
    /** Protocol 14, with `baseCheck`: commits the base branch has beyond the mission's base (absent: unknown). */
    baseBehind?: number;
  };
  "task.status": { tasks: RunnerTask[] };
  /** `false`: it had already ended. */
  "task.cancel": { canceled: boolean };
  /** Oldest first; `truncated`: the log had more than was read. */
  "task.output": { lines: string[]; truncated: boolean };
  /** `final`: the turn's last event (`done` or `error`), also streamed. */
  "brain.turn": { runId: string; final: WireBrainEvent };
  "brain.steer": BrainSteerReply;
  "brain.route": BrainRouteReply;
  /**
   * `started`: its process starts now; `warm`: one is open already; `busy`: a turn holds it, or every process the
   * agent may keep is at work; `unknown`: no launch of that session kept here (a new one, or long ago).
   */
  "brain.prewarm": { status: "started" | "warm" | "busy" | "unknown" };
  "git.sync": { repos: GitSyncRepo[] };
  /** `remove` answers `{ removed }` (`false`: the folder was already gone). */
  "mission.worktree": Partial<MissionWorktreeEnsured> & { removed?: boolean };
  "access.request": { requestId: string; status: "pending" | "granted" };
  "access.reduce": { access: RunnerAccess };
  "access.allow": { access: RunnerAccess };
  /**
   * `agent-browser`'s own JSON answer: `success: false` with its `error` is a page-level failure (stale ref, covered
   * click). Protocol 45: `code` names a Vault refusal (`VAULT_TYPE_REFUSALS`).
   */
  "browser.act": {
    success: boolean;
    data: unknown;
    error?: string;
    code?: string;
    setup?: BrowserSetup;
    /** Protocol 52: the page size its browser emulates (`agentes:viewport`) after the command; absent at its own. */
    emulated?: NonNullable<BrowserViewport>;
    tabs?: BrowserTabs;
  };
  /** `false`: there was no session. */
  "browser.stop": { stopped: boolean };
  "browser.stream.start": { mode: BrowserStreamMode };
  "browser.stream.stop": { stopped: boolean };
  /** Events sent to the page. */
  /**
   * `failed`: events the browser didn't confirm (absent when all went through). `nowhere`: text went to a page with
   * nothing focused that takes it.
   */
  "browser.input": { accepted: number; failed?: number; nowhere?: boolean };
  /** Result of `browser.inspect` (docs/adr/doug-0087-browser-annotation-mode.md). */
  "browser.inspect": {
    found: boolean;
    element?: BrowserInspectElement;
    url?: string;
    title?: string;
    viewport?: { width: number; height: number; dpr?: number };
  };
  /** One answer per command run, in order: fewer than asked when one failed without `tolerate`. */
  "browser.batch": {
    answers: { success: boolean; data: unknown; error?: string; code?: string }[];
    setup?: BrowserSetup;
    /** As `browser.act`'s, after the batch. */
    emulated?: NonNullable<BrowserViewport>;
    tabs?: BrowserTabs;
  };
  /** `false`: nothing was started (it runs or starts already, a person has the browser, or no room). */
  "browser.warm": { started: boolean; setup?: BrowserSetup };
  "browser.profile.delete": { deleted: boolean };
  /**
   * The page as a JPEG (base64), its size in pixels, the page's size in CSS
   * pixels, and its numbered elements with their boxes (CSS pixels).
   */
  "browser.capture": {
    data: string;
    width: number;
    height: number;
    viewport: { width: number; height: number };
    marks: BrowserCaptureMark[];
    url?: string;
  };
  /** `started`: it wasn't running (a fresh desktop: whatever the agent saw on it before is gone). */
  "desktop.session.start": { display: number; width: number; height: number; startedAt: string; started: boolean };
  /** `false`: it wasn't running. */
  "desktop.session.stop": { stopped: boolean };
  /** `streams`: the agent's open desktop and terminal streams. */
  "desktop.session.status": { running: boolean; startedAt?: string; lastUsedAt?: string; streams: number };
  "stream.open": { opened: true };
  "browser.view.open": { opened: true };
  "desktop.look": DesktopLookReply;
  /** `look` with `settle`; `settled: false`: the screen kept changing until the wait's cap. */
  "desktop.act": { look?: DesktopLookReply; settled?: boolean };
  /**
   * A JPEG (base64) of the screen, or of `region` at its own size; the last look's elements and their boxes,
   * in screen pixels.
   */
  "desktop.capture": {
    data: string;
    width: number;
    height: number;
    screen: { width: number; height: number };
    region: DesktopRegion | null;
    marks: BrowserCaptureMark[];
  };
  /** The apps a person could start from the menu: what `launch` takes, and their names. */
  "desktop.apps": { apps: { id: string; name: string; generic?: string }[] };
  /** The screen's text (trimmed, `DESKTOP_TEXT_MAX` at most), or `same`: the capture didn't change since the last read. */
  "desktop.text": { text: string } | { same: true };
  "apps.run": AppsRunReply;
  /** Protocol 45: the key's id, its public key (raw P-256, base64) and when it stops opening anything (ISO). */
  "vault.key": { vaultKey: { keyId: string; publicKey: string; expiresAt: string } };
  "vault.password": { box: WireSecretBox };
  "phone.claim": { holder: PhoneHolder };
  "phone.release": { released: boolean };
  /** `app`: the installed app's id, when the runner could read it. */
  "phone.install": { app?: string; output: string };
  "phone.launch": { output: string };
  /** Paths are relative to the agent's folder. `video`: with `record`, when the recording held. */
  "phone.flow": { passed: boolean; output: string; seconds: number; video?: string; log?: string };
  "phone.record": { path: string; seconds: number; bytes: number };
  "phone.screenshot": { path: string; width?: number; height?: number };
  "phone.logs": { text: string };
  "phone.pair.start": PhonePairing;
  "phone.pair.code": PhonePairing;
  "phone.pair.status": PhonePairing;
  "phone.pair.cancel": { canceled: boolean };
  "pause.set": { paused: RunnerPause };
  "phone.look": { looking: boolean };
  "phone.wifi": { available: WifiIphone[] };
  "keep.start": { held: true };
  /** `false`: no such hold lived here. */
  "keep.end": { ended: boolean };
  "xcode.fix": { fix: XcodeFix | null };
  "clis.check": { executors: NonNullable<RunnerInfo["executors"]> };
  "cli.install": { install: CliInstall | null };
  "xcode.open": { opened: boolean };
  /** `truncated`: more were there than `COMPUTER_SKILLS_MAX`. */
  "skills.find": { skills: ComputerSkillFolder[]; truncated?: boolean };
  /** Each file from the skill folder, its path inside it and its bytes in base64. */
  "skills.read": { files: { path: string; base64: string }[] };
  /** `limits`: after `apply`, what they are now and what they were. */
  "machine.calibrate": {
    calibration: CalibrationRun | null;
    limits?: { before: CalibrationLimits; after: CalibrationLimits };
  };
  "egress.dial": { connected: true };
  "egress.proxy": { on: boolean };
  "egress.upstream": { on: boolean };
  "mac.open_app": { opened: true; app: string };
  "mac.run_shortcut": { output: string };
  "mac.applescript": { output: string; stderr?: string };
  "mac.clipboard_read": { text: string; truncated?: boolean };
  "mac.clipboard_write": { bytes: number };
  "t3.status": T3CodeStatusReply;
  "t3.call": T3CodeCallReply;
  "t3.stop": T3CodeStopReply;
  "cli_mcp.list": { snapshot: CliMcpSnapshot };
  "cli_mcp.add": CliMcpWriteResult;
  "cli_mcp.remove": CliMcpWriteResult;
  "cli_mcp.sync": CliMcpWriteResult;
}

/** An element numbered on a `browser.capture` image: its ref and box (CSS pixels). */
export interface BrowserCaptureMark {
  ref: string;
  number: number;
  role: string;
  name?: string;
  box: { x: number; y: number; width: number; height: number };
}

/** Error codes the runner reports; the message is for people. */
export type MachineErrorCode =
  | "not_found"
  | "outside_workspace"
  | "exec_disabled"
  | "too_large"
  | "upload_failed"
  /** Protocol 47: a `pull` didn't land; its message says why, for people. */
  | "pull_failed"
  /**
   * `task.start` beyond the runner's concurrent tasks (`maxConcurrentTasks`); `brain.turn` while the computer
   * has no room for one more turn (ADR 0025 §5, admission). Try again later.
   */
  | "no_slot"
  /** Protocol 9: the owner paused this computer; nothing new starts until it resumes. */
  | "paused"
  /**
   * `brain.turn` while the runner waits to restart into its new version (ADR doug-0005): the turns already running
   * finish first, and this one starts on the new runner, a few seconds later. Try again soon.
   */
  | "restarting"
  /**
   * Protocol 10: the path is outside every folder this agent may use, or the tool is off on the machine. Also
   * `exec` and a `shell` task's `task.start` that the command policy never runs here, approved or not (a push our
   * git proxy refuses): the message says where to go instead (`policyRefusal`).
   */
  | "not_allowed"
  /** Protocol 12: the agent browser can't run here (no binary, no Chrome, too many sessions); the message says why. */
  | "browser_unavailable"
  /** Protocol 14: `mission.worktree` `ensure` with `baseSha` found neither the folder nor the branch. */
  | "branch_missing"
  /**
   * Protocol 14: `mission.worktree` on a folder that is in no git repository at
   * all (the mission works in it with no branch). A folder inside a repository
   * whose top level is outside the agent's folder is `outside_workspace`.
   */
  | "not_git"
  /**
   * The agent's browser isn't open (never opened, idle shutdown, Stop): a
   * stream can't start until a command opens it. Older runners say
   * `bad_request` instead.
   */
  | "browser_closed"
  /**
   * Protocol 18: desktops can't run on this computer at all; the message says what is missing. Protocol 21:
   * desktop use can't run here either, or the agent's desktop went away mid-use (it starts again on the next one).
   */
  | "desktop_unavailable"
  /** Protocol 18: the agent's desktop isn't running (a viewer never starts it). */
  | "desktop_off"
  /** Protocol 18: the computer already runs as many desktops as its memory allows. */
  | "desktop_busy"
  | "terminal_unavailable"
  /** Protocol 18: the agent's (or the computer's) streams of that kind are at their cap. */
  | "too_many_streams"
  /**
   * The agent's process on the computer went away while the request ran (its worker stopped, the runner is
   * stopping): it may have stopped partway. Older servers read it like `internal`.
   */
  | "dropped"
  /**
   * `exec` and a `shell` task's `task.start`: the command policy holds the command for a person's approval (a
   * push to the default branch, a deploy); the message says why and what the agent can do. Nothing ran.
   */
  | "approval_needed"
  /**
   * Protocol 50: this runner can't do it the way it was asked (a Claude sign-in `method` it can't use here); the
   * message says why. Older servers read it like `internal`.
   */
  | "unsupported"
  /** `PHONES_PROTOCOL`: the host doesn't see this phone now (unplugged, adb restarted). */
  | "phone_missing"
  /** Another holder has the phone; the message names it. */
  | "phone_busy"
  /** The phone needs its person first (locked, not trusted, Developer Mode off); the message says what to do. */
  | "phone_not_ready"
  /** A tool the op needs isn't on the computer and couldn't be fetched (adb, Maestro, scrcpy, Xcode); the message says which. */
  | "tool_missing"
  /** Protocol 76 (ADR doug-0100): physical mouse or keyboard input on a Mac paused the agent's desktop session. */
  | "user_interrupted"
  | "bad_request"
  | "internal";

/** Server → runner. */
export type ServerFrame =
  | {
      type: "welcome";
      machineId: string;
      name: string;
      heartbeatMs: number;
      /** Only the workspace’s managed computer observes its agents’ public route. */
      observeEgress?: boolean;
      /**
       * `EGRESS_SHARE_PROTOCOL`, the workspace's managed computer alone: it offers its network guard a local SOCKS5
       * socket whose connections go out through a computer a person lent (ADR 0237).
       */
      egressRelay?: boolean;
      /** `EGRESS_PROXY_PROTOCOL`: this computer borrows a person's internet through its loopback proxy (ADR 0237). */
      egressProxy?: boolean;
      /** `EGRESS_UPSTREAM_PROTOCOL`: the fixed IP's proxy its web traffic chains to (docs/adr/doug-0075-ip-fixo.md). */
      egressUpstream?: EgressUpstream;
      /**
       * The server runs each `mcp.call` once per `callId` and answers a copy with the first answer: a call cut by
       * a reconnect may be sent again. Absent (older servers): sent again it would run twice.
       */
      mcpOnce?: boolean;
      /**
       * The runner bundle this server hands out (`/runner/<name>.mjs`, its SHA-256 in hex). A runner installed with
       * the terminal's command that runs another restarts into it at a stopping point
       * (docs/adr/doug-0164-runner-updates-itself.md). Absent where the server has no bundle (development, tests).
       */
      runner?: { sha256: string };
    }
  | ({ type: "request"; id: string } & MachineRequest)
  | { type: "cancel"; id: string }
  | { type: "ping"; at: number }
  /** The server stored this task's `task.done`: the runner stops re-sending it. */
  | { type: "task.ack"; taskId: string }
  /** Protocol 5: the answer to an `mcp.call` (the text the executor's tool call returns). */
  | {
      type: "mcp.result";
      callId: string;
      ok: true;
      text: string;
      /** `MCP_IMAGES_PROTOCOL`: pictures (PNG, JPEG, GIF, WebP) and PDFs the tool returned, base64. */
      images?: { mediaType: string; data: string; name?: string }[];
    }
  | { type: "mcp.result"; callId: string; ok: false; error: { code: string; message: string } }
  /** Protocol 8: the answer to an `mcp.list`: the tools this run may use (JSON Schemas simplified for the CLIs). */
  | { type: "mcp.tools"; callId: string; ok: true; tools: McpToolInfo[] }
  | { type: "mcp.tools"; callId: string; ok: false; error: { code: string; message: string } }
  /**
   * Protocol 9: the agents of the organization that use this machine (pointed
   * at it), sent after `welcome` and again whenever the list or a name/look
   * changes. The runner shows them in the desktop app.
   */
  | { type: "agents"; agents: MachineAgent[]; deleted?: string[] }
  /**
   * Protocol 12: a request for help or a person in control in an agent's
   * browser started, changed or ended (`handoff: null`); sent again on
   * reconnect for the ones still open. The desktop app shows it. Older
   * runners ignore it.
   */
  | { type: "browser.handoff"; agentId: string; handoff: BrowserHandoffInfo | null }
  /** The server closes after sending this (bad token, revoked, outdated runner). */
  | { type: "refused"; reason: "invalid_token" | "revoked" | "outdated" | "replaced"; message: string };

/** Runner → server. */
export type RunnerFrame =
  | ({ type: "hello"; token: string } & RunnerInfo)
  | { type: "output"; id: string; stream: "stdout" | "stderr"; chunk: string }
  | { type: "result"; id: string; ok: true; data: unknown }
  | { type: "result"; id: string; ok: false; error: { code: MachineErrorCode; message: string } }
  /**
   * Protocol 22: `load` after each new sample (absent until the first, and while it hasn't changed);
   * protocol 23: `browserTraffic` the same way.
   */
  | {
      type: "pong";
      at: number;
      load?: MachineLoad;
      browserTraffic?: BrowserTraffic;
      egress?: MachineEgress;
      networkTransition?: MachineNetworkTransition | null;
    }
  /** A task's progress: a human last line, files it touched, or elapsed time (throttled). */
  | {
      type: "task.event";
      taskId: string;
      kind: "line" | "files" | "progress";
      line?: string;
      files?: string[];
      seconds?: number;
      /** Protocol 6: a pull request URL seen in the task's output (`gh pr create`, a tool result). */
      prUrl?: string;
    }
  | ({ type: "task.done" } & TaskDone)
  /**
   * Protocol 5: the executor of a mission task called a tool of the local
   * `agentes` MCP server. The server checks the task belongs to this machine
   * and to a mission, runs the tool and answers `mcp.result`.
   */
  | {
      type: "mcp.call";
      callId: string;
      taskId: string;
      tool: string;
      args: Record<string, unknown>;
      /** Protocol 8: the server-issued token of the task or run (ADR 0032); without it, the legacy mission path. */
      token?: string;
    }
  /** Protocol 8: the bridge asks which tools this run may use (`tools/list`); answered with `mcp.tools`. */
  | { type: "mcp.list"; callId: string; taskId: string; token: string }
  /** Protocol 8: one event of a running `brain.turn`. */
  | { type: "brain.event"; runId: string; event: WireBrainEvent }
  /** Protocol 8: a `brain.turn` sent its last event. */
  | { type: "brain.done"; runId: string }
  /** Protocol 9: the pause state changed on the machine (paused, resumed, new `until`). */
  | { type: "runner.state"; paused: RunnerPause }
  /** Protocol 10: what the machine allows changed (the person granted, removed, or turned a tool on or off). */
  | { type: "access.changed"; access: RunnerAccess }
  /**
   * Protocol 13: the accounts on the machine changed (signed in or removed from the desktop app, a sign-in
   * done, a status changed). Protocol 19: or their usage did (`ownUsage`: the computer's own sign-ins').
   */
  | { type: "accounts.changed"; accounts: RunnerAccountInfo[]; ownUsage?: OwnPlanUsage }
  /** Protocol 41: the coding CLIs found changed since `hello` (`hello.executors`, whole). */
  | { type: "executors.changed"; executors: NonNullable<RunnerInfo["executors"]> }
  /** `EGRESS_UPSTREAM_PROTOCOL`: the fixed IP's proxy failed several connections in a row here. */
  | { type: "egress.upstream_failed" }
  /** What `hello.toolchains` said changed (an Apple team found, Xcode updated), whole. An older server drops it. */
  | { type: "toolchains.changed"; toolchains: RunnerToolchains }
  /**
   * `OS_PERMISSIONS_PROTOCOL`: the permissions it waits on changed (one asked, one allowed), whole. `allowed`: the
   * ones that just ended because the person allowed them, so the agents that waited go on. An older runner omits it.
   */
  | { type: "permissions.changed"; permissions: PermissionNeed[]; allowed?: OsPermission[] }
  /** `PHONES_PROTOCOL`: the phones it reaches changed (one came or went, a state or a holder changed), whole. */
  | { type: "phones.changed"; phones: RunnerPhone[] }
  /**
   * Protocol 10: the person answered an `access.request` on the machine (or it
   * expired). `granted` also comes with an `access.changed`.
   */
  | {
      type: "access.decided";
      requestId: string;
      decision: "granted" | "denied" | "expired";
      /** Granted for this agent only, or for every agent of the organization on this machine. */
      scope?: "agent" | "all";
    }
  /** Protocol 12: one image of an agent's browser while its stream is on (newest wins; the server never stores it). */
  | { type: "browser.frame"; agentId: string; seq: number; data: string; metadata: BrowserFrameMetadata }
  /** Protocol 12: an agent's stream stopped on the machine (asked, session closed, error). */
  | { type: "browser.stream.ended"; agentId: string; reason: "stopped" | "closed" | "error"; message?: string }
  /**
   * Where the agent's pointer goes on its browser's page, said as the gesture starts so whoever watches sees it
   * arrive before the page changes (ADR 0040 §7.2). An older server drops it: nothing asks for it.
   */
  | ({ type: "browser.pointer"; agentId: string } & AgentPointer)
  /** The same on the agent's desktop (ADR 0062), in the screen's pixels: desktop use, and its browser's window there. */
  | ({ type: "desktop.pointer"; agentId: string } & AgentPointer)
  /** `KEEP_RUNNING_PROTOCOL`: a hold ended on the computer by itself (the next `hello` says so again). */
  | { type: "keep.ended"; holdId: string; reason: HoldEnd };

/** A tool as `mcp.tools` lists it (what MCP `tools/list` returns). */
export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** MCP's own `_meta`, passed to the CLI as is (`MCP_ALWAYS_LOAD`). */
  _meta?: Record<string, unknown>;
}

/**
 * A tool's `_meta` key Claude Code reads: listed with its schema from the first round, never behind its ToolSearch.
 * The runner sets it on the tools every run reaches for; the server on what one kind of run needs at once.
 */
export const MCP_ALWAYS_LOAD = "anthropic/alwaysLoad";

/** Most tools one `mcp.tools` frame carries. */
export const MCP_TOOLS_MAX = 200;

/**
 * Largest `mcp.call` arguments (JSON characters): a source file written whole through a connector's tool
 * (`create_or_update_file`) fits. At most 3 MB in UTF-8, so the frame stays inside `MAX_FRAME_BYTES`.
 */
export const MCP_ARGS_MAX_CHARS = 1024 * 1024;

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isString = (v: unknown): v is string => typeof v === "string";
const cut = (v: unknown, max: number) => (isString(v) ? v.slice(0, max) : undefined);
const fileList = (v: unknown) =>
  Array.isArray(v)
    ? v
        .filter(isString)
        .slice(0, TASK_LIMITS.files)
        .map((p) => p.slice(0, TASK_LIMITS.filePath))
    : undefined;
const finite = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
/** A full or short git commit id (lowercase hex). */
export const isSha = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{7,64}$/.test(v);

/** What a phones report may carry: the host's own word only, so each field is bounded here. */
export const PHONE_LIMITS = { phones: 32, serial: 200, model: 100, name: 80, osVersion: 40, label: 200 };
const PHONE_STATES: readonly PhoneState[] = ["ready", "needs_you", "preparing", "unsupported"];
const PHONE_KINDS: readonly PhoneKind[] = ["device", "emulator", "simulator"];
const TOOLCHAINS: readonly (keyof RunnerToolchains)[] = [
  "git",
  "java",
  "androidSdk",
  "adb",
  "scrcpy",
  "maestro",
  "xcode",
  "appleTeam",
  "appleAccount",
  "xcodeSdk",
  "xcodeBlocked",
  "node",
  "podman",
];
const idOrNull = (v: unknown) => (isString(v) && v.length <= 64 ? v : null);

function parsePhoneHolder(v: unknown): PhoneHolder | null {
  if (!isObject(v) || !isString(v.since) || !Number.isFinite(Date.parse(v.since))) return null;
  const label = cut(v.label, PHONE_LIMITS.label);
  return {
    runId: idOrNull(v.runId),
    agentId: idOrNull(v.agentId),
    userId: idOrNull(v.userId),
    ...(label ? { label } : {}),
    since: v.since.slice(0, 40),
  };
}

/** `hello.phones` / `phones.changed`: each phone checked, the rest dropped. */
export function parsePhones(v: unknown[]): RunnerPhone[] {
  const out: RunnerPhone[] = [];
  for (const p of v.slice(0, PHONE_LIMITS.phones)) {
    if (!isObject(p) || (p.platform !== "android" && p.platform !== "ios")) continue;
    if (!isString(p.serial) || !p.serial || p.serial.length > PHONE_LIMITS.serial) continue;
    const state = PHONE_STATES.find((s) => s === p.state);
    if (!state) continue;
    const name = cut(p.name, PHONE_LIMITS.name);
    const width = finite(isObject(p.screen) ? p.screen.width : undefined);
    const height = finite(isObject(p.screen) ? p.screen.height : undefined);
    const battery = finite(p.battery);
    const transport = (["usb", "wifi", "local"] as const).find((t) => t === p.transport);
    const power = (["ac", "battery"] as const).find((t) => t === p.power);
    out.push({
      platform: p.platform,
      serial: p.serial,
      kind: PHONE_KINDS.find((k) => k === p.kind) ?? "device",
      model: cut(p.model, PHONE_LIMITS.model) ?? "",
      ...(name ? { name } : {}),
      osVersion: cut(p.osVersion, PHONE_LIMITS.osVersion) ?? "",
      state,
      ...(isString(p.reason) && /^[a-z_]{1,40}$/.test(p.reason) ? { reason: p.reason as PhoneReason } : {}),
      ...(transport ? { transport } : {}),
      ...(width !== undefined && height !== undefined ? { screen: { width, height } } : {}),
      ...(isString(p.abi) ? { abi: p.abi.slice(0, 40) } : {}),
      ...(power ? { power } : {}),
      ...(battery !== undefined && battery >= 0 && battery <= 100 ? { battery } : {}),
      holder: parsePhoneHolder(p.holder),
    });
  }
  return out;
}

const HOLD_ENDS: readonly HoldEnd[] = ["exited", "expired"];
/** A hold's id (a UUID), as the server makes them. */
export const isUuid = (v: unknown): v is string =>
  isString(v) && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
/** Most holds one `hello` lists, live and ended alike. */
const HELLO_HOLDS = 500;

/** `hello.holds`: hold ids, each ended one with a reason we know; the rest dropped. */
export function parseHolds(v: Record<string, unknown>): RunnerHolds {
  const live = Array.isArray(v.live) ? v.live.filter(isUuid).slice(0, HELLO_HOLDS) : [];
  const ended = (Array.isArray(v.ended) ? v.ended : []).slice(0, HELLO_HOLDS).flatMap((e) => {
    const reason = isObject(e) ? HOLD_ENDS.find((r) => r === e.reason) : undefined;
    return isObject(e) && isUuid(e.id) && reason ? [{ id: e.id, reason }] : [];
  });
  return { live, ended };
}

/** `hello.toolchains`: known tools only, each a short version string. */
export function parseToolchains(v: Record<string, unknown>): RunnerToolchains {
  const out: RunnerToolchains = {};
  for (const key of TOOLCHAINS) {
    const value = cut(v[key], 100);
    if (value) (out as Record<string, string>)[key] = value;
  }
  if (out.appleAccount && !["team", "no_team", "none"].includes(out.appleAccount)) delete out.appleAccount;
  if (out.xcodeBlocked && !(XCODE_BLOCKED as readonly string[]).includes(out.xcodeBlocked)) delete out.xcodeBlocked;
  return out;
}

/** Protocol 14: `task.start`'s `baseBehind` (a count of commits; absent when the runner couldn't tell). */
export function parseBaseBehind(data: unknown): number | undefined {
  const n = isObject(data) ? data.baseBehind : undefined;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** Protocol 14: a `mission.worktree` `ensure` answer, checked (null when it isn't one). */
export function parseMissionWorktreeEnsured(data: unknown): MissionWorktreeEnsured | null {
  if (!isObject(data) || !isString(data.path) || !isString(data.branch) || typeof data.created !== "boolean") {
    return null;
  }
  return {
    path: data.path.slice(0, 500),
    branch: data.branch.slice(0, 200),
    baseBranch: isString(data.baseBranch) ? data.baseBranch.slice(0, 200) : "",
    baseSha: isSha(data.baseSha) ? data.baseSha : "",
    created: data.created,
    dirty: data.dirty === true,
    setupCommand: isString(data.setupCommand) && data.setupCommand.trim() ? data.setupCommand.slice(0, 2000) : null,
    copied: Array.isArray(data.copied)
      ? data.copied
          .filter(isString)
          .slice(0, 100)
          .map((p) => p.slice(0, 300))
      : [],
  };
}

/** `task.done.denials`: at most `TASK_LIMITS.denials`, each cut, duplicates dropped. */
const denialList = (v: unknown): TaskDenial[] => {
  if (!Array.isArray(v)) return [];
  const out: TaskDenial[] = [];
  for (const d of v) {
    if (!isObject(d) || !isString(d.command) || !d.command.trim()) continue;
    const tool = isString(d.tool) && d.tool ? d.tool.slice(0, 64) : "Bash";
    const command = d.command.trim().slice(0, TASK_LIMITS.denial);
    if (out.some((x) => x.tool === tool && x.command === command)) continue;
    out.push({ tool, command });
    if (out.length >= TASK_LIMITS.denials) break;
  }
  return out;
};

/** `cursor`'s `models` (protocol 36), cut to `CURSOR_MODEL_LIMITS`; ids are short words only. */
export function parseCursorModels(v: unknown): CursorModelInfo[] {
  if (!Array.isArray(v)) return [];
  const out: CursorModelInfo[] = [];
  for (const m of v) {
    if (!isObject(m) || !isString(m.id) || !/^[\w.:/-]{1,80}$/.test(m.id)) continue;
    if (out.some((x) => x.id === m.id)) continue;
    const label = isString(m.label) ? m.label.replace(/\s+/g, " ").trim().slice(0, CURSOR_MODEL_LIMITS.label) : "";
    out.push({
      id: m.id,
      ...(label ? { label } : {}),
      ...(m.inPlan === true ? { inPlan: true } : {}),
      ...(m.free === true ? { free: true } : {}),
    });
    if (out.length >= CURSOR_MODEL_LIMITS.models) break;
  }
  return out;
}

/**
 * `hello.executors`: only `claude`, `codex`, `cursor`, `opencode`, `grok`, `antigravity`, `devin` and `kiro`, each with a short version
 * line (and Claude Code's login), and `broken`: the error line of each of them that is there and can't start.
 */
export function parseExecutors(v: Record<string, unknown>): NonNullable<RunnerInfo["executors"]> {
  const out: NonNullable<RunnerInfo["executors"]> = {};
  const word = (x: unknown) => (isString(x) && /^[\w.-]{1,40}$/.test(x) ? x : undefined);
  for (const name of CLI_NAMES) {
    const e = v[name];
    if (!isObject(e) || !isString(e.version)) continue;
    const authMethod = word(e.authMethod);
    const plan = word(e.plan);
    const print = (x: unknown) => (name === "claude" && isString(x) && OWN_SIGN_IN_PRINT.test(x) ? x : undefined);
    const account = print(e.account);
    const accountOrg = account ? print(e.accountOrg) : undefined;
    const path = name === "codex" && isString(e.path) && /^[^\0\r\n]{1,500}$/.test(e.path) ? e.path : undefined;
    out[name] = {
      version: e.version.replace(/\s+/g, " ").trim().slice(0, 80),
      ...(path ? { path } : {}),
      ...(typeof e.loggedIn === "boolean" ? { loggedIn: e.loggedIn } : {}),
      ...(authMethod ? { authMethod } : {}),
      ...(plan ? { plan } : {}),
      ...(account ? { account } : {}),
      ...(accountOrg ? { accountOrg } : {}),
    };
    const models = name === "claude" || name === "codex" ? [] : parseCursorModels(e.models);
    if (models.length) out[name] = { ...out[name], models } as RunnerExecutorInfo;
  }
  if (isObject(v.broken)) {
    const broken: Partial<Record<CliName, string>> = {};
    for (const name of CLI_NAMES) {
      const said = v.broken[name];
      if (!out[name] && isString(said)) broken[name] = said.replace(/\s+/g, " ").trim().slice(0, CLI_ERROR_MAX);
    }
    if (Object.keys(broken).length) out.broken = broken;
  }
  return out;
}

/** The longest error line `executors.broken` keeps for a CLI. */
export const CLI_ERROR_MAX = 300;
/** `executors.broken.claude` on Windows when Git for Windows, which Claude Code needs there, isn't on the computer. */
export const CLI_GIT_MISSING = "git_missing";

/** `hello.accounts` (protocol 13): at most `MAX_MACHINE_ACCOUNTS`, ids and kinds checked, short words only. */
export function parseAccounts(v: unknown[]): RunnerAccountInfo[] {
  const out: RunnerAccountInfo[] = [];
  for (const a of v.slice(0, MAX_MACHINE_ACCOUNTS)) {
    if (!isObject(a) || !isAccountId(a.id) || !isAccountKind(a.kind)) continue;
    const email = isString(a.email) && a.email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(a.email) ? a.email : undefined;
    const plan = isString(a.plan) && /^[\w.-]{1,40}$/.test(a.plan) ? a.plan : undefined;
    const usage = parsePlanUsage(a.usage);
    const provider = isPlanProviderWord(a.provider) ? a.provider : undefined;
    const keyHint = isString(a.keyHint) && /^[\x21-\x7e]{1,4}$/.test(a.keyHint) ? a.keyHint : undefined;
    const providerOrgId = providerOrgIdOf(a.providerOrgId);
    const orgName = providerOrgNameOf(a.orgName);
    out.push({
      id: a.id,
      kind: a.kind,
      loggedIn: a.loggedIn === true,
      ...(email ? { email } : {}),
      ...(plan ? { plan } : {}),
      ...(usage ? { usage } : {}),
      ...(provider ? { provider } : {}),
      ...(keyHint ? { keyHint } : {}),
      ...(a.shared === true ? { shared: true } : {}),
      ...(isAuthMethod(a.authMethod) ? { authMethod: a.authMethod } : {}),
      ...(a.statusUnknown === true ? { statusUnknown: true as const } : {}),
      ...(providerOrgId ? { providerOrgId } : {}),
      ...(orgName ? { orgName } : {}),
    });
  }
  return out;
}

const isoOf = (v: unknown) =>
  isString(v) && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined;

/** A usage snapshot (protocol 19), checked: known window kinds only, percentages 0–100, short labels. */
export function parsePlanUsage(v: unknown): PlanUsage | undefined {
  if (!isObject(v) || !Array.isArray(v.windows)) return undefined;
  const at = isoOf(v.at);
  if (!at) return undefined;
  const windows: PlanWindow[] = [];
  for (const w of v.windows.slice(0, PLAN_USAGE_LIMITS.windows)) {
    const kind = isObject(w) ? PLAN_WINDOW_KINDS.find((k) => k === w.kind) : undefined;
    const used = isObject(w) ? finite(w.usedPercent) : undefined;
    if (!isObject(w) || !kind || used === undefined) continue;
    const label = isString(w.label)
      ? w.label
          .replace(/\p{Cc}/gu, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, PLAN_USAGE_LIMITS.label)
      : "";
    const resetsAt = isoOf(w.resetsAt);
    windows.push({
      kind,
      ...(label ? { label } : {}),
      usedPercent: Math.round(Math.min(100, Math.max(0, used))),
      ...(resetsAt ? { resetsAt } : {}),
    });
  }
  return {
    windows,
    ...(v.limited === true ? { limited: true } : {}),
    source: v.source === "probe" ? "probe" : "turn",
    at,
  };
}

/** `ownUsage` (protocol 19): one snapshot per brain at most. */
export function parseOwnUsage(v: unknown): OwnPlanUsage | undefined {
  if (!isObject(v)) return undefined;
  const out: OwnPlanUsage = {};
  for (const kind of ACCOUNT_KINDS) {
    const usage = parsePlanUsage(v[kind]);
    if (usage) out[kind] = usage;
  }
  return out;
}

const cutJson = (v: unknown, max: number): unknown => {
  try {
    const text = JSON.stringify(v ?? null);
    return text.length <= max ? v : { truncated: text.slice(0, max) };
  } catch {
    return null;
  }
};

/** One `brain.event` event, checked and cut; null when it isn't one. */
export function parseBrainEvent(v: unknown): WireBrainEvent | null {
  if (!isObject(v) || !isString(v.type)) return null;
  const num = (x: unknown) => Math.max(0, Math.round(finite(x) ?? 0));
  switch (v.type) {
    case "text_delta":
      return isString(v.text) ? { type: "text_delta", text: v.text.slice(0, BRAIN_LIMITS.delta) } : null;
    case "reasoning_delta":
      return isString(v.text) ? { type: "reasoning_delta", text: v.text.slice(0, BRAIN_LIMITS.delta) } : null;
    case "tool_call": {
      if (!isString(v.id) || !isString(v.name)) return null;
      const ex = isObject(v.executed) && isString(v.executed.content) ? v.executed : null;
      return {
        type: "tool_call",
        id: v.id.slice(0, 128),
        name: v.name.slice(0, BRAIN_LIMITS.toolName),
        input: cutJson(v.input, BRAIN_LIMITS.toolText),
        ...(ex
          ? {
              executed: {
                content: String(ex.content).slice(0, BRAIN_LIMITS.toolText),
                ...(ex.isError === true ? { isError: true } : {}),
              },
            }
          : {}),
      };
    }
    case "usage":
      return {
        type: "usage",
        input: num(v.input),
        output: num(v.output),
        source: v.source === "api" ? "api" : "plan",
        ...(isString(v.model) ? { model: v.model.slice(0, 100) } : {}),
        ...(num(v.cacheRead) > 0 ? { cacheRead: num(v.cacheRead) } : {}),
        ...(num(v.cacheWrite) > 0 ? { cacheWrite: num(v.cacheWrite) } : {}),
        ...(num(v.calls) > 0 ? { calls: num(v.calls) } : {}),
        ...(num(v.maxUncached) > 0 ? { maxUncached: num(v.maxUncached) } : {}),
        ...(num(v.maxContext) > 0 ? { maxContext: num(v.maxContext) } : {}),
        ...(num(v.lastContextTokens) > 0 ? { lastContextTokens: num(v.lastContextTokens) } : {}),
        ...(num(v.contextWindow) > 0 ? { contextWindow: num(v.contextWindow) } : {}),
      };
    case "limit":
      return { type: "limit", ...(isString(v.resetsAt) ? { resetsAt: v.resetsAt.slice(0, 40) } : {}) };
    case "done": {
      if (!isString(v.text)) return null;
      const session = isObject(v.session) && isString(v.session.id) ? { id: v.session.id.slice(0, 64) } : undefined;
      // A runner reports these itself: past a day it is a wrong clock, not a slow start, and would skew the percentiles.
      const DAY_MS = 86_400_000;
      const ms = (x: unknown) =>
        finite(x) !== undefined && (x as number) >= 0 && (x as number) <= DAY_MS ? Math.round(x as number) : undefined;
      const t = isObject(v.timings) && typeof v.timings.warm === "boolean" ? v.timings : null;
      const initMs = ms(t?.initMs);
      const firstEventMs = ms(t?.firstEventMs);
      return {
        type: "done",
        text: v.text.slice(0, BRAIN_LIMITS.doneText),
        ...(session ? { session } : {}),
        ...(t
          ? {
              timings: {
                warm: t.warm as boolean,
                ...(initMs !== undefined ? { initMs } : {}),
                ...(firstEventMs !== undefined ? { firstEventMs } : {}),
              },
            }
          : {}),
      };
    }
    case "error":
      if (!isString(v.code)) return null;
      return {
        type: "error",
        code: v.code.slice(0, 64),
        message: (isString(v.message) ? v.message : "").slice(0, BRAIN_LIMITS.message),
        ...(typeof v.retryable === "boolean" ? { retryable: v.retryable } : {}),
        ...(typeof v.worked === "boolean" ? { worked: v.worked } : {}),
        ...(isProviderFailureCause(v.cause) ? { cause: v.cause } : {}),
        ...(Number.isInteger(v.httpStatus) && (v.httpStatus as number) >= 100 && (v.httpStatus as number) <= 599
          ? { httpStatus: v.httpStatus as number }
          : {}),
      };
    case "steer_read": {
      if (!Array.isArray(v.uuids)) return null;
      const uuids = v.uuids
        .filter(isString)
        .slice(0, STEER_LIMITS.messages * 4)
        .map((u) => u.slice(0, 64));
      return uuids.length ? { type: "steer_read", uuids } : null;
    }
    case "turn_started":
      return { type: "turn_started" };
    case "speed_fallback":
      return { type: "speed_fallback", message: (isString(v.message) ? v.message : "").slice(0, BRAIN_LIMITS.message) };
    case "tool_started":
      return isString(v.id) && isString(v.name)
        ? { type: "tool_started", id: v.id.slice(0, 128), name: v.name.slice(0, BRAIN_LIMITS.toolName) }
        : null;
    case "file":
      return isString(v.path) && v.path.length > 0 && v.path.length <= 1024 ? { type: "file", path: v.path } : null;
    case "stalled": {
      const phase = BRAIN_STALL_PHASES.find((p) => p === v.phase);
      if (!phase) return null;
      return {
        type: "stalled",
        phase,
        ...(isString(v.tool) && v.tool ? { tool: v.tool.slice(0, BRAIN_LIMITS.toolName) } : {}),
        ...(isString(v.label) && v.label ? { label: v.label.slice(0, 200) } : {}),
        silentMs: num(v.silentMs),
        resumed: v.resumed === true,
      };
    }
    case "plan": {
      const items = brainPlanItems(v.items);
      return items ? { type: "plan", items } : null;
    }
    case "provider_retry": {
      const attempt = Math.round(finite(v.attempt) ?? 0);
      if (attempt < 1) return null;
      return {
        type: "provider_retry",
        attempt,
        ...(num(v.delayMs) > 0 ? { delayMs: num(v.delayMs) } : {}),
        ...(isString(v.error) && v.error ? { error: v.error.slice(0, 200) } : {}),
      };
    }
    case "compaction": {
      const status = BRAIN_COMPACTION_STATUSES.find((s) => s === v.status);
      if (!status) return null;
      const trigger = BRAIN_COMPACTION_TRIGGERS.find((t) => t === v.trigger);
      const usedTokens =
        finite(v.usedTokens) !== undefined && (v.usedTokens as number) >= 0
          ? Math.round(v.usedTokens as number)
          : undefined;
      return {
        type: "compaction",
        status,
        ...(trigger ? { trigger } : {}),
        ...(usedTokens !== undefined ? { usedTokens } : {}),
        ...(num(v.contextWindow) > 0 ? { contextWindow: num(v.contextWindow) } : {}),
        ...(isString(v.reason) && v.reason ? { reason: v.reason.slice(0, 200) } : {}),
      };
    }
    default:
      return null;
  }
}

/** A journal entry from `hello` or `task.status`; null when malformed. */
export function parseRunnerTask(v: unknown): RunnerTask | null {
  if (!isObject(v) || !isString(v.taskId) || !isString(v.agentId) || !isString(v.startedAt)) return null;
  const status = (["running", "done", "interrupted"] as const).find((s) => s === v.status);
  if (!status) return null;
  const exitCode = v.exitCode === null ? null : finite(v.exitCode);
  return {
    taskId: v.taskId.slice(0, 64),
    agentId: v.agentId.slice(0, 64),
    status,
    ...(finite(v.pid) !== undefined ? { pid: finite(v.pid) } : {}),
    startedAt: v.startedAt.slice(0, 40),
    ...(isString(v.endedAt) ? { endedAt: v.endedAt.slice(0, 40) } : {}),
    ...(exitCode !== undefined ? { exitCode } : {}),
    ...(v.signal === null || isString(v.signal) ? { signal: v.signal === null ? null : v.signal.slice(0, 20) } : {}),
    ...(finite(v.seconds) !== undefined ? { seconds: finite(v.seconds) } : {}),
    ...(isString(v.lastLine) ? { lastLine: v.lastLine.slice(0, TASK_LIMITS.line) } : {}),
    ...(fileList(v.files) ? { files: fileList(v.files) } : {}),
  };
}

/** Parses a runner frame (server side); null when it isn't one. */
export function parseRunnerFrame(raw: string): RunnerFrame | null {
  if (raw.length > MAX_FRAME_BYTES) return null;
  let f: unknown;
  try {
    f = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(f)) return null;
  switch (f.type) {
    case "hello": {
      if (!isString(f.token) || !isString(f.version) || typeof f.protocol !== "number") return null;
      const paused = parsePause(f.paused);
      const access = parseAccess(f.access);
      const size = parseMachineSize(f.size);
      return {
        type: "hello",
        token: f.token,
        version: f.version.slice(0, 40),
        protocol: f.protocol,
        os: (["linux", "darwin", "windows"] as const).find((o) => o === f.os) ?? "other",
        arch: isString(f.arch) ? f.arch.slice(0, 40) : "",
        hostname: isString(f.hostname) ? f.hostname.slice(0, 200) : "",
        workspace: isString(f.workspace) ? f.workspace.slice(0, 500) : "",
        exec: f.exec !== false,
        ...(isObject(f.executors) ? { executors: parseExecutors(f.executors) } : {}),
        ...(Array.isArray(f.tasks)
          ? {
              tasks: f.tasks
                .slice(0, TASK_LIMITS.tasks)
                .map(parseRunnerTask)
                .filter((t): t is RunnerTask => t !== null),
            }
          : {}),
        ...(paused ? { paused } : {}),
        ...(access ? { access } : {}),
        ...(isObject(f.browser) ? { browser: parseBrowserInfo(f.browser) } : {}),
        ...(Array.isArray(f.accounts) ? { accounts: parseAccounts(f.accounts) } : {}),
        ...(isObject(f.desktop) ? { desktop: parseDesktopInfo(f.desktop) } : {}),
        ...(isObject(f.terminal) ? { terminal: parseAvailability(f.terminal) } : {}),
        ...(isObject(f.desktopUse) ? { desktopUse: parseAvailability(f.desktopUse) } : {}),
        ...(isObject(f.apps) ? { apps: parseAvailability(f.apps) } : {}),
        ...(f.mode === "system" ? { mode: "system" as const } : {}),
        ...(isObject(f.ownUsage) ? { ownUsage: parseOwnUsage(f.ownUsage) } : {}),
        ...(size ? { size } : {}),
        ...(Array.isArray(f.claudeLoginMethods)
          ? { claudeLoginMethods: AUTH_METHODS.filter((m) => (f.claudeLoginMethods as unknown[]).includes(m)) }
          : {}),
        ...(isString(f.claudeLoginBlocked) ? { claudeLoginBlocked: f.claudeLoginBlocked.slice(0, 300) } : {}),
        ...(f.authEgressGroup === true ? { authEgressGroup: true as const } : {}),
        ...(Array.isArray(f.phones) ? { phones: parsePhones(f.phones) } : {}),
        ...(isObject(f.toolchains) ? { toolchains: parseToolchains(f.toolchains) } : {}),
        ...(Array.isArray(f.permissions) ? { permissions: parsePermissionNeeds(f.permissions) } : {}),
        ...(isObject(f.holds) ? { holds: parseHolds(f.holds) } : {}),
      };
    }
    case "keep.ended": {
      const reason = HOLD_ENDS.find((r) => r === f.reason);
      return isUuid(f.holdId) && reason ? { type: "keep.ended", holdId: f.holdId, reason } : null;
    }
    case "phones.changed":
      return Array.isArray(f.phones) ? { type: "phones.changed", phones: parsePhones(f.phones) } : null;
    case "browser.frame": {
      if (!isString(f.agentId) || !isString(f.data) || f.data.length > BROWSER_LIMITS.frameBytes) return null;
      const seq = finite(f.seq);
      const m = isObject(f.metadata) ? f.metadata : null;
      const width = finite(m?.deviceWidth);
      const height = finite(m?.deviceHeight);
      if (seq === undefined || !m || width === undefined || height === undefined) return null;
      const scale = finite(m.pageScaleFactor);
      const capturedAt = finite(m.capturedAt);
      const url = cut(m.url, BROWSER_LIMITS.url);
      const title = cut(m.title, BROWSER_LIMITS.title);
      return {
        type: "browser.frame",
        agentId: f.agentId.slice(0, 64),
        seq,
        data: f.data,
        metadata: {
          deviceWidth: width,
          deviceHeight: height,
          ...(scale !== undefined ? { pageScaleFactor: scale } : {}),
          ...(capturedAt !== undefined ? { capturedAt } : {}),
          ...(url !== undefined ? { url } : {}),
          ...(title ? { title } : {}),
          ...(isBrowserDevice(m.emulated) ? { emulated: m.emulated } : {}),
        },
      };
    }
    case "browser.stream.ended": {
      if (!isString(f.agentId)) return null;
      const reason = (["stopped", "closed", "error"] as const).find((r) => r === f.reason);
      if (!reason) return null;
      const message = cut(f.message, BROWSER_LIMITS.message);
      return {
        type: "browser.stream.ended",
        agentId: f.agentId.slice(0, 64),
        reason,
        ...(message !== undefined ? { message } : {}),
      };
    }
    case "browser.pointer":
    case "desktop.pointer": {
      const pointer = parseAgentPointer(f);
      return isString(f.agentId) && pointer ? { type: f.type, agentId: f.agentId.slice(0, 64), ...pointer } : null;
    }
    case "runner.state": {
      const paused = parsePause(f.paused);
      return paused ? { type: "runner.state", paused } : null;
    }
    case "access.changed": {
      const access = parseAccess(f.access);
      return access ? { type: "access.changed", access } : null;
    }
    case "accounts.changed": {
      if (!Array.isArray(f.accounts)) return null;
      const ownUsage = parseOwnUsage(f.ownUsage);
      return { type: "accounts.changed", accounts: parseAccounts(f.accounts), ...(ownUsage ? { ownUsage } : {}) };
    }
    case "egress.upstream_failed":
      return { type: "egress.upstream_failed" };
    case "executors.changed":
      return isObject(f.executors) ? { type: "executors.changed", executors: parseExecutors(f.executors) } : null;
    case "toolchains.changed":
      return isObject(f.toolchains) ? { type: "toolchains.changed", toolchains: parseToolchains(f.toolchains) } : null;
    case "permissions.changed":
      return Array.isArray(f.permissions)
        ? {
            type: "permissions.changed",
            permissions: parsePermissionNeeds(f.permissions),
            ...(Array.isArray(f.allowed) ? { allowed: [...new Set(f.allowed.filter(isOsPermission))] } : {}),
          }
        : null;
    case "access.decided": {
      if (!isString(f.requestId)) return null;
      const decision = (["granted", "denied", "expired"] as const).find((d) => d === f.decision);
      if (!decision) return null;
      const scope = (["agent", "all"] as const).find((s) => s === f.scope);
      return {
        type: "access.decided",
        requestId: f.requestId.slice(0, 64),
        decision,
        ...(scope ? { scope } : {}),
      };
    }
    case "output":
      if (!isString(f.id) || !isString(f.chunk) || (f.stream !== "stdout" && f.stream !== "stderr")) return null;
      return { type: "output", id: f.id, stream: f.stream, chunk: f.chunk };
    case "result":
      if (!isString(f.id)) return null;
      if (f.ok === true) return { type: "result", id: f.id, ok: true, data: f.data };
      if (f.ok === false && isObject(f.error) && isString(f.error.code) && isString(f.error.message)) {
        return {
          type: "result",
          id: f.id,
          ok: false,
          error: { code: f.error.code as MachineErrorCode, message: f.error.message.slice(0, 2000) },
        };
      }
      return null;
    case "pong": {
      if (typeof f.at !== "number") return null;
      const rawTransition = f.networkTransition;
      const transition =
        isObject(rawTransition) &&
        (rawTransition.state === "draining" || rawTransition.state === "restart_required") &&
        typeof rawTransition.deadline === "string" &&
        Number.isFinite(Date.parse(rawTransition.deadline)) &&
        Array.isArray(rawTransition.agents) &&
        rawTransition.agents.length <= 1000 &&
        rawTransition.agents.every((id) => typeof id === "string" && id.length <= 64)
          ? {
              state: rawTransition.state as MachineNetworkTransition["state"],
              deadline: rawTransition.deadline,
              agents: rawTransition.agents as string[],
            }
          : null;
      const load = parseMachineLoad(f.load);
      const browserTraffic = parseBrowserTraffic(f.browserTraffic);
      const rawEgress = isObject(f.egress) ? f.egress : null;
      const egress =
        rawEgress &&
        (rawEgress.ip === null ||
          (typeof rawEgress.ip === "string" && rawEgress.ip.length <= 45 && /^[0-9a-fA-F:.]+$/.test(rawEgress.ip)))
          ? {
              ip: rawEgress.ip as string | null,
              ...(typeof rawEgress.country === "string" && /^[A-Z]{2}$/.test(rawEgress.country)
                ? { country: rawEgress.country }
                : {}),
            }
          : null;
      return {
        type: "pong",
        at: f.at,
        ...(load ? { load } : {}),
        ...(browserTraffic ? { browserTraffic } : {}),
        ...(egress ? { egress } : {}),
        ...(transition || rawTransition === null ? { networkTransition: transition } : {}),
      };
    }
    case "task.event": {
      if (!isString(f.taskId) || (f.kind !== "line" && f.kind !== "files" && f.kind !== "progress")) return null;
      const line = cut(f.line, TASK_LIMITS.line);
      const files = fileList(f.files);
      const seconds = finite(f.seconds);
      const prUrl = cut(f.prUrl, TASK_LIMITS.prUrl);
      return {
        type: "task.event",
        taskId: f.taskId.slice(0, 64),
        kind: f.kind,
        ...(line !== undefined ? { line } : {}),
        ...(files ? { files } : {}),
        ...(seconds !== undefined ? { seconds } : {}),
        ...(prUrl && /^https?:\/\/\S+$/i.test(prUrl) ? { prUrl } : {}),
      };
    }
    case "task.done": {
      if (!isString(f.taskId)) return null;
      const exitCode = finite(f.exitCode) ?? null;
      const result = cut(f.result, TASK_LIMITS.result);
      const lastLine = cut(f.lastLine, TASK_LIMITS.line);
      const files = fileList(f.files);
      const session = cut(f.session, 64);
      const denials = denialList(f.denials);
      // Protocol 14: both or neither.
      const shas = isSha(f.startSha) && isSha(f.endSha) ? { startSha: f.startSha, endSha: f.endSha } : {};
      return {
        type: "task.done",
        taskId: f.taskId.slice(0, 64),
        exitCode,
        signal: isString(f.signal) ? f.signal.slice(0, 20) : null,
        seconds: Math.max(0, Math.round(finite(f.seconds) ?? 0)),
        ...(result !== undefined ? { result } : {}),
        ...(lastLine !== undefined ? { lastLine } : {}),
        ...(files ? { files } : {}),
        ...(f.canceled === true ? { canceled: true } : {}),
        ...(f.timedOut === true ? { timedOut: true } : {}),
        ...(f.interrupted === true ? { interrupted: true } : {}),
        ...(session !== undefined ? { session } : {}),
        ...(denials.length ? { denials } : {}),
        ...shas,
      };
    }
    case "mcp.call": {
      if (!isString(f.callId) || !isString(f.taskId) || !isString(f.tool)) return null;
      const args = isObject(f.args) && !Array.isArray(f.args) ? f.args : {};
      if (JSON.stringify(args).length > MCP_ARGS_MAX_CHARS) return null;
      return {
        type: "mcp.call",
        callId: f.callId.slice(0, 64),
        taskId: f.taskId.slice(0, 64),
        tool: f.tool.slice(0, 64),
        args,
        ...(isRunToolToken(f.token) ? { token: f.token } : {}),
      };
    }
    case "mcp.list":
      if (!isString(f.callId) || !isString(f.taskId) || !isRunToolToken(f.token)) return null;
      return { type: "mcp.list", callId: f.callId.slice(0, 64), taskId: f.taskId.slice(0, 64), token: f.token };
    case "brain.event": {
      if (!isString(f.runId)) return null;
      const event = parseBrainEvent(f.event);
      return event ? { type: "brain.event", runId: f.runId.slice(0, 64), event } : null;
    }
    case "brain.done":
      return isString(f.runId) ? { type: "brain.done", runId: f.runId.slice(0, 64) } : null;
    default:
      return null;
  }
}

const SERVER_FRAME_TYPES = [
  "welcome",
  "request",
  "cancel",
  "ping",
  "refused",
  "task.ack",
  "mcp.result",
  "mcp.tools",
  "agents",
  "browser.handoff",
  "clis.pins",
];

/** Parses a server frame (runner side); null when it isn't one. */
export function parseServerFrame(raw: string): ServerFrame | null {
  if (raw.length > MAX_FRAME_BYTES) return null;
  let f: unknown;
  try {
    f = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(f) || !isString(f.type)) return null;
  if (f.type === "request") {
    if (!isString(f.id) || !isString(f.op)) return null;
    if (!MACHINE_OPS.includes(f.op as MachineOp)) return null;
    if (f.op === "brain.turn" && f.idleTier !== undefined && !isBrainIdleTier(f.idleTier)) delete f.idleTier;
    if (
      f.op === "t3.call" &&
      (!isString(f.tool) || (f.arguments !== undefined && (!isObject(f.arguments) || Array.isArray(f.arguments))))
    ) {
      return null;
    }
    if (f.op === "t3.status" && f.accounts !== undefined && !Array.isArray(f.accounts)) return null;
    if (f.op === "skills.read" && !isComputerSkillFolder(f.folder)) return null;
  }
  if ((f.type === "cancel" || f.type === "request") && !isString(f.id)) return null;
  if (f.type === "task.ack" && !isString(f.taskId)) return null;
  if ((f.type === "mcp.result" || f.type === "mcp.tools") && !isString(f.callId)) return null;
  if (f.type === "mcp.tools" && f.ok === true && !Array.isArray(f.tools)) return null;
  if (f.type === "agents" && !Array.isArray(f.agents)) return null;
  if (f.type === "browser.handoff" && (!isString(f.agentId) || (f.handoff !== null && !isObject(f.handoff)))) {
    return null;
  }
  if (!SERVER_FRAME_TYPES.includes(f.type)) return null;
  return f as ServerFrame;
}

/** A pairing code as people type it: 8 letters/digits, dash optional, any case. */
export function normalizePairingCode(code: string) {
  return code.replace(/[\s-]/g, "").toUpperCase();
}

/**
 * The tools of the local `agentes` MCP server a mission task's executor gets
 * (protocol 5, ADR 0029). The runner lists them (`tools/list`) and relays
 * calls; the server validates and runs them, bound to the task's mission.
 */
export interface MissionMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const RULES_START =
  "You work on a DougBot mission. Read the files in .agentes/ first (mission.md, decisions.md, notes.md). Use the agentes tools: keep the plan with update_plan, report milestones with report, ask decisions only with ask_decision, and ask for a review with request_review when you have something to show. Write plan items, reports, decisions and reviews in the language the people use in the thread (the language of the mission goal), short and plain.";
const RULES_END =
  "Plan items are short outcomes in the people's language; never put tool names (request_review, upload_artifact and the like) in them. When every plan item is done, call complete_mission with what you delivered and what the person should check; don't keep working. Write what you learn and the next steps in .agentes/notes.md. When a tool tells you to stop and wait, end your turn.";

/**
 * What a mission's executor is told on every task (ADR 0029) when its folder
 * is a git repository: appended to Claude Code's system prompt
 * (`--append-system-prompt`) and written in `.agentes/mission.md`. Plain
 * characters only: the runner passes it as one shell argument (`cleanRules`).
 */
export const MISSION_RULES = `${RULES_START} Never merge, deploy or roll back directly: ask with request_approval and wait. Work on the mission's own branch in the mission's folder (don't create or switch branches), commit work in progress after each step and push the branch now and then. ${RULES_END}`;

/**
 * The same rules for a mission folder that is not a git repository (images,
 * documents, files for the Drive): no branches, commits, pull requests or
 * pushes; results go to the people with upload_artifact or request_review.
 * The runner picks this one when the task's folder isn't a repository.
 */
export const MISSION_RULES_NO_GIT = `${RULES_START} Never deploy or publish anything directly: ask with request_approval and wait. This mission folder is not a git repository and doesn't need one: don't create one. Work in the mission folder (items started with start_task work there too, one that writes at a time), and deliver results with upload_artifact or request_review. ${RULES_END}`;

const PLAN_STATUSES = ["todo", "doing", "waiting_you", "done", "dropped"];

export const MISSION_MCP_TOOLS: readonly MissionMcpTool[] = [
  {
    name: "report",
    description:
      "Tell the people in the mission's thread where things stand: a milestone, what you found, what is next. One short paragraph in the language the people use in the thread; no internal details (tool names, logs). Use it at milestones, not for every step. pr_url: a pull request you opened.",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string", minLength: 1, maxLength: 4000 },
        status: { enum: ["working", "blocked", "done"] },
        pr_url: { type: "string", maxLength: 500 },
      },
      required: ["summary"],
      additionalProperties: false,
    },
  },
  {
    name: "update_plan",
    description:
      "Replace the mission's plan: the whole checklist, every time (keep each item's id stable). Statuses: todo, doing, waiting_you (needs a person), done, dropped. Write titles and notes in the language the people use in the thread, short (a title is at most 200 characters; details go in note). Keep an item's title unless what it means changed. People see each change as one line in the thread.",
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          minItems: 1,
          maxItems: 60,
          items: {
            type: "object",
            properties: {
              id: { type: "string", minLength: 1, maxLength: 40 },
              title: { type: "string", minLength: 1, maxLength: 200 },
              status: { enum: PLAN_STATUSES },
              note: { type: "string", maxLength: 500 },
            },
            required: ["title", "status"],
            additionalProperties: false,
          },
        },
      },
      required: ["items"],
      additionalProperties: false,
    },
  },
  {
    name: "ask_decision",
    description:
      "Ask the people a product or technical decision as a card with 2 to 4 options, in the language the people use in the thread. blocking: true when you can't go on without it (then stop and wait; you are resumed with the answer). blocking: false to go on with your recommendation as a provisional decision they review later.",
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", minLength: 1, maxLength: 500 },
        options: {
          type: "array",
          minItems: 2,
          maxItems: 4,
          items: { type: "string", minLength: 1, maxLength: 200 },
        },
        recommendation: { type: "string", maxLength: 200 },
        why: { type: "string", maxLength: 1000 },
        impact: { type: "string", maxLength: 500 },
        blocking: { type: "boolean" },
      },
      required: ["question", "options", "blocking"],
      additionalProperties: false,
    },
  },
  {
    name: "request_review",
    description:
      "Ask the people to look at something you can show (screens, files, a prototype, a PR), with the title and summary in the language the people use in the thread. paths: files in your folder to attach (uploaded to the Drive). Then stop and wait: you are resumed with their answer (approved, or the changes they want).",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", minLength: 1, maxLength: 200 },
        summary: { type: "string", maxLength: 4000 },
        pr_url: { type: "string", maxLength: 500 },
        paths: { type: "array", maxItems: 10, items: { type: "string", minLength: 1, maxLength: 300 } },
      },
      required: ["title"],
      additionalProperties: false,
    },
  },
  {
    name: "request_approval",
    description:
      "Ask a person to approve a merge, a deploy or a rollback before you do it, whenever one is held for a person. Then stop and wait: you are resumed with the outcome.",
    inputSchema: {
      type: "object",
      properties: {
        action: { enum: ["merge", "deploy", "rollback"] },
        target: { type: "string", minLength: 1, maxLength: 300 },
        detail: { type: "string", maxLength: 1000 },
      },
      required: ["action", "target"],
      additionalProperties: false,
    },
  },
  {
    name: "upload_artifact",
    description:
      "Send a file (or a folder, as a .zip) from your folder to the team's Drive and get its id. The bytes go straight to the Drive.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", minLength: 1, maxLength: 300 },
        title: { type: "string", maxLength: 200 },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "get_context",
    description:
      "Search what the organization already knows (conversations, decisions, wiki, documents) that this mission's agent may see. Short results.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", minLength: 1, maxLength: 500 } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "start_task",
    description:
      'Main session only: start one plan item as its own background session in the mission\'s folder (the mission\'s own copy of the project, on its branch). mode "write" (default): it may change files; write items run one at a time, in the order you start them (one started while another runs waits in a queue and starts by itself), and each ends in one commit you are told about. mode "read": research, analysis or review with no write access; read items may run in parallel. An item that finds the computer full waits in the queue too. You are told when it ends. Give it everything it needs in prompt. Small work you can just do yourself.',
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", minLength: 1, maxLength: 120 },
        prompt: { type: "string", minLength: 1, maxLength: 20000 },
        mode: { enum: ["write", "read"] },
      },
      required: ["title", "prompt"],
      additionalProperties: false,
    },
  },
  {
    name: "complete_mission",
    description:
      "When every plan item is done: hand the mission over to the people as a delivery card. summary: what you delivered, in the language the people use in the thread. checklist: what the person should check (short items). paths: files in your folder to attach (uploaded to the Drive). Then stop and wait: the person concludes the mission or asks for changes (you are resumed with them). Don't keep working.",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string", minLength: 1, maxLength: 4000 },
        checklist: { type: "array", maxItems: 12, items: { type: "string", minLength: 1, maxLength: 200 } },
        paths: { type: "array", maxItems: 10, items: { type: "string", minLength: 1, maxLength: 300 } },
      },
      required: ["summary"],
      additionalProperties: false,
    },
  },
  {
    name: "permission_prompt",
    description:
      "Internal: Claude Code calls this itself when a command needs a person's approval (--permission-prompt-tool). Never call it yourself.",
    inputSchema: {
      type: "object",
      properties: {
        tool_name: { type: "string", maxLength: 64 },
        input: { type: "object" },
        tool_use_id: { type: "string", maxLength: 128 },
        /** The runner's follow-up: the state of a request it already made. */
        request_id: { type: "string", maxLength: 64 },
        /** Added by the runner: where the task runs and its folders (the code-side rules check paths). */
        scope: { type: "object" },
      },
    },
  },
];

/**
 * The first pull (or merge) request URL in a text: GitHub `…/pull/N`,
 * GitLab `…/-/merge_requests/N`. Shared by the runner (task output) and the
 * server (lines, results, the executor's reports).
 */
export function findPullRequestUrl(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = /https:\/\/(?:github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+|[\w.-]+\/(?:[\w.-]+\/)+-\/merge_requests\/\d+)/.exec(
    text,
  );
  return m ? m[0].slice(0, TASK_LIMITS.prUrl) : null;
}

// ── Command approvals (Claude Code's permission prompts) ──────────────────────

/** Our MCP tool Claude Code asks when a command needs a person (`--permission-prompt-tool`). */
export const PERMISSION_TOOL = "permission_prompt";
/** Its name as Claude Code knows it. */
export const PERMISSION_PROMPT_TOOL = `mcp__agentes__${PERMISSION_TOOL}`;
/** How long a command waits for a person before it is denied. */
export const PERMISSION_WAIT_MS = 30 * 60_000;
/** How often the runner asks the server whether someone answered. */
export const PERMISSION_POLL_MS = 4000;
/** Told to the executor when nobody answered in time. */
export const PERMISSION_TIMEOUT_MESSAGE =
  "The person was asked and didn't answer yet; continue with other work or stop and wait.";

/** The words a command is made of: one per part of a pipeline or list (`a && b | c`). */
export function commandParts(command: string): string[] {
  return command
    .split(/\|\||&&|[;|\n]/)
    .map((p) => p.trim().replace(/\s+/g, " "))
    .filter(Boolean);
}

/** What a tool call does, as one line for people (`git init`, `WebFetch https://…`). */
export function commandOf(toolName: string, input: Record<string, unknown> | null | undefined): string {
  const i = input ?? {};
  const s = (k: string) => (typeof i[k] === "string" ? (i[k] as string) : "");
  if (toolName === "Bash") return s("command").trim().replace(/\s+/g, " ").slice(0, 1000);
  const what = s("url") || s("file_path") || s("path") || s("query") || s("pattern");
  return `${toolName}${what ? ` ${what}` : ""}`.slice(0, 1000);
}

const globRe = (pattern: string) =>
  new RegExp(
    `^${pattern
      .split("*")
      .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")}$`,
  );

/** The `Bash(...)` pattern of a rule, or null for another tool's rule. */
const bashPattern = (rule: string) => /^Bash\((.*)\)$/s.exec(rule.trim())?.[1] ?? null;

/** One part of a command against one `Bash(...)` pattern (Claude Code's `*` matches anything; `x *` also matches `x`). */
function partMatches(pattern: string, part: string) {
  if (globRe(pattern).test(part)) return true;
  return pattern.endsWith(" *") && part === pattern.slice(0, -2);
}

/**
 * Does a permission rule cover this call? `Bash(...)` rules: a deny rule
 * matches when any part of the command matches (`mode: "any"`), an allow
 * rule set covers a command when every part matches one of them (see
 * `allowedBy`). Other tools: the bare name, or `WebFetch(domain:host)`.
 */
export function ruleMatches(rule: string, toolName: string, input: Record<string, unknown> | null | undefined) {
  const pattern = bashPattern(rule);
  if (pattern !== null) {
    if (toolName !== "Bash") return false;
    return commandParts(commandOf("Bash", input)).some((part) => partMatches(pattern, part));
  }
  const r = rule.trim();
  if (r === toolName) return true;
  const domain = /^WebFetch\(domain:(.+)\)$/.exec(r)?.[1];
  if (domain && toolName === "WebFetch") {
    try {
      return new URL(String(input?.url ?? "")).hostname === domain;
    } catch {
      return false;
    }
  }
  return false;
}

/** Every part of the call is covered by one of these allow rules. */
export function allowedBy(
  rules: readonly string[],
  toolName: string,
  input: Record<string, unknown> | null | undefined,
) {
  if (toolName !== "Bash") return rules.some((r) => ruleMatches(r, toolName, input));
  const parts = commandParts(commandOf("Bash", input));
  if (parts.length === 0) return false;
  return parts.every((part) =>
    rules.some((r) => {
      const pattern = bashPattern(r);
      return pattern !== null && partMatches(pattern, part);
    }),
  );
}

/** Tools whose rules keep two words (`git init`, `npm run`): the rest keep one (`swift`, `python3`). */
const TWO_WORD_COMMANDS = new Set([
  "git",
  "gh",
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "cargo",
  "go",
  "docker",
  "kubectl",
  "brew",
  "pip",
  "pip3",
  "uv",
  "xcrun",
  "swift",
  "eas",
  "npx",
]);

/**
 * "Aprovar sempre nesta missão": the rules that allow this call from now on,
 * from the first word (or two) of each part (`swift build -c release` →
 * `Bash(swift build *)`; `sips -Z 800 a.png` → `Bash(sips *)`); another
 * tool: its name (WebFetch: its domain). At most 5.
 */
export function rulesFor(toolName: string, input: Record<string, unknown> | null | undefined): string[] {
  if (toolName === "Bash") {
    const out: string[] = [];
    for (const part of commandParts(commandOf("Bash", input))) {
      const words = part.split(" ").filter((w) => !/^[A-Z_][A-Z0-9_]*=/.test(w));
      const first = words[0];
      if (!first) continue;
      const second = words[1];
      const head = TWO_WORD_COMMANDS.has(first) && second && !second.startsWith("-") ? `${first} ${second}` : first;
      const rule = `Bash(${head.replace(/[()*]/g, "")} *)`;
      if (!out.includes(rule)) out.push(rule);
      if (out.length >= 5) break;
    }
    return out;
  }
  if (toolName === "WebFetch") {
    try {
      return [`WebFetch(domain:${new URL(String(input?.url ?? "")).hostname})`];
    } catch {
      return ["WebFetch"];
    }
  }
  return /^[A-Za-z_][\w]*$/.test(toolName) ? [toolName] : [];
}

/** A rule we accept from the server for a task's settings (no wildcards for whole tools, no odd characters). */
export const isSafeRule = (rule: string) =>
  /^Bash\([^()\n]{1,200}\)$/.test(rule) ||
  /^WebFetch\(domain:[\w.-]{1,200}\)$/.test(rule) ||
  /^(WebFetch|WebSearch)$/.test(rule);

/** `hello.paused` / `runner.state.paused`, checked. */
export function parsePause(v: unknown): RunnerPause | undefined {
  if (!isObject(v) || typeof v.paused !== "boolean") return undefined;
  const until = isString(v.until) && !Number.isNaN(Date.parse(v.until)) ? new Date(v.until).toISOString() : null;
  if (!v.paused) return { paused: false };
  return isString(v.by) && v.by.length <= 64 ? { paused: true, until, by: v.by } : { paused: true, until };
}

/** `hello.access` / `access.changed.access`, checked and cut. */
export function parseAccess(v: unknown): RunnerAccess | undefined {
  if (!isObject(v) || !isObject(v.tools) || !Array.isArray(v.folders)) return undefined;
  const t = v.tools;
  const folders: RunnerFolderGrant[] = [];
  for (const f of v.folders.slice(0, ACCESS_LIMITS.folders)) {
    if (!isObject(f) || !isString(f.path) || !f.path) continue;
    const agents = Array.isArray(f.agents)
      ? f.agents
          .filter(isString)
          .slice(0, ACCESS_LIMITS.agentsPerFolder)
          .map((a) => a.slice(0, 64))
      : [];
    folders.push({ path: f.path.slice(0, ACCESS_LIMITS.path), agents });
  }
  return {
    folders,
    tools: {
      claude: t.claude === true,
      codex: t.codex === true,
      // Kept off too: absent means a runner before Cursor's switch, where Cursor follows Codex.
      ...(typeof t.cursor === "boolean" ? { cursor: t.cursor } : {}),
      // Absent: a runner before OpenCode's switch, where OpenCode follows Codex.
      ...(typeof t.opencode === "boolean" ? { opencode: t.opencode } : {}),
      // Absent: a runner before Grok's switch (protocol 43), where Grok is off.
      ...(typeof t.grok === "boolean" ? { grok: t.grok } : {}),
      // Absent: a runner before the Antigravity CLI's switch (protocol 44), where it is off.
      ...(typeof t.antigravity === "boolean" ? { antigravity: t.antigravity } : {}),
      // Absent: a runner before the Devin CLI's switch (protocol 85), where it is off.
      ...(typeof t.devin === "boolean" ? { devin: t.devin } : {}),
      // Absent: a runner before the Kiro CLI's switch (protocol 87), where it is off.
      ...(typeof t.kiro === "boolean" ? { kiro: t.kiro } : {}),
      commands: t.commands === true,
      ...(t.browser === true ? { browser: true } : {}),
      ...(t.desktop === true ? { desktop: true } : {}),
      ...(t.terminal === true ? { terminal: true } : {}),
      ...(t.macAutomation === true ? { macAutomation: true } : {}),
    },
  };
}

/** `hello.browser` (protocol 12), cut. */
export function parseBrowserInfo(v: Record<string, unknown>): RunnerBrowserInfo {
  const version = cut(v.version, 40);
  const chrome = cut(v.chrome, 120);
  const reason = cut(v.reason, BROWSER_LIMITS.message);
  const code = reasonCode(v.code);
  return {
    available: v.available === true,
    ...(version !== undefined ? { version } : {}),
    ...(chrome !== undefined ? { chrome } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(code !== undefined ? { code } : {}),
    ...(v.chromeMissing === true ? { chromeMissing: true as const } : {}),
  };
}

/** A whole number from `min` to `max`. */
export const inRange = (v: unknown, [min, max]: readonly [number, number]): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** A small JSON text frame, parsed; null when it is too long or not JSON. */
const smallJson = (raw: string, max: number): unknown => {
  if (raw.length > max) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/** `hello.terminal` (protocol 18), `hello.desktopUse` (21) and the part `hello.desktop` shares with them, cut. */
export function parseAvailability(v: Record<string, unknown>): RunnerTerminalInfo {
  const reason = cut(v.reason, BROWSER_LIMITS.message);
  const code = reasonCode(v.code);
  return {
    available: v.available === true,
    ...(reason !== undefined ? { reason } : {}),
    ...(code !== undefined ? { code } : {}),
  };
}

/** A reason's code (`browser_download`): a short word, else none. */
const reasonCode = (v: unknown) => (typeof v === "string" && /^[a-z][a-z0-9_]{0,39}$/.test(v) ? v : undefined);

const between = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

/** `hello.size` (protocol 22): sane numbers, else none; a `limit` that isn't sane is left out. */
export function parseMachineSize(v: unknown): MachineSize | null {
  if (!isObject(v) || !inRange(v.cpus, [1, 4096])) return null;
  if (!between(v.memoryGb, 0, 1 << 16) || !between(v.diskGb, 0, 1 << 24)) return null;
  const l = v.limit;
  const limit =
    isObject(l) && inRange(l.cpus, [1, v.cpus]) && between(l.memoryGb, 0, v.memoryGb)
      ? { limit: { cpus: l.cpus, memoryGb: l.memoryGb } }
      : {};
  return { cpus: v.cpus, memoryGb: v.memoryGb, diskGb: v.diskGb, ...limit };
}

/** `pong.load` (protocol 22): sane numbers, else none. */
export function parseMachineLoad(v: unknown): MachineLoad | null {
  if (!isObject(v) || !between(v.loadAvg, 0, 1000) || !between(v.loadPeak, 0, 1000)) return null;
  if (!between(v.memoryAvg, 0, 1) || !between(v.memoryPeak, 0, 1) || !between(v.hours, 0, 24)) return null;
  return {
    loadAvg: v.loadAvg,
    loadPeak: v.loadPeak,
    memoryAvg: v.memoryAvg,
    memoryPeak: v.memoryPeak,
    hours: v.hours,
    ...(inRange(v.oomKills, [0, 1e9]) ? { oomKills: v.oomKills } : {}),
    ...(between(v.diskFreeGb, 0, 1e6) ? { diskFreeGb: v.diskFreeGb } : {}),
    ...(between(v.diskUse, 0, 1) ? { diskUse: v.diskUse } : {}),
    ...(between(v.sharedGb, 0, 1e6) ? { sharedGb: v.sharedGb } : {}),
  };
}

/** `pong.browserTraffic` (protocol 23): whole bytes up to 1e15 and at most 24 hours, else none. */
export function parseBrowserTraffic(v: unknown): BrowserTraffic | null {
  if (!isObject(v) || !inRange(v.up, [0, 1e15]) || !inRange(v.down, [0, 1e15]) || !between(v.hours, 0, 24)) {
    return null;
  }
  return { up: v.up, down: v.down, hours: v.hours };
}

/** `hello.desktop` (protocol 18), cut; a size only when both sides are sane. */
export function parseDesktopInfo(v: Record<string, unknown>): RunnerDesktopInfo {
  const size = inRange(v.width, [1, 8192]) && inRange(v.height, [1, 8192]) ? { width: v.width, height: v.height } : {};
  return { ...parseAvailability(v), ...size };
}

/** A stream's id as `stream.open` and `stream.hello` carry it: 32 random bytes in base64url. */
export const isStreamId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);

/** A data socket's `stream.hello` (server side); null when it isn't one. The token is checked by the caller. */
export function parseStreamHello(raw: string): StreamHello | null {
  // Room for the longest token and an `egress` host (253), never for padding.
  const f = smallJson(raw, 640);
  if (!isObject(f) || f.type !== "stream.hello" || !isStreamId(f.streamId)) return null;
  if (!isString(f.token) || !f.token.startsWith(MACHINE_TOKEN_PREFIX) || f.token.length > 200) return null;
  if (f.egress !== undefined && !isEgressTarget(f.egress)) return null;
  const egress = f.egress === undefined ? {} : { egress: { host: f.egress.host, port: f.egress.port } };
  return { type: "stream.hello", token: f.token, streamId: f.streamId, ...egress };
}

/** A terminal's size within `STREAM_LIMITS` (whole columns and rows). */
export const isTerminalSize = (cols: unknown, rows: unknown) =>
  inRange(cols, STREAM_LIMITS.cols) && inRange(rows, STREAM_LIMITS.rows);

/** A text frame on a ready stream (either side); null when it isn't one or a size is out of bounds. */
export function parseStreamControl(raw: string): StreamControl | null {
  // A phone's `text` may carry a pasted line (JSON escapes take up to 6 characters each); every other frame is short.
  const f = smallJson(raw, PHONE_VIEW.text * 6 + 100);
  if (!isObject(f) || (f.type !== "text" && raw.length > 200)) return null;
  const share = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
  if (f.type === "tap") return share(f.x) && share(f.y) ? { type: "tap", x: f.x, y: f.y } : null;
  if (f.type === "swipe") {
    const { x1, y1, x2, y2, ms } = f;
    if (!share(x1) || !share(y1) || !share(x2) || !share(y2) || !inRange(ms, PHONE_VIEW.swipeMs)) return null;
    return { type: "swipe", x1, y1, x2, y2, ms };
  }
  if (f.type === "text") {
    return isString(f.text) && f.text !== "" && f.text.length <= PHONE_VIEW.text
      ? { type: "text", text: f.text }
      : null;
  }
  if (f.type === "key") return PHONE_KEYS.includes(f.key as PhoneKey) ? { type: "key", key: f.key as PhoneKey } : null;
  if (f.type === "resize") {
    return isTerminalSize(f.cols, f.rows) ? { type: "resize", cols: f.cols as number, rows: f.rows as number } : null;
  }
  if (f.type === "exit" && (f.code === null || Number.isInteger(f.code))) {
    return { type: "exit", code: f.code as number | null };
  }
  if (f.type === "mode" && (f.mode === "watch" || f.mode === "control")) return { type: "mode", mode: f.mode };
  if (f.type === "ack") return { type: "ack" };
  return null;
}

/** A live view frame's header as bytes carry it: what `browser.frame` says besides the picture. */
export interface BrowserFrameHeader {
  seq: number;
  metadata: BrowserFrameMetadata;
}

const BROWSER_FRAME_VERSION = 1;
/** A frame's header is a few hundred bytes (an address and a title at most). */
const BROWSER_FRAME_HEADER_MAX = 16 * 1024;

/**
 * A live view frame as bytes (protocol 49, ADR 0040 §7.1): a version byte (1), the header's length (4 bytes, big
 * endian), the header as UTF-8 JSON, then the JPEG. The runner sends it on its view's data socket and the server
 * passes the same bytes on to each person's frame socket; the apps read it with their own copy of this layout
 * (`packages/client/src/browser/frame-bytes.ts`).
 */
export function encodeBrowserFrame(header: BrowserFrameHeader, jpeg: Uint8Array): Uint8Array {
  const head = new TextEncoder().encode(JSON.stringify({ seq: header.seq, metadata: header.metadata }));
  const out = new Uint8Array(5 + head.byteLength + jpeg.byteLength);
  out[0] = BROWSER_FRAME_VERSION;
  new DataView(out.buffer).setUint32(1, head.byteLength);
  out.set(head, 5);
  out.set(jpeg, 5 + head.byteLength);
  return out;
}

/** A frame's bytes (`encodeBrowserFrame`), checked like a `browser.frame`; null when they aren't one. */
export function decodeBrowserFrame(bytes: Uint8Array): (BrowserFrameHeader & { jpeg: Uint8Array }) | null {
  if (bytes.byteLength < 6 || bytes[0] !== BROWSER_FRAME_VERSION) return null;
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1);
  if (length > BROWSER_FRAME_HEADER_MAX || 5 + length >= bytes.byteLength) return null;
  const jpeg = bytes.subarray(5 + length);
  // The same picture as a `browser.frame` may carry (its limit counts base64, a third larger).
  if (jpeg.byteLength > (BROWSER_LIMITS.frameBytes / 4) * 3) return null;
  let f: unknown;
  try {
    f = JSON.parse(new TextDecoder().decode(bytes.subarray(5, 5 + length)));
  } catch {
    return null;
  }
  if (!isObject(f)) return null;
  const seq = finite(f.seq);
  const m = isObject(f.metadata) ? f.metadata : null;
  const width = finite(m?.deviceWidth);
  const height = finite(m?.deviceHeight);
  if (seq === undefined || !m || width === undefined || height === undefined) return null;
  const scale = finite(m.pageScaleFactor);
  const capturedAt = finite(m.capturedAt);
  const url = cut(m.url, BROWSER_LIMITS.url);
  const title = cut(m.title, BROWSER_LIMITS.title);
  return {
    seq,
    metadata: {
      deviceWidth: width,
      deviceHeight: height,
      ...(scale !== undefined ? { pageScaleFactor: scale } : {}),
      ...(capturedAt !== undefined ? { capturedAt } : {}),
      ...(url !== undefined ? { url } : {}),
      ...(title ? { title } : {}),
      ...(isBrowserDevice(m.emulated) ? { emulated: m.emulated } : {}),
    },
    jpeg,
  };
}

const BROWSER_MODIFIERS_MAX = 15;
const coord = (v: unknown) => {
  const n = finite(v);
  return n !== undefined && Math.abs(n) <= 100_000 ? n : undefined;
};

/** One `browser.input` event, checked and cut; null when it isn't one (runner side). */
export function parseBrowserInputEvent(v: unknown): BrowserInputEvent | null {
  if (!isObject(v)) return null;
  const m = finite(v.modifiers);
  const modifiers =
    m !== undefined && Number.isInteger(m) && m >= 0 && m <= BROWSER_MODIFIERS_MAX ? { modifiers: m } : {};
  switch (v.kind) {
    case "mouse": {
      const type = (["mousePressed", "mouseReleased", "mouseMoved", "mouseWheel"] as const).find((t) => t === v.type);
      const x = coord(v.x);
      const y = coord(v.y);
      if (!type || x === undefined || y === undefined) return null;
      const button = (["left", "right", "middle", "none"] as const).find((b) => b === v.button);
      const clickCount = finite(v.clickCount);
      const deltaX = coord(v.deltaX);
      const deltaY = coord(v.deltaY);
      const at = finite(v.at);
      return {
        kind: "mouse",
        type,
        x,
        y,
        ...(button ? { button } : {}),
        ...(clickCount !== undefined ? { clickCount: Math.max(0, Math.min(3, Math.round(clickCount))) } : {}),
        ...(deltaX !== undefined ? { deltaX } : {}),
        ...(deltaY !== undefined ? { deltaY } : {}),
        ...modifiers,
        ...(at !== undefined && at >= 0 ? { at } : {}),
      };
    }
    case "key": {
      const type = (["keyDown", "keyUp", "char"] as const).find((t) => t === v.type);
      if (!type || !isString(v.key) || !v.key || v.key.length > 32) return null;
      const code = cut(v.code, 32);
      const text = cut(v.text, 8);
      return {
        kind: "key",
        type,
        key: v.key,
        ...(code !== undefined ? { code } : {}),
        ...(text !== undefined ? { text } : {}),
        ...modifiers,
      };
    }
    case "touch": {
      const type = (["touchStart", "touchMove", "touchEnd", "touchCancel"] as const).find((t) => t === v.type);
      if (!type || !Array.isArray(v.touchPoints)) return null;
      const touchPoints: { x: number; y: number }[] = [];
      for (const p of v.touchPoints.slice(0, 10)) {
        const x = isObject(p) ? coord(p.x) : undefined;
        const y = isObject(p) ? coord(p.y) : undefined;
        if (x === undefined || y === undefined) return null;
        touchPoints.push({ x, y });
      }
      return { kind: "touch", type, touchPoints, ...modifiers };
    }
    case "text":
      return isString(v.text) && v.text.length <= BROWSER_LIMITS.inputText ? { kind: "text", text: v.text } : null;
    default:
      return null;
  }
}

/** What a worker answers about a turn its root hosts: where it runs, as the agent's own user resolved it. */
export interface TurnContext {
  /** The agent's folder. */
  folder: string;
  cwd: string;
  /** The folder's CLAUDE.md and AGENTS.md, and its git state: root reads nothing of the agent's. */
  text?: string;
}

const TURN_TEXT_MAX = 64_000;
const absolutePath = (v: unknown): v is string =>
  typeof v === "string" && v.startsWith("/") && v.length <= 4096 && !v.includes("\0");

/** A worker's `turn.context`. It runs as the uid the agent's code runs as: only what fits goes on. */
export function parseTurnContext(f: Record<string, unknown>): TurnContext | null {
  if (!absolutePath(f.folder) || !absolutePath(f.cwd)) return null;
  return {
    folder: f.folder,
    cwd: f.cwd,
    ...(typeof f.text === "string" ? { text: f.text.slice(0, TURN_TEXT_MAX) } : {}),
  };
}

/** A delegated session's background shell started or ended (`tool.notice`), for the CLI on that session. */
export interface ToolNotice {
  session: string;
  shellId: string;
  status: "running" | "completed" | "failed" | "killed";
  exitCode?: number;
  /** The call's description, or its command. */
  summary: string;
  outputFile: string;
  /** Running since a call was moved to the background: its turn waits for it, as for Claude Code's own. */
  moved?: true;
}

/** A worker's `tool.notice`, clipped. Its text reaches the model as the session's own tool did. */
export function parseToolNotice(f: Record<string, unknown>): ToolNotice | null {
  const { session, shellId, status, exitCode, summary, outputFile, moved } = f;
  if (typeof session !== "string" || !session || session.length > 64) return null;
  if (typeof shellId !== "string" || !/^[\w-]{1,64}$/.test(shellId)) return null;
  if (status !== "running" && status !== "completed" && status !== "failed" && status !== "killed") return null;
  if (typeof summary !== "string" || !absolutePath(outputFile)) return null;
  return {
    session,
    shellId,
    status,
    ...(Number.isInteger(exitCode) ? { exitCode: exitCode as number } : {}),
    summary: summary.slice(0, 200),
    outputFile,
    ...(moved === true ? { moved } : {}),
  };
}

export const LOCAL_MCP_LIMITS = { servers: 40, keys: 10, needs: 20 } as const;
/** A server's name as `claude mcp add` takes it, and a variable's name. */
export const LOCAL_MCP_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
export const LOCAL_MCP_VAR = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/**
 * A server name its tools can't pass for another server's. Claude Code names them `mcp__<name>__<tool>`, with each
 * character outside `[A-Za-z0-9_-]` turned into `_`, and splits on `__`: `agentes__x`, `agentes_` or `agentes..` would
 * read as our bridge, which the launch allows with no prompt (`--allowedTools mcp__agentes`).
 */
export function localMcpNameOk(name: string): boolean {
  if (!LOCAL_MCP_NAME.test(name)) return false;
  const tool = name.replace(/[^A-Za-z0-9_-]/g, "_");
  return tool !== "agentes" && !tool.includes("__") && !tool.endsWith("_");
}

/** One of the owner's user-scope MCP servers as the runner reports it: its name, kind and the variables it waits for. */
export interface LocalMcpServerInfo {
  name: string;
  type: "stdio" | "http" | "sse";
  /** `env` (stdio) or `headers` values that are empty or only `${VAR}`: what a Vault key could fill. */
  needs?: string[];
  /**
   * Variables it names only as `${VAR:-default}`: nothing is missing, a Vault key would only replace the default. A
   * runner before this field lists them in `needs`; a server before it ignores it.
   */
  optional?: string[];
}

/** `brain.turn.localMcp`: the servers this turn loads, by name, each with its sealed Vault keys. */
export interface LocalMcpTurn {
  servers: { name: string; keys?: { name: string; box: WireSecretBox }[] }[];
  /** The one-use key (`vault.key`) every box is sealed to (`vaultAad` with use `mcp`); absent when no server has keys. */
  keyId?: string;
}

const varNames = (v: unknown): string[] =>
  Array.isArray(v)
    ? [...new Set(v.filter((n): n is string => isString(n) && LOCAL_MCP_VAR.test(n)))].slice(0, LOCAL_MCP_LIMITS.needs)
    : [];

/** `executors.claude.mcpServers` as a runner reported it, checked; anything else is dropped. */
export function parseLocalMcpServers(v: unknown): LocalMcpServerInfo[] {
  if (!Array.isArray(v)) return [];
  const out: LocalMcpServerInfo[] = [];
  for (const s of v) {
    if (!isObject(s) || !isString(s.name) || !localMcpNameOk(s.name)) continue;
    if (s.type !== "stdio" && s.type !== "http" && s.type !== "sse") continue;
    if (out.some((x) => x.name === s.name)) continue;
    const needs = varNames(s.needs);
    const optional = varNames(s.optional).filter((n) => !needs.includes(n));
    out.push({
      name: s.name,
      type: s.type,
      ...(needs.length ? { needs } : {}),
      ...(optional.length ? { optional } : {}),
    });
    if (out.length >= LOCAL_MCP_LIMITS.servers) break;
  }
  return out;
}
