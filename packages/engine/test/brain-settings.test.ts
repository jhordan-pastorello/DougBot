import { afterEach, describe, expect, test } from "bun:test";
import {
  ACCOUNTS_PROTOCOL,
  BRAIN_PROTOCOL,
  CODEX_WINDOWS_PROTOCOL,
  CONTEXT_LIMIT_PROTOCOL,
  GEMINI_ANY_OS_PROTOCOL,
  MISSION_PROTOCOL,
  OPENCODE_ACP_PROTOCOL,
  SPEED_PROTOCOL,
} from "@dougbot/adapters";
import { eq, schema } from "@dougbot/db";
import { MODEL_CATALOG } from "@dougbot/providers";
import { CODING_PLANS, learnPlanModels, planOf } from "@dougbot/providers/plans";
import {
  ConflictError,
  canTalkTo,
  deleteAccount,
  ForbiddenError,
  getAgentBrain,
  newAgentBrainMachines,
  releaseAgents,
  removeMachine,
  setAgentBrain,
  setAgentComputerTarget,
  TARGET_WAKE_DELAY_MS,
  takeBackPlan,
  updateAgent,
  ValidationError,
} from "../src";
import {
  brainModelId,
  brainModelLabel,
  brainModelOptions,
  brainOf,
  brainOptions,
  CLAUDE_CODE_MODELS,
  defaultBrainModel,
  executorBrain,
  normalizeBrainModel,
} from "../src/brain-settings";
import { contextFields, recordPlanUsage, speedFields } from "../src/brains/claude-code";
import { brainAccountFor, brainSpeedFor, planIsOwners } from "../src/brains/select";
import { paysExtraUsage } from "../src/usage-pause";
import { addMember, everyoneWithout, type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";
import { storeAudience } from "./store-audience";

const mac = (patch: Record<string, unknown> = {}) => ({
  id: "m1",
  name: "mac",
  protocol: BRAIN_PROTOCOL,
  execAllowed: true,
  executors: { claude: { version: "2.1.0" }, detectedAt: "2026-10-17" },
  online: true,
  lastSeenAt: new Date(),
  deletedAt: null,
  ...patch,
});

describe("brain settings", () => {
  test("a coding plan's models: any of them by id, its aliases named after what they run there", () => {
    expect(brainModelOptions("claude_code").map((o) => o.label)).toEqual([
      "Fable 5.2",
      "Opus 5.5",
      "Sonnet 5.5",
      "Haiku 5.5",
    ]);
    // Fable runs under Claude Code's own alias, and a full id is kept as its alias.
    expect(normalizeBrainModel("claude_code", "fable")).toBe("fable");
    expect(normalizeBrainModel("claude_code", "claude-fable-5-2")).toBe("fable");
    expect(brainModelId("claude_code", "fable")).toBe("claude-fable-5-2");
    expect(brainModelLabel("claude_code", "fable")).toBe("Fable 5.2");
    expect(brainModelOptions("codex").every((o) => o.modelId?.startsWith("gpt"))).toBe(true);
    // Codex offers the catalog's OpenAI rows, GPT-6.3 Astra first; GPT-6.2 Sol is its default.
    expect(brainModelOptions("codex").map((o) => o.label)).toEqual([
      "GPT-6.3 Astra",
      "GPT-6.2 Astra",
      "GPT-6.2 Sol",
      "GPT-6 Astra",
      "GPT-6.1 Sol",
      "GPT-6.1 Terra",
      "GPT-6 Sol",
      "GPT-6 Luna",
    ]);
    expect(brainModelOptions("codex")[0]).toMatchObject({
      value: "gpt-6.3-astra",
      modelId: "gpt-6.3-astra",
      contextWindow: 1_050_000,
    });
    expect(normalizeBrainModel("codex", "gpt-6-astra")).toBe("gpt-6-astra");
    for (const model of ["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol"]) {
      expect(brainModelOptions("codex").find((o) => o.value === model)).toMatchObject({
        modelId: model,
        contextWindow: 1_050_000,
      });
      expect(normalizeBrainModel("codex", model)).toBe(model);
    }
    // An alias the plan leaves out, or "Automático", is its main model; the value stays an alias.
    expect(brainModelLabel("claude_code", "opus", "zai")).toBe("GLM-5.3");
    expect(brainModelLabel("claude_code", "auto", "minimax")).toBe("MiniMax M3.1 Flash");
    expect(brainModelLabel("claude_code", "opus")).toBe("Opus 5.5");
    expect(normalizeBrainModel("claude_code", "haiku")).toBe("haiku");
    // One of a plan's other models is stored by its id and named after it there; while Claude thinks it runs Sonnet.
    expect(normalizeBrainModel("claude_code", "deepseek-v4.1-flash")).toBe("deepseek-v4.1-flash");
    expect(normalizeBrainModel("claude_code", "k3-256k")).toBe("k3-256k");
    expect(brainModelLabel("claude_code", "deepseek-v4.1-flash", "opencode")).toBe("DeepSeek V4.1 Flash 1214");
    expect(brainModelLabel("claude_code", "deepseek-v4.1-flash", "kimi")).toBe("Kimi for Coding");
    expect(brainModelLabel("claude_code", "deepseek-v4.1-flash")).toBe("Sonnet 5.5");
    expect(brainModelLabel("claude_code", "auto")).toBe("auto");
  });

  test("a Claude alias is named with its version from the catalog row it runs, so a new row renames it", () => {
    for (const o of CLAUDE_CODE_MODELS) {
      const row = MODEL_CATALOG[o.modelId ?? ""];
      expect(row?.provider).toBe("anthropic");
      expect(`Claude ${o.label}`).toBe(row?.label ?? "");
      expect(o.label).toMatch(/^[A-Z][a-z]+ \d+(\.\d+)*$/);
    }
  });

  test("stored values read back; executors map to brains", () => {
    expect(brainOf("claude_code")).toBe("claude_code");
    expect(brainOf("robot")).toBe("model");
    expect(brainOf(null)).toBe("model");
    expect(executorBrain("claude")).toBe("claude_code");
    expect(executorBrain("codex")).toBe("codex");
    expect(executorBrain("agent")).toBe("model");
  });

  test("models: Claude Code aliases mapped to today's ids, Codex free text, defaults", () => {
    expect(normalizeBrainModel("claude_code", "Opus")).toBe("opus");
    expect(normalizeBrainModel("claude_code", "claude-sonnet-5-5")).toBe("sonnet");
    expect(normalizeBrainModel("claude_code", null)).toBeNull();
    expect(() => normalizeBrainModel("claude_code", "gpt-6-sol")).toThrow();
    expect(normalizeBrainModel("codex", "gpt-6.1-codex")).toBe("gpt-6.1-codex");
    expect(() => normalizeBrainModel("codex", "rm -rf /")).toThrow();
    expect(() => normalizeBrainModel("model", "opus")).toThrow();
    expect(defaultBrainModel("claude_code")).toBe("sonnet");
    expect(defaultBrainModel("codex")).toBe("gpt-6.2-sol");
    expect(defaultBrainModel("model")).toBeNull();
    expect(brainModelId("claude_code", "opus")).toBe("claude-opus-5-5");
    expect(brainModelId("claude_code", null)).toBe("claude-sonnet-5-5");
    expect(brainModelId("codex", "gpt-6.1-codex")).toBe("gpt-6.1-codex");
  });

  test("options: on Windows, Codex needs a runner that runs its turns there", () => {
    const reasons = (m: ReturnType<typeof mac>) =>
      brainOptions(m)
        .slice(1, 3)
        .map((o) => [o.kind, o.available, o.reason ?? null]);
    const executors = { claude: { version: "2" }, codex: { version: "codex-cli 0.170.0" }, detectedAt: "x" };
    // An older Windows runner refuses every Codex turn: "update the DougBot program", not "update Codex".
    expect(reasons(mac({ os: "windows", protocol: CODEX_WINDOWS_PROTOCOL - 1, executors }))).toEqual([
      ["claude_code", true, null],
      ["codex", false, "runner_old"],
    ]);
    expect(reasons(mac({ os: "windows", protocol: CODEX_WINDOWS_PROTOCOL, executors }))).toEqual([
      ["claude_code", true, null],
      ["codex", true, null],
    ]);
    expect(reasons(mac({ os: "darwin", protocol: CODEX_WINDOWS_PROTOCOL - 1, executors }))[1]).toEqual([
      "codex",
      true,
      null,
    ]);
  });

  test("options: on Windows OpenCode needs a runner that speaks ACP; a CLI that doesn't run on the computer's system says so", () => {
    const executors = {
      claude: { version: "2" },
      cursor: { version: "2026.11.01" },
      opencode: { version: "1.19.5" },
      grok: { version: "1.0.80" },
      antigravity: { version: "1.2.3" },
      detectedAt: "x",
    };
    const reasons = (m: ReturnType<typeof mac>) =>
      Object.fromEntries(
        brainOptions(m)
          .slice(3)
          // Devin's own protocol is held in brain-devin.test.ts.
          .filter((o) => o.kind !== "devin" && o.kind !== "kiro")
          .map((o) => [o.kind, o.reason ?? null]),
      );
    // An older Windows runner refuses every OpenCode turn; Cursor and Grok Build don't run on Windows; the Antigravity
    // CLI off Linux only from `GEMINI_ANY_OS_PROTOCOL` (ADR 0143, addendum 2026-11-27): before, the runner is too old.
    expect(reasons(mac({ os: "windows", protocol: OPENCODE_ACP_PROTOCOL - 1, executors }))).toEqual({
      cursor: "system",
      opencode: "runner_old",
      grok: "system",
      antigravity: "runner_old",
    });
    expect(reasons(mac({ os: "windows", protocol: OPENCODE_ACP_PROTOCOL, executors })).opencode).toBeNull();
    expect(reasons(mac({ os: "darwin", protocol: OPENCODE_ACP_PROTOCOL - 1, executors }))).toEqual({
      cursor: null,
      opencode: null,
      grok: null,
      antigravity: "runner_old",
    });
    for (const os of ["windows", "darwin"]) {
      expect(reasons(mac({ os, protocol: GEMINI_ANY_OS_PROTOCOL, executors })).antigravity).toBeNull();
    }
    expect(reasons(mac({ os: "other", protocol: GEMINI_ANY_OS_PROTOCOL, executors })).antigravity).toBe("system");
    expect(reasons(mac({ os: "linux", protocol: GEMINI_ANY_OS_PROTOCOL - 1, executors })).antigravity).toBeNull();
    expect(reasons(mac({ os: "linux", protocol: OPENCODE_ACP_PROTOCOL, executors }))).toEqual({
      cursor: null,
      opencode: null,
      grok: null,
      antigravity: null,
    });
  });

  test("options: only what the computer has; why the rest can't be chosen", () => {
    const reasons = (m: ReturnType<typeof mac> | null) =>
      brainOptions(m).map((o) => [o.kind, o.available, o.reason ?? null]);
    expect(reasons(null)).toEqual([
      ["model", true, null],
      ["claude_code", false, "no_computer"],
      ["codex", false, "no_computer"],
      ["cursor", false, "no_computer"],
      ["opencode", false, "no_computer"],
      ["grok", false, "no_computer"],
      ["antigravity", false, "no_computer"],
      ["devin", false, "no_computer"],
      ["kiro", false, "no_computer"],
    ]);
    expect(reasons(mac())).toEqual([
      ["model", true, null],
      ["claude_code", true, null],
      ["codex", false, "not_installed"],
      // Cursor needs runner protocol 36 (`CURSOR_PROTOCOL`).
      ["cursor", false, "runner_old"],
      // OpenCode needs runner protocol 39 (`OPENCODE_PROTOCOL`).
      ["opencode", false, "runner_old"],
      // Grok needs runner protocol 43 (`GROK_PROTOCOL`).
      ["grok", false, "runner_old"],
      // The Antigravity CLI needs runner protocol 44 (`ANTIGRAVITY_PROTOCOL`).
      ["antigravity", false, "runner_old"],
      // The Devin CLI needs runner protocol 85 (`DEVIN_PROTOCOL`).
      ["devin", false, "runner_old"],
      // The Kiro CLI needs runner protocol 87 (`KIRO_PROTOCOL`).
      ["kiro", false, "runner_old"],
    ]);
    expect(reasons(mac({ execAllowed: false }))[1]).toEqual(["claude_code", false, "exec_off"]);
    expect(reasons(mac({ protocol: MISSION_PROTOCOL - 1 }))[1]).toEqual(["claude_code", false, "runner_old"]);
    // A runner with missions (protocol 5–7) but without `brain.turn`: the engine would refuse every run.
    expect(reasons(mac({ protocol: BRAIN_PROTOCOL - 1 })).slice(1, 3)).toEqual([
      ["claude_code", false, "runner_old"],
      ["codex", false, "runner_old"],
    ]);
    expect(reasons(mac({ protocol: BRAIN_PROTOCOL }))[1]).toEqual(["claude_code", true, null]);
    // Its runner hasn't looked yet: nobody knows what's there, and it says that, never "not installed".
    const looking = reasons(mac({ executors: {} })).slice(1, 3);
    expect(looking).toEqual([
      ["claude_code", true, null],
      ["codex", false, "not_reported"],
    ]);
    // Codex counts at any version, whatever its line says.
    for (const version of ["codex-cli 0.100.0", "codex-cli 0.170.0", ""]) {
      expect(reasons(mac({ executors: { codex: { version }, detectedAt: "x" } })).slice(1, 3)).toEqual([
        ["claude_code", false, "not_installed"],
        ["codex", true, null],
      ]);
    }
    // There and failing to start: said as that, never "not installed".
    const broken = mac({ executors: { codex: { version: "0.170.0" }, broken: { claude: "boom" }, detectedAt: "x" } });
    expect(reasons(broken).slice(1, 3)).toEqual([
      ["claude_code", false, "cant_start"],
      ["codex", true, null],
    ]);
    const both = mac({ executors: { claude: { version: "2" }, codex: { version: "0.170.0" }, detectedAt: "x" } });
    expect(
      brainOptions(both).every(
        (o) => o.available || ["cursor", "opencode", "grok", "antigravity", "devin", "kiro"].includes(o.kind),
      ),
    ).toBe(true);
    // Installed but turned off in the app's Tools: says so (not "not installed"); turned on, available.
    const off = mac({ ...both, access: { tools: { claude: false, codex: true } } });
    expect(reasons(off).slice(1, 3)).toEqual([
      ["claude_code", false, "tool_off"],
      ["codex", true, null],
    ]);
    // Not installed stays "not_installed" even when its toggle is off in the app's Tools.
    const uninstalledOff = mac({
      ...both,
      protocol: OPENCODE_ACP_PROTOCOL,
      executors: { detectedAt: "2026-01-01T00:00:00Z" },
      access: { tools: { claude: false, codex: false, opencode: false, cursor: false } },
    });
    expect(reasons(uninstalledOff).slice(1, 3)).toEqual([
      ["claude_code", false, "not_installed"],
      ["codex", false, "not_installed"],
    ]);
    expect(brainOptions(uninstalledOff).find((o) => o.kind === "opencode")?.reason).toBe("not_installed");
    expect(brainOptions(uninstalledOff).find((o) => o.kind === "cursor")?.reason).toBe("not_installed");
    expect(reasons(mac({ access: { tools: { claude: true } } }))[1]).toEqual(["claude_code", true, null]);
    // Commands off (the app's default for a new workspace) with Claude Code on: the plan still thinks there, as the
    // runner runs it; "no permission to run programs" is only for a runner that reports no tools.
    const commandsOff = mac({
      ...both,
      execAllowed: false,
      access: { tools: { claude: true, codex: true, commands: false } },
    });
    expect(reasons(commandsOff).slice(1, 3)).toEqual([
      ["claude_code", true, null],
      ["codex", true, null],
    ]);
  });
});

/*
 * ADR 0059 §2–3 and §5: a plan thinks only for its owner's agents, one
 * account per agent, and an agent on a plan answers only its owner until the
 * owner turns on "Atende outras pessoas".
 */
let f: Fixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

const ANAS = "0193dddd-0000-4000-8000-0000000000a1";
const BIAS = "0193dddd-0000-4000-8000-0000000000b1";
const MINIS = "0193dddd-0000-4000-8000-0000000000c1";

/** Ana's computer, with Claude Code on it, and her agent Dev there on the API; Bia a member, Caio an admin. */
async function world() {
  const fx = await setup();
  f = fx;
  const paired = await pairMachine({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, {
    name: "mac",
    protocol: ACCOUNTS_PROTOCOL,
    exec: true,
  });
  const machineId = paired.machineId;
  await fx.db
    .update(schema.machines)
    .set({ executors: { claude: { version: "2.1.304", loggedIn: true }, detectedAt: new Date().toISOString() } })
    .where(eq(schema.machines.id, machineId));
  await fx.db.update(schema.agents).set({ machineId }).where(eq(schema.agents.id, fx.agent.id));
  const bia = await addMember(fx.db, fx.org.id, "member", "bia");
  const caio = await addMember(fx.db, fx.org.id, "admin", "caio");
  const account = (id: string, createdBy: string) =>
    fx.db
      .insert(schema.machineAccounts)
      .values({ id, orgId: fx.org.id, machineId, kind: "claude_code", label: id, status: "active", createdBy });
  const row = async (id = fx.agent.id) => {
    const [r] = await fx.db.select().from(schema.agents).where(eq(schema.agents.id, id));
    if (!r) throw new Error("no agent");
    return r;
  };
  const audits = (action: string) => fx.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, action));
  /** Dan edits every agent ("Editar qualquer agente") but may not use other people's plans. */
  const editor = async () => {
    const dan = await addMember(fx.db, fx.org.id, "member", "dan");
    const [role] = await fx.db
      .insert(schema.orgRoles)
      .values({ orgId: fx.org.id, name: "Editores", permissions: ["manage_agents"] })
      .returning();
    if (!role) throw new Error("no role");
    await fx.db.insert(schema.organizationMemberRoles).values({ orgId: fx.org.id, userId: dan.id, roleId: role.id });
    return dan;
  };
  return { fx, deps: { db: fx.db }, machineId, bia, caio, account, row, audits, editor };
}

