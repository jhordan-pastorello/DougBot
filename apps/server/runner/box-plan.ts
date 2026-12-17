import { BlockList, isIP } from "node:net";
import path from "node:path";

/**
 * The runner's box, planned (docs/adr/doug-0108-contained-runner-everywhere.md). Everything here is a plain function of
 * facts about the computer, so it is tested without root, without bubblewrap and without a network; `box.ts` gathers
 * the facts, runs the probe and supervises the box.
 *
 * What the box is, as docs/adr/doug-0080-contained-runner.md decided: the runner runs in a user namespace with no
 * `sudo` (`no_new_privs`), sees none of the computer's own files (a private home with only what it needs bound into
 * it), has the internet and no private network (an nftables table in the namespace's network, which nothing inside can
 * change), and reaches the server's port alone from the computer itself.
 */

/** `off` turns the box off for one run (a unit's drop-in, a shell); `box off` writes `BOX_OFF_FILE` for good. */
export const BOX_ENV = "DOUGBOT_RUNNER_BOX";
/** Set by the box's launcher on the runner inside it: the launcher's pid on the computer, which holds the home's lock. */
export const BOX_HOLDER_ENV = "DOUGBOT_BOX_HOLDER";
/** `stdin`: the launcher talks to the runner inside through its stdin (`stop`, `restart-when-idle`). */
export const BOX_CONTROL_ENV = "DOUGBOT_BOX_CONTROL";
/** The box's own files, in the runner's home: read-only inside the box, so nothing in it can change what a start trusts. */
export const BOX_DIR = "box";
export const BOX_OFF_FILE = "off";
export const BOX_FOLDERS_FILE = "folders";
export const BOX_PINS_FILE = "pins.json";
export const BOX_STATE_FILE = "state.json";

/** What the runner inside gets in its stdin, one word a line; the end of the stream means `stop` too. */
export const BOX_CONTROL_LINES = ["stop", "restart-when-idle"] as const;
export type BoxControl = (typeof BOX_CONTROL_LINES)[number];

// ── The network ─────────────────────────────────────────────────────────────

/** What the box's network can't reach: the private networks of the computer and its router, a VPN's and the cloud's metadata. */
export const BLOCKED_V4 = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "169.254.0.0/16"] as const;
export const BLOCKED_V6 = ["fc00::/7", "fe80::/10", "64:ff9b::/96"] as const;
/** Where the box's resolver is: pasta answers it with the computer's own, whatever that is (a stub, a router, a VPN's). */
export const DNS_FORWARD = "198.18.0.53";
export const NFT_TABLE = "dougbot_box";

const blocked = (() => {
  const list = new BlockList();
  for (const cidr of BLOCKED_V4) {
    const [net = "", bits = "0"] = cidr.split("/");
    list.addSubnet(net, Number(bits), "ipv4");
  }
  for (const cidr of BLOCKED_V6) {
    const [net = "", bits = "0"] = cidr.split("/");
    list.addSubnet(net, Number(bits), "ipv6");
  }
  return list;
})();

const loopback = (() => {
  const list = new BlockList();
  list.addSubnet("127.0.0.0", 8, "ipv4");
  list.addAddress("::1", "ipv6");
  return list;
})();

const familyOf = (address: string) => (isIP(address) === 6 ? "ipv6" : "ipv4");

/** Whether the box's firewall refuses this address (an IPv4-mapped one by its IPv4 address). */
export const isBlockedAddress = (address: string) => isIP(address) !== 0 && blocked.check(address, familyOf(address));
export const isLoopbackAddress = (address: string) => isIP(address) !== 0 && loopback.check(address, familyOf(address));

/** A private address the box may reach anyway: the server's, when it is on the person's network (`serverAccess`). */
export interface Allowance {
  address: string;
  port: number;
}

/**
 * The nftables table loaded in the box's network before anything runs in it: loopback, then the `allow`ances (the
 * server's address, only its port), then a refusal of every private range (an immediate refusal, not a silence, so a
 * tool that tries one fails at once); everything else, the internet, goes through. Loaded as the namespace's own root,
 * which the box's namespace (a child of it) has no power over.
 */
