import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AgentHub } from "../src/server/agents/hub.ts";
import { AgentTokens } from "../src/server/agents/tokens.ts";
import { build_app } from "./helpers/backups_app.ts";
import { hash_password } from "../src/server/auth.ts";
import { cmd_result } from "../src/server/borg/types.ts";
import { parse_config, type Config } from "../src/server/config.ts";
import { Poller } from "../src/server/poller.ts";
import { Scheduler } from "../src/server/scheduler.ts";
import { Store } from "../src/server/store.ts";
import { code_at } from "@x-tech-laboratories/x-app/server/totp";
import { FakeAgent } from "./agents/fake_agent.ts";

const LIST = JSON.stringify({ archives: [{ name: "a1", time: "2026-10-01T10:00:00" }] });

const CONFIG: Config = {
  repositories: ["orbit", "tide"].map((name) => ({
    name, host: null, interval_in_seconds: 3600, borg: { repo: `/srv/${name}`, collect_stats: false, source_paths: ["/etc"] },
    source: "declared" as const,
  })),
};

// The agents of a store, with a fake built into the server for its own host.
function agent_hub(store: Store): AgentHub {
  return new AgentHub(new AgentTokens(store), { local: { host: "local", agent: new FakeAgent() } });
}

let app: FastifyInstance;
let store: Store;
let poller: Poller;

beforeEach(async () => {
  store = new Store(":memory:");
  poller = new Poller(CONFIG, store, agent_hub(store), async (_host, command) => cmd_result(0, command.includes("list") ? LIST : "", ""));
  app = await build_app({
    password_hash: hash_password("declared admin pass"), poller, store,
    proxy: { header: "x-remote-user", trusted: new Set(["127.0.0.1"]) },
  });
});

afterEach(async () => {
  poller.stop();
  await app.close();
  store.close();
});

async function login(password: string, code?: string): Promise<string> {
  const response = await app.inject({ method: "POST", url: "/api/login", payload: { password, code } });
  expect(response.statusCode).toBe(204);
  return String(response.headers["set-cookie"]).split(";")[0];
}

function call(method: "GET" | "POST" | "PUT" | "DELETE", url: string, cookie: string, payload?: object) {
  return app.inject({ method, url, payload, headers: { cookie } });
}

// ── The owner ────────────────────────────────────────────────────────────────

describe("the owner", () => {
  it("signs in with the password alone, and has no name, role or grants", async () => {
    const owner = await login("declared admin pass");

    const me = (await call("GET", "/api/me", owner)).json();
    expect(me).not.toHaveProperty("role");
    expect(me).not.toHaveProperty("access");
    expect((await call("GET", "/api/users", owner)).statusCode).toBe(404);
  });

  it("acts, reads archive contents, issues agent tokens and changes the config, and is noted as the owner", async () => {
    const owner = await login("declared admin pass");

    expect((await call("POST", "/api/repositories/orbit/actions/run_backup", owner)).json().success).toBe(true);
    expect((await call("GET", "/api/repositories/orbit/browse?archive=a1", owner)).statusCode).not.toBe(403);
    expect((await call("POST", "/api/hosts/local/token", owner)).statusCode).not.toBe(403);
    const events = (await call("GET", "/api/events/history?repository=orbit", owner)).json();
    expect(events.some((event: { message: string }) => event.message === "the owner asked for run backup")).toBe(true);
  });
});

// Two jobs share the repository vault, polled from tide, this server; media on tide has no job and is only watched.
const SHARED = JSON.stringify({
  hosts: [{ name: "orbit", address: "orbit.lan" }, { name: "tide" }, { name: "nas", kind: "storage-only", address: "nas.lan" }],
  repositories: [
    { name: "vault", host: "nas", repo: "ssh://borg@nas.lan/srv/vault", poll_via: "tide" },
    { name: "media", host: "tide", repo: "/srv/media" },
  ],
  sources: [{ name: "home", host: "orbit", source_paths: ["/home"] }, { name: "maildir", host: "tide", source_paths: ["/var/mail"] }],
  jobs: [{ name: "nightly", sources: ["home"], repositories: ["vault"] }, { name: "mail", sources: ["maildir"], repositories: ["vault"] }],
});

