import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommandStream } from "../src/server/agents/agent.ts";
import { AgentHub } from "../src/server/agents/hub.ts";
import { AgentTokens } from "../src/server/agents/tokens.ts";
import { build_app } from "./helpers/backups_app.ts";
import { hash_password } from "../src/server/auth.ts";
import { WAITING_FOR_AGENT } from "../src/server/borg/repository.ts";
import { cmd_result } from "../src/server/borg/types.ts";
import { parse_config, type Config } from "../src/server/config.ts";
import { Poller, host_name } from "../src/server/poller.ts";
import { ConfigSources } from "../src/server/sources.ts";
import { Store } from "../src/server/store.ts";
import { FakeAgent, SAMPLE } from "./agents/fake_agent.ts";
import { key_fingerprint } from "@x-tech-laboratories/x-app/agent/keys";
import { make_key } from "./agents/test_keys.ts";

const password_hash = hash_password("correct horse");

const LIST = JSON.stringify({ archives: [{ name: "a1", time: "2026-10-01T10:00:00" }, { name: "a0", time: "2026-09-30T10:00:00" }] });

const CONFIG: Config = {
  repositories: [{
    name: "orbit", host: null, interval_in_seconds: 3600,
    borg: { repo: "/srv/repo", collect_stats: false, source_paths: ["/etc"] }, source: "declared",
  }],
};

let app: FastifyInstance;
let store: Store;
let poller: Poller;
let hub: AgentHub;
let agent: FakeAgent;
let commands: string[];
let cookie: string;
let streamed: { command: string; stdin: string | null | undefined }[];
let stream_answer: { chunks: string[]; exit_code: number; stderr: string; hold?: boolean };

// Writes the chunks the test set, then ends with its exit code once they have all been read; a held stream runs until stopped.
function fake_stream(_host: string, command: string, options: { stdin?: string | null }): CommandStream {
  streamed.push({ command, stdin: options.stdin });
  const { chunks, exit_code, stderr, hold } = stream_answer;
  const stdout = new PassThrough();
  let finish: () => void = () => {};
  const done = new Promise<{ exit_code: number; stderr: string }>((resolve) => {
    finish = () => resolve({ exit_code: hold ? 143 : exit_code, stderr });
    if (hold) return;
    if (chunks.length === 0) setImmediate(finish);
    else stdout.on("end", finish);
  });
  for (const chunk of chunks) stdout.write(chunk);
  if (!hold) stdout.end();
  return { stdout, done, stop: () => { stdout.end(); finish(); } };
}

beforeEach(async () => {
  commands = [];
  streamed = [];
  stream_answer = { chunks: [], exit_code: 0, stderr: "" };
  store = new Store(":memory:");
  agent = new FakeAgent();
  hub = new AgentHub(new AgentTokens(store), { local: { host: "local", agent } });
  poller = new Poller(CONFIG, store, hub, async (_host, command) => {
    commands.push(command);
    return command.includes("borg") && command.includes("list") ? cmd_result(0, LIST, "") : cmd_result(0, "", "");
  }, fake_stream);
  app = await build_app({ password_hash, poller, store });
  const login = await app.inject({ method: "POST", url: "/api/login", payload: { password: "correct horse" } });
  cookie = String(login.headers["set-cookie"]).split(";")[0];
});

afterEach(async () => {
  poller.stop();
  await app.close();
  store.close();
});

function get(url: string) {
  return app.inject({ method: "GET", url, headers: { cookie } });
}

function post(url: string, payload: object = {}) {
  return app.inject({ method: "POST", url, payload, headers: { cookie } });
}

// ── Health ───────────────────────────────────────────────────────────────────

