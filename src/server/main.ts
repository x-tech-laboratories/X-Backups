// The x-backups command: X-Backups' server on the base app, its store, agents, poller and scheduler started by the
// services on the config the base reads, with its own REST routes beside the base's.

import { run_server } from "@x-tech-laboratories/x-app/app/server";

import { app } from "../app.ts";
import { backups_routes } from "./routes.ts";
import { backups_services } from "./services.ts";

await run_server(app, { web_folder: new URL("../../out/web", import.meta.url), services: backups_services(), routes: backups_routes, env: { X_BACKUPS_DECLARED_FILE: "", ...process.env } });
