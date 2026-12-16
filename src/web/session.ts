// The install's one owner, read once signed in, so the page draws only after the server knows who is asking; the owner
// may do everything, and the server checks every request again regardless.

import { create_accounts_client, type Me } from "@x-tech-laboratories/x-app/web/accounts";
import { daemon_fetch } from "./daemon.ts";

export type { Me };

const accounts = create_accounts_client({ fetch: daemon_fetch });

let current: Me | null = null;

export async function load_me(): Promise<Me> {
  current = await accounts.me();
  return current;
}

export function me(): Me | null {
  return current;
}
