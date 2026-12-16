import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentHub } from "../src/server/agents/hub.ts";
import { AgentTokens } from "../src/server/agents/tokens.ts";
import { build_app } from "./helpers/backups_app.ts";
import { hash_password } from "../src/server/auth.ts";
import { cmd_result } from "../src/server/borg/types.ts";
import type { Config } from "../src/server/config.ts";
import { Poller } from "../src/server/poller.ts";
import { Store } from "../src/server/store.ts";
import { FakeAgent } from "./agents/fake_agent.ts";

const CONFIG: Config = {
  repositories: [{
    name: "orbit", host: null, interval_in_seconds: 3600,
    borg: { repo: "/srv/repo", collect_stats: false, source_paths: ["/etc"] }, source: "declared",
  }],
};

const protocol_version = "2025-06-18";

let app: FastifyInstance;
let store: Store;
let poller: Poller;
let owner: string;

async function sign_in(password: string): Promise<string> {
  const login = await app.inject({ method: "POST", url: "/api/login", payload: { password } });
  return String(login.headers["set-cookie"]).split(";")[0]!;
}

// Calls one tool with the cookie, or a token as "Bearer …", and gives its result.
async function call(credential: string, name: string, args: Record<string, unknown> = {}): Promise<{ isError?: boolean; content: { text: string }[] }> {
  const reply = await app.inject({
    method: "POST",
    url: "/api/mcp",
    headers: { ...(credential.startsWith("Bearer ") ? { authorization: credential } : { cookie: credential }), "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": protocol_version },
    // X-App lists three tools and runs each call through run_tool.
    payload: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_tool", arguments: { name, arguments: args } } }),
  });
  expect(reply.statusCode).toBe(200);
  const data = reply.headers["content-type"]?.includes("text/event-stream") ? /^data: (.+)$/m.exec(reply.body)![1]! : reply.body;
  return (JSON.parse(data) as { result: { isError?: boolean; content: { text: string }[] } }).result;
}

beforeEach(async () => {
  store = new Store(":memory:");
  const hub = new AgentHub(new AgentTokens(store), { local: { host: "local", agent: new FakeAgent() } });
  poller = new Poller(CONFIG, store, hub, async () => cmd_result(0, "", ""));
  app = await build_app({ password_hash: hash_password("correct horse"), poller, store });
  owner = await sign_in("correct horse");
});

afterEach(async () => {
  poller.stop();
  await app.close();
  store.close();
});

describe("/api/mcp", () => {
  it("lets the owner read and act through each tool's route", async () => {
    expect(JSON.parse((await call(owner, "list_repositories")).content[0]!.text)).toMatchObject([{ id: "orbit" }]);
    expect((await call(owner, "get_repository", { id: "orbit" })).isError).toBeUndefined();
    expect((await call(owner, "run_repository_action", { id: "orbit", action: "run_backup" })).isError).toBeUndefined();
    expect(await call(owner, "run_repository_action", { id: "nowhere", action: "run_backup" })).toEqual({ isError: true, content: [{ type: "text", text: "No repository 'nowhere'." }] });
  });

  it("lets a read-only token read but not act", async () => {
    const made = await app.inject({ method: "POST", url: "/api/account/tokens", headers: { cookie: owner }, payload: { name: "reader", read_only: true } });
    const bearer = `Bearer ${(made.json() as { token: string }).token}`;

    expect((await call(bearer, "get_repository", { id: "orbit" })).isError).toBeUndefined();
    expect((await call(bearer, "run_repository_action", { id: "orbit", action: "run_backup" })).isError).toBe(true);
  });
});
