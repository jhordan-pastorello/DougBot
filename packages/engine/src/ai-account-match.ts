import { planOf } from "@dougbot/providers/plans";
import { BRAIN_NAMES, BRAIN_PLAN_NAMES, isComputerBrain } from "./brains/types";

/**
 * Finding the AI an agent is asked to think with, by what a person calls it ("o Gemini", "minha conta do Claude", "o
 * OpenCode Go", "API"): `propose_settings_change`'s `ai_account` (ADR 0137) and the right hand's `inspect_ai`. Pure:
 * the rows come in, a choice or the reason with the accounts that are there comes out, so the agent never guesses a
 * name, and never picks one of several that answer to it.
 */

/** An AI account as it is matched: nothing secret (no email, no key). */
export interface MatchableAccount {
  id: string;
  kind: string;
  label: string;
  provider: string | null;
  createdBy: string | null;
  /** `queue`, `isolated` or `paused` (docs/adr/doug-0171-surgical-plan-control.md). */
  accountRole?: string | null;
}

/** Words that mean "the API, with the agent's own model", not a plan. */
const API_WORDS = new Set(["model", "api", "apikey", "chavedeapi", "chave", "key", "openrouter"]);

/** Other names people give each plan's CLI, besides its plan's and its CLI's own. */
const BRAIN_WORDS: Record<string, readonly string[]> = {
  claude_code: ["claude", "claudecode", "anthropic"],
  codex: ["chatgpt", "codex", "openai", "gpt"],
  antigravity: ["gemini", "antigravity", "google"],
  cursor: ["cursor"],
  grok: ["grok", "grokbuild", "xai"],
  devin: ["devin"],
  kiro: ["kiro", "amazon", "aws"],
  opencode: ["opencode"],
};

/** Lowercase letters and digits only, accents dropped: "Z.ai" and "zai", "OpenCode Go" and "opencodego" are one. */
export const squash = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/** What a person may call this account's plan: its maker's, its plan's and its CLI's names. */
export function planWords(a: Pick<MatchableAccount, "kind" | "provider">): string[] {
  const plan = planOf(a.provider);
  if (plan) return [plan.name, plan.maker, plan.label, a.provider ?? ""].map(squash).filter(Boolean);
  const words = [...(BRAIN_WORDS[a.kind] ?? [])];
  if (isComputerBrain(a.kind)) words.push(squash(BRAIN_PLAN_NAMES[a.kind]), squash(BRAIN_NAMES[a.kind]));
  return words;
}

/** The plan's name as a person reads it: "OpenCode Go", "GLM Coding Plan", "Gemini", "Claude". */
export function planTitle(a: Pick<MatchableAccount, "kind" | "provider">): string {
  const plan = planOf(a.provider);
  if (plan) return a.provider === "opencode" ? plan.name : `${plan.maker} (${plan.name})`;
  return isComputerBrain(a.kind) ? BRAIN_PLAN_NAMES[a.kind] : a.kind;
}

/** One account as a refusal lists it: its name and plan. */
export const accountLine = (a: MatchableAccount) => `"${a.label}" (${planTitle(a)})`;

export type AccountMatch = { api: true } | { account: MatchableAccount } | { error: string };

/**
 * The account `wanted` names among `accounts` (the workspace's active ones), for an agent owned by `ownerId`: its id,
 * its name exactly, then its name or plan in part ("Gemini", "OpenCode Go", "Z.ai"). Several that answer: the agent
 * owner's alone, since only theirs may be given to it; still several, none is picked and they are listed. None: the
 * accounts that are there, and that the API is "model".
 */
export function matchAiAccount(
  wanted: string,
  accounts: readonly MatchableAccount[],
  ownerId: string | null,
): AccountMatch {
  const raw = wanted.trim();
  const key = squash(raw);
  if (API_WORDS.has(key)) return { api: true };
  const usable = accounts.filter((a) => isComputerBrain(a.kind));
  const byId = usable.find((a) => a.id === raw);
  if (byId) return { account: byId };
  const exact = usable.filter((a) => a.label.trim().toLowerCase() === raw.toLowerCase());
  const loose = key
    ? usable.filter((a) => {
        const label = squash(a.label);
        return (
          (label !== "" && (label.includes(key) || key.includes(label))) ||
          planWords(a).some((w) => w === key || key.includes(w))
        );
      })
    : [];
  const found = exact.length > 0 ? exact : loose;
  const owners = found.filter((a) => ownerId && a.createdBy === ownerId);
  const pick = found.length === 1 ? found : owners.length === 1 ? owners : [];
  if (pick[0]) return { account: pick[0] };
  const listed = (found.length ? found : usable).map(accountLine);
  const there = listed.length ? `${found.length ? "These answer to it" : "Connected here"}: ${listed.join(", ")}.` : "";
  if (found.length > 1)
    return {
      error: `Several AI accounts match "${raw}". ${there} Ask the person which one, or pass its exact name; inspect_ai shows whose each is and how much it has left.`,
    };
  return {
    error:
      `No AI account "${raw}" is connected. ${there || "No plan is signed in here."} "model" puts it back on the API with its model. A plan not connected yet: offer_connect_ai.`.replace(
        /\s+/g,
        " ",
      ),
  };
}