export function firewallRules(allow: readonly Allowance[] = []): string {
  const accepts = allow.map((a) => {
    const family = isIP(a.address) === 6 ? "ip6" : "ip";
    return `    ${family} daddr ${a.address} tcp dport ${a.port} accept`;
  });
  return [
    `table inet ${NFT_TABLE} {`,
    "  chain out {",
    "    type filter hook output priority 0; policy accept;",
    '    oifname "lo" accept',
    ...accepts,
    `    ip daddr { ${BLOCKED_V4.join(", ")} } reject`,
    `    ip6 daddr { ${BLOCKED_V6.join(", ")} } reject`,
    "  }",
    "}",
    "",
  ].join("\n");
}

/**
 * How the box reaches the server the runner is paired with, from its address and what the name resolves to here.
 * - `public`: nothing to do (the internet is open), also when the name doesn't resolve now (it may at the next try).
 * - `loopback`: the server is on this computer at 127.0.0.1: its port alone is forwarded from the box's loopback.
 * - `private`: the server is on the person's network or a VPN: its address and port alone are let through the
 *   firewall, and a name is pinned to them in the box's /etc/hosts.
 * - `own`: the server is on one of this computer's own addresses, which the box's network can't reach (inside it that
 *   address is the box's): not boxed, since the runner would never connect.
 */
export type ServerAccess =
  | { kind: "public"; host: string }
  | { kind: "loopback"; host: string; port: number }
  | { kind: "private"; host: string; port: number; addresses: string[]; named: boolean }
  | { kind: "own"; host: string; address: string }
  | { kind: "invalid" };