async function rebuild(config: Config, with_scheduler = false): Promise<void> {
  poller.stop();
  await app.close();
  poller = new Poller(config, store, agent_hub(store), async (_host, command) => cmd_result(0, command.includes("list") ? LIST : "", ""));
  const scheduler = with_scheduler ? new Scheduler(poller, store, { time_zone: "UTC", jitter_in_seconds: 0 }) : undefined;
  app = await build_app({ password_hash: hash_password("declared admin pass"), poller, store, scheduler });
}

const ids = (response: { json: () => unknown }) => (response.json() as { id?: string; name?: string }[]).map((item) => item.id ?? item.name);

describe("shared repositories", () => {
  it("shows every job's targets, runs, hosts, sources and writers", async () => {
    await rebuild(parse_config(SHARED, "test.json"), true);
    const owner = await login("declared admin pass");
    const mail_runs = store.runs_for({ target_id: "mail:tide:vault", host: "tide", job: "mail", repository: "vault" });
    mail_runs.finish(mail_runs.create("backup", "borg create"), "succeeded", { exit_code: 0 });

    expect(ids(await call("GET", "/api/repositories", owner))).toEqual(expect.arrayContaining(["nightly:orbit:vault", "mail:tide:vault", "media"]));
    expect(ids(await call("GET", "/api/hosts", owner))).toEqual(expect.arrayContaining(["orbit", "tide", "nas"]));
    expect(ids(await call("GET", "/api/jobs", owner))).toEqual(expect.arrayContaining(["nightly", "mail"]));
    expect(ids(await call("GET", "/api/sources", owner))).toEqual(expect.arrayContaining(["home", "maildir"]));
    expect((await call("GET", "/api/runs", owner)).json()).toHaveLength(1);
    const vault = (await call("GET", "/api/repositories/nightly:orbit:vault", owner)).json();
    expect(vault.writers).toEqual(["nightly", "mail"]);
    expect(vault.repository_targets.map((target: { id: string }) => target.id)).toEqual(["mail:tide:vault"]);
  });

  it("answers every list and page to the owner, each with all it holds", async () => {
    await rebuild(parse_config(SHARED, "test.json"), true);
    const owner = await login("declared admin pass");
    const ok = async (url: string) => {
      const response = await call("GET", url, owner);
      expect(response.statusCode, url).toBe(200);
      return response;
    };

    for (const url of ["/api/timers", "/api/timers/runs", "/api/hosts/samples", "/api/config/hosts", "/api/tasks", "/metrics"]) await ok(url);
    expect((await ok("/api/calendar")).json().repositories).toHaveLength(3);
    expect((await ok("/api/map")).json().targets).toHaveLength(3);
    expect((await ok("/api/search?q=vault")).json().repositories.map((found: { id: string }) => found.id)).toEqual(["nightly:orbit:vault", "mail:tide:vault"]);
    expect((await ok("/api/jobs/mail")).json().name).toBe("mail");
    expect((await ok("/api/sources/maildir")).json().jobs).toEqual(["mail"]);
    expect((await ok("/api/repositories/media")).json().writers).toEqual([]);
    expect((await call("GET", "/api/jobs/nowhere", owner)).statusCode).toBe(404);
    expect((await call("GET", "/api/sources/nowhere", owner)).statusCode).toBe(404);
  });

  it("names a device's token as the one that acted", async () => {
    const login_device = await app.inject({ method: "POST", url: "/api/login", payload: { password: "declared admin pass", device: "phone" } });
    const bearer = { authorization: `Bearer ${login_device.json().token}` };

    await app.inject({ method: "POST", url: "/api/repositories/orbit/actions/run_backup", headers: bearer });
    const events = (await app.inject({ method: "GET", url: "/api/events/history?repository=orbit", headers: bearer })).json();
    expect(events.some((event: { message: string }) => event.message === "a device asked for run backup")).toBe(true);
  });

  it("lets the owner act on the whole repository and run and switch its tasks", async () => {
    await rebuild(parse_config(SHARED, "test.json"), true);
    const owner = await login("declared admin pass");

    expect((await call("GET", "/api/repositories/mail:tide:vault", owner)).json().actions.map((action: { action_id: string }) => action.action_id)).toContain("compact_repo");
    expect((await call("POST", "/api/repositories/mail:tide:vault/actions/compact_repo", owner)).json().success).toBe(true);
    for (const [action, body] of [["break_lock", {}], ["delete_archive", { archive: "a1" }], ["prune_preview", {}], ["check_repo", { kind: "repository" }]] as const) {
      expect((await call("POST", `/api/repositories/mail:tide:vault/actions/${action}`, owner, body)).statusCode, action).toBe(200);
    }
    const [compact] = (await call("GET", "/api/runs", owner)).json();
    expect((await call("POST", `/api/runs/${compact.id}/cancel`, owner)).statusCode).toBe(200);
    const disabled = await call("POST", "/api/tasks/repository:vault:check:repository/disable", owner);
    expect(disabled.json()).toMatchObject({ id: "repository:vault:check:repository", enabled: false });
    expect((await call("POST", "/api/tasks/repository:vault:compact/run", owner)).statusCode).toBe(202);
  });
});

