// Who may reach X-Backups' own routes, on X-App's accounts: an install has one owner, who may do everything once signed
// in, and tokens for devices, agents and MCP; a read-only token can only make GET requests, as X-App checks it.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { Need } from "@x-tech-laboratories/x-app/server/account_sign_in";
import type { FastifyRequest } from "fastify";

export { hash_password, verify_password } from "./passwords.ts";

// ── Route access ─────────────────────────────────────────────────────────────

// Reached without signing in; an agent proves itself with its own token instead.
export const open_routes = ["/api/health", "/api/agent"];

// The base's own paths, whose calls, change feed and MCP the base decides; MCP's tools each run their route, which this
// rule checks again.
const base_paths = ["/api/call/", "/api/host/", "/api/mcp", "/api/theme", "/api/openapi.json"];

// What one of X-Backups' own routes needs, or null for one of the base's, which decides its own.
export function needed(_method: string, path: string): Need | null {
  if (base_paths.some((base_path) => path === base_path || path.startsWith(base_path))) return null;
  if (path === "/api/events") return null;
  if (open_routes.includes(path)) return "open";
  return "any";
}

// ── Who acted ────────────────────────────────────────────────────────────────

// Who made a request, as the events and running downloads name them: the owner, or the token it came with.
export function actor(request: FastifyRequest): string {
  const viewer = request.viewer;
  if (viewer === null || viewer === undefined) return "someone";
  if (viewer.via !== "token") return "the owner";
  if (viewer.declared !== undefined) return `the token ${viewer.declared.name}`;
  return viewer.token_kind === "device" ? "a device" : "a program";
}
