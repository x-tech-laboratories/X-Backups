// The desktop app: a window onto an X-Backups server chosen under Settings → Connections. It is a portal and runs no
// server of its own; X-App keeps the servers added, each with this device's token, and sends the page's requests there.

import * as electron from "electron";
import { run_desktop } from "@x-tech-laboratories/x-app/app/desktop";

import { app } from "../app.ts";

run_desktop(app, electron, { main_dir: import.meta.dirname, default_size: { width: 1200, height: 800 }, min_size: { width: 400, height: 500 } });