// ── Signing in ───────────────────────────────────────────────────────────────

describe("signing in", () => {
  it("asks for the second factor once it is set up", async () => {
    const owner = await login("declared admin pass");
    const { secret } = (await call("POST", "/api/account/totp/start", owner)).json();
    const now = Date.now() / 1000;
    const confirmed = await call("POST", "/api/account/totp/confirm", owner, { code: code_at(secret, now) });
    expect(confirmed.json().recovery_codes).toHaveLength(8);

    const without = await app.inject({ method: "POST", url: "/api/login", payload: { password: "declared admin pass" } });
    expect(without.statusCode).toBe(401);
    expect(without.json().code_needed).toBe(true);
    await login("declared admin pass", code_at(secret, now + 30));
  });

  it("locks an address out after five wrong passwords", async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await app.inject({ method: "POST", url: "/api/login", payload: { password: "wrong" } })).statusCode).toBe(401);
    }
    const locked = await app.inject({ method: "POST", url: "/api/login", payload: { password: "declared admin pass" } });
    expect(locked.statusCode).toBe(429);
  });

  it("trusts a proxy's header naming the owner only from the proxy's address", async () => {
    const from_proxy = await app.inject({ method: "GET", url: "/api/me", headers: { "x-remote-user": "admin" }, remoteAddress: "127.0.0.1" });
    const from_elsewhere = await app.inject({ method: "GET", url: "/api/me", headers: { "x-remote-user": "admin" }, remoteAddress: "10.0.0.9" });
    const someone_else = await app.inject({ method: "GET", url: "/api/me", headers: { "x-remote-user": "vera" }, remoteAddress: "127.0.0.1" });

    expect(from_proxy.json()).toMatchObject({ via: "proxy" });
    expect(from_elsewhere.statusCode).toBe(401);
    expect(someone_else.statusCode).toBe(401);
  });
});

// ── Tokens and metrics ───────────────────────────────────────────────────────

describe("tokens and metrics", () => {
  it("lets a token read and scrape metrics but change nothing", async () => {
    const owner = await login("declared admin pass");
    await poller.poll("orbit");
    const { token } = (await call("POST", "/api/account/tokens", owner, { name: "prometheus", read_only: true })).json();
    const bearer = { authorization: `Bearer ${token}` };

    expect((await app.inject({ method: "GET", url: "/api/repositories", headers: bearer })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/repositories/orbit/poll", headers: bearer })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/api/account/sessions", headers: bearer })).statusCode).toBe(403);
    const metrics = await app.inject({ method: "GET", url: "/metrics", headers: bearer });
    expect(metrics.body).toContain('x_backups_archives{repository="orbit",host="local"} 1');
    expect((await app.inject({ method: "GET", url: "/metrics" })).statusCode).toBe(401);
  });
});