describe("Criar agente: what a new agent could think with", () => {
  test("admins see every computer with what it offers; a member the server's own and theirs, never someone else's", async () => {
    const { fx, deps, machineId, bia, caio } = await world();
    const [mine] = await newAgentBrainMachines(deps, caio.id, fx.org.id);
    expect(mine).toMatchObject({ machineId, name: "mac" });
    expect(mine?.options.find((o) => o.kind === "claude_code")?.available).toBe(true);
    expect(mine?.options.find((o) => o.kind === "codex")).toMatchObject({ available: false, reason: "not_installed" });
    // Ana's Mac is hers: Bia's new agent can't live there.
    expect(await newAgentBrainMachines(deps, bia.id, fx.org.id)).toEqual([]);
    // The server's own computer is recorded as its owner's, yet it is the workspace's: Bia's agent may live there.
    await fx.db.update(schema.machines).set({ kind: "host" }).where(eq(schema.machines.id, machineId));
    expect((await newAgentBrainMachines(deps, bia.id, fx.org.id)).map((m) => m.machineId)).toEqual([machineId]);
    await everyoneWithout(fx.db, fx.org.id, "create_agents");
    await expect(newAgentBrainMachines(deps, bia.id, fx.org.id)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("context window (Configuração avançada)", () => {
  test("any brain keeps a limit from CONTEXT_LIMITS through a switch; anything else is refused; audited", async () => {
    const { fx, deps, row, audits } = await world();
    const onApi = await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { contextTokens: 400_000 });
    expect(onApi).toMatchObject({ brain: "model", contextTokens: 400_000 });
    expect(await row()).toMatchObject({ contextTokens: 400_000 });
    expect((await audits("agent.brain")).at(-1)?.details).toMatchObject({
      from: { contextTokens: null },
      to: { contextTokens: 400_000 },
    });
    // It is the agent's, not the brain's: a switch keeps it, and so does a change that leaves it out.
    const onPlan = await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { brain: "claude_code" });
    expect(onPlan).toMatchObject({ brain: "claude_code", contextTokens: 400_000 });
    expect((await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { model: "opus" })).contextTokens).toBe(
      400_000,
    );
    for (const bad of [300_000, "400000", -1, 2_000_000]) {
      await expect(
        setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { contextTokens: bad }),
      ).rejects.toBeInstanceOf(ValidationError);
    }
    // Null: the model's own window again.
    expect(
      (await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { contextTokens: null })).contextTokens,
    ).toBe(null);
    expect(await row()).toMatchObject({ contextTokens: null });
  });

  test("a switch lands on Automático where the brain has it (doug-0052), unless a model comes with it", async () => {
    const { fx, deps, row } = await world();
    // A fixed model on the API brain, then a switch with no model: Claude Code starts automatic, effort too.
    await fx.db
      .update(schema.agents)
      .set({ model: "claude-opus-5-5", brainModel: "opus", brainEffort: "max" })
      .where(eq(schema.agents.id, fx.agent.id));
    expect(await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { brain: "claude_code" })).toMatchObject({
      brain: "claude_code",
    });
    expect(await row()).toMatchObject({ brainModel: "auto", brainEffort: "auto" });
    // A model someone chooses stays theirs, and a change on the same brain keeps the effort they set.
    await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { model: "opus", effort: "high" });
    expect(await row()).toMatchObject({ brainModel: "opus", brainEffort: "high" });
    await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { model: "sonnet" });
    expect(await row()).toMatchObject({ brainModel: "sonnet", brainEffort: "high" });
  });

  test("a computer turn carries it only to a runner that knows it (protocol 28)", () => {
    const chosen = { contextTokens: 1_000_000 };
    for (const kind of ["claude_code", "codex", "cursor"]) {
      expect(contextFields(CONTEXT_LIMIT_PROTOCOL, chosen, kind)).toEqual(chosen);
      expect(contextFields(CONTEXT_LIMIT_PROTOCOL - 1, chosen, kind)).toEqual({});
    }
    // "Automático": no fixed 200K cap is injected — every brain follows the provider's reported window (doug-0093).
    expect(contextFields(CONTEXT_LIMIT_PROTOCOL, {}, "claude_code")).toEqual({});
    expect(contextFields(CONTEXT_LIMIT_PROTOCOL, {}, "codex")).toEqual({});
    expect(contextFields(undefined, {}, "codex")).toEqual({});
    expect(contextFields(CONTEXT_LIMIT_PROTOCOL, {}, "cursor")).toEqual({});
    expect(contextFields(CONTEXT_LIMIT_PROTOCOL, {}, "antigravity")).toEqual({});
    // An older runner never sees it: it keeps compacting at the model's window.
    expect(contextFields(CONTEXT_LIMIT_PROTOCOL - 1, {}, "claude_code")).toEqual({});
  });

  test("each model choice says its window: which limits are worth offering with it", () => {
    expect(brainModelOptions("claude_code").find((o) => o.value === "opus")?.contextWindow).toBe(1_000_000);
    // A coding plan's models are listed from its catalog by the apps, which read the window off the id (`[1m]`).
    expect(planOf("minimax")?.claudeCode.models.every((m) => m.id.endsWith("[1m]"))).toBe(true);
  });
});

