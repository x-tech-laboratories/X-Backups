// The desktop app's window, preload and page, from X-App's preset; a portal onto a server, so it has no daemon.

import { defineConfig } from "electron-vite";
import { desktop_vite_config } from "@x-tech-laboratories/x-app/config/electron_vite";

export default defineConfig(desktop_vite_config({ daemon: null }));
