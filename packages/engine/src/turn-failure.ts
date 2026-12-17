import type { ProviderFailureCause } from "@dougbot/adapters";
import { ProviderError, providerCause } from "@dougbot/providers";
import { BudgetExceededError, PersonLimitError, UsageCapExceededError } from "./errors";

/**
 * Normalized failure causes for turn-level recovery and failover (ADR doug-0094).
 * Distinct from wire `ProviderFailureCause` so older runners (without `cause`) and
 * Model Gateway `ProviderError`s map into one decision surface.
 */
export type TurnFailureCause =
  | "authentication"
  | "rate_limit"
  | "usage_limit"
  | "provider_unavailable"
  | "network"
  | "timeout"
  | "billing"
  | "empty_reply"
  | "invalid_request"
  | "model_not_found"
  | "other";

/**
 * Failure causes that may fail over to a backup AFTER the turn already executed work,
 * carrying the completed steps so nothing is redone (ADR doug-0094).
 */
export const CONTINUE_AFTER_WORK_CAUSES: ReadonlySet<TurnFailureCause> = new Set([
  "authentication",
  "rate_limit",
  "usage_limit",
  "provider_unavailable",
  "network",
  "timeout",
]);

/**
 * Failure causes that may fail over BEFORE any work executed in the turn (ADR doug-0094).
 */
export const PRE_WORK_FAILOVER_CAUSES: ReadonlySet<TurnFailureCause> = new Set([
  ...CONTINUE_AFTER_WORK_CAUSES,
  "billing",
  "empty_reply",
  "model_not_found",
  "invalid_request",
]);

/**
 * Failure causes that put the failing account or API model/credential into a temporary
 * cooldown so subsequent turns skip it while a healthy backup exists (ADR doug-0094).
 */
export const PROVIDER_COOLDOWN_CAUSES: ReadonlySet<TurnFailureCause> = new Set([
  "authentication",
  "billing",
  "rate_limit",
  "provider_unavailable",
  "network",
  "timeout",
]);

/** Structural shape of `BrainFailure` (kept decoupled to avoid circular imports with `executor.ts`). */
export interface BrainFailureLike {
  code: string;
  message: string;
  retryable?: boolean;
  worked?: boolean;
  provider?: { cause?: ProviderFailureCause; httpStatus?: number };
}

const NON_FAILOVER_BRAIN_CODES = new Set([
  "canceled",
  "machine_offline",
  "machine_paused",
  "busy",
  "runner_restarting",
  "tools_not_locked",
  "model_refused",
  "exec_disabled",
  "tool_off",
  "runner_outdated",
  "plan_not_owner",
  "plan_not_shared",
  "plan_unattended",
  "no_computer",
  "no_session",
  "cli_missing",
  "codex_missing",
  "cursor_missing",
  "opencode_missing",
  "grok_missing",
  "antigravity_missing",
  "devin_missing",
  "kiro_missing",
  "account_missing",
  "windows_sandbox",
  "bad_request",
]);

const SAFETY_OR_MODERATION = /moderation|flagged|safety|cyberPolicy|misalignmentPolicyViolation/i;
const TIMEOUT_TEXT = /\btimed?\s*out\b|\btimeout\b|\bdeadline exceeded\b|\bstalled\b/i;
const NETWORK_TEXT =
  /\bE(?:CONNRESET|CONNREFUSED|CONNABORTED|TIMEDOUT|NOTFOUND|AI_AGAIN|HOSTUNREACH|NETUNREACH|PIPE)\b|socket hang up|fetch failed|httpConnectionFailed|responseStreamDisconnected|connection (?:error|reset|refused|closed|lost)|stream disconnected|network error|could not reach/i;
