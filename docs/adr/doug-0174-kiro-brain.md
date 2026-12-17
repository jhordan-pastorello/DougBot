# doug-0174: Kiro as a computer brain

Status: accepted (2026-12-17). This instance's own; follows doug-0170 (the Devin brain, whose shape this repeats), ADR
0032 (computer brains), ADR 0041 and 0059 (accounts on computers) and ADR 0132 (OpenCode over the Agent Client
Protocol). (The number is the next free one: doug-0171 is taken.)

## Context

People who pay for Kiro (Amazon's agentic IDE and CLI; Free, Pro, Pro+ and Power plans, billed in credits) had no way to
use it: an agent thought only with Claude, ChatGPT, Gemini, Grok, Cursor, Devin, OpenCode or an API key. Kiro's CLI,
`kiro-cli` (3.11.1 checked), signs in to the person's plan, lists the plan's models (`kiro-cli chat --list-models
--format json`), says who is signed in (`kiro-cli whoami --format json`) and speaks the Agent Client Protocol
(`kiro-cli acp`).

## Decision

1. **A brain of its own, `kiro`** (`BrainKind`, `AccountKind`, runner protocol 87, `KIRO_PROTOCOL`). The runner reports
   `kiro-cli --version` (`hello.executors.kiro`) and, from its signed-in accounts, the models they list;
   `access.tools.kiro` is its switch, following Codex's on a runner that stored none.
2. **Always an account, never the computer's own sign-in; one account per agent.** A Kiro turn needs a Kiro account
   added for the agent; without one it says so (`not_logged_in`). The user's three Kiro logins are three accounts,
   each chosen by a different agent, and nothing is shared between them.
   - *Where Kiro keeps its sign-in* (checked on macOS): a SQLite file, `data.sqlite3` (`auth_kv`), in the data folder
     under the home (`~/Library/Application Support/kiro-cli` on macOS, `$XDG_DATA_HOME/kiro-cli` on Linux). Not the
     keychain, so a folder can isolate it. On macOS `XDG_DATA_HOME` and the `KIRO_DATA_DIR` string found in the binary
     are ignored: **only `HOME` moves it**. Its config (settings, MCP servers, steering, agents) is `KIRO_HOME`
     (default `~/.kiro`), which does move.
   - So each account's folder is the CLI's **whole home**: `HOME`, the XDG folders and `KIRO_HOME` all inside it
     (`accountEnv`, as the Antigravity CLI's). The person's own Kiro config, MCP servers and rules are never read, and
     `KIRO_*` variables of the runner's environment (an API key would think instead of the account) are dropped.
     Checked: with `HOME` set to an empty folder the CLI reports "Not logged in".
   - *Limitation*: the agent's own commands run by Kiro see that `HOME` too (git's and npm's global config are not the
     person's); `GH_CONFIG_DIR` keeps `gh` signed in as before. SSH keys are found by user, not by `HOME`.
   - *Signing in* is `kiro-cli login --use-device-flow`, run by the runner: it prints a code and a URL
     (`https://view.awsapps.com/start/#/device?user_code=…`), the person approves it on AWS's page, and the CLI
     finishes by itself (the same screens as Grok's code). No `--license`: without it the CLI signs in with an AWS Builder
     ID. *Not offered*: an IAM Identity Center (organization) sign-in, which needs `--identity-provider` and
     `--region`; the app has no place to ask them yet.
   - Status is `kiro-cli whoami --format json` (exit 1, "Not logged in" when signed out).
3. **A turn is one `kiro-cli acp` process** (`apps/server/runner/brain-kiro.ts`). Our MCP bridge goes with each session
   (`mcpServers`). A stored session is loaded (`session/load`); one Kiro lost starts again with the engine's context
   leading its first prompt. Checked: Kiro answers a load of an id it doesn't know with an empty session, not an error, so
   a load that **replays no history** counts as lost. The model is set with `session/set_config_option` (`model`):
   `--model`, `--agent` and `--trust-all-tools` are "v2 engine only" flags that would switch engines.
4. **Permissions** (ADR 0053 §3), from what the real `initialize`/`session/new` announce: modes `vibe` (Default), `spec`,
   `quick-spec`, `bug-fix`, `plan`, `autonomous`. Kiro's `plan` mode exposes **no MCP tools** (it answered that our
   server isn't there), so our bridge could not be reached in it. Every turn runs in `vibe`; Kiro's reads run with no
   question, and what changes the computer (shell, writes) sends `session/request_permission`, answered by the profile:
   `work` allows everything; `plan` allows only our bridge's calls (identified by the request's MCP identity or a title
   `@<server>/<tool>`) and rejects the rest, so nothing changes outside our tools; `chat` (the right hand) additionally runs
   in an empty folder with `--workspace-trust untrusted` and stops at the first tool that isn't our bridge's. Kiro's
   `Tool Load` (it loads an MCP tool's definition before calling it) counts as the bridge's.
5. **Usage is the person's plan** (`source: "plan"`). Kiro reports credits (`session_info_update`, `turn_completion`),
   not tokens, so no `usage` event is made. A plan out of credits is `plan_limit`. Kiro's turns can't be steered:
   messages sent mid-turn wait for its end.
6. **Not sandboxed.** The CLI's commands run as the runner's user, in the runner's box where there is one.

## Consequences

- Kiro shows in Connect an AI, the agent's AI picker, the computer's tools, the desktop app's tools, the phone's
  account flow and the MCP clients list, in every language (the new keys are the Devin or Grok ones with the product
  name changed, and one new phrase for the plan's line, in 13 languages).
- A computer needs the CLI installed by its owner.
- Not checked end to end: a full sign-in through the app (a real device-flow login was started in an empty home and
  printed its code and URL, but not approved); the exact words of the plan's credit limit (matched by several wordings
  and the JSON-RPC error); a `chat` turn's other built-in tools beyond `Tool Load`; Linux and Windows (the folder rules
  follow the CLI's XDG and `USERPROFILE` conventions, as other brains here); the IAM Identity Center sign-in.