describe("Velocidade (ADR 0149)", () => {
  const fastAgent = { brain: "codex", brainSpeed: "fast", builtin: null };
  const onPlan = { kind: "codex" as const, model: "gpt-6.1-sol" };
  const conversation = { background: false, workId: null };

  test("a conversation's turn of an agent set to it, with a model and sign-in that have it", () => {
    expect(brainSpeedFor(fastAgent, onPlan, conversation, false)).toBe("fast");
    expect(brainSpeedFor(fastAgent, { kind: "codex" }, conversation, false)).toBe("fast");
    expect(
      brainSpeedFor(
        { ...fastAgent, brain: "claude_code" },
        { kind: "claude_code", model: "opus" },
        conversation,
        false,
      ),
    ).toBe("fast");
    expect(brainSpeedFor({ ...fastAgent, brainSpeed: "standard" }, onPlan, conversation, false)).toBeUndefined();
  });

  test("never a routine, long work or a mission: nobody is waiting", () => {
    expect(brainSpeedFor(fastAgent, onPlan, conversation, true)).toBeUndefined();
    expect(brainSpeedFor(fastAgent, onPlan, { ...conversation, background: true }, false)).toBeUndefined();
    expect(brainSpeedFor(fastAgent, onPlan, { ...conversation, workId: "work" }, false)).toBeUndefined();
    expect(brainSpeedFor(fastAgent, { ...onPlan, missionId: "mission" }, conversation, false)).toBeUndefined();
  });

  test("never where it doesn't apply: another model, sign-in or brain, a mission's other brain, the right hand", () => {
    expect(brainSpeedFor(fastAgent, { kind: "codex", model: "gpt-5.5" }, conversation, false)).toBeUndefined();
    const keyAccount = { id: "a", label: "Key", status: "active" as const, provider: "zai" };
    expect(brainSpeedFor(fastAgent, { ...onPlan, account: keyAccount }, conversation, false)).toBeUndefined();
    const onClaude = { ...fastAgent, brain: "claude_code" };
    expect(brainSpeedFor(onClaude, { kind: "claude_code", model: "sonnet" }, conversation, false)).toBeUndefined();
    expect(
      brainSpeedFor({ ...fastAgent, brain: "opencode" }, { kind: "opencode" }, conversation, false),
    ).toBeUndefined();
    expect(brainSpeedFor(onClaude, onPlan, conversation, false)).toBeUndefined();
    expect(brainSpeedFor({ ...fastAgent, builtin: "right_hand" }, onPlan, conversation, false)).toBeUndefined();
  });

  test("it travels only to a runner that knows it (protocol 46)", () => {
    expect(speedFields(SPEED_PROTOCOL, { speed: "fast" })).toEqual({ speed: "fast" });
    expect(speedFields(SPEED_PROTOCOL - 1, { speed: "fast" })).toEqual({});
    expect(speedFields(SPEED_PROTOCOL, {})).toEqual({});
  });

  test("saved with the same permission as the effort, audited, kept through a switch; anything else is refused", async () => {
    const { fx, deps, bia, row, audits } = await world();
    await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { brain: "claude_code" });
    expect(await row()).toMatchObject({ brainSpeed: "standard" });
    const saved = await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { speed: "fast" });
    expect(saved.speed).toBe("fast");
    expect((await audits("agent.brain")).at(-1)?.details).toMatchObject({
      from: { speed: "standard" },
      to: { speed: "fast" },
    });
    await expect(setAgentBrain(deps, bia.id, fx.org.id, fx.agent.id, { speed: "standard" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(setAgentBrain(deps, bia.id, fx.org.id, fx.agent.id, { effort: "low" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { speed: "turbo" })).rejects.toBeInstanceOf(
      ValidationError,
    );
    // A move to what doesn't take it leaves the choice there for when it comes back.
    expect((await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { brain: "model" })).speed).toBe("fast");
    expect(await row()).toMatchObject({ brain: "model", brainSpeed: "fast" });
  });
});

describe("changing what an agent thinks with never changes who it answers (doug-0201)", () => {
  test("onto a plan, from one plan to another and back, whatever an older app says: the stored list stays, nothing audited", async () => {
    const { fx, deps, machineId, bia, caio, row, audits } = await world();
    await fx.db
      .update(schema.machines)
      .set({
        executors: {
          claude: { version: "2.1.304", loggedIn: true },
          codex: { version: "0.170.0" },
          detectedAt: new Date().toISOString(),
        },
      })
      .where(eq(schema.machines.id, machineId));
    for (const mode of ["everyone", "people"] as const) {
      await storeAudience(fx.db, fx.agent.id, { mode, userIds: mode === "people" ? [bia.id] : [] });
      const before = await row();
      for (const input of [
        { brain: "claude_code" },
        { onlyOwner: true },
        { model: "opus" },
        { brain: "codex", onlyOwner: true },
        { brain: "model" },
        { onlyOwner: false },
      ]) {
        const view = await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, input);
        expect({ input, onlyOwner: view.onlyOwner }).toEqual({ input, onlyOwner: false });
        const now = await row();
        expect(now).toMatchObject({ audienceMode: before.audienceMode, audienceUserIds: before.audienceUserIds });
        expect(canTalkTo(now, caio.id, { talks: true, roleIds: [] })).toBe(true);
      }
    }
    expect(await audits("agent.audience_changed")).toEqual([]);
  });
});

