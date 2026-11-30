// X-Backups' work beside the base app's: the config read from its declared file and the page's own, the state store,
// the agents each managed host's commands run through, the poller that reads every repository and the scheduler that
// starts each task when it falls due. Every change of the store reaches the pages that see it.

// ── Imports ──────────────────────────────────────────────────────────────────

import { hostname } from "node:os";
import { join } from "node:path";

import type { HostContext, HostServices } from "@x-tech-laboratories/x-app/app/services";
import { LocalAgent } from "@x-tech-laboratories/x-app/server/agents/local";

import { command_runner } from "../agent/agent.ts";
import { read_health } from "../agent/health.ts";
import { AgentHub } from "./agents/hub.ts";
import { AgentTokens } from "./agents/tokens.ts";
import { world_changes, type BackupsWorld } from "./app.ts";
import { own_host } from "./config.ts";
import { Poller } from "./poller.ts";
import { Scheduler } from "./scheduler.ts";
import { ConfigSources, type ConfigMode } from "./sources.ts";
import { Store } from "./store.ts";

// ── Services ─────────────────────────────────────────────────────────────────

// How often the pages hear that something changed, at most.
const announce_interval_ms = 1000;

export interface BackupsServicesOptions {
  // Whether the poller and the scheduler start; on unless false, as in a test that only reads the routes.
  start?: boolean;
  // How the config is kept, X_BACKUPS_CONFIG_MODE's or "declarative" unless given.
  mode?: ConfigMode;
}

export function backups_services(options: BackupsServicesOptions = {}): (context: HostContext) => Promise<HostServices> {
  return async (context) => {
    // The declared config is the file the base read its own keys from; the page's own sits in the state folder.
    const sources = new ConfigSources({
      mode: options.mode ?? ((process.env.X_BACKUPS_CONFIG_MODE || "declarative") as ConfigMode),
      declared_path: context.config_file,
      state_dir: context.profile,
    });
    const config = sources.config();
    // The base app opened the same file first, restoring a backup picked in Settings before either did.
    const store = new Store(String(context.config.database ?? join(context.profile, "x-backups.sqlite")));
    // The server's own host is the managed one with no address, whose commands the built-in agent runs here; its long
    // runs keep their output under the state folder, so they outlive a restart of the server.
    const agents = new AgentHub(new AgentTokens(store), {
      local: { host: own_host(config.entities), agent: new LocalAgent(join(context.profile, "agent"), { runner: command_runner, requests: { health: () => read_health() } }) },
    });
    const poller = new Poller(config, store, agents);
    // Starts every task when it falls due, reading calendar schedules in X_BACKUPS_TIMEZONE or the server's own zone.
    const scheduler = new Scheduler(poller, store);

    // Each change goes to the browsers that see it over /api/stream, and every page hears that something changed.
    let waiting: ReturnType<typeof setTimeout> | null = null;
    const on_change = (change: Parameters<(typeof world_changes)[number]>[0]): void => {
      for (const send of world_changes) send(change);
      waiting ??= setTimeout(() => {
        waiting = null;
        context.announce();
      }, announce_interval_ms);
    };
    store.changes.on("change", on_change);

    console.info(`Watching ${config.repositories.length} repositories; config is ${sources.mode}`);
    for (const name of sources.shadowed()) console.warn(`The page's repository '${name}' is hidden by a declared one of the same name`);
    if (process.env.X_BACKUPS_SSH_KEY_FILE) console.warn("X_BACKUPS_SSH_KEY_FILE is no longer used: each managed host runs the X-Backups agent, which replaces SSH");

    if (options.start !== false) {
      poller.start();
      scheduler.start();
    }

    const stop = (): void => {
      store.changes.off("change", on_change);
      if (waiting !== null) clearTimeout(waiting);
      scheduler.stop();
      poller.stop();
      store.close();
    };
    const world: BackupsWorld = { store, poller, agents, scheduler, sources, server_name: hostname() };
    return {
      own: world,
      // The store keeps a connection of its own, so it closes before the file is replaced, and the server starts again
      // on the restored copy, as systemd does after this exit.
      before_restore: stop,
      after_restore: () => {
        console.info("Restarting on the restored backup");
        setTimeout(() => process.exit(75), 500);
      },
      stop,
    };
  };
}
