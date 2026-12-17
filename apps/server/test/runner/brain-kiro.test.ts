import { afterEach, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { accountEnv, parseKiroLogin, parseKiroStatus } from "../../runner/accounts";
import { type CodexBrainEvent, CodexThreads } from "../../runner/brain-codex";
import {
  handleKiroBrainTurn,
  isKiroBridge,
  isKiroBridgeRequest,
  KIRO_MODE,
  kiroArgs,
  kiroProblem,
  kiroSessionKey,
  kiroTurnEnv,
  runKiroTurn,
} from "../../runner/brain-kiro";
import { parseKiroModels } from "../../runner/executors";
import type { Spawn } from "../../runner/scope-gate";
import { removeDirs, tempDir } from "./helpers";

const dirs: string[] = [];
afterEach(() => {
  delete process.env.FAKE_KIRO_LOG;
  delete process.env.FAKE_KIRO_SIGNED_OUT;
  removeDirs(dirs);
});

const posix = process.platform !== "win32";
const FAKE = path.join(import.meta.dir, "fake-kiro.mjs");
const RUN = "0193aaaa-0000-7000-8000-0000000000e1";
const SESSION = "0193cccc-0000-7000-8000-0000000000e1";
const ACCOUNT = "0193eeee-0000-7000-8000-0000000000e1";
const OTHER_ACCOUNT = "0193eeee-0000-7000-8000-0000000000e2";
const fakeSpawn: Spawn = ((_file, args, options) => spawn(process.execPath, [FAKE, ...args], options)) as Spawn;

const logOf = (file: string) =>
  readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

function setup() {
  const root = tempDir("brain-kiro-");
  dirs.push(root);
  const ws = path.join(root, "ws");
  const home = path.join(root, "home");
  const account = path.join(root, "account");
  const other = path.join(root, "other-account");
  for (const d of [ws, home, account, other]) mkdirSync(d, { recursive: true });
  const logFile = path.join(root, "log.jsonl");
  process.env.FAKE_KIRO_LOG = logFile;
  const events: CodexBrainEvent[] = [];
  const sessions = new CodexThreads(path.join(root, "sessions.json"));
  const input = {
    runId: RUN,
    sessionId: SESSION,
    cwd: ws,
    system: "You are Kai.",
    prompt: "hi",
    mcp: { token: "t" },
    account: { id: ACCOUNT, home: account },
  };
  const opts = {
    sessions,
    emit: (e: CodexBrainEvent) => events.push(e),
    signal: new AbortController().signal,
    runnerHome: home,
    spawn: fakeSpawn,
    exitGraceMs: 200,
  };
  return { root, ws, account, other, logFile, events, sessions, input, opts };
}

test("the bridge, the session mode and the arguments by profile", () => {
  expect(isKiroBridge("@agenteschat_agentes/post_message")).toBe(true);
  expect(isKiroBridge("Run Command")).toBe(false);
  expect(isKiroBridge("echo agenteschat_agentes")).toBe(false);
  expect(isKiroBridgeRequest({ toolCall: { title: "@agenteschat_agentes/ping" } })).toBe(true);
  expect(
    isKiroBridgeRequest({
      toolCall: { title: "ping" },
      _meta: { kiro: { mcpTool: { identity: { serverName: "agenteschat_agentes", toolName: "ping" } } } },
    }),
  ).toBe(true);
  expect(isKiroBridgeRequest({ toolCall: { title: "echo agenteschat_agentes" } })).toBe(false);
  expect(isKiroBridgeRequest({ toolCall: { title: "@other/ping" } })).toBe(false);
  expect(KIRO_MODE).toBe("vibe");
  expect(kiroArgs(false)).toEqual(["acp"]);
  expect(kiroArgs(true)).toEqual(["acp", "--workspace-trust", "untrusted"]);
  expect(kiroSessionKey(SESSION, ACCOUNT, "/w")).toContain("/w");
});

test("the account's folder is Kiro's whole home, never the person's own", () => {
  const inherited = {
    HOME: "/home/p",
    PATH: "/bin",
    KIRO_API_KEY: "k",
    KIRO_HOME: "/home/p/.kiro",
    XDG_DATA_HOME: "/x",
  };
  const env = kiroTurnEnv({ inherited, cwd: "/w", home: "/acct", platform: "linux" });
  expect(env.HOME).toBe("/acct");
  expect(env.KIRO_HOME).toBe(path.join("/acct", ".kiro"));
  expect(env.XDG_DATA_HOME).toBe(path.join("/acct", ".local", "share"));
  expect(env.XDG_CONFIG_HOME).toBe(path.join("/acct", ".config"));
  // An API key would think instead of the account's sign-in.
  expect(env.KIRO_API_KEY).toBeUndefined();
  expect(env.GH_CONFIG_DIR).toBe(path.join("/home/p", ".config", "gh"));
  expect(env.PWD).toBe("/w");
  // Three accounts, three homes, nothing shared between them.
  const homes = ["a", "b", "c"].map((n) => accountEnv("kiro", `/accounts/kiro/${n}`, inherited, "linux"));
  expect(new Set(homes.map((e) => e.HOME)).size).toBe(3);
  expect(new Set(homes.map((e) => e.KIRO_HOME)).size).toBe(3);
});

test("a problem is a plan's limit, a sign-in, or a failure", () => {
  expect(kiroProblem("You have reached your monthly credit limit.")[0]).toEqual({ type: "limit" });
  expect(kiroProblem("Authentication required. Not logged in.")[0]).toMatchObject({ code: "not_logged_in" });
  expect(kiroProblem("boom", true)[0]).toMatchObject({ code: "kiro_failed", worked: true });
});

test("the CLI's models, its login device code and its status", () => {
  expect(
    parseKiroModels(
      '{"models":[{"model_id":"auto","model_name":"auto"},{"model_id":"claude-sonnet-5.5","model_name":"Sonnet"}]}',
    ),
  ).toEqual([{ id: "auto" }, { id: "claude-sonnet-5.5", label: "Sonnet" }]);
  expect(parseKiroModels("not json")).toEqual([]);
  const out =
    "\nConfirm the following code in the browser\nCode: XKZW-BDQG\n\nOpen this URL: https://view.awsapps.com/start/#/device?user_code=XKZW-BDQG\n\x1b[?25l\n▰▱▱ Logging in...";
  expect(parseKiroLogin(out)).toEqual({
    url: "https://view.awsapps.com/start/#/device?user_code=XKZW-BDQG",
    userCode: "XKZW-BDQG",
  });
  expect(parseKiroLogin("Open this URL: https://evil.example/awsapps.com")).toBeNull();
  expect(parseKiroStatus(1, "Not logged in")).toEqual({ loggedIn: false });
  expect(parseKiroStatus(1, '{"account":null}')).toEqual({ loggedIn: false });
  expect(parseKiroStatus(0, '{"accountType":"BuilderId","email":"ana@example.com"}\n\nProfile:\nx')).toEqual({
    loggedIn: true,
    email: "ana@example.com",
  });
  expect(parseKiroStatus(null, "")).toEqual({ loggedIn: false, statusUnknown: true });
});

test.skipIf(!posix)(
  "a work turn: vibe mode, our bridge, Kiro's own tool on the transcript, the answer; the next one loads the session",
  async () => {
    const { logFile, events, sessions, input, opts, account, ws } = setup();
    await runKiroTurn({ ...input, model: "claude-sonnet-5.5" }, opts);
    expect(events.at(-1)).toEqual({ type: "done", text: "Done.", session: { id: SESSION } });
    expect(events).toContainEqual(
      expect.objectContaining({ type: "tool_call", name: "Run Command", input: { command: "ls" } }),
    );
    // Our bridge's call (and the load of its definition) is the engine's to record.
    expect(
      events.some((e) => e.type === "tool_call" && (e.name.includes("agenteschat") || e.name === "Tool Load")),
    ).toBe(false);
    const log = logOf(logFile);
    const start = log.find((l) => l.start);
    expect(start.args).toEqual(["acp"]);
    expect(start.home).toBe(account);
    expect(start.kiroHome).toBe(path.join(account, ".kiro"));
    expect(start.dataHome).toBe(path.join(account, ".local", "share"));
    const created = log.find((l) => l.method === "session/new");
    expect(created.params.cwd).toBe(ws);
    expect(created.params.mcpServers[0].name).toBe("agenteschat_agentes");
    // The session is already in Kiro's default mode: nothing to set. The model is a config option.
    expect(log.some((l) => l.method === "session/set_mode")).toBe(false);
    expect(log.find((l) => l.method === "session/set_config_option").params).toMatchObject({
      configId: "model",
      value: "claude-sonnet-5.5",
    });
    // A new session's first prompt carries the context.
    expect(log.find((l) => l.method === "session/prompt" && l.text).text).toContain("You are Kai.");
    expect(sessions.get(kiroSessionKey(SESSION, ACCOUNT, ws))).toBeTruthy();

    // The next turn loads it: the context isn't sent again, and the replayed history isn't this turn's.
    events.length = 0;
    await runKiroTurn({ ...input, prompt: "again" }, opts);
    expect(events.at(-1)).toMatchObject({ type: "done", text: "Done." });
    expect(events.filter((e) => e.type === "text_delta").map((e) => (e as { text: string }).text)).not.toContain("old");
    const second = logOf(logFile);
    expect(second.filter((l) => l.method === "session/load")).toHaveLength(1);
    expect(second.filter((l) => l.method === "session/prompt" && l.text).at(-1).text).not.toContain("You are Kai.");
  },
  20_000,
);

test.skipIf(!posix)(
  "two accounts never share a session: the other one starts over with the context",
  async () => {
    const { logFile, events, sessions, input, opts, other, ws } = setup();
    await runKiroTurn(input, opts);
    events.length = 0;
    // The same agent session, another account's folder: its own session store, and nothing it loaded before.
    await runKiroTurn({ ...input, account: { id: OTHER_ACCOUNT, home: other } }, opts);
    expect(events.at(-1)).toMatchObject({ type: "done" });
    const log = logOf(logFile);
    expect(log.filter((l) => l.method === "session/new")).toHaveLength(2);
    expect(log.filter((l) => l.method === "session/load")).toHaveLength(0);
    expect(sessions.get(kiroSessionKey(SESSION, OTHER_ACCOUNT, ws))).toBeTruthy();
    expect(sessions.get(kiroSessionKey(SESSION, OTHER_ACCOUNT, ws))).not.toBe(
      sessions.get(kiroSessionKey(SESSION, ACCOUNT, ws)),
    );
  },
  20_000,
);

test.skipIf(!posix)(
  "a session Kiro lost (it loads empty, nothing replayed) starts over with the context",
  async () => {
    const { logFile, events, sessions, input, opts, ws } = setup();
    sessions.set(kiroSessionKey(SESSION, ACCOUNT, ws), "sess_gone");
    await runKiroTurn(input, opts);
    expect(events.at(-1)).toMatchObject({ type: "done", text: "Done." });
    const log = logOf(logFile);
    expect(log.filter((l) => l.method === "session/load")).toHaveLength(1);
    expect(log.find((l) => l.method === "session/prompt" && l.text).text).toContain("You are Kai.");
  },
  20_000,
);

test.skipIf(!posix)(
  "a chat turn runs untrusted and stops at Kiro's own tool; plan allows only our bridge's requests",
  async () => {
    const { logFile, events, input, opts } = setup();
    await runKiroTurn({ ...input, prompt: "OWNTOOL", chat: true }, opts);
    expect(events.at(-1)).toMatchObject({ type: "error", code: "tools_not_locked" });
    expect(logOf(logFile).find((l) => l.start).args).toEqual(["acp", "--workspace-trust", "untrusted"]);

    // A plan turn: a command of its own is refused, our bridge's call allowed (even one whose command says its name).
    events.length = 0;
    await runKiroTurn({ ...input, sessionId: SESSION.replace(/1$/, "2"), prompt: "ASK", profile: "plan" }, opts);
    expect(events.at(-1)).toMatchObject({ type: "done", text: "Asked." });
    expect(logOf(logFile).find((l) => l.permissionAnswer).permissionAnswer).toEqual({
      outcome: { outcome: "selected", optionId: "reject" },
    });
    events.length = 0;
    await runKiroTurn({ ...input, sessionId: SESSION.replace(/1$/, "4"), prompt: "BRIDGEASK", profile: "plan" }, opts);
    expect(events.at(-1)).toMatchObject({ type: "done", text: "Bridged." });
    expect(
      logOf(logFile)
        .filter((l) => l.permissionAnswer)
        .at(-1).permissionAnswer,
    ).toEqual({
      outcome: { outcome: "selected", optionId: "accept" },
    });

    // A work turn allows what Kiro asks.
    events.length = 0;
    await runKiroTurn({ ...input, sessionId: SESSION.replace(/1$/, "5"), prompt: "ASK" }, opts);
    expect(
      logOf(logFile)
        .filter((l) => l.permissionAnswer)
        .at(-1).permissionAnswer,
    ).toEqual({
      outcome: { outcome: "selected", optionId: "accept" },
    });
  },
  30_000,
);

test.skipIf(!posix)(
  "a plan out of credits is its limit; a signed-out account is said so; a missing CLI is missing",
  async () => {
    const { events, input, opts, root } = setup();
    await runKiroTurn({ ...input, prompt: "LIMIT" }, opts);
    expect(events.slice(-2)).toMatchObject([{ type: "limit" }, { type: "error", code: "plan_limit" }]);
    events.length = 0;
    await runKiroTurn({ ...input, sessionId: SESSION.replace(/1$/, "3"), prompt: "AUTH" }, opts);
    expect(events.at(-1)).toMatchObject({ type: "error", code: "not_logged_in" });
    events.length = 0;
    process.env.FAKE_KIRO_SIGNED_OUT = "1";
    await runKiroTurn({ ...input, sessionId: SESSION.replace(/1$/, "6") }, opts);
    expect(events.at(-1)).toMatchObject({ type: "error", code: "not_logged_in" });
    delete process.env.FAKE_KIRO_SIGNED_OUT;
    events.length = 0;
    const nowhere = ((_file, args, options) => spawn(path.join(root, "no-such-kiro"), args, options)) as Spawn;
    await runKiroTurn(input, { ...opts, spawn: nowhere });
    expect(events).toEqual([expect.objectContaining({ type: "error", code: "kiro_missing" })]);
  },
  30_000,
);

test("a turn without an account fails with not_logged_in: never the computer's own sign-in", async () => {
  const { root, ws, events } = setup();
  const req = {
    runId: RUN,
    kind: "kiro" as const,
    session: { id: SESSION, resume: false },
    system: "",
    prompt: "hi",
    mcp: { token: "t" },
    agent: { id: "ag1", name: "Kai", orgId: "o", type: "agent" } as never,
  };
  await handleKiroBrainTurn({ folder: ws, exec: true, runnerHome: path.join(root, "home") }, req, {
    signal: new AbortController().signal,
    emit: (e) => events.push(e),
  });
  expect(events).toEqual([expect.objectContaining({ type: "error", code: "not_logged_in", retryable: false })]);
  await expect(
    handleKiroBrainTurn({ folder: ws, exec: false, runnerHome: root }, req, {
      signal: new AbortController().signal,
      emit: () => undefined,
    }),
  ).rejects.toThrow("turned off");
});
