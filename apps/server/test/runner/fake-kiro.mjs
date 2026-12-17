// A fake Kiro CLI (`kiro-cli`) for runner tests, speaking the Agent Client Protocol on `kiro-cli acp` the way 3.11.1
// does (checked against the real CLI, docs/adr/doug-0174-kiro-brain.md): the session modes `vibe`, `plan`…, a `model`
// config option, a load of an id it doesn't know answered with an empty session, MCP tools titled `@<server>/<tool>`
// after a `Tool Load`, credits (not tokens) in a `session_info_update`. `--version` prints a version, `chat
// --list-models --format json` the models, `whoami --format json` the account.
// Each start appends its argv, cwd and the env that matters to $FAKE_KIRO_LOG (one JSON line), and so does each request.
//
// Sessions are kept in its home folder (`HOME`): the same account's next process loads them, another account's doesn't.
// What the prompt says decides the turn: by default a paragraph, a shell call of its own, a call to our bridge and the
// answer. "LIMIT": out of the plan's credits; "AUTH": not signed in; "ASK": a permission request for a command of its
// own, then the answer; "OWNTOOL": a tool of its own announced, waiting to be stopped.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const env = process.env;
const log = (entry) => {
  if (env.FAKE_KIRO_LOG) appendFileSync(env.FAKE_KIRO_LOG, `${JSON.stringify(entry)}\n`);
};

if (args[0] === "--version") {
  process.stdout.write("kiro-cli 3.11.1\n");
  process.exit(0);
}
if (args[0] === "whoami") {
  process.stdout.write(`${JSON.stringify({ accountType: "BuilderId", email: "ana@example.com" })}\n`);
  process.exit(0);
}
if (args[0] === "chat" && args.includes("--list-models")) {
  process.stdout.write(
    JSON.stringify({
      models: [
        { model_name: "auto", model_id: "auto", rate_multiplier: 1 },
        { model_name: "claude-sonnet-5.5", model_id: "claude-sonnet-5.5", rate_multiplier: 1.3 },
      ],
      default_model: "auto",
    }),
  );
  process.exit(0);
}
if (args[0] !== "acp") {
  process.stderr.write(`unknown command ${args[0]}\n`);
  process.exit(1);
}

log({
  start: true,
  args,
  cwd: process.cwd(),
  home: env.HOME ?? null,
  kiroHome: env.KIRO_HOME ?? null,
  dataHome: env.XDG_DATA_HOME ?? null,
  ghConfig: env.GH_CONFIG_DIR ?? null,
  apiKey: env.KIRO_API_KEY ?? null,
});

const store = path.join(env.HOME || ".", "fake-kiro-sessions.json");
const sessions = () => (existsSync(store) ? JSON.parse(readFileSync(store, "utf8")) : {});
const keep = (id) => {
  mkdirSync(path.dirname(store), { recursive: true });
  writeFileSync(store, JSON.stringify({ ...sessions(), [id]: true }));
};
const MODES = ["vibe", "spec", "quick-spec", "bug-fix", "plan", "autonomous"].map((id) => ({ id, name: id }));
const modes = (currentModeId = "vibe") => ({ currentModeId, availableModes: MODES });

let askId = 0;
const asked = new Map();
let running = null;
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const update = (sessionId, u) => send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: u } });
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = `ask${++askId}`;
    asked.set(id, resolve);
    send({ jsonrpc: "2.0", id, method, params });
  });
const text = (t) => [{ type: "content", content: { type: "text", text: t } }];
const OPTIONS = [
  { optionId: "accept", name: "Allow", kind: "allow_once" },
  { optionId: "always-accept", name: "Always allow", kind: "allow_always" },
  { optionId: "reject", name: "Deny", kind: "reject_once" },
  { optionId: "always-reject", name: "Always deny", kind: "reject_always" },
];
const credits = (sid) =>
  update(sid, {
    sessionUpdate: "session_info_update",
    _meta: { kiro: { kind: "turn_completion", promptTurnSummaries: [{ unit: "credit", usage: 0.01 }] } },
  });

