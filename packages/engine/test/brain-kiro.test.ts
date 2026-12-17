import { expect, test } from "bun:test";
import { KIRO_PROTOCOL } from "@dougbot/adapters";
import { KIRO_CLI_MODELS, sharedSignIn } from "@dougbot/providers/plans";
import { brainOptions, defaultBrainModel, isBrainKind, kiroModels } from "../src/brain-settings";
import { type BrainTurnRequest, type ComputerBrainLink, KiroBrain } from "../src/brains/codex";
import { NO_AI_CODES, UNAVAILABLE_CODES } from "../src/brains/select";
import {
  BRAIN_NAMES,
  BRAIN_PLAN_NAMES,
  type BrainEvent,
  type BrainTurn,
  isComputerBrain,
  isSandboxedBrain,
} from "../src/brains/types";
import { sharesSignIns } from "../src/machine-accounts";

const SESSION = "0193aaaa-0000-7000-8000-00000000d0de";
const ACCOUNT = { id: "0193eeee-0000-7000-8000-0000000000d1", label: "Kiro", status: "active" as const };

const turn = (over: Partial<BrainTurn> = {}): BrainTurn => ({
  runId: "0193aaaa-0000-7000-8000-0000000000d1",
  orgId: "org",
  agentId: "agent",
  channelId: "channel",
  threadRootId: null,
  system: "You are Dev.",
  messages: [{ role: "user", content: "run the tests" }],
  tools: [],
  trigger: "run the tests",
  session: { id: SESSION, resume: false, machineId: "m1", cwd: "" },
  account: ACCOUNT,
  ...over,
});

function link(opts: {
  protocol?: number;
  kiro?: boolean;
  tools?: { claude: boolean; codex: boolean; kiro?: boolean; commands: boolean };
  events?: BrainEvent[];
}): ComputerBrainLink & { sent: BrainTurnRequest[] } {
  const sent: BrainTurnRequest[] = [];
  return {
    sent,
    async status() {
      return {
        online: true,
        execAllowed: true,
        protocol: opts.protocol ?? KIRO_PROTOCOL,
        executors: opts.kiro === false ? {} : { kiro: { version: "kiro-cli 3.11.1" } },
        ...(opts.tools ? { access: { tools: opts.tools } } : {}),
      };
    },
    async turn(_machineId, request, { onEvent }) {
      sent.push(request);
      for (const e of opts.events ?? []) onEvent(e);
    },
  };
}

const io = () => ({
  signal: new AbortController().signal,
  executeTool: async () => {
    throw new Error("computer brains don't execute tools in the engine");
  },
});

async function collect(it: AsyncIterable<BrainEvent>) {
  const out: BrainEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

const brain = (l: ComputerBrainLink) => new KiroBrain({ link: l, mcp: async () => ({ token: "tok" }) });

test("Kiro is a computer brain of its own, never sandboxed, signed in per agent where agents are OS users", () => {
  expect(isBrainKind("kiro")).toBe(true);
  expect(isComputerBrain("kiro")).toBe(true);
  expect(isSandboxedBrain("kiro")).toBe(false);
  expect(BRAIN_NAMES.kiro).toBe("Kiro CLI");
  expect(BRAIN_PLAN_NAMES.kiro).toBe("Kiro");
  expect(sharedSignIn("kiro")).toBe(false);
  const m = { protocol: KIRO_PROTOCOL, executors: { mode: "system" } } as never;
  expect(sharesSignIns(m, "kiro")).toBe(false);
});

test("a Kiro turn goes to the runner as kind kiro with its account; its usage passes through as the person's plan", async () => {
  const l = link({
    events: [
      { type: "text_delta", text: "All good." },
      { type: "usage", input: 1000, output: 40, source: "plan", model: "claude-sonnet-5.5" },
      { type: "done", text: "All good.", session: { id: "x" } },
    ],
  });
  const events = await collect(brain(l).run(turn({ model: "claude-sonnet-5.5" }), io()));
  expect(l.sent[0]).toMatchObject({
    kind: "kiro",
    account: ACCOUNT.id,
    model: "claude-sonnet-5.5",
    session: { id: SESSION },
  });
  expect(events.at(-1)).toEqual({ type: "done", text: "All good.", session: { id: SESSION } });
});

test("Kiro refuses before the runner: an older runner, its CLI missing, its switch off", async () => {
  const first = async (l: ComputerBrainLink) => (await collect(brain(l).run(turn(), io())))[0];
  expect(await first(link({ protocol: KIRO_PROTOCOL - 1 }))).toMatchObject({ code: "runner_outdated" });
  expect(await first(link({ kiro: false }))).toMatchObject({ code: "kiro_missing" });
  expect(await first(link({ tools: { claude: true, codex: true, kiro: false, commands: true } }))).toMatchObject({
    code: "tool_off",
  });
  expect(UNAVAILABLE_CODES.has("kiro_missing")).toBe(true);
  expect(NO_AI_CODES.has("kiro_missing")).toBe(true);
});

test("Quem pensa: Kiro where its runner and CLI are, its accounts' models (else its families), its CLI's default", () => {
  const machine = {
    id: "m1",
    name: "mac",
    execAllowed: true,
    protocol: KIRO_PROTOCOL,
    online: true,
    lastSeenAt: new Date(),
    executors: { kiro: { version: "kiro-cli 3.11.1", models: [{ id: "auto", label: "Auto" }] } },
  } as never;
  const option = brainOptions(machine).find((o) => o.kind === "kiro");
  expect(option).toMatchObject({ available: true, defaultModel: null });
  expect(option?.models.map((m) => m.value)).toEqual(["auto"]);
  expect(kiroModels().map((m) => m.value)).toEqual(KIRO_CLI_MODELS.map((m) => m.id));
  expect(defaultBrainModel("kiro")).toBeNull();
  const old = brainOptions({ ...(machine as object), protocol: KIRO_PROTOCOL - 1 } as never).find(
    (o) => o.kind === "kiro",
  );
  expect(old).toMatchObject({ available: false, reason: "runner_old" });
});
