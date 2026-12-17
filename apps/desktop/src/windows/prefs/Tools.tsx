import {
  CLI_GIT_MISSING,
  CLI_INSTALL_PROTOCOL,
  type CliInstall,
  cliInstallsOn,
  type InstallableCli,
  isInstallableCli,
  type RunnerExecutorInfo,
  type RunnerTools,
} from "@dougbot/adapters/machine-protocol";
import type { ControlStatus } from "@dougbot/adapters/runner-control";
import { CLI_INSTALL_POLL_MS, GIT_FOR_WINDOWS_URL } from "@dougbot/client/lib/machines";
import { Button, Chip, Dialog, DialogFooter, Icon, type IconName, InfoHint, ProviderLogo, Switch } from "@dougbot/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useHost, useSnapshot, useStore } from "../../app";
import { type Home, orgName, pairedHomes } from "../../control/store";
import { CLI_INSTALL, toolsHere } from "../../control/this-mac";
import { usePending } from "../../hooks";
import { CommandCopy, OrgTile } from "../../ui/bits";
import { CardTitle, hintFor, PrefCard, PrefHead, PrefRow } from "../../ui/settings";
import { useToast } from "../../ui/Toast";
import { ToolAccounts } from "./Accounts";

type Cli = "claude" | "codex" | "cursor" | "opencode" | "grok" | "antigravity" | "devin" | "kiro";

/** The coding programs agents think with, each with a switch of its own. */
const CLIS: { tool: Cli; kind: string }[] = [
  { tool: "claude", kind: "claude_code" },
  { tool: "codex", kind: "codex" },
  { tool: "cursor", kind: "cursor" },
  { tool: "opencode", kind: "opencode" },
  { tool: "grok", kind: "grok" },
  { tool: "antigravity", kind: "antigravity" },
  { tool: "devin", kind: "devin" },
  { tool: "kiro", kind: "kiro" },
];

/** A program's switch; one a runner stored no switch for follows Codex's, as the runner and the server read it. */
export const cliOn = (tools: RunnerTools, tool: Cli) => (tools[tool] ?? tools.codex) === true;

/**
 * The coding programs and the browser are for the whole computer: every organization gets the same switch. Commands
 * are each organization's own, since they reach everything the person can on this computer.
 */