async function prompt(id, params) {
  const sid = params.sessionId;
  const said = params.prompt.map((b) => b.text ?? "").join("");
  log({ method: "session/prompt", sessionId: sid, text: said });
  const cancelled = new Promise((resolve) => {
    running = { cancel: resolve };
  });
  const done = (stopReason) => {
    running = null;
    credits(sid);
    send({ jsonrpc: "2.0", id, result: { stopReason } });
  };
  const fail = (code, message) => {
    running = null;
    send({ jsonrpc: "2.0", id, error: { code, message } });
  };
  if (said.includes("LIMIT")) return fail(-32603, "Internal error: You have reached your monthly credit limit.");
  if (said.includes("AUTH")) return fail(-32000, "Authentication required. Not logged in. Run `kiro-cli login`.");
  if (said.includes("OWNTOOL")) {
    update(sid, {
      sessionUpdate: "tool_call",
      toolCallId: "own",
      title: "Grep Search",
      kind: "search",
      status: "pending",
    });
    await cancelled;
    return done("cancelled");
  }
  if (said.includes("BRIDGEASK")) {
    // Our bridge's call: loaded first, then asked about, titled `@<server>/<tool>`.
    update(sid, {
      sessionUpdate: "tool_call",
      toolCallId: "tl",
      title: "Tool Load",
      kind: "other",
      status: "in_progress",
    });
    update(sid, { sessionUpdate: "tool_call_update", toolCallId: "tl", status: "completed" });
    const answer = await ask("session/request_permission", {
      sessionId: sid,
      toolCall: { toolCallId: "b1", status: "pending", title: "@agenteschat_agentes/post_message" },
      options: OPTIONS,
      _meta: { kiro: { mcpTool: { identity: { serverName: "agenteschat_agentes", toolName: "post_message" } } } },
    });
    log({ permissionAnswer: answer });
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Bridged." } });
    return done("end_turn");
  }
  if (said.includes("ASK")) {
    const answer = await ask("session/request_permission", {
      sessionId: sid,
      toolCall: { toolCallId: "call_ask", status: "pending", title: "echo agenteschat_agentes" },
      options: OPTIONS,
      _meta: { kiro: { toolId: "run_command", consent: { capability: "shell" } } },
    });
    log({ permissionAnswer: answer });
    update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Asked." } });
    return done("end_turn");
  }
  update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Let me check. " } });
  update(sid, {
    sessionUpdate: "tool_call",
    toolCallId: "c1",
    title: "Run Command",
    kind: "execute",
    status: "pending",
    rawInput: { command: "ls" },
  });
  update(sid, { sessionUpdate: "tool_call_update", toolCallId: "c1", status: "completed", content: text("a.txt\n") });
  update(sid, {
    sessionUpdate: "tool_call",
    toolCallId: "tl",
    title: "Tool Load",
    kind: "other",
    status: "in_progress",
  });
  update(sid, { sessionUpdate: "tool_call_update", toolCallId: "tl", status: "completed" });
  update(sid, {
    sessionUpdate: "tool_call",
    toolCallId: "c2",
    title: "@agenteschat_agentes/post_message",
    kind: "other",
    status: "pending",
  });
  update(sid, { sessionUpdate: "tool_call_update", toolCallId: "c2", status: "completed", content: text("ok") });
  update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } });
  done("end_turn");
}

let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk.toString("utf8");
  let nl = buffer.indexOf("\n");
  while (nl >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    nl = buffer.indexOf("\n");
    if (!line) continue;
    const m = JSON.parse(line);
    if (m.id !== undefined && !m.method) {
      asked.get(m.id)?.(m.result ?? m.error);
      asked.delete(m.id);
      continue;
    }
    log({ method: m.method, params: m.params ?? null });
    const reply = (result) => send({ jsonrpc: "2.0", id: m.id, result });
    if (m.method === "initialize") reply({ protocolVersion: 1, agentCapabilities: { loadSession: true } });
    else if (m.method === "session/new") {
      if (env.FAKE_KIRO_SIGNED_OUT === "1") {
        send({
          jsonrpc: "2.0",
          id: m.id,
          error: { code: -32000, message: "Authentication required. Not logged in. Run `kiro-cli login` first." },
        });
        continue;
      }
      const sessionId = `sess_${Date.now().toString(36)}`;
      keep(sessionId);
      reply({ sessionId, modes: modes(), configOptions: [] });
    } else if (m.method === "session/load") {
      // Like the real CLI: an id it doesn't know loads as an empty session, with nothing replayed.
      if (sessions()[m.params.sessionId]) {
        update(m.params.sessionId, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "old" } });
        update(m.params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "old" } });
      } else keep(m.params.sessionId);
      reply({ _meta: { agentMode: "vibe" } });
    } else if (m.method === "session/set_mode" || m.method === "session/set_config_option") reply({});
    else if (m.method === "session/prompt") void prompt(m.id, m.params);
    else if (m.method === "session/cancel") running?.cancel();
    else if (m.id !== undefined)
      send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found" } });
  }
});
process.stdin.on("end", () => process.exit(0));
