// X-Backups as the base app runs it: its name, ports and files, and its REST routes as one route table, which MCP and
// OpenAPI reach as calls. Its server is the only copy of its data, so nothing syncs, and the desktop and phone apps are
// portals onto it. An install has one owner, who may do everything; tokens for devices, agents and MCP stay.

// ── Imports ──────────────────────────────────────────────────────────────────

import { define_app } from "@x-tech-laboratories/x-app/app/define";

import package_json from "../package.json" with { type: "json" };
import { backups_api, instructions } from "./shared/backups_api.ts";

// ── App ──────────────────────────────────────────────────────────────────────

export const app = define_app({
  id: "x-backups",
  name: "X-Backups",
  env_prefix: "X_BACKUPS",
  version: package_json.version,
  summary: "Serves X-Backups as a web app.",
  instructions,
  data_name: "backups",
  database_file: "x-backups.sqlite",
  backup_prefix: "x-backups",
  // Its older backups were named so.
  backup_suffix: ".sqlite",
  // X-App's sync ports run from 10000 to 32767, so the peer port moved from 7711 to 27711.
  ports: { server: 7710, peer: 27711 },
  server_example: "https://backups.example.org",
  features: [],
  sync: false,
  desktop: "portal",
  phone: "portal",
  // The token start X-Backups gave before it ran on the base app, so its tokens keep working.
  token_prefix: "xb",
  history_days: 0,
  // Named borg, since the base app serves its own backups under /api/backups/.
  host_tables: { borg: { hosts: ["server"], network: "any", routes: true, api: backups_api } },
});