describe("a plan thinks only for its owner's agents, one account each", () => {
  test("the agent's owner's accounts only, picked by its owner or an admin; another agent's with moveAccount, unless for all", async () => {
    const { fx, deps, machineId, bia, caio, account, row, audits, editor } = await world();
    await account(ANAS, fx.owner.id);
    await account(BIAS, bia.id);
    const [theo] = await fx.db
      .insert(schema.agents)
      .values({
        orgId: fx.org.id,
        name: "Theo",
        handle: "theo",
        model: "claude-sonnet-5-5",
        ownerUserId: fx.owner.id,
        machineId,
        brain: "claude_code",
        brainAccountId: ANAS,
      })
      .returning();
    if (!theo) throw new Error("no agent");
    // Bia keeps hers to herself ("Só eu", ADR 0059 §3): Dev's page lists Ana's account, never Bia's.
    await fx.db.update(schema.machineAccounts).set({ serves: "owner" }).where(eq(schema.machineAccounts.id, BIAS));
    const dan = await editor();
    const seen = await getAgentBrain(deps, dan.id, fx.org.id, fx.agent.id);
    expect(seen.accounts.map((a) => a.id)).toEqual([ANAS]);
    expect(seen.canUseOthersPlans).toBe(true);
    // Bia's plan thinks only for Bia's agents: nobody gives it to Dev.
    const theirs = await setAgentBrain(deps, dan.id, fx.org.id, fx.agent.id, {
      brain: "claude_code",
      account: BIAS,
    }).catch((e) => e);
    expect(theirs).toBeInstanceOf(ForbiddenError);
    expect(theirs.code).toBe("account.not_owner");
    // An older app still sends the removed switches: ignored, from an admin too, and nothing stored changes.
    const agentRow = async () => (await fx.db.select().from(schema.agents).where(eq(schema.agents.id, fx.agent.id)))[0];
    const stored = await agentRow();
    const ignored = await setAgentBrain(deps, caio.id, fx.org.id, fx.agent.id, { extraUsage: false, fallback: false });
    expect(ignored).toMatchObject({ fallback: false, extraUsage: true });
    expect(await agentRow()).toEqual(stored);
    const taken = await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, {
      brain: "claude_code",
      account: ANAS,
    }).catch((e) => e);
    expect(taken).toBeInstanceOf(ConflictError);
    expect(taken).toMatchObject({ code: "account.in_use", params: { agent: "Theo", agentId: theo.id } });

    // An admin picks among Ana's own, as she would.
    const moved = await setAgentBrain(deps, caio.id, fx.org.id, fx.agent.id, {
      brain: "claude_code",
      account: ANAS,
      moveAccount: true,
    });
    expect(moved.account).toBe(ANAS);
    // Theo goes back to the computer's own sign-in, Ana's like Theo.
    expect(await row(theo.id)).toMatchObject({ brainAccountId: null, brain: "claude_code" });
    expect((await audits("account.moved"))[0]?.details).toEqual({ from: theo.id, to: fx.agent.id });
    // Theo can't take it back without moving it: a login made for one agent thinks for one.
    const back = await setAgentBrain(deps, fx.owner.id, fx.org.id, theo.id, { account: ANAS }).catch((e) => e);
    expect(back).toMatchObject({ code: "account.in_use", params: { agentId: fx.agent.id } });

    // One the runner made for all of Ana's agents there thinks for both, with no move.
    await fx.db.update(schema.machineAccounts).set({ shared: true }).where(eq(schema.machineAccounts.id, ANAS));
    const both = await setAgentBrain(deps, fx.owner.id, fx.org.id, theo.id, { account: ANAS });
    expect(both.accounts.find((a) => a.id === ANAS)?.usedBy.sort()).toEqual(["Dev", "Theo"]);
    expect(await row(fx.agent.id)).toMatchObject({ brainAccountId: ANAS });
    expect(await audits("account.moved")).toHaveLength(1);
  });

  test("the computer's own sign-in: only for its pairer's agents; an account that goes sends the others to the API", async () => {
    const { fx, deps, bia, caio, account, row } = await world();
    await account(BIAS, bia.id);
    await fx.db
      .update(schema.agents)
      .set({ ownerUserId: bia.id, brain: "claude_code", brainAccountId: BIAS })
      .where(eq(schema.agents.id, fx.agent.id));
    expect(await getAgentBrain(deps, bia.id, fx.org.id, fx.agent.id)).toMatchObject({
      canUsePlans: true,
      ownSignIn: false,
      canManageAccounts: false,
    });
    const own = await setAgentBrain(deps, bia.id, fx.org.id, fx.agent.id, { account: null }).catch((e) => e);
    expect(own).toBeInstanceOf(ForbiddenError);
    expect(own.code).toBe("account.not_owner");
    const admin = await setAgentBrain(deps, caio.id, fx.org.id, fx.agent.id, { account: null }).catch((e) => e);
    expect(admin.code).toBe("account.not_owner");
    // Her account goes: the computer's own sign-in is Ana's, so Bia's agent goes back to the API.
    expect(await releaseAgents(fx.db, fx.org.id, [BIAS])).toEqual([fx.agent.id]);
    expect(await row()).toMatchObject({ brain: "model", brainAccountId: null });
  });

  test("a new owner who doesn't own the plan sends the agent to the API (audited); one who does keeps it, and who it answers", async () => {
    const { fx, bia, account, row, audits } = await world();
    await account(ANAS, fx.owner.id);
    await fx.db
      .update(schema.agents)
      .set({ brain: "claude_code", brainAccountId: ANAS })
      .where(eq(schema.agents.id, fx.agent.id));
    await updateAgent(fx.db, fx.owner.id, fx.org.id, fx.agent.id, { ownerUserId: bia.id });
    expect(await row()).toMatchObject({ ownerUserId: bia.id, brain: "model", brainAccountId: null });
    expect((await audits("agent.brain")).at(-1)?.details).toMatchObject({
      to: { brain: "model", account: null },
      reason: "owner_changed",
    });
    // On the computer's own sign-in (Ana's), shared by someone else: Ana takes it over and answers alone.
    await fx.db
      .update(schema.agents)
      .set({ brain: "claude_code", audienceMode: "everyone" })
      .where(eq(schema.agents.id, fx.agent.id));
    await updateAgent(fx.db, fx.owner.id, fx.org.id, fx.agent.id, { ownerUserId: fx.owner.id });
    expect(await row()).toMatchObject({ brain: "claude_code", audienceMode: "everyone" });
    // Restricted with nobody picked already answers its owner alone: the handover keeps it restricted.
    await fx.db
      .update(schema.agents)
      .set({ ownerUserId: bia.id, audienceMode: "people", audienceUserIds: [] })
      .where(eq(schema.agents.id, fx.agent.id));
    await updateAgent(fx.db, fx.owner.id, fx.org.id, fx.agent.id, { ownerUserId: fx.owner.id });
    expect(await row()).toMatchObject({ brain: "claude_code", audienceMode: "people", audienceUserIds: [] });
  });
});

