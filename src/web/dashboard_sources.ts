// The data sets of `dashboard_data` with how each is loaded from the server, for the Overview's dashboards.

import type { DataSource } from "@x-tech-laboratories/x-app/web/react/dashboard";
import { api, query, repository_path, type History, type HostRow, type HostSample, type RepositorySummary, type Run } from "./api.ts";
import {
  host_history_set, host_row, host_sample_row, hosts_set, poll_rows, repositories_set, repository_row, run_row, runs_set, stored_history_set,
} from "./dashboard_data.ts";

// The earliest moment to ask the server for, in its seconds; everything it keeps when a card sets no period.
function since_in_seconds(since: number | null): number {
  return since === null ? 1 : Math.max(1, Math.floor(since / 1000));
}

async function load_polls(since: number | null) {
  const repositories = await api<RepositorySummary[]>("/api/repositories");
  const histories = await Promise.all(repositories.map((repository) =>
    api<History>(`${repository_path(repository.id)}/history${query({ since: since_in_seconds(since) })}`).catch((): History => ({ polls: [], archives: [] }))));
  return poll_rows(repositories, new Map(repositories.map((repository, index) => [repository.id, histories[index]!])));
}

export const data_sources: DataSource[] = [
  { ...repositories_set, load: async () => (await api<RepositorySummary[]>("/api/repositories")).map((repository) => repository_row(repository, Date.now() / 1000)) },
  { ...runs_set, load: async ({ since }) => (await api<Run[]>(`/api/runs${query({ since: since_in_seconds(since), limit: 5000 })}`)).map(run_row) },
  { ...hosts_set, load: async () => (await api<HostRow[]>("/api/hosts")).map(host_row) },
  { ...host_history_set, load: async ({ since }) => (await api<HostSample[]>(`/api/hosts/samples${query({ since: since_in_seconds(since) })}`)).map(host_sample_row) },
  { ...stored_history_set, load: async ({ since }) => load_polls(since) },
];