export function Tools() {
  const { t } = useTranslation();
  const host = useHost();
  const store = useStore();
  const snap = useSnapshot();
  const toast = useToast();
  const homes = pairedHomes(snap);
  const { tools } = toolsHere(homes);
  const executors: ControlStatus["executors"] = homes.find((h) => h.status)?.status?.executors ?? {};
  // Turning Commands on asks first, every time: what they reach is said once more before it happens.
  const [asking, setAsking] = useState<Home | null>(null);

  // One change at a time: its switch, and the others, wait for it.
  const [pending, run] = usePending<string>();
  const set = (tool: keyof RunnerTools, on: boolean) =>
    run(tool, async () => {
      try {
        await store.requestAll({ type: "tools.set", tool, on });
      } catch {
        toast(t("desktop.common.error"), "alert");
      }
    });
  const setCommands = (home: Home, on: boolean) =>
    run(`commands:${home.homeId}`, async () => {
      try {
        await store.request(home.homeId, { type: "tools.set", tool: "commands", on });
        if (on) toast(t("desktop.prefs.tools.commandsOn"), "code");
      } catch {
        toast(t("desktop.common.error"), "alert");
      }
      setAsking(null);
    });
  const flipCommands = (home: Home, on: boolean) => (on ? setAsking(home) : void setCommands(home, false));
  // Each organization's runner keeps its own list: all look again, so each server hears of the install too.
  const checkAgain = (cli: Cli, name: string, command: boolean) =>
    run(`check:${cli}`, async () => {
      // An older runner doesn't know the request: its status is still read again.
      await Promise.allSettled(homes.map((h) => store.request(h.homeId, { type: "executors.check" })));
      await Promise.all(homes.map((h) => store.refresh(h.homeId)));
      const found = pairedHomes(store.getSnapshot()).some((h) => h.status?.executors?.[cli]);
      if (!found)
        toast(t(command ? "desktop.tools.stillMissing" : "desktop.tools.notFoundYet", { tool: name }), "alert");
    });

  // The vendor's own installer, run by this computer's DougBot for the person here; once it ends, every
  // organization's runner looks again, so each server hears of it.
  const [installs, setInstalls] = useState<Partial<Record<Cli, CliInstall | null>>>({});
  const installHome = homes.find((h) => (h.status?.protocol ?? 0) >= CLI_INSTALL_PROTOCOL);
  const install = (cli: InstallableCli) =>
    run(`install:${cli}`, async () => {
      if (!installHome) return;
      try {
        let { install: now } = await store.request(installHome.homeId, {
          type: "cli.install",
          action: "start",
          tool: cli,
        });
        setInstalls((m) => ({ ...m, [cli]: now }));
        while (now?.state === "running") {
          await new Promise((done) => setTimeout(done, CLI_INSTALL_POLL_MS));
          ({ install: now } = await store.request(installHome.homeId, {
            type: "cli.install",
            action: "status",
            tool: cli,
          }));
          setInstalls((m) => ({ ...m, [cli]: now }));
        }
        await Promise.allSettled(homes.map((h) => store.request(h.homeId, { type: "executors.check" })));
        await Promise.all(homes.map((h) => store.refresh(h.homeId)));
      } catch {
        toast(t("desktop.common.error"), "alert");
      }
    });

  const exec = (info: RunnerExecutorInfo | undefined, broken: boolean) =>
    broken ? (
      <Chip icon="alert" tone="waiting">
        {t("desktop.tools.cantStartChip")}
      </Chip>
    ) : !info ? (
      <Chip icon="dash">{t("desktop.tools.notFound")}</Chip>
    ) : info.loggedIn === false ? (
      <Chip icon="alert" tone="waiting">
        {t("desktop.tools.loggedOut")}
      </Chip>
    ) : (
      <Chip icon="check" tone="done">
        {t("desktop.prefs.tools.connected")}
      </Chip>
    );

  const logo = (icon: IconName) => (
    <span className="dk-logo">
      <Icon name={icon} size={16} />
    </span>
  );

  const cliRow = ({ tool: cli, kind }: (typeof CLIS)[number]) => {
    const info = executors[cli];
    const said = executors.broken?.[cli];
    const name = t(`desktop.tools.${cli}Name`);
    const offered = cliInstallsOn({ protocol: installHome?.status?.protocol ?? 0, os: host.platform, system: false });
    const installable = isInstallableCli(cli) && offered.includes(cli);
    const command = !installable && cli in CLI_INSTALL ? CLI_INSTALL[cli as keyof typeof CLI_INSTALL] : undefined;
    const ran = installs[cli];
    const gitMissing =
      (ran?.state === "failed" && ran.cause === "git_missing") || (said === CLI_GIT_MISSING && ran?.state !== "failed");
    const note = gitMissing
      ? t("desktop.tools.gitMissing", { tool: name })
      : ran?.state === "running"
        ? t("desktop.tools.installing", { tool: name })
        : ran?.state === "failed"
          ? ran.cause === "still_missing"
            ? t("desktop.tools.installedNotFound", { tool: name })
            : t("desktop.tools.installFailed", { message: ran.message ?? "" })
          : said
            ? t("desktop.tools.cantStart", { message: said })
            : null;
    const checkLabel = t("desktop.tools.checkAgain");
    return (
      <PrefRow
        key={cli}
        // Every program by its maker's mark (the redesign has no pixel pictures: docs/adr/doug-0055-redesign-vidro.md).
        lead={<ProviderLogo id={kind} off={!info} />}
        htmlFor={`tool-${cli}`}
        title={name}
        hint={hintFor(t, name, t(`desktop.tools.${cli}Desc`))}
        chip={exec(info, Boolean(said))}
        end={
          // On or off whether or not its program is here yet: one installed later then works (ADR 0165).
          <Switch
            id={`tool-${cli}`}
            aria-describedby={`tool-${cli}-hint`}
            checked={cliOn(tools, cli)}
            disabled={homes.length === 0 || pending !== null}
            onCheckedChange={(on) => void set(cli, on)}
          />
        }
        under={
          (!info || cli === "codex") && (
            <>
              {!info && command && <CommandCopy command={command} />}
              {note && (
                <p className="dk-help" role="status">
                  {note}
                </p>
              )}
              <div className="dk-ver__acts">
                {gitMissing && (
                  <Button
                    variant="primary"
                    size="sm"
                    icon="external"
                    onClick={() => void host.openExternal(GIT_FOR_WINDOWS_URL).catch(() => {})}
                  >
                    {t("desktop.tools.getGit")}
                  </Button>
                )}
                {!info && installable && !said && (
                  <Button
                    variant={gitMissing ? "default" : "primary"}
                    size="sm"
                    loading={pending === `install:${cli}`}
                    disabled={pending !== null}
                    onClick={() => void install(cli)}
                  >
                    {t("desktop.tools.install")}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  icon="refresh"
                  loading={pending === `check:${cli}`}
                  disabled={homes.length === 0 || pending !== null}
                  onClick={() => void checkAgain(cli, name, !info && Boolean(command))}
                >
                  {checkLabel}
                </Button>
                <InfoHint name={t("common.about", { label: checkLabel })}>
                  {t(host.platform === "windows" ? "desktop.tools.lookPathWindows" : "desktop.tools.lookPath")}
                </InfoHint>
              </div>
            </>
          )
        }
      />
    );
  };

  const commandsSwitch = (home: Home, id: string) => (
    <Switch
      id={id}
      aria-describedby="tool-commands-hint"
      checked={home.access?.tools.commands === true}
      disabled={!home.access || pending !== null}
      onCheckedChange={(on) => flipCommands(home, on)}
    />
  );
  // One organization: its switch on the Commands row itself. Several: a row of their own each.
  const only = homes.length === 1 ? homes[0] : undefined;

  return (
    <>
      <PrefHead title={t("desktop.prefs.tools.title")} lead={t("desktop.prefs.tools.lead")} />
      <PrefCard>
        {CLIS.map(cliRow)}
        <PrefRow
          lead={logo("code")}
          htmlFor="tool-commands"
          title={t("desktop.tools.commandsName")}
          hint={hintFor(t, t("desktop.tools.commandsName"), t("desktop.tools.commandsAbout"))}
          end={only && commandsSwitch(only, "tool-commands")}
          under={
            !only &&
            homes.map((h) => (
              <PrefRow
                key={h.homeId}
                lead={<OrgTile logo={h.logo} />}
                htmlFor={`tool-commands-${h.homeId}`}
                title={orgName(h)}
                end={commandsSwitch(h, `tool-commands-${h.homeId}`)}
              />
            ))
          }
        />
        <PrefRow
          lead={logo("globe")}
          htmlFor="tool-browser"
          title={t("desktop.tools.browserName")}
          hint={hintFor(
            t,
            t("desktop.tools.browserName"),
            t("common.joinSentences", { a: t("desktop.tools.browserDesc"), b: t("desktop.tools.browserLogins") }),
          )}
          end={
            <Switch
              id="tool-browser"
              aria-describedby="tool-browser-hint"
              checked={tools.browser === true}
              disabled={homes.length === 0 || pending !== null}
              onCheckedChange={(on) => void set("browser", on)}
            />
          }
        />
        {host.platform === "mac" && (
          <>
            <PrefRow
              lead={logo("code")}
              htmlFor="tool-mac-automation"
              title={t("desktop.tools.macAutomationName")}
              hint={hintFor(t, t("desktop.tools.macAutomationName"), t("desktop.tools.macAutomationDesc"))}
              end={
                <Switch
                  id="tool-mac-automation"
                  aria-describedby="tool-mac-automation-hint"
                  checked={tools.macAutomation === true}
                  disabled={homes.length === 0 || pending !== null}
                  onCheckedChange={(on) => void set("macAutomation", on)}
                />
              }
            />
            <PrefRow
              lead={logo("computer")}
              htmlFor="tool-mac-desktop"
              title={t("desktop.tools.macDesktopName")}
              hint={hintFor(t, t("desktop.tools.macDesktopName"), t("desktop.tools.macDesktopDesc"))}
              end={
                <Switch
                  id="tool-mac-desktop"
                  aria-describedby="tool-mac-desktop-hint"
                  checked={tools.desktop === true}
                  disabled={homes.length === 0 || pending !== null}
                  onCheckedChange={(on) => void set("desktop", on)}
                />
              }
            />
          </>
        )}
      </PrefCard>

      <ToolAccounts homes={homes} executors={executors} />

      <CardTitle>{t("desktop.prefs.tools.protection")}</CardTitle>
      <PrefCard>
        <PrefRow
          lead={logo("shield")}
          htmlFor="protected-mode"
          title={t("desktop.prefs.tools.protectedTitle")}
          hint={hintFor(t, t("desktop.prefs.tools.protectedTitle"), t("desktop.prefs.tools.protectedDesc"))}
          end={
            <Switch
              id="protected-mode"
              aria-describedby="protected-mode-hint"
              checked={false}
              disabled
              onCheckedChange={() => {}}
            />
          }
        />
      </PrefCard>

      <Dialog
        open={!!asking}
        onOpenChange={(open) => !open && pending === null && setAsking(null)}
        title={t("desktop.tools.commandsAsk", { org: asking ? orgName(asking) : "" })}
        description={t("desktop.tools.commandsReach")}
        closeLabel={t("desktop.common.close")}
        width={440}
      >
        <DialogFooter bar>
          <Button variant="ghost" disabled={pending !== null} onClick={() => setAsking(null)}>
            {t("desktop.common.cancel")}
          </Button>
          <Button variant="primary" loading={pending !== null} onClick={() => asking && void setCommands(asking, true)}>
            {t("desktop.tools.commandsTurnOn")}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}
