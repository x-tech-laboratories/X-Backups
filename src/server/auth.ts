// Who is asking and what they may do, on the X-Libs accounts: the role each route needs, the jobs each user is
// granted, and the users and tokens kept from before the accounts moved there.
//
// viewer sees the jobs it is granted, as access.ts reads them; operator also runs actions and reads archive contents;
// admin also changes the config, users and tokens. A read-only token can only make GET requests.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { Need } from "@x-tech-laboratories/x-app/server/account_sign_in";
import type { FastifyRequest } from "fastify";


import type { Grant } from "./access.ts";

export { hash_password, load_password_hash, verify_password } from "./passwords.ts";

// ── Shapes ───────────────────────────────────────────────────────────────────

// Each role can do what the ones before it can.
export const roles = ["viewer", "operator", "admin"] as const;
export type Role = (typeof roles)[number];


// ── Route access ─────────────────────────────────────────────────────────────

// Reached without signing in; an agent proves itself with its own token instead.
export const open_routes = ["/api/health", "/api/agent"];

// Reading what is inside an archive shows backed-up data, so it needs an operator like restoring does.
const archive_contents = /^\/api\/repositories\/[^/]+\/(browse|diff|download)$/;

// Issuing or revoking a host's agent token decides which machine may run commands, so it needs an admin.
const agent_token_route = /^\/api\/hosts\/[^/]+\/token$/;

// The base's own paths, whose calls, change feed and MCP the base decides; MCP's tools each run their route, which this
// rule checks again.
const base_paths = ["/api/call/", "/api/host/", "/api/mcp", "/api/theme", "/api/openapi.json"];

// What one of X-Backups' own routes needs, or null for one of the base's, which decides its own.
export function needed(method: string, path: string): Need | null {
  if (base_paths.some((base_path) => path === base_path || path.startsWith(base_path))) return null;
  if (path === "/api/events") return null;
  if (open_routes.includes(path)) return "open";
  if (path === "/metrics") return { role: "viewer" };
  if (method === "POST" && (path === "/api/repositories" || path.startsWith("/api/config/"))) return { role: "admin" };
  if (agent_token_route.test(path)) return { role: "admin" };
  if (method === "PUT" || method === "DELETE") return { role: "admin" };
  if (method === "POST") return { role: "operator" };
  if (archive_contents.test(path)) return { role: "operator" };
  return { role: "viewer" };
}

// Whether the role is at least the one needed.
export function has_role(role: string, needed_role: Role): boolean {
  return roles.indexOf(role as Role) >= roles.indexOf(needed_role);
}

// The jobs the request's viewer is granted, or null for everything.
export function grants_of(request: FastifyRequest): Grant[] | null {
  return (request.viewer?.access ?? null) as Grant[] | null;
}

export { check_grants } from "../shared/grants.ts";

