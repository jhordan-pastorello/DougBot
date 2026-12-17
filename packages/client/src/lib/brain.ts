import { geminiLevelOf, slugLabel } from "@dougbot/providers/plans";
import type { TFunction } from "i18next";
import type { Agent, AgentBrainLine, AiStatus, BrainKind, BrainOption, Model } from "../api/types";
import { type EffortLevel, effortLevel } from "./brain-advanced";
import { type PlanChoice, planLabel, planOfAccount } from "./no-ai";
import { apiModelName, apiProviderOf, autoMakerOf, isAuto, providerLabel } from "./providers";

/*
 * The engine an agent thinks and works with, as its icon draws it
 * (`BrainPortrait` / `BrainIcon` in packages/ui):
 * Claude Code or Codex on a computer, or the agent itself through the API.
 * Same names as the UI's `BrainPortraitKind` and `BrainPortraitState`.
 */
export type EngineKind = "claude_code" | "codex" | "agent";
/** `off`: not installed, not logged in, or the computer is offline. */
export type EngineState = "idle" | "working" | "off";

/** An agent's brain (`agents.brain`: model, claude_code, codex) as its engine; anything else is the agent (API). */
export function engineOfBrain(brain: BrainKind | string | null | undefined): EngineKind {
  // ponytail: Cursor, OpenCode, Grok and Antigravity draw Codex's terminal until they have a portrait of their own (`portrait.js`).
  return brain === "claude_code" || brain === "codex"
    ? brain
    : brain === "cursor" ||
        brain === "opencode" ||
        brain === "grok" ||
        brain === "antigravity" ||
        brain === "devin" ||
        brain === "kiro"
      ? "codex"
      : "agent";
}

/** A mission's executor (claude, codex, agent) as its engine. */
export function engineOfExecutor(executor: string | null | undefined): EngineKind {
  return executor === "claude" ? "claude_code" : executor === "codex" ? "codex" : "agent";
}

/**
 * How a brain option shows: off when it can't run now (not installed, no
 * computer…) or its computer is offline; the API is always there.
 */
export function engineStateOfOption(
  option: Pick<BrainOption, "kind" | "available">,
  computer?: { online: boolean } | null,
): EngineState {
  if (option.kind === "model") return "idle";
  if (!option.available) return "off";
  return computer && !computer.online ? "off" : "idle";
}

/**
 * What thinks on a plan, in one sentence wherever it's said: the model by the plan that pays for it ("Sonnet pelo
 * plano do Claude", "DeepSeek V4.1 Flash pelo OpenCode Go"), never the program it runs in; the plan alone when
 * nobody chose its model ("Plano do Claude", no "Automático"); with `owner`, whose plan it is.
 */
export function thinksWith(t: TFunction, plan: PlanChoice, model: string | null, owner?: string | null): string {
  const kind =
    plan === "claude" ||
    plan === "chatgpt" ||
    plan === "cursor" ||
    plan === "zen" ||
    plan === "grok" ||
    plan === "gemini" ||
    plan === "devin" ||
    plan === "kiro"
      ? plan
      : "coding";
  const line = model ? kind : (`${kind}Auto` as const);
  return owner
    ? t(`brain.line.${line}Of`, { model: model ?? "", plan: planLabel(t, plan), owner })
    : t(`brain.line.${line}`, { model: model ?? "", plan: planLabel(t, plan) });
}

/**
 * What thinks for an agent, wherever it is shown (DM header, profile card, the phone's "Pensa com"): on a plan its
 * model by that plan (`thinksWith`), else the API model's label. Its computer only where it tells two apart, when
 * the organization's `agents` think on more than one ("… no mac"; a computer's name reaches only its owner and
 * admins). Whoever doesn't see its computer also reads whose plan it is (`owner`). `mark` is the maker's
 * (`ProviderLogo` id: a plan account's own provider when it has one); for the API, Automático's maker (`maker`), else
 * null: the model's own provider is the caller's to read.
 */
/**
 * Who thinks for an agent, web and phone alike: on a plan, the model by the plan that pays for it ("Sonnet pelo plano
 * do Claude"), else the API model, or on Automático the maker of the key it runs on ("Claude"). `mark` falls back to
 * the API's maker. `short` is the same beside the maker's logo (a header's button): the AI and the model the person
 * chose ("Grok · Grok 4.1 Fast"), else "Automático" and the AI ("Automático · Gemini"): never a model Automático or a
 * CLI's own default picked (docs/adr/doug-0122, addendum 2026-12-04).
 */
export function agentThinks(
  t: TFunction,
  agent: Pick<Agent, "id" | "brain" | "model">,
  {
    owner,
    agents,
    models = [],
    status,
  }: {
    owner?: string | null;
    agents?: readonly { brain?: Pick<AgentBrainLine, "computer"> | null }[];
    models?: readonly Model[];
    status?: Pick<AiStatus, "agents">;
  },
) {
  const maker = autoMakerOf(status, agent.id);
  const model = apiModelName(t, agent.model, models.find((m) => m.id === agent.model)?.label, maker);
  const thinks = brainLine(t, agent.brain, model, { owner, ...(agents ? { agents } : {}) });
  return { ...thinks, mark: thinks.mark ?? maker ?? apiProviderOf(agent.model, models) ?? null };
}

export function brainLine(
  t: TFunction,
  brain: AgentBrainLine | null | undefined,
  apiModelLabel: string,
  {
    owner,
    agents = [],
  }: { owner?: string | null; agents?: readonly { brain?: Pick<AgentBrainLine, "computer"> | null }[] } = {},
): { text: string; short: string; kind: EngineKind; mark: string | null; level?: EffortLevel } {
  // Beside its maker's logo: the AI and the model the person chose; with none chosen, "Automático" and the AI.
  const beside = (first: string, second: string) => (first === second ? first : `${first} · ${second}`);
  const auto = t("brain.auto.label");
  if (!brain || brain.kind === "model")
    return {
      text: apiModelLabel,
      short: brain?.maker ? beside(auto, providerLabel(brain.maker)) : apiModelLabel,
      kind: "agent",
      mark: brain?.maker ?? null,
    };
  const plan = planOfAccount({ kind: brain.kind, provider: brain.provider ?? null });
  const chosen = brain.model && !isAuto(brain.model) ? brain.model : null;
  // Gemini on a computer carries its level in the slug (`gemini-4-neon-high`), and that level is the one that runs
  // (`geminiLevelOf`): the model reads "Gemini 4 Neon" and the level is said as an effort ("Gemini 4 Neon Alto"),
  // never the raw slug. `short` keeps the model alone and `level` goes beside it, so a pill can set it apart.
  const gemini = chosen && brain.kind === "antigravity" ? geminiLevelOf(chosen) : null;
  const level = gemini ? effortLevel(gemini.level) : undefined;
  const model = gemini ? slugLabel(gemini.base) : chosen;
  const said = model && level ? `${model} ${t(`agentPage.work.brain.efforts.${level}`)}` : model;
  const named = thinksWith(t, plan, said, brain.computer ? null : owner);
  const computers = new Set(agents.flatMap((a) => (a.brain?.computer ? [a.brain.computer] : [])));
  const text =
    brain.computer && computers.size > 1 ? t("brain.line.on", { line: named, computer: brain.computer }) : named;
  return {
    text,
    short: model ? beside(planLabel(t, plan), model) : beside(auto, planLabel(t, plan)),
    kind: engineOfBrain(brain.kind),
    mark: brain.provider ?? brain.kind,
    ...(level ? { level } : {}),
  };
}