const RATE_LIMIT_TEXT = /\b429\b|rate[ _-]?limit|too many requests/i;
const USAGE_LIMIT_TEXT = /\busage[_ ]limit|usageLimitExceeded|plan(?:'s)? usage limit/i;
const BILLING_TEXT =
  /\b402\b|credit balance|insufficient[ _](?:credits?|balance|funds)|payment required|billing (?:hard )?limit/i;
const AUTH_TEXT =
  /\b401\b|\bunauthori[sz]ed\b|invalid (?:x-)?(?:provider )?api[ _-]?key|incorrect api key|not logged in|authentication[_ ]failed|(?:invalid|expired|revoked|missing) (?:credentials|token)|oauth token/i;
// "OpenCode here doesn't offer <model>": the runner's words when the computer's OpenCode can't run the model chosen.
const MODEL_NOT_FOUND_TEXT =
  /\b404\b|model[_ ]not[_ ]found|not a valid model|no endpoints found|no allowed providers|model .{0,80}does not exist|opencode here doesn'?t offer/i;
const UNAVAILABLE_OR_CRASH_TEXT =
  /\b5(?:0[0234]|2[0-9])\b|serverOverloaded|internalServerError|internal server error|service unavailable|bad gateway|overloaded|upstream request failed|model is at capacity|exited with code|ended without finishing|ended without an answer|unexpectedly exited|process crashed|\bSIG(?:KILL|TERM|SEGV|ABRT)\b/i;
const INVALID_REQUEST_TEXT = /\b400\b|\b422\b|invalid[_ ]request/i;

function isBrainFailureLike(error: unknown): error is BrainFailureLike {
  if (!error || typeof error !== "object") return false;
  const e = error as Record<string, unknown>;
  return typeof e.code === "string" && typeof e.message === "string";
}

function fromHttpStatus(status: number, words: string): TurnFailureCause | null {
  if (SAFETY_OR_MODERATION.test(words)) return null;
  if (status === 402) return "billing";
  if (status === 401 || status === 403) return "authentication";
  if (status === 404) return "model_not_found";
  if (status === 408 || status === 504 || status === 524) return "timeout";
  if (status === 429) return "rate_limit";
  if (status >= 500 && status <= 599) return "provider_unavailable";
  if (status === 400 || status === 422) return "invalid_request";
  return null;
}

function fromMessageText(words: string): TurnFailureCause {
  if (SAFETY_OR_MODERATION.test(words)) return "other";
  if (TIMEOUT_TEXT.test(words)) return "timeout";
  if (NETWORK_TEXT.test(words)) return "network";
  if (BILLING_TEXT.test(words)) return "billing";
  if (USAGE_LIMIT_TEXT.test(words)) return "usage_limit";
  if (RATE_LIMIT_TEXT.test(words)) return "rate_limit";
  if (AUTH_TEXT.test(words)) return "authentication";
  if (MODEL_NOT_FOUND_TEXT.test(words)) return "model_not_found";
  if (UNAVAILABLE_OR_CRASH_TEXT.test(words)) return "provider_unavailable";
  if (INVALID_REQUEST_TEXT.test(words)) return "invalid_request";
  return "other";
}

function fromProviderFailureCause(
  cause: ProviderFailureCause,
  code: string,
  httpStatus?: number,
): TurnFailureCause | null {
  switch (cause) {
    case "auth_rejected":
    case "account_disabled":
      return "authentication";
    case "billing":
      return "billing";
    case "quota":
      return httpStatus === 429 && code !== "plan_limit" ? "rate_limit" : "usage_limit";
    case "provider_transient":
      return "provider_unavailable";
    case "network":
      return "network";
    default:
      return null;
  }
}

/**
 * Classifies any error thrown by a model or computer brain turn into a single `TurnFailureCause`
 * (ADR doug-0094). Budget and person spending limits always classify as `"other"` and never fail over.
 */
export function classifyTurnFailure(error: unknown): TurnFailureCause {
  if (
    error instanceof BudgetExceededError ||
    error instanceof PersonLimitError ||
    error instanceof UsageCapExceededError
  )
    return "other";

  if (error instanceof ProviderError) {
    const words = `${error.said ?? ""} ${error.message}`;
    const mapped = providerCause(error);
    switch (mapped) {
      case "invalid_key":
      case "no_access":
        return "authentication";
      case "no_credit":
        return "billing";
      case "model_unavailable":
        return "model_not_found";
      case "rate_limit":
      case "daily_quota":
        return "rate_limit";
      case "down":
        return "provider_unavailable";
      case "timeout":
        return "timeout";
      case "unreachable":
        return "network";
      default:
        break;
    }
    if (typeof error.status === "number") {
      const byStatus = fromHttpStatus(error.status, words);
      if (byStatus) return byStatus;
    }
    return fromMessageText(words);
  }

  if (isBrainFailureLike(error)) {
    const { code, message, provider } = error;
    if (NON_FAILOVER_BRAIN_CODES.has(code)) return "other";
    if (code === "plan_limit") return "usage_limit";
    if (code === "not_logged_in") return "authentication";
    if (code === "timeout" || code === "brain_stalled") return "timeout";
    if (code === "empty_reply") return "empty_reply";
    if (code === "cli_crash") return "provider_unavailable";

    if (provider?.cause) {
      const byCause = fromProviderFailureCause(provider.cause, code, provider.httpStatus);
      if (byCause) return byCause;
    }
    if (typeof provider?.httpStatus === "number") {
      const byStatus = fromHttpStatus(provider.httpStatus, message);
      if (byStatus) return byStatus;
    }
    return fromMessageText(message);
  }

  if (error instanceof Error) {
    const byText = fromMessageText(error.message);
    if (byText === "timeout" || byText === "network") return byText;
  }

  return "other";
}

/**
 * The cause the engine acts on for an agent's turn. A reply that broke off with no HTTP status
 * (`ProviderError.dropped`) is the provider unavailable for "Automático" (`automatic`), which goes on to another model
 * of its key. For a model a person chose it reads as its status and words alone do, so one that names nothing is only
 * tried again (docs/adr/doug-0122).
 */
export function actingCause(error: unknown, automatic: boolean): TurnFailureCause {
  if (!(error instanceof ProviderError) || !error.dropped || automatic) return classifyTurnFailure(error);
  const unmarked = new ProviderError(error.message, error.retryable, error.status, error.partial, error.said);
  return classifyTurnFailure(unmarked);
}

/** Whether a turn that failed with `cause` is eligible to fail over to a backup (ADR doug-0094). */
export function isFailoverEligible(cause: TurnFailureCause, worked: boolean): boolean {
  return worked ? CONTINUE_AFTER_WORK_CAUSES.has(cause) : PRE_WORK_FAILOVER_CAUSES.has(cause);
}
