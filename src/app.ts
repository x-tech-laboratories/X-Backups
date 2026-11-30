// X-Backups as the base app runs it: its name, port and files, its roles and the grants each user holds, and its REST
// routes as one route table, which MCP and OpenAPI reach as calls. Its server is the only copy of its data, so nothing
// syncs, and the desktop and phone apps are portals onto it.

// ── Imports ──────────────────────────────────────────────────────────────────

import { define_app } from "@x-tech-laboratories/x-app/app/define";

import package_json from "../package.json" with { type: "json" };
import { backups_api, instructions } from "./shared/backups_api.ts";
import { check_grants } from "./shared/grants.ts";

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
  ports: { server: 7710, peer: 7711 },
  server_example: "https://backups.example.org",
  features: [],
  // A viewer sees the jobs it is granted, an operator also runs actions and reads archives, an admin changes the config.
  roles: ["viewer", "operator", "admin"],
  check_access: check_grants,
  sync: false,
  desktop: "portal",
  phone: "portal",
  // The token start X-Backups gave before it ran on the base app, so its tokens keep working.
  token_prefix: "xb",
  history_days: 0,
  // Named borg, since the base app serves its own backups under /api/backups/.
  host_tables: { borg: { hosts: ["server"], network: "any", routes: true, api: backups_api } },
});
