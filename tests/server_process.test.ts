// The x-backups server as its command starts it: X-App's run_server with X-Backups' services and routes, on a config
// the base reads its own keys from beside X-Backups' repositories.

import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { run_server, type RunningServer } from "@x-tech-laboratories/x-app/app/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { app } from "../src/app.ts";
import { backups_routes } from "../src/server/routes.ts";
import { backups_services } from "../src/server/services.ts";
import { hash_password } from "../src/server/passwords.ts";

let running: RunningServer | null = null;

afterEach(async () => {
  await running?.stop();
  running = null;
});

async function free_port(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as { port: number };
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

// The server on a throwaway folder with one repository, its poller and scheduler left still.
// The hash file holds the bare hash unless given another line, such as an older version's `name:hash`.
async function start(hash_line = (hash: string) => hash): Promise<RunningServer> {
  const folder = mkdtempSync(join(tmpdir(), "x-backups-server-"));
  const config = join(folder, "config.json");
  writeFileSync(config, JSON.stringify({
    database: join(folder, "state", "x-backups.sqlite"),
    backups_folder: join(folder, "state", "backups"),
    admin_name: "root",
    repositories: [{ name: "vault", repo: "/srv/borg/vault" }],
  }));
  const hash_file = join(folder, "password-hash");
  writeFileSync(hash_file, `${hash_line(hash_password("a long enough password"))}\n`);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  running = await run_server(app, {
    web_folder: pathToFileURL(join(folder, "web")),
    argv: ["--port", String(await free_port()), "--host", "127.0.0.1"],
    env: { X_BACKUPS_CONFIG: config, X_BACKUPS_PASSWORD_HASH_FILE: hash_file, X_BACKUPS_DECLARED_FILE: "" },
    services: backups_services({ start: false }),
    routes: backups_routes,
  });
  return running;
}

describe("the x-backups server", { timeout: 30_000 }, () => {
  it("watches the config's repositories, answers its health openly and its routes to the owner", async () => {
    const { server } = await start();
    const login = await server.inject({ method: "POST", url: "/api/login", payload: { password: "a long enough password" } });
    const cookie = login.cookies.map((each) => `${each.name}=${each.value}`).join("; ");

    const health = await server.inject({ method: "GET", url: "/api/health" });
    const signed_out = await server.inject({ method: "GET", url: "/api/repositories" });
    const repositories = await server.inject({ method: "GET", url: "/api/repositories", headers: { cookie } });
    const history = await server.inject({ method: "GET", url: "/api/events/history", headers: { cookie } });
    const settings = await server.inject({ method: "POST", url: "/api/call/get_settings", headers: { cookie }, payload: [] });

    expect(login.statusCode).toBe(204);
    expect([200, 503]).toContain(health.statusCode);
    expect(signed_out.statusCode).toBe(401);
    expect(repositories.json()).toEqual([expect.objectContaining({ name: "vault" })]);
    expect(history.statusCode).toBe(200);
    expect(settings.statusCode).toBe(200);
  });

  it("signs the owner in from an older hash file naming the admin", async () => {
    const { server } = await start((hash) => `root:${hash}`);
    const login = await server.inject({ method: "POST", url: "/api/login", payload: { password: "a long enough password" } });

    expect(login.statusCode).toBe(204);
  });

  it("offers its routes through MCP's search tools and documents them as routes", async () => {
    const { server } = await start();
    const login = await server.inject({ method: "POST", url: "/api/login", payload: { password: "a long enough password", device: "tests" } });
    const token = (login.json() as { token: string }).token;

    const reply = await server.inject({
      method: "POST", url: "/api/mcp",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
      payload: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_tools", arguments: {} } }),
    });
    const data = /^data: (.+)$/m.exec(reply.body)?.[1] ?? reply.body;
    const found = (JSON.parse(data) as { result: { content: { text: string }[] } }).result.content[0]!.text;
    const tools = (JSON.parse(found) as { tools: { name: string }[] }).tools.map((tool) => tool.name);
    const openapi = (await server.inject({ method: "GET", url: "/api/openapi.json", headers: { authorization: `Bearer ${token}` } })).json() as { paths: Record<string, unknown> };

    expect(token).toMatch(/^xb_/);
    expect(tools).toEqual(expect.arrayContaining(["list_repositories", "run_repository_action", "list_events", "list_backups"]));
    expect(Object.keys(openapi.paths)).toContain("/api/repositories/{id}");
  });
});
