// Where the page's requests go, through X-App's base page: in a browser the server that served it, and in the desktop
// and Android apps, which are portals, the server chosen under Settings → Connections with this device's token.

import { page } from "@x-tech-laboratories/x-app/app/web/page";

// Whether the page runs in a portal app rather than a browser.
export function is_portal(): boolean {
  return page().host !== "web";
}

export function host(): "web" | "desktop" | "android" {
  return page().host;
}

// A fetch for the server's routes, such as "/api/runs", wherever the page runs.
export const daemon_fetch: typeof fetch = (input, init) => page().fetch!(input, init);

// Saves a file the server sends, such as an archive download, which a portal cannot reach by a plain link.
export async function save_from_daemon(path: string): Promise<void> {
  const response = await daemon_fetch(path);
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? `The server answered ${response.status}.`);
  const name = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name ? decodeURIComponent(name) : "download";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
