// X-Backups' own routes on the base app's server: its REST routes, which its page, its MCP tools and its route table
// run, the agents' socket, the health check and the metrics.

import type { AppRoutes } from "@x-tech-laboratories/x-app/app/services";

import { register_backups_routes, type BackupsWorld } from "./app.ts";
import { needed, open_routes } from "./auth.ts";

export const backups_routes: AppRoutes = {
  // An agent proves itself with its own token, and a plain HTTP check reads the health without signing in.
  open_paths: open_routes,
  // The metrics sit outside /api, behind a sign-in as Prometheus' token gives one.
  guarded_paths: ["/metrics"],
  needed,
  register: (server, services) =>
    register_backups_routes(server, () => {
      const world = services().own as BackupsWorld | undefined;
      if (world === undefined) throw Object.assign(new Error("X-Backups is still starting; try again in a moment."), { statusCode: 503 });
      return world;
    }),
};
