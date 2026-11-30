// Starts the page through X-App's base page, which signs in or picks a server, follows the change feed and draws the
// shell around X-Backups' views, in a browser and in the desktop and Android portals alike.

import "./app.css";
import { render_app } from "@x-tech-laboratories/x-app/app/web/app_page";

import { backups_pages } from "./pages.tsx";

void render_app(backups_pages);