describe("health check", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is critical with a 503 when a repository's last backup is too old", async () => {
    await poller.poll("orbit");

    const response = await app.inject({ method: "GET", url: "/api/health" });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      status: "critical",
      repositories: [{ id: "orbit", poll: "failed", level: "critical", reasons: [{ level: "critical", text: expect.stringMatching(/^last backup .* ago, limit 1 day$/) }] }],
    });
  });

  it("is ok when every repository has a fresh backup", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-01T12:00:00"));
    await poller.poll("orbit");

    const response = await app.inject({ method: "GET", url: "/api/health" });

    expect(response.statusCode).toBe(200);
    const report = response.json();
    expect(report).toMatchObject({ status: "ok", counts: { total: 1, ok: 1, warning: 0, critical: 0 }, repositories: [{ id: "orbit", poll: "online", level: "ok", reasons: [] }] });
    // The calendar's last day is today, and each archive the poll listed counts on its own day.
    const days = report.repositories[0].days;
    expect(days).toHaveLength(30);
    expect(days.at(-1).day).toBe("2026-10-01");
    expect(days.filter((day: { archives: number }) => day.archives > 0)).toEqual([
      { day: "2026-09-30", archives: 1, failed_backups: 0, state: "pass" }, { day: "2026-10-01", archives: 1, failed_backups: 0, state: "pass" },
    ]);
  });

  it("warns, still answering 200, before a repository is polled", async () => {
    const response = await app.inject({ method: "GET", url: "/api/health" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "warning", counts: { total: 1, warning: 1 }, repositories: [{ id: "orbit", poll: null, level: "warning", reasons: [{ level: "warning", text: "not polled yet" }], last_backup_epoch: null, backup_age: null }] });
  });

  it("gives each repository in the list its level and reasons", async () => {
    await poller.poll("orbit");

    const [orbit] = (await get("/api/repositories")).json();

    expect(orbit).toMatchObject({ level: "critical", reasons: [{ level: "critical" }] });
  });
});

// ── Portal apps ──────────────────────────────────────────────────────────────

describe("portal apps", () => {
  const origin = "https://localhost";

  it("lets the Android app's page ask from its own origin before sending its token", async () => {
    const preflight = await app.inject({
      method: "OPTIONS", url: "/api/config/defaults",
      headers: { origin, "access-control-request-method": "PUT", "access-control-request-headers": "authorization,content-type" },
    });

    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe("*");
    expect(String(preflight.headers["access-control-allow-methods"])).toContain("PUT");
    expect(String(preflight.headers["access-control-allow-headers"])).toContain("authorization");
  });

  it("signs a device in for a token its requests carry in place of a session", async () => {
    const login = await app.inject({ method: "POST", url: "/api/login", headers: { origin }, payload: { password: "correct horse", device: "X-Backups on Android" } });
    const { token } = login.json() as { token: string };

    const answer = await app.inject({ method: "GET", url: "/api/repositories", headers: { origin, authorization: `Bearer ${token}` } });

    expect(login.statusCode).toBe(201);
    expect(answer.statusCode).toBe(200);
    expect(answer.headers["access-control-allow-origin"]).toBe("*");
    expect(answer.headers["access-control-allow-credentials"]).toBeUndefined();
  });
});

// ── Repositories ─────────────────────────────────────────────────────────────

describe("repositories", () => {
  it("needs a login", async () => {
    expect((await app.inject({ method: "GET", url: "/api/repositories" })).statusCode).toBe(401);
  });

  it("lists each repository with its status", async () => {
    await poller.poll("orbit");

    const [orbit] = (await get("/api/repositories")).json();

    expect(orbit).toMatchObject({ id: "orbit", archive_count: 2, running_run: null, target_id: "orbit", host: "local", job: "orbit", repository: "orbit" });
  });

  it("gives each repository's last 30 days, today last", async () => {
    await poller.poll("orbit");

    const calendar = (await get("/api/calendar")).json();

    expect(calendar.calendar_days).toBe(30);
    expect(calendar.repositories.map((repository: { id: string }) => repository.id)).toEqual(["orbit"]);
    expect(calendar.repositories[0].days).toHaveLength(30);
  });

  it("maps a repository without a host onto this server, from its sources", async () => {
    await poller.poll("orbit");

    const map = (await get("/api/map")).json();

    const [server] = map.hosts;
    expect(map.sources).toEqual([{ id: `${server.id}:/etc`, host: server.id, path: "/etc" }]);
    expect(map.repositories).toEqual([{ id: "orbit", stored_on: server.id, path: "/srv/repo" }]);
    expect(map.targets).toMatchObject([{ id: "orbit", job: "orbit", repository: "orbit", sources: [`${server.id}:/etc`], archive_count: 2, level: "critical" }]);
  });

  it("shows one repository with its archives and actions", async () => {
    await poller.poll("orbit");

    const orbit = (await get("/api/repositories/orbit")).json();

    expect(orbit.archives.map((archive: { name: string }) => archive.name)).toEqual(["a1", "a0"]);
    expect(orbit.actions.find((action: { action_id: string }) => action.action_id === "run_backup").state).toBe("normal");
    expect((await get("/api/repositories/tide")).statusCode).toBe(404);
  });

  it("serves the poll history", async () => {
    await poller.poll("orbit");

    const history = (await get("/api/repositories/orbit/history")).json();

    expect(history.polls).toHaveLength(1);
    expect(history.archives).toHaveLength(2);
  });
});