describe("Usar planos de outras pessoas (ADR 0059 §3, amended 2026-11-04)", () => {
  test("an admin gives Dev Bia's plan: billed to Bia, and she takes it back in one click", async () => {
    const { fx, deps, machineId, bia, caio, account, row, audits } = await world();
    await account(ANAS, fx.owner.id);
    await account(BIAS, bia.id);
    // Admins hold it by default (and owners always): every plan on Dev's computer, each with its owner.
    const seen = await getAgentBrain(deps, caio.id, fx.org.id, fx.agent.id);
    expect(seen.canUseOthersPlans).toBe(true);
    expect(seen.accounts.map((a) => [a.id, a.ownerId, a.email])).toEqual([
      [ANAS, fx.owner.id, null],
      [BIAS, bia.id, null],
    ]);

    const lent = await setAgentBrain(deps, caio.id, fx.org.id, fx.agent.id, { brain: "claude_code", account: BIAS });
    expect(lent).toMatchObject({ brain: "claude_code", account: BIAS, onlyOwner: false });
    expect(await row()).toMatchObject({ brainAccountId: BIAS, brainAccountLentBy: caio.id });
    expect((await audits("account.lent"))[0]).toMatchObject({
      targetId: BIAS,
      details: { agentId: fx.agent.id, owner: bia.id },
    });
    // The plan stays Bia's: her usage, her limits. Its turns think with her account, and only she pays extra usage.
    const agent = await row();
    expect(await planIsOwners(fx.db, agent, machineId, { id: BIAS })).toBe(true);
    // Kept to Bia ("Só eu"), it thinks for nobody else's agent.
    await fx.db.update(schema.machineAccounts).set({ serves: "owner" }).where(eq(schema.machineAccounts.id, BIAS));
    expect(await planIsOwners(fx.db, agent, machineId, { id: BIAS })).toBe(false);
    await fx.db.update(schema.machineAccounts).set({ serves: "everyone" }).where(eq(schema.machineAccounts.id, BIAS));
    expect((await brainAccountFor(fx.db, agent, "claude_code", machineId))?.id).toBe(BIAS);
    const usage = await recordPlanUsage(fx.db, {
      orgId: fx.org.id,
      agentId: fx.agent.id,
      provider: "claude_code",
      machineId,
      accountId: BIAS,
      inputTokens: 10,
      outputTokens: 5,
    });
    const [record] = await fx.db
      .select()
      .from(schema.usageRecords)
      .where(eq(schema.usageRecords.id, usage ?? ""));
    expect(record).toMatchObject({ brainAccountId: BIAS, billedTo: "plan", costNanoUsd: 0 });
    // Its long work never spends Bia's paid extra usage.
    expect(paysExtraUsage(await row())).toBe(false);

    // Her plan serves the whole workspace, as she chose: nobody is told, no note and no email.
    expect(await fx.db.select().from(schema.outbox).where(eq(schema.outbox.kind, "agent.plan_lent"))).toEqual([]);

    // Only Bia takes it back; Dev goes back to the computer's own sign-in, which is its owner's.
    expect((await takeBackPlan(deps, caio.id, fx.org.id, BIAS).catch((e) => e)).code).toBe("account.not_owner");
    expect(await takeBackPlan(deps, bia.id, fx.org.id, BIAS, fx.agent.id)).toEqual({ agentIds: [fx.agent.id] });
    expect(await row()).toMatchObject({ brainAccountId: null, brainAccountLentBy: null, brain: "claude_code" });
    expect((await audits("account.taken_back"))[0]).toMatchObject({
      actorId: bia.id,
      details: { agentId: fx.agent.id, lentBy: caio.id },
    });
  });

  test("a plan given leaves with its own switch; only the owner's own plan pays extra usage", async () => {
    const { fx, deps, bia, caio, account, row } = await world();
    await account(BIAS, bia.id);
    // Dev's long work may use its owner's own plan's paid extra usage, never Bia's given to it.
    expect(paysExtraUsage(await row())).toBe(true);
    const lent = await setAgentBrain(deps, caio.id, fx.org.id, fx.agent.id, { brain: "claude_code", account: BIAS });
    expect(paysExtraUsage(await row())).toBe(false);
    // Older phone builds read the view's switch; the previous release reads the column during a deploy or a rollback.
    expect(lent.extraUsage).toBe(false);
    expect((await row()).brainExtraUsage).toBe(false);
    // On her plan someone let everyone talk to Dev, and the previous release's switch was turned on.
    await fx.db
      .update(schema.agents)
      .set({ audienceMode: "everyone", brainExtraUsage: true })
      .where(eq(schema.agents.id, fx.agent.id));
    await takeBackPlan(deps, bia.id, fx.org.id, BIAS, fx.agent.id);
    // Back on its owner's own sign-in: who it answers never changes with what it thinks with.
    expect(await row()).toMatchObject({ brain: "claude_code", audienceMode: "everyone", brainExtraUsage: false });
    expect(paysExtraUsage(await row())).toBe(true);
  });

  test("a login another agent has stays there; taking back from all leaves Bia's own agents alone", async () => {
    const { fx, deps, machineId, bia, caio, account, row } = await world();
    await account(BIAS, bia.id);
    const agentOf = async (name: string, ownerUserId: string) => {
      const [a] = await fx.db
        .insert(schema.agents)
        .values({
          orgId: fx.org.id,
          name,
          handle: name.toLowerCase(),
          model: "claude-sonnet-5-5",
          ownerUserId,
          machineId,
        })
        .returning();
      if (!a) throw new Error("no agent");
      return a;
    };
    const bea = await agentOf("Bea", bia.id);
    const theo = await agentOf("Theo", fx.owner.id);
    await setAgentBrain(deps, bia.id, fx.org.id, bea.id, { brain: "claude_code", account: BIAS });
    // Bia's own agent has her login: nobody else takes it, moving or not.
    for (const move of [false, true]) {
      const taken = await setAgentBrain(deps, caio.id, fx.org.id, fx.agent.id, {
        brain: "claude_code",
        account: BIAS,
        moveAccount: move,
      }).catch((e) => e);
      expect(taken.code).toBe("account.in_use");
    }
    // Made for all of her agents there, it thinks for the ones others give it too.
    await fx.db.update(schema.machineAccounts).set({ shared: true }).where(eq(schema.machineAccounts.id, BIAS));
    await setAgentBrain(deps, caio.id, fx.org.id, fx.agent.id, { brain: "claude_code", account: BIAS });
    await setAgentBrain(deps, fx.owner.id, fx.org.id, theo.id, { brain: "claude_code", account: BIAS });
    expect((await row(theo.id)).brainAccountLentBy).toBe(fx.owner.id);
    const back = await takeBackPlan(deps, bia.id, fx.org.id, BIAS);
    expect(back.agentIds.sort()).toEqual([fx.agent.id, theo.id].sort());
    expect(await row(bea.id)).toMatchObject({ brainAccountId: BIAS, brainAccountLentBy: null });
  });

  test("Doug on a teammate's plan: given by whoever manages it while the plan serves everyone, never one kept to its owner", async () => {
    const { fx, deps, bia, caio, account, editor } = await world();
    await account(BIAS, bia.id);
    const [lodi] = await fx.db
      .insert(schema.agents)
      .values({ orgId: fx.org.id, name: "Doug", handle: "doug", model: "claude-sonnet-5-5", builtin: "right_hand" })
      .returning();
    if (!lodi) throw new Error("no agent");
    const dan = await editor();
    await fx.db.update(schema.machineAccounts).set({ serves: "owner" }).where(eq(schema.machineAccounts.id, BIAS));
    const refused = await setAgentBrain(deps, caio.id, fx.org.id, lodi.id, {
      brain: "claude_code",
      account: BIAS,
    }).catch((e) => e);
    expect(refused.code).toBe("account.not_owner");
    await fx.db.update(schema.machineAccounts).set({ serves: "everyone" }).where(eq(schema.machineAccounts.id, BIAS));
    expect(
      await setAgentBrain(deps, dan.id, fx.org.id, lodi.id, { brain: "claude_code", account: BIAS }),
    ).toMatchObject({ account: BIAS });
    await setAgentBrain(deps, dan.id, fx.org.id, lodi.id, { brain: "model" });
    const view = await setAgentBrain(deps, caio.id, fx.org.id, lodi.id, { brain: "claude_code", account: BIAS });
    expect(view).toMatchObject({ account: BIAS, onlyOwner: true });
    const [saved] = await fx.db.select().from(schema.agents).where(eq(schema.agents.id, lodi.id));
    expect(saved).toMatchObject({ brainAccountId: BIAS, brainAccountLentBy: caio.id, planForOthers: false });
    expect(await takeBackPlan(deps, bia.id, fx.org.id, BIAS)).toEqual({ agentIds: [lodi.id] });
  });
});

