// X-Backups' routes on X-App's own server, built in the test from the store, poller and other parts it hands in, so a
// test can give the poller a borg of its own; the install's one owner signs in with the password hash given.

import { DatabaseSync } from "node:sqlite";

import { build_server } from "@x-tech-laboratories/x-app/app/server";
import type { ProxySignIn } from "@x-tech-laboratories/x-app/server/account_sign_in";
import { AccountStore } from "@x-tech-laboratories/x-app/server/account_store";
import { EventStream } from "@x-tech-laboratories/x-app/server/events";
import type { OidcClient } from "@x-tech-laboratories/x-app/server/oidc";
import type { BackupMethods } from "@x-tech-laboratories/x-app/backups";
import type { FastifyInstance } from "fastify";

import { app as backups_app } from "../../src/app.ts";
import type { BackupsWorld } from "../../src/server/app.ts";
import { backups_routes } from "../../src/server/routes.ts";
import type { Poller } from "../../src/server/poller.ts";
import { Scheduler } from "../../src/server/scheduler.ts";
import type { ConfigSources } from "../../src/server/sources.ts";
import type { Store } from "../../src/server/store.ts";

export interface TestAppOptions {
  password_hash: string;
  // The name single sign-on or a trusted proxy gives the owner; "admin" unless set.
  owner_name?: string;
  poller: Poller;
  store: Store;
  // Where the config comes from; without them it is the poller's own and read-only.
  sources?: ConfigSources;
  scheduler?: Scheduler;
  oidc?: OidcClient | null;
  proxy?: ProxySignIn | null;
  backups?: BackupMethods;
}

const no_backups: BackupMethods = {
  list_backups: async () => [],
  create_backup: async () => ({ name: "", taken_at: "", is_automatic: false, size_bytes: 0 }),
  restore_backup: async () => undefined,
  remove_backup: async () => undefined,
  get_backup_schedule: () => ({ automatic: false, to_keep: 0 }),
  set_backup_schedule: () => undefined,
};

export async function build_app(options: TestAppOptions): Promise<FastifyInstance> {
  const accounts = new AccountStore({
    database: new DatabaseSync(":memory:"), app_name: "X-Backups", token_prefix: "xb",
    owner_password: { hash: options.password_hash, identity: options.owner_name ?? "admin" },
  });
  const world: BackupsWorld = {
    store: options.store,
    poller: options.poller,
    agents: options.poller.agents,
    scheduler: options.scheduler ?? new Scheduler(options.poller, options.store),
    sources: options.sources ?? null,
    server_name: "server",
  };
  // X-App's own tables, such as the grants a token is checked against, as the server opens them.
  backups_app.open_store(options.store.sql);
  const changes = new EventStream();
  const server = await build_server(backups_app, {
    database: () => options.store.sql,
    accounts,
    web_folder: "/nonexistent",
    changes,
    backup_methods: options.backups ?? no_backups,
    services: () => ({ own: world, stop: () => undefined }),
    routes: backups_routes,
    ...(options.oidc ? { oidc: options.oidc } : {}),
    ...(options.proxy ? { proxy: options.proxy } : {}),
  });
  return server;
}