describe("archives, config and search", () => {
  it("diffs an archive once and serves its changes after", async () => {
    await poller.poll("orbit");
    const diffs_before = commands.filter((command) => command.includes(" diff ")).length;

    const first = (await get("/api/repositories/orbit/diff?archive=a1")).json();
    await get("/api/repositories/orbit/diff?archive=a1");

    expect(first.success).toBe(true);
    expect(commands.filter((command) => command.includes(" diff ")).length).toBe(diffs_before + 1);
  });

  it("shows the declared config without its secrets", async () => {
    const config = (await get("/api/repositories/orbit/config")).json();

    expect(config).toMatchObject({ source: "declared", editable: false, fields: { name: "orbit", repo: "/srv/repo", interval: 3600 } });
  });

  it("finds repositories and archives by name", async () => {
    await poller.poll("orbit");

    const found = (await get("/api/search?q=A1")).json();

    expect(found.archives).toEqual([{ target_id: "orbit", name: "a1", epoch: expect.any(Number) }]);
    expect((await get("/api/search?q=orb")).json().repositories).toEqual([{ id: "orbit", name: "orbit" }]);
  });
});

// ── Downloads ────────────────────────────────────────────────────────────────

describe("downloads", () => {
  it("streams a file with its name and type", async () => {
    await poller.poll("orbit");
    stream_answer = { chunks: ["first ", "second"], exit_code: 0, stderr: "" };

    const response = await get("/api/repositories/orbit/download?archive=a1&kind=file&path=etc/r%C3%A9sum%C3%A9.txt");

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("first second");
    expect(response.headers["content-type"]).toBe("application/octet-stream");
    expect(response.headers["content-disposition"]).toBe(`attachment; filename="r_sum_.txt"; filename*=UTF-8''r%C3%A9sum%C3%A9.txt`);
    expect(streamed[0].command).toContain("extract --stdout");
  });

  it("streams folders as one tar and notes who asked", async () => {
    await poller.poll("orbit");
    stream_answer = { chunks: ["tar bytes"], exit_code: 0, stderr: "" };

    const response = await get("/api/repositories/orbit/download?archive=a1&kind=tar&path=etc&path=home");

    expect(response.headers["content-disposition"]).toContain(`filename="a1.tar.gz"`);
    expect(streamed[0].command).toContain("export-tar --tar-filter=gzip");
    expect(streamed[0].command).toContain("::a1 - etc home");
    expect(store.events({ target_id: "orbit" }).some((event) => event.message.includes("downloaded etc, home from a1"))).toBe(true);
  });

  it("lists a running download with who started it, and stops it", async () => {
    await poller.poll("orbit");
    stream_answer = { chunks: ["partial"], exit_code: 0, stderr: "", hold: true };

    const download = app.inject({ method: "GET", url: "/api/repositories/orbit/download?archive=a1&kind=tar&path=etc", headers: { cookie } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const [running] = (await get("/api/repositories/orbit")).json().downloads;
    expect(running).toMatchObject({ who: "the owner", what: "etc from a1" });

    expect((await post(`/api/repositories/orbit/downloads/${running.id}/stop`)).json()).toEqual({ ok: true });
    // A stopped download cuts the connection, so the browser marks it failed rather than complete.
    await expect(download).rejects.toThrow();
    expect((await get("/api/repositories/orbit")).json().downloads).toEqual([]);
    expect((await post(`/api/repositories/orbit/downloads/${running.id}/stop`)).statusCode).toBe(404);
  });

  it("stops a download when its host's backup timer comes due, so that backup does not wait out its lock", async () => {
    await poller.poll("orbit");
    const host = host_name(poller.repositories.get("orbit")!);
    store.replace_timers(host, [{ unit: "borg.timer", service: "borg.service", next_epoch: Date.now() / 1000 - 4, last_epoch: null, result: null, exit_status: null, upcoming: [] }]);
    stream_answer = { chunks: ["partial"], exit_code: 0, stderr: "", hold: true };
    // A timer already past is a stale read and leaves the download alone.
    const first = app.inject({ method: "GET", url: "/api/repositories/orbit/download?archive=a1&kind=tar&path=etc", headers: { cookie } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await get("/api/repositories/orbit")).json().downloads).toHaveLength(1);
    const [running] = (await get("/api/repositories/orbit")).json().downloads;
    await post(`/api/repositories/orbit/downloads/${running.id}/stop`);
    await expect(first).rejects.toThrow();

    store.replace_timers(host, [{ unit: "borg.timer", service: "borg.service", next_epoch: Date.now() / 1000 - 4.9, last_epoch: null, result: null, exit_status: null, upcoming: [Date.now() / 1000 + 0.3] }]);
    const second = app.inject({ method: "GET", url: "/api/repositories/orbit/download?archive=a1&kind=tar&path=etc", headers: { cookie } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await get("/api/repositories/orbit")).json().downloads).toHaveLength(1);
    // The timer comes due and, after its grace, the download is stopped without anyone pressing Stop.
    await expect(second).rejects.toThrow();
    expect((await get("/api/repositories/orbit")).json().downloads).toEqual([]);
  }, 15000);

  it("answers borg's error when it fails before sending anything", async () => {
    await poller.poll("orbit");
    stream_answer = { chunks: [], exit_code: 2, stderr: "Archive a1 does not exist" };

    const response = await get("/api/repositories/orbit/download?archive=a1&kind=file&path=etc/hosts");

    expect(response.statusCode).toBe(502);
    expect(response.json().error).toContain("borg failed (exit 2): Archive a1 does not exist");
  });

  it("refuses an archive it has not listed without running borg", async () => {
    await poller.poll("orbit");

    const response = await get("/api/repositories/orbit/download?archive=nope&kind=tar&path=etc");

    expect(response.statusCode).toBe(400);
    expect(streamed).toEqual([]);
  });
});

// ── Actions and runs ─────────────────────────────────────────────────────────

describe("actions and runs", () => {
  it("starts a backup run, shows it and cancels it", async () => {
    const started = (await post("/api/repositories/orbit/actions/run_backup")).json();
    expect(started.success).toBe(true);

    const [run] = (await get("/api/runs?target=orbit")).json();
    expect(run).toMatchObject({ kind: "backup", state: "running", target_id: "orbit", host: "local", job: "orbit", repository: "orbit", task: null });
    expect(agent.started.map((started) => started.run_id)).toEqual([run.agent_run]);
    expect((await get(`/api/runs/${run.id}`)).json().output).toEqual([]);

    const cancelled = (await post(`/api/runs/${run.id}/cancel`)).json();
    expect(cancelled.success).toBe(true);
    expect((await get(`/api/runs/${run.id}`)).json().state).toBe("cancelled");
    expect(agent.forgotten).toEqual([run.agent_run]);
    expect((await post(`/api/runs/${run.id}/cancel`)).statusCode).toBe(409);
  });

  it("answers a refusal without running anything", async () => {
    const refused = (await post("/api/repositories/orbit/actions/delete_archive", { archive: "a1" })).json();

    expect(refused.success).toBe(false);
    expect(commands).toEqual([]);
  });

  it("rejects an unknown action", async () => {
    expect((await post("/api/repositories/orbit/actions/format_disk")).statusCode).toBe(404);
  });

  it("runs a finished run's action again", async () => {
    await post("/api/repositories/orbit/actions/run_backup");
    const [run] = (await get("/api/runs")).json();
    expect(run.retry).toBe(false);
    expect((await post(`/api/runs/${run.id}/retry`)).statusCode).toBe(409);
    await post(`/api/runs/${run.id}/cancel`);
    expect((await get(`/api/runs/${run.id}`)).json().retry).toBe(true);

    const retried = (await post(`/api/runs/${run.id}/retry`)).json();

    expect(retried.success).toBe(true);
    expect((await get("/api/runs?kind=backup")).json()).toHaveLength(2);
  });

  it("filters runs by task and marks one waiting for its agent and one lost", async () => {
    const runs = store.runs_for({ target_id: "orbit", host: "local", job: "orbit", repository: "orbit" });
    const waiting = runs.create("backup", "borg create", "job:orbit:backup");
    runs.set_progress(waiting, WAITING_FOR_AGENT);
    const lost = runs.create("check-archives", "borg check");
    runs.finish(lost, "failed", { exit_code: -1, error: "Lost: the agent on local no longer knows this run, so its outcome is unknown." });

    expect((await get("/api/runs?task=job:orbit:backup")).json().map((run: { id: number }) => run.id)).toEqual([waiting]);
    expect((await get(`/api/runs/${waiting}`)).json().condition).toBe("waiting_for_agent");
    expect((await get(`/api/runs/${lost}`)).json().condition).toBe("lost");
  });

  it("logs events", async () => {
    await post("/api/repositories/orbit/actions/run_backup");

    const events = (await get("/api/events/history?repository=orbit")).json();

    expect(events.some((event: { message: string }) => event.message.startsWith("Backup started"))).toBe(true);
  });
});

// ── Jobs, sources and schedules ──────────────────────────────────────────────

describe("jobs, sources and schedules", () => {
  it("lists a flat entry's job with its target and status", async () => {
    await poller.poll("orbit");

    const [job] = (await get("/api/jobs")).json();

    expect(job).toMatchObject({ name: "orbit", repositories: ["orbit"], level: "critical", targets: [{ id: "orbit", job: "orbit" }], tasks: [] });
    expect((await get("/api/jobs/orbit")).json().name).toBe("orbit");
    expect((await get("/api/jobs/nowhere")).statusCode).toBe(404);
    expect((await get("/api/sources")).json()).toEqual([]);
  });

  it("lists sources with the jobs using them, and a repository's writers", async () => {
    poller.apply_config(parse_config(JSON.stringify({
      hosts: [{ name: "server" }],
      repositories: [{ name: "disk", host: "server", repo: "/srv/borg" }],
      sources: [{ name: "etc", host: "server", source_paths: ["/etc"], exclude: ["*.tmp"] }],
      jobs: [{ name: "nightly", sources: ["etc"], repositories: ["disk"], keep_daily: 7 }],
    }), "test.json"));

    expect((await get("/api/sources/etc")).json()).toMatchObject({ host: "server", paths: ["/etc"], exclude: ["*.tmp"], jobs: ["nightly"] });
    expect((await get("/api/jobs/nightly")).json()).toMatchObject({ sources: ["etc"], repositories: ["disk"], settings: { keep_daily: 7 }, targets: [{ id: "nightly:server:disk" }] });
    expect((await get("/api/repositories/nightly:server:disk")).json()).toMatchObject({ writers: ["nightly"], repository_targets: [] });
    expect((await get("/api/hosts")).json()[0]).toMatchObject({ name: "server", sources: ["etc"], repositories: ["disk"] });
  });

  it("describes a schedule with its next times, and refuses one it cannot read", async () => {
    const preview = (await get("/api/schedule?text=daily%2002:00")).json();
    expect(preview.description).toMatch(/02:00/);
    expect(preview.next).toHaveLength(3);
    expect(preview.next[1] - preview.next[0]).toBe(86400);

    expect((await get("/api/schedule?text=6h")).json().next).toHaveLength(3);
    const refused = await get("/api/schedule?text=whenever");
    expect(refused.statusCode).toBe(400);
    expect(refused.json().field).toBe("schedule");
  });
});

// ── Hosts ────────────────────────────────────────────────────────────────────

describe("hosts", () => {
  it("lists each host with its agent's connection and newest health reading", async () => {
    await post("/api/repositories/orbit/poll");

    const hosts = (await get("/api/hosts")).json();

    expect(hosts).toEqual([{
      name: "local", kind: "managed", address: null, own: true, sources: [], repositories: [], connected: true, built_in: true,
      agent_version: "built in", reported_host: "local", connected_epoch: null, enrolled: false, agent_key: null, login: null,
      last_seen_epoch: null, health: { epoch: expect.any(Number), ...SAMPLE },
    }]);
  });

  it("labels metrics with the host's name", async () => {
    await post("/api/repositories/orbit/poll");
    expect((await get("/metrics")).body).toContain('x_backups_archives{repository="orbit",host="local"}');
  });

  it("issues an agent token once and revokes it, but never for this server's own host", async () => {
    const config = parse_config(JSON.stringify({
      hosts: [{ name: "server" }, { name: "tide", address: "tide.lan" }, { name: "vault", kind: "storage-only", address: "vault.lan" }],
      repositories: [{ name: "disk", host: "server", repo: "/srv/borg" }],
    }), "test.json");
    poller.apply_config(config);

    const issued = await post("/api/hosts/tide/token");
    expect(issued.statusCode).toBe(201);
    expect(issued.json().token).toMatch(/^xba_/);
    expect(hub.authenticate(`Bearer ${issued.json().token}`)).toBe("tide");
    expect((await get("/api/hosts")).json().find((host: { name: string }) => host.name === "tide")).toMatchObject({ connected: false, enrolled: true });

    expect((await post("/api/hosts/server/token")).statusCode).toBe(409);
    expect((await post("/api/hosts/vault/token")).statusCode).toBe(409);
    expect((await post("/api/hosts/nowhere/token")).statusCode).toBe(404);

    const revoked = await app.inject({ method: "DELETE", url: "/api/hosts/tide/token", headers: { cookie } });
    expect(revoked.statusCode).toBe(204);
    expect(hub.authenticate(`Bearer ${issued.json().token}`)).toBeNull();
    expect((await app.inject({ method: "DELETE", url: "/api/hosts/tide/token", headers: { cookie } })).statusCode).toBe(404);
  });

  it("issues no token to a host with a declared agent key, and shows the key's fingerprint", async () => {
    const line = make_key(mkdtempSync(join(tmpdir(), "x-backups-app-keys-")), "tide").public_line;
    poller.apply_config(parse_config(JSON.stringify({
      hosts: [{ name: "server" }, { name: "tide", address: "tide.lan", agent_public_key: line }],
      repositories: [{ name: "disk", host: "server", repo: "/srv/borg" }],
    }), "test.json"));

    const refused = await post(["/api/hosts", "tide", "token"].join("/"));

    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toContain("declared agent key");
    expect(hub.has_agent_key("tide")).toBe(true);
    expect((await get("/api/hosts")).json().find((host: { name: string }) => host.name === "tide")).toMatchObject({
      enrolled: false, agent_key: key_fingerprint(line), login: null,
    });
  });
});

// ── Config from the page ─────────────────────────────────────────────────────

describe("config from the page", () => {
  let editable_app: FastifyInstance;
  let editable_poller: Poller;
  let editable_store: Store;
  let session: string;

  beforeEach(async () => {
    const directory = mkdtempSync(join(tmpdir(), "x-backups-app-"));
    const declared = join(directory, "declared.json");
    writeFileSync(declared, JSON.stringify({ repositories: [{ name: "orbit", repo: "/srv/repo", collect_stats: false }] }));
    const sources = new ConfigSources({ mode: "mixed", declared_path: declared, state_dir: directory });
    editable_store = new Store(":memory:");
    const editable_hub = new AgentHub(new AgentTokens(editable_store), { local: { host: "local", agent: new FakeAgent() } });
    editable_poller = new Poller(sources.config(), editable_store, editable_hub, async () => cmd_result(0, LIST, ""));
    editable_app = await build_app({ password_hash, poller: editable_poller, store: editable_store, sources });
    const login = await editable_app.inject({ method: "POST", url: "/api/login", payload: { password: "correct horse" } });
    session = String(login.headers["set-cookie"]).split(";")[0];
  });

  afterEach(async () => {
    editable_poller.stop();
    await editable_app.close();
    editable_store.close();
  });

  const send = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
    editable_app.inject({ method, url, payload, headers: { cookie: session } });

  it("says how the config is kept", async () => {
    const config = (await send("GET", "/api/config")).json();

    expect(config).toMatchObject({ mode: "mixed", editable: true, shadowed: [] });
    expect(config.fields.find((field: { name: string }) => field.name === "repo")).toEqual({ name: "repo", kind: "string" });
  });

  it("adds, edits and removes a page repository, and leaves a declared one alone", async () => {
    const created = await send("POST", "/api/repositories", { name: "tide", repo: "/srv/tide", collect_stats: false });
    expect(created.statusCode).toBe(201);
    expect(editable_poller.repositories.has("tide")).toBe(true);
    expect((await send("GET", "/api/repositories/tide/config")).json()).toMatchObject({ source: "page", editable: true });
    expect((await send("GET", "/api/repositories/orbit/config")).json()).toMatchObject({ source: "declared", editable: false });

    const edited = await send("PUT", "/api/repositories/tide/config", { name: "tide", repo: "/srv/tide", collect_stats: false, max_age: "3d" });
    expect(edited.statusCode).toBe(200);
    expect(editable_poller.repositories.get("tide")!.repository.max_age).toBe(3 * 86400);

    expect((await send("PUT", "/api/repositories/orbit/config", { name: "orbit", repo: "/x" })).statusCode).toBe(400);
    expect((await send("DELETE", "/api/repositories/tide")).statusCode).toBe(204);
    expect(editable_poller.repositories.has("tide")).toBe(false);
  });

  it("answers a bad entry with its message and field", async () => {
    const refused = await send("POST", "/api/repositories", { name: "tide", repo: "/srv/tide", max_age: "soon" });

    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ field: "max_age" });
  });

  it("saves a default the declared file leaves open", async () => {
    const saved = (await send("PUT", "/api/config/defaults", { browse_limit: 50 })).json();

    expect(saved.settings.find((setting: { name: string }) => setting.name === "browse_limit")).toEqual({ name: "browse_limit", value: 50, source: "saved" });
    expect(editable_poller.repositories.get("orbit")!.repository.browse_limit).toBe(50);
  });

  it("adds, edits and removes hosts, sources, repositories and jobs, refusing to remove one still used", async () => {
    expect((await send("POST", "/api/config/hosts", { name: "tide", address: "tide.lan" })).statusCode).toBe(201);
    expect((await send("POST", "/api/config/sources", { name: "home", host: "tide", source_paths: ["/home"] })).statusCode).toBe(201);
    expect((await send("POST", "/api/config/repositories", { name: "vault", host: "tide", repo: "/srv/vault" })).statusCode).toBe(201);
    const job = { name: "nightly", sources: ["home"], repositories: ["vault"], tasks: { backup: { schedule: "daily 02:00" } } };
    expect((await send("POST", "/api/config/jobs", job)).statusCode).toBe(201);
    expect(editable_poller.repositories.has("nightly:tide:vault")).toBe(true);

    const listed = (await send("GET", "/api/config/jobs")).json();
    expect(listed).toMatchObject({ kind: "jobs", editable: true, tasks: { kinds: ["backup", "prune", "check", "canary"], check_kinds: ["archives", "extract"] } });
    expect(listed.entries).toEqual([{ name: "nightly", source: "page", shadowed: false, flat: false, fields: job }]);
    expect(listed.fields.map((field: { name: string }) => field.name)).toContain("sources");
    expect((await send("GET", "/api/config/repositories")).json().entries.map((entry: { name: string; flat: boolean }) => [entry.name, entry.flat]))
      .toEqual([["orbit", true], ["vault", false]]);

    expect((await send("PUT", "/api/config/jobs/nightly", { ...job, keep_daily: 7 })).statusCode).toBe(200);
    expect(editable_poller.entities!.jobs.find((item) => item.name === "nightly")!.borg.keep_daily).toBe(7);
    const declared = await send("PUT", "/api/config/repositories/orbit", { name: "orbit", host: "tide", repo: "/x" });
    expect(declared.statusCode).toBe(400);
    expect(declared.json().error).toContain("declared in the Nix configuration");

    const used = await send("DELETE", "/api/config/sources/home");
    expect(used.statusCode).toBe(400);
    expect(used.json().error).toContain("job 'nightly'");
    expect((await send("DELETE", "/api/config/jobs/nightly")).statusCode).toBe(204);
    expect((await send("DELETE", "/api/config/sources/home")).statusCode).toBe(204);
    expect((await send("GET", "/api/config/places")).statusCode).toBe(404);
  });

  it("refuses edits when the app has no editable sources", async () => {
    expect((await post("/api/repositories", { name: "tide", repo: "/srv/tide" })).statusCode).toBe(403);
    expect((await post("/api/config/hosts", { name: "tide" })).statusCode).toBe(403);
    expect((await get("/api/config/hosts")).json()).toMatchObject({ editable: false, entries: [] });
  });
});