test("a model its plan's list dropped since: a save that repeats it goes through, a new choice of it doesn't", async () => {
  const { fx, deps } = await world();
  const save = (input: Parameters<typeof setAgentBrain>[4]) =>
    setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, input);
  await save({ brain: "claude_code", model: "hy3" });
  const table = CODING_PLANS.opencode.claudeCode.models;
  learnPlanModels({ opencode: table.filter((m) => m.id !== "hy3") });
  try {
    expect(await save({ brain: "claude_code", model: "hy3" })).toMatchObject({ model: "hy3" });
    await save({ model: "opus" });
    await expect(save({ model: "hy3" })).rejects.toBeInstanceOf(ValidationError);
  } finally {
    learnPlanModels({ opencode: table });
  }
});

describe("what the agent thinks with changes: its computer waits look again", () => {
  /** A run of Dev parked with `transcript`; `wokenNow` says whether a brain change queued it again. */
  const parked = async (
    fx: Fixture,
    transcript: Record<string, unknown>,
    status: "waiting_input" | "waiting_approval" = "waiting_input",
  ) => {
    const [run] = await fx.db
      .insert(schema.agentRuns)
      .values({
        orgId: fx.org.id,
        agentId: fx.agent.id,
        channelId: fx.general.id,
        threadRootId: crypto.randomUUID(),
        triggerMessageId: crypto.randomUUID(),
        trigger: "mention",
        hop: 1,
        status,
        transcript,
      })
      .returning();
    if (!run) throw new Error("no run");
    return run.id;
  };
  const offline = (machineId: string, extra: Record<string, unknown> = {}) => ({
    waitingForBrain: { kind: "claude_code", machineId, code: "machine_offline", waitId: Bun.randomUUIDv7() },
    ...extra,
  });
  const wokenNow = async (fx: Fixture, runId: string) =>
    (await fx.db.select({ key: schema.outbox.dedupeKey }).from(schema.outbox)).some((j) =>
      j.key?.startsWith(`agent_run.execute:${runId}:switched:`),
    );

  test("a plan taken back, the computer moved or removed: its computer waits go on, a person's answer still waits", async () => {
    const { fx, deps, machineId, bia, caio, account } = await world();
    await account(BIAS, bia.id);
    await setAgentBrain(deps, caio.id, fx.org.id, fx.agent.id, { brain: "claude_code", account: BIAS });
    const onPlan = await parked(fx, offline(machineId));
    const question = await parked(fx, { messages: [] });
    const approval = await parked(fx, { messages: [] }, "waiting_approval");
    await takeBackPlan(deps, bia.id, fx.org.id, BIAS, fx.agent.id);
    expect(await wokenNow(fx, onPlan)).toBe(true);
    expect(await wokenNow(fx, question)).toBe(false);
    expect(await wokenNow(fx, approval)).toBe(false);

    const moved = await parked(fx, offline(machineId));
    await setAgentComputerTarget({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, fx.agent.id, null);
    expect(await wokenNow(fx, moved)).toBe(true);

    await fx.db.update(schema.agents).set({ machineId }).where(eq(schema.agents.id, fx.agent.id));
    const removed = await parked(fx, offline(machineId));
    const [machine] = await fx.db.select().from(schema.machines).where(eq(schema.machines.id, machineId));
    if (!machine) throw new Error("no machine");
    await removeMachine({ db: fx.db, pubsub: fx.pubsub }, machine, { type: "person", id: fx.owner.id });
    expect(await wokenNow(fx, removed)).toBe(true);
  });

  test("moved to another computer, then its account there saved: one wake, due only after the save could land", async () => {
    const { fx, deps, machineId } = await world();
    const other = await pairMachine({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, {
      name: "mini",
      protocol: ACCOUNTS_PROTOCOL,
      exec: true,
    });
    await fx.db
      .update(schema.machines)
      .set({ executors: { claude: { version: "2.1.304", loggedIn: true }, detectedAt: new Date().toISOString() } })
      .where(eq(schema.machines.id, other.machineId));
    await fx.db.insert(schema.machineAccounts).values({
      id: MINIS,
      orgId: fx.org.id,
      machineId: other.machineId,
      kind: "claude_code",
      label: "mini",
      status: "active",
      createdBy: fx.owner.id,
    });
    await fx.db.update(schema.agents).set({ brain: "claude_code" }).where(eq(schema.agents.id, fx.agent.id));
    const waiting = await parked(fx, offline(machineId));
    const jobs = async () =>
      (await fx.db.select().from(schema.outbox)).filter((j) =>
        j.dedupeKey?.startsWith(`agent_run.execute:${waiting}:`),
      );
    const before = Date.now();
    await setAgentComputerTarget(
      { db: fx.db, pubsub: fx.pubsub },
      fx.owner.id,
      fx.org.id,
      fx.agent.id,
      other.machineId,
    );
    const [moved] = await jobs();
    expect(moved?.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(before + TARGET_WAKE_DELAY_MS);
    await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { brain: "claude_code", account: MINIS });
    const after = await jobs();
    expect(after).toHaveLength(1);
    expect(after[0]?.nextAttemptAt.getTime()).toBe(moved?.nextAttemptAt.getTime());
  });

  test("a new owner who doesn't own the plan: its computer waits go on through the API", async () => {
    const { fx, machineId, bia, account } = await world();
    await account(ANAS, fx.owner.id);
    await fx.db
      .update(schema.agents)
      .set({ brain: "claude_code", brainAccountId: ANAS })
      .where(eq(schema.agents.id, fx.agent.id));
    const waiting = await parked(fx, offline(machineId));
    await updateAgent(fx.db, fx.owner.id, fx.org.id, fx.agent.id, { ownerUserId: bia.id });
    expect(await wokenNow(fx, waiting)).toBe(true);
  });

  test("its owner deletes their account: back on the API, its computer waits go on", async () => {
    const { fx, machineId, bia } = await world();
    await fx.db
      .update(schema.agents)
      .set({ brain: "claude_code", ownerUserId: bia.id })
      .where(eq(schema.agents.id, fx.agent.id));
    const waiting = await parked(fx, offline(machineId));
    expect(await deleteAccount(fx.db, bia.id)).toBe(true);
    expect(await wokenNow(fx, waiting)).toBe(true);
  });

  test("a turn its computer cut off after tools ran keeps waiting for that computer on a brain change", async () => {
    const { fx, deps, machineId } = await world();
    await fx.db.update(schema.agents).set({ brain: "claude_code" }).where(eq(schema.agents.id, fx.agent.id));
    const dropped = (executed: string[]) => ({
      waitingForBrain: { kind: "claude_code", machineId, code: "machine_dropped", waitId: Bun.randomUUIDv7() },
      interruptedTurn: { prompt: "Open the PR and post in #ops", executed, drops: 1 },
    });
    const ranTools = await parked(fx, dropped(["github_open_pr", "post_message"]));
    const noTools = await parked(fx, dropped([]));
    // The plan cut it mid-work with tools its CLI ran but can't name, then its computer went away.
    const planCut = await parked(
      fx,
      offline(machineId, { interruptedTurn: { prompt: "Open the PR", executed: [], cause: "plan_limit" } }),
    );
    await setAgentBrain(deps, fx.owner.id, fx.org.id, fx.agent.id, { brain: "model" });
    expect(await wokenNow(fx, ranTools)).toBe(false);
    expect(await wokenNow(fx, planCut)).toBe(false);
    expect(await wokenNow(fx, noTools)).toBe(true);
  });
});