export function serverAccess(server: string, resolved: readonly string[], own: readonly string[]): ServerAccess {
  let url: URL;
  try {
    url = new URL(server);
  } catch {
    return { kind: "invalid" };
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const port = Number(url.port) || (url.protocol === "https:" ? 443 : 80);
  const addresses = isIP(host) ? [host] : [...resolved];
  if (host === "localhost" || addresses.some(isLoopbackAddress)) return { kind: "loopback", host, port };
  const mine = addresses.find((a) => own.includes(a));
  if (mine) return { kind: "own", host, address: mine };
  const private_ = addresses.filter(isBlockedAddress);
  if (private_.length > 0) return { kind: "private", host, port, addresses: private_, named: !isIP(host) };
  return { kind: "public", host };
}

/** What the server's access asks of the box's network: the ports pasta forwards, and what the firewall lets through. */
export function networkFor(access: ServerAccess): { forward: number[]; allow: Allowance[] } {
  if (access.kind === "loopback") return { forward: [access.port], allow: [] };
  if (access.kind === "private")
    return { forward: [], allow: access.addresses.map((address) => ({ address, port: access.port })) };
  return { forward: [], allow: [] };
}

/**
 * pasta's own flags: the network namespace the box lives in, with the internet and the computer's resolver. It stays in
 * the foreground (it would leave a terminal's), takes no inbound port, and forwards from the box's loopback to the
 * computer's only what `forward` names (the server's port). `--no-map-gw` keeps the box from reaching the computer
 * through its gateway's address.
 */
export function pastaArgs(forward: readonly number[]): string[] {
  return [
    "--quiet",
    "--foreground",
    "--config-net",
    "--no-map-gw",
    "-t",
    "none",
    "-u",
    "none",
    "-U",
    "none",
    "-T",
    forward.length > 0 ? forward.join(",") : "none",
    "--dns-forward",
    DNS_FORWARD,
  ];
}

/** The box's /etc/resolv.conf: the one address pasta answers with the computer's own resolver. */
export const resolvConf = () => `nameserver ${DNS_FORWARD}\noptions edns0\n`;

/** The box's /etc/hosts: the computer's own, and the server's name pinned to the private addresses it is reached at. */
export function hostsFile(own: string, access: ServerAccess): string {
  const base = own.endsWith("\n") || own === "" ? own : `${own}\n`;
  if (access.kind !== "private" || !access.named) return base;
  return `${base}${access.addresses.map((a) => `${a} ${access.host}`).join("\n")}\n`;
}

// ── What the box shows of the computer ──────────────────────────────────────

/** Home folders no tool is ever shown from, and no folder the owner allows may be (or contain). */
export const SECRET_HOME = [
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  ".docker",
  ".vault",
  ".password-store",
  ".config",
  ".cache",
  ".netrc",
  ".git-credentials",
  ".mozilla",
  ".thunderbird",
  ".pki",
] as const;

/**
 * The computer's own sign-in of a CLI that thinks with it (docs/adr/0059): where the CLI keeps its login, and what
 * says that one is there. Only a sign-in that is there is shown (read-write, so a refreshed token lands where the
 * person's own sessions read it); a computer whose agents think with the runner's own accounts shows none of this.
 */
export interface OwnSignIn {
  cli: string;
  /** The CLI's folder, from the home. */
  dir: string;
  /** The file in it that says someone is signed in. */
  proof: string;
  /**
   * What in that folder runs code the next time the person uses the CLI outside the box (a hook, a plugin, an MCP
   * command, a command of its own): shown read-only, so an agent can't leave one there. A name the folder lacks
   * is skipped.
   */
  readOnly: readonly string[];
}

export const OWN_SIGN_INS: readonly OwnSignIn[] = [
  {
    cli: "claude",
    dir: ".claude",
    proof: ".credentials.json",
    readOnly: [
      "settings.json",
      "settings.local.json",
      "hooks",
      "commands",
      "agents",
      "skills",
      "plugins",
      "output-styles",
      "CLAUDE.md",
    ],
  },
  {
    cli: "codex",
    dir: ".codex",
    proof: "auth.json",
    readOnly: ["config.toml", "hooks.json", "hooks", "prompts", "skills", "rules", "agents", "AGENTS.md"],
  },
  { cli: "opencode", dir: ".local/share/opencode", proof: "auth.json", readOnly: [] },
];

/**
 * Claude Code keeps its settings in `~/.claude.json` beside its folder, and refuses to run on a login it finds without
 * it. The box gets a file of its own, with the little of the person's that the CLI shows of the account (`oauthAccount`,
 * `userID`: names, never a token): the rest (projects, MCP servers with their keys) stays out. A file a CLI replaces by
 * renaming can't be a bound one, which is the other reason it is a copy.
 */
export const CLAUDE_CONFIG_FILE = ".claude.json";
export const CLAUDE_CONFIG_KEYS = ["oauthAccount", "userID"] as const;

/** The box's `~/.claude.json`: what the CLI left there already, with the person's account names and onboarding done. */
export function seedClaudeConfig(person: unknown, current: unknown): Record<string, unknown> {
  const mine = (v: unknown): Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const from = mine(person);
  const picked = Object.fromEntries(CLAUDE_CONFIG_KEYS.filter((k) => k in from).map((k) => [k, from[k]]));
  return { ...mine(current), ...picked, hasCompletedOnboarding: true };
}

/** Hidden folders of the home where the usual toolchains keep what they install: the only ones shown whole (read-only). */
export const TOOL_HOMES = [
  ".bun",
  ".cargo",
  ".rustup",
  ".nvm",
  ".volta",
  ".fnm",
  ".nodenv",
  ".deno",
  ".asdf",
  ".pyenv",
  ".rbenv",
  ".goenv",
  ".sdkman",
  ".npm-global",
  ".yarn",
  ".dotnet",
  ".linuxbrew",
  ".rye",
  ".pixi",
] as const;

/** What a toolchain's folder needs beside it to work (cargo's proxies run what `~/.rustup` holds). */
export const TOOL_COMPANIONS: Readonly<Record<string, string>> = { ".cargo": ".rustup" };

/** Files inside those folders that hold a login: covered by an empty file, so a tool is shown and its token isn't. */
export const TOOL_SECRETS = [".cargo/credentials", ".cargo/credentials.toml", ".npm-global/.npmrc"] as const;

/** Paths the box has whatever else: the system's, read-only. */
const SYSTEM_ROOTS = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32", "/etc"];

const within = (child: string, parent: string) => child === parent || child.startsWith(`${parent}/`);

/**
 * The folder to show for a tool found at `real` (a real path): a toolchain's folder of the home (`TOOL_HOMES`: `~/.bun`,
 * `~/.cargo`, `~/.nvm`), the first level under `~/.local/share`, `~/.local/lib` and `~/.local/opt`, or `/opt/<name>`.
 * `visible` where the box has it anyway (`/usr`). Null where the box shows no folder for it: the tool alone is shown
 * if it is a file of the home (any other hidden folder holds the tool's logins as likely as its binary), nothing if it is
 * a folder of the person's own work, a secret one or another user's.
 */
export function toolRoot(real: string, home: string): string | "visible" | null {
  if (SYSTEM_ROOTS.some((root) => within(real, root))) return "visible";
  const opt = /^\/opt\/([^/]+)/.exec(real);
  if (opt) return `/opt/${opt[1]}`;
  if (!within(real, home) || real === home) return null;
  const parts = path.relative(home, real).split(path.sep);
  const [first = "", second = "", third = ""] = parts;
  if (first === ".local") {
    return ["share", "lib", "opt"].includes(second) && third ? path.join(home, ".local", second, third) : null;
  }
  return (TOOL_HOMES as readonly string[]).includes(first) ? path.join(home, first) : null;
}

/** Whether a folder the owner allows (`box allow`) may be shown: inside the home, away from the secrets and the runner's own. */
export function refusedForBox(folder: string, home: string, runnerHome: string): string | null {
  if (!path.isAbsolute(folder)) return "give the folder's whole path";
  if (folder === "/" || folder === home) return "not the whole computer or the whole home";
  if (SYSTEM_ROOTS.some((root) => within(folder, root))) return "the box has the system's folders already, read-only";
  if (within(folder, runnerHome) || within(runnerHome, folder)) return "that is, or holds, the runner's own folder";
  for (const secret of SECRET_HOME) {
    const dir = path.join(home, secret);
    if (within(folder, dir) || within(dir, folder)) return `that is, or holds, ${dir}`;
  }
  return null;
}

/**
 * The PATH inside the box: the box's own `~/.local/bin` first (what an agent or the app installs there stays in the
 * box), then the computer's tools that the box shows (links to them), then the system's.
 */
export function boxPath(home: string, withHostBin: boolean): string {
  return [
    path.join(home, ".local", "bin"),
    ...(withHostBin ? [HOST_BIN_AT] : []),
    "/usr/local/sbin",
    "/usr/local/bin",
    "/usr/sbin",
    "/usr/bin",
    "/sbin",
    "/bin",
  ].join(":");
}
/** Where the links to the computer's tools are in the box. */
export const HOST_BIN_AT = "/run/dougbot/hostbin";

// ── The box itself ──────────────────────────────────────────────────────────

/** A CLI's own sign-in as the computer has it: its folder, and the names in it that stay read-only (they exist). */
export interface OwnShown {
  cli: string;
  dir: string;
  readOnly: string[];
}

/** A top-level folder of the root (`/bin`): a link as the computer has it (`usr/bin`), or a real folder. */
export interface TopFolder {
  path: string;
  link?: string;
}

/** Everything `bwrapArgs` needs, as the computer showed it. */
export interface BoxFacts {
  uid: number;
  gid: number;
  user: string;
  home: string;
  lang: string;
  tz?: string;
  runnerHome: string;
  boxDir: string;
  /** The runner's own script (absent when it is a compiled executable) and runtime: read-only inside. */
  script?: string;
  runtime: string;
  /** Folders of the runner's home that stay read-only inside: its launchers and its pinned runtime. */
  readOnlyInHome: string[];
  top: TopFolder[];
  /** Where /etc/resolv.conf's content really is (`/etc/resolv.conf` itself, or what it points at). */
  resolvAt: string;
  /** The generated files, in `boxDir`. */
  files: { resolv: string; hosts?: string };
  /** `/dev/kvm`, `/dev/dri`: the devices that are there. */
  devices: string[];
  /** `/opt/google` and the like that are there, for the agents' browser. */
  system: string[];
  workBases: string[];
  rw: string[];
  ro: string[];
  /** The CLIs' own sign-in folders that hold a login (`OWN_SIGN_INS`), and what in each stays read-only. */
  own: OwnShown[];
  toolRoots: string[];
  /** Files of the shown folders that hold a login (`TOOL_SECRETS`), covered by an empty file. */
  hide: string[];
  /** Whether `boxDir/hostbin` holds links to show. */
  hostBin: boolean;
  /** Single files shown read-only (the host computer's token). */
  readOnlyFiles: string[];
  command: string[];
  /** `systemd` or `launchd`: the runner's own words for how it was started, kept. */
  service?: string;
  control: boolean;
  holder: number;
}

/** The environment the runner inside gets: nothing of the computer's own (no token, no key, no proxy) but what it needs. */
export function boxEnv(f: BoxFacts): Record<string, string> {
  return {
    HOME: f.home,
    USER: f.user,
    LOGNAME: f.user,
    LANG: f.lang,
    ...(f.tz ? { TZ: f.tz } : {}),
    PATH: boxPath(f.home, f.hostBin),
    XDG_RUNTIME_DIR: `/run/user/${f.uid}`,
    AGENTES_RUNNER_HOME: f.runnerHome,
    ...(f.service ? { AGENTES_RUNNER_SERVICE: f.service } : {}),
    DOUGBOT_RUNNER_CONTAINED: "1",
    [BOX_HOLDER_ENV]: String(f.holder),
    ...(f.control ? { [BOX_CONTROL_ENV]: "stdin" } : {}),
  };
}

/** A thing that may be missing is skipped, not an error (`-try`); the box's own folders are never optional (`mine`). */
const ro = (src: string, dest = src) => ["--ro-bind-try", src, dest];
const rw = (src: string, dest = src) => ["--bind-try", src, dest];
const mine = (src: string, dest = src) => ["--bind", src, dest];

/** Whether the box has this path of the system's already (read-only, under /usr or the root's own folders). */
const isSystemPath = (file: string) => SYSTEM_ROOTS.some((root) => within(file, root));

/**
 * bubblewrap's arguments, in the order they take effect: the system read-only, the box's own devices and temporary
 * folders, a private home with the runner's home and the agents' folders in it, the tools and the CLIs' sign-ins, then
 * the environment and the command. Paths inside are the paths outside (the runner's state stores absolute ones).
 * `--json-status-fd 9` reports when the box is up and the runner's real exit code (the launcher opens fd 9).
 */
export function bwrapArgs(f: BoxFacts): string[] {
  const args: string[] = [
    "--die-with-parent",
    "--new-session",
    "--unshare-user",
    "--uid",
    String(f.uid),
    "--gid",
    String(f.gid),
    "--unshare-pid",
    "--unshare-ipc",
    "--json-status-fd",
    "9",
  ];
  // The system: /usr and whatever the root has of it as links (a merged /usr) or folders (an older layout).
  args.push("--ro-bind", "/usr", "/usr");
  for (const t of f.top) {
    if (t.link) args.push("--symlink", t.link, t.path);
    else args.push(...ro(t.path));
  }
  args.push("--ro-bind", "/etc", "/etc");
  args.push("--ro-bind", f.files.resolv, f.resolvAt);
  if (f.files.hosts) args.push("--ro-bind", f.files.hosts, "/etc/hosts");
  args.push("--proc", "/proc", "--dev", "/dev", "--tmpfs", "/dev/shm", "--ro-bind", "/sys", "/sys");
  for (const device of f.devices) args.push("--dev-bind-try", device, device);
  args.push("--symlink", "../run", "/var/run");
  // The box's own folders, on the disk (a big render isn't in memory): `tmp` is emptied at each start.
  args.push(...mine(path.join(f.boxDir, "tmp"), "/tmp"));
  args.push(...mine(path.join(f.boxDir, "var-tmp"), "/var/tmp"));
  args.push(...mine(path.join(f.boxDir, "xdg"), `/run/user/${f.uid}`));
  for (const dir of f.system) args.push(...ro(dir));
  if (f.hostBin) args.push("--ro-bind", path.join(f.boxDir, "hostbin"), HOST_BIN_AT);
  // The home: private, with only what the agents work with shown in it.
  args.push(...mine(path.join(f.boxDir, "home"), f.home));
  for (const root of f.toolRoots) args.push(...ro(root));
  for (const file of f.hide) args.push("--ro-bind-try", "/dev/null", file);
  for (const file of f.readOnlyFiles) args.push(...ro(file));
  for (const own of f.own) {
    args.push(...rw(own.dir));
    for (const name of own.readOnly) args.push(...ro(name));
  }
  args.push(...mine(f.runnerHome));
  for (const dir of f.readOnlyInHome) args.push(...ro(dir));
  if (f.script) args.push(...ro(f.script));
  if (!isSystemPath(f.runtime)) args.push(...ro(f.runtime));
  for (const base of f.workBases) args.push(...rw(base));
  for (const dir of f.rw) args.push(...rw(dir));
  for (const dir of f.ro) args.push(...ro(dir));
  // The box's own files last: read-only whatever was bound over them, so nothing inside changes what a start trusts.
  args.push("--ro-bind", f.boxDir, f.boxDir);
  args.push("--clearenv");
  for (const [name, value] of Object.entries(boxEnv(f))) args.push("--setenv", name, value);
  args.push("--chdir", f.home, "--", ...f.command);
  return args;
}

/**
 * The shell the box's network namespace runs first (`sh -c`, with `$1` nft, `$2` the rules file, `$3` the status file
 * and the rest bubblewrap's command): loads the firewall, then becomes bubblewrap with fd 9 on the status file. A
 * refusal of the rules is 111, so a box that didn't come up is told from a runner that ended.
 */
export const BOX_SH = [
  '"$1" -f "$2" || { echo "box: the firewall rules were refused" >&2; exit 111; }',
  'STATUS=$3; shift 3; exec "$@" 9>"$STATUS"',
].join("\n");

export const FIREWALL_REFUSED_EXIT = 111;

/** The whole chain's argv: the launcher that ends with the box (`setpriv` ties pasta's life to ours where it is). */
export function chainArgs(o: {
  tools: { setpriv?: string; pasta: string; bwrap: string; nft: string };
  forward: readonly number[];
  rules: string;
  status: string;
  bwrap: readonly string[];
}): string[] {
  return [
    ...(o.tools.setpriv ? [o.tools.setpriv, "--pdeathsig", "KILL"] : []),
    o.tools.pasta,
    ...pastaArgs(o.forward),
    "--",
    "/bin/sh",
    "-c",
    BOX_SH,
    "sh",
    o.tools.nft,
    o.rules,
    o.status,
    o.tools.bwrap,
    ...o.bwrap,
  ];
}

// ── The probe: what a box has to be able to do before it is used ────────────

/**
 * Where the box must be able to go as the computer itself does: the services the coding CLIs talk to, and the places
 * agents fetch from. A box is used only when it reaches every one of these that the computer reaches (a network that
 * lets programs out only through a proxy reaches none, there or here, and gets no box).
 */
export const REACH_TARGETS: readonly (readonly [host: string, port: number])[] = [
  ["api.anthropic.com", 443],
  ["chatgpt.com", 443],
  ["generativelanguage.googleapis.com", 443],
  ["github.com", 443],
  ["registry.npmjs.org", 443],
];

/** The coding CLIs the runner thinks with: each one the computer runs must run in the box too. */
export const CLI_TOOLS = ["claude", "codex", "cursor-agent", "opencode", "grok", "agy", "devin", "kiro-cli"] as const;

/** What the probe asks of the box. */
export interface ProbePlan {
  /** The server's address, without a closing slash: its `/api/health` must answer from inside. Null: nothing to ask. */
  server: string | null;
  /** Hosts that the computer reaches: the box must reach them. */
  reach: [host: string, port: number][];
  /** Programs that run on the computer (`--version` and the like): they must run in the box. */
  tools: { name: string; args: string[] }[];
}

/** The probe's exit codes, and what each says. */
export const PROBE_EXITS = {
  marker: 30,
  home: 31,
  tmp: 32,
  server: 41,
  reach: 42,
  tools: 43,
} as const;

/** The words of an exit, with what the probe said of it (`said`). */
export function probeWhy(exit: number | undefined, said: { reach?: string[]; tools?: string[] }): string {
  switch (exit) {
    case PROBE_EXITS.marker:
      return "the box didn't set its marker";
    case PROBE_EXITS.home:
      return "the box's home isn't writable";
    case PROBE_EXITS.tmp:
      return "the box's /tmp isn't writable";
    case PROBE_EXITS.server:
      return "the server doesn't answer from inside the box";
    case PROBE_EXITS.reach:
      return `the box can't reach ${(said.reach ?? []).join(", ") || "the internet"}, which this computer does (a proxy, or a network that lets only this computer out?)`;
    case PROBE_EXITS.tools: {
      const names = said.tools ?? [];
      const verb = names.length === 1 ? "runs" : "run";
      return `${names.join(", ") || "a program"} ${verb} on this computer but not in the box (a snap can't run in a box, and a program in a folder the box doesn't show needs \`box allow <folder>\`)`;
    }
    default:
      return `its check ended with ${exit ?? "no exit code"}`;
  }
}

/** What the probe prints on its stderr, one line each: `BOXPROBE {"reach": [...]}`. */
export const PROBE_TAG = "BOXPROBE ";

/** The probe's own lines of a stderr text. */
export function probeSaid(stderr: string): { reach?: string[]; tools?: string[] } {
  const said: { reach?: string[]; tools?: string[] } = {};
  for (const line of stderr.split("\n")) {
    if (!line.startsWith(PROBE_TAG)) continue;
    try {
      const v = JSON.parse(line.slice(PROBE_TAG.length)) as Record<string, unknown>;
      for (const key of ["reach", "tools"] as const) {
        const list = v[key];
        if (Array.isArray(list)) said[key] = list.filter((x): x is string => typeof x === "string").slice(0, 20);
      }
    } catch {
      // not one of ours
    }
  }
  return said;
}

/**
 * The script the box runs in itself, on the runner's own runtime (Bun or Node 22): the box is what it says, its home
 * and /tmp take writes, the server answers, the hosts of `plan.reach` are reached (a second try for any that wasn't:
 * a lost packet isn't a verdict) and the programs of `plan.tools` run. The plan is data in the script, never an
 * argument (Bun and Node count their `-e` arguments differently).
 */
export function probeScript(plan: ProbePlan): string {
  return `
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { execFile } = require("node:child_process");
const plan = ${JSON.stringify(plan)};
const said = (key, list) => process.stderr.write(${JSON.stringify(PROBE_TAG)} + JSON.stringify({ [key]: list }) + "\\n");
if (process.env.DOUGBOT_RUNNER_CONTAINED !== "1") process.exit(${PROBE_EXITS.marker});
for (const [dir, code] of [[os.homedir(), ${PROBE_EXITS.home}], ["/tmp", ${PROBE_EXITS.tmp}]]) {
  try {
    const f = path.join(dir, ".box-probe-" + process.pid);
    fs.writeFileSync(f, "x");
    fs.unlinkSync(f);
  } catch {
    process.exit(code);
  }
}
const reach = ([host, port]) =>
  new Promise((resolve) => {
    const s = net.connect({ host, port, timeout: 4000 });
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("timeout", () => { s.destroy(); resolve(false); });
    s.once("error", () => resolve(false));
  });
const runs = (t) => new Promise((resolve) => execFile(t.name, t.args, { timeout: 10000 }, (err) => resolve(!err)));
(async () => {
  let lost = plan.reach;
  for (let attempt = 0; attempt < 2 && lost.length > 0; attempt++) {
    const got = await Promise.all(lost.map(reach));
    lost = lost.filter((_, i) => !got[i]);
  }
  const ran = await Promise.all(plan.tools.map(runs));
  const broken = plan.tools.filter((_, i) => !ran[i]).map((t) => t.name);
  if (lost.length > 0) said("reach", lost.map(([host]) => host));
  if (broken.length > 0) said("tools", broken);
  if (lost.length > 0) process.exit(${PROBE_EXITS.reach});
  if (broken.length > 0) process.exit(${PROBE_EXITS.tools});
  if (plan.server) {
    try {
      await fetch(plan.server + "/api/health", { signal: AbortSignal.timeout(8000) });
    } catch {
      process.exit(${PROBE_EXITS.server});
    }
  }
  process.exit(0);
})();
`;
}

// ── What a box's outcome says ───────────────────────────────────────────────

/** What the bubblewrap status file says: whether the box came up, and the exit code of what ran in it. */
export function boxStatus(text: string): { started: boolean; exit?: number } {
  const started = /"child-pid"\s*:\s*\d+/.test(text);
  const code = /"exit-code"\s*:\s*(\d+)/.exec(text)?.[1];
  return { started, ...(code === undefined ? {} : { exit: Number(code) }) };
}

/** Exit codes after which the service isn't restarted (retrying can't fix them), and the restart a deploy asks for. */
export const FINAL_EXITS = [0, 2, 3, 4];
export const RESTART_EXITS = [75];

/**
 * How long a box has to run for its end not to count as a failure to start. Short on purpose: past it the runner is
 * up and its agents are at work, and an agent ending the runner then (killing it again and again) must not be able to
 * put the box aside.
 */
export const STEADY_MS = 10_000;
/** Quick failures in a row after which the box is put aside, and for how long. */
export const BREAKER_AFTER = 3;
export const BREAKER_PAUSE_MS = 3600_000;

export interface BoxState {
  /** The runner's version this state is of: a new version tries the box again. */
  version: string;
  /** Boxes in a row that ended soon after they began, or never began. */
  failures: number;
  /** While this is in the future the runner starts without the box. */
  pausedUntil?: string;
  /** The last thing that went wrong, for `box status`. */
  last?: string;
}

/** The state after a box ended: a steady run, or an end the service restarts on purpose, clears the count. */
export function afterRun(
  state: BoxState,
  run: { exit: number; ms: number; started: boolean; why?: string },
  now: number,
  version: string,
): BoxState {
  const quick =
    !run.started || (run.ms < STEADY_MS && !FINAL_EXITS.includes(run.exit) && !RESTART_EXITS.includes(run.exit));
  const base: BoxState = state.version === version ? state : { version, failures: 0 };
  if (!quick) return { version, failures: 0 };
  const failures = base.failures + 1;
  return {
    version,
    failures,
    ...(failures >= BREAKER_AFTER ? { pausedUntil: new Date(now + BREAKER_PAUSE_MS).toISOString() } : {}),
    last: run.why ?? `ended after ${Math.round(run.ms / 1000)} s with exit ${run.exit}`,
  };
}

/** Whether the box is put aside now. */
export const breakerOpen = (state: BoxState, now: number, version: string) =>
  state.version === version && state.pausedUntil !== undefined && Date.parse(state.pausedUntil) > now;

// ── Why a box can't be had, and what to do ──────────────────────────────────

export type BoxTool = "bwrap" | "pasta" | "nft";

/** The packages that bring each tool, per package manager; Debian's and Ubuntu's names for the others. */
const PACKAGES: Record<BoxTool, { apt: string; dnf: string; pacman: string }> = {
  bwrap: { apt: "bubblewrap", dnf: "bubblewrap", pacman: "bubblewrap" },
  pasta: { apt: "passt", dnf: "passt", pacman: "passt" },
  nft: { apt: "nftables", dnf: "nftables", pacman: "nftables" },
};
export const BOX_APT_PACKAGES = ["bubblewrap", "passt", "nftables"] as const;

/** The command that installs what is missing, with the package manager this computer has (null: none known). */
export function installCommand(missing: readonly BoxTool[], manager: "apt" | "dnf" | "pacman" | null): string | null {
  if (missing.length === 0 || !manager) return null;
  const names = [...new Set(missing.map((t) => PACKAGES[t][manager]))].join(" ");
  if (manager === "apt") return `sudo apt-get install -y ${names}`;
  if (manager === "dnf") return `sudo dnf install -y ${names}`;
  return `sudo pacman -S --needed ${names}`;
}
