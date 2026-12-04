// @vitest-environment jsdom
import { card_problem, clean_dashboards, run_card, type ChartCard } from "@x-tech-laboratories/x-app/dashboard";
import { expect, test } from "vitest";

import type { HostRow, RepositorySummary, Run } from "../../src/web/api.ts";
import {
  host_history_set, host_row, host_sample_row, hosts_set, poll_rows, repositories_set, repository_row, run_row, runs_set, stored_history_set,
} from "../../src/web/dashboard_data.ts";
import { default_dashboard } from "../../src/web/default_dashboard.ts";
import { ready_cards } from "../../src/web/views/overview.tsx";

const now = 2_000_000_000;
const day = 86400;

const repository = (changes: object = {}) => ({
  id: "vault", name: "vault", host: "orbit", job: "nightly", level: "ok", max_age: 2 * day, warn_age: 0, quota: 0, storage: null,
  last_backup_epoch: now - day, archive_count: 12, stats: { original_size: 400, deduplicated_size: 100 }, canary: { ok: true }, checks_passed: null, ...changes,
}) as unknown as RepositorySummary;

test("a repository's row carries its health, how its backups stand and what it stores", () => {
  expect(repository_row(repository(), now)).toEqual({
    name: "vault", host: "orbit", job: "nightly", health: "OK", backup: "Up to date", checks: "Not checked", canary: "Passed",
    since_backup: day, max_age: 2 * day, archives: 12, stored: 100, original: 400, quota_used: null, disk_used: null,
  });
  expect(repository_row(repository({ level: "critical", last_backup_epoch: null, canary: { ok: false }, checks_passed: true }), now)).toMatchObject({
    health: "Critical", backup: "No archive yet", checks: "Passed", canary: "Failed", since_backup: null,
  });
  expect(repository_row(repository({ quota: 400, storage: { size: 1000, available: 250, read_epoch: now } }), now)).toMatchObject({ quota_used: 25, disk_used: 75 });
});

test("a repository whose newest archive is older than its max age is overdue", () => {
  expect(repository_row(repository({ last_backup_epoch: 1 }), Date.now() / 1000).backup).toBe("Overdue");
});

test("a run carries its outcome and how long it took, a run started by hand named so", () => {
  const run = { target_id: "vault", host: "orbit", job: "nightly", repository: "vault", kind: "create", task: null, state: "warning", started_epoch: 100, ended_epoch: 160 } as unknown as Run;
  expect(run_row(run)).toEqual({ target: "vault", host: "orbit", job: "nightly", repository: "vault", kind: "create", task: "By hand", state: "warning", started: 100, seconds: 60 });
  expect(run_row({ ...run, task: "prune", ended_epoch: null }).seconds).toBeNull();
});

test("a host carries its agent and its latest reading as shares", () => {
  const host = {
    name: "orbit", kind: "managed", built_in: false, connected: true, enrolled: true, agent_key: null, sources: ["home"], repositories: ["vault", "cloud"],
    health: { epoch: 1, load1: 2, cpus: 4, memory_total: 100, memory_available: 25, disk_size: 200, disk_available: 50 },
  } as unknown as HostRow;
  expect(host_row(host)).toEqual({ name: "orbit", kind: "Managed", agent: "Connected", sources: 1, repositories: 2, load: 50, memory_used: 75, disk_used: 75 });
  expect(host_row({ ...host, connected: false, health: null })).toMatchObject({ agent: "Offline", load: null });
  expect(host_row({ ...host, kind: "storage-only" }).agent).toBe("No agent");
  expect(host_sample_row({ host: "orbit", epoch: 7, load1: 1, cpus: 1, memory_total: 0, memory_available: 0, disk_size: 10, disk_available: 10 })).toEqual({
    host: "orbit", time: 7, load: 100, memory_used: null, disk_used: 0,
  });
});

test("each poll of each repository becomes a row under the repository's name", () => {
  const poll = { epoch: 5, status: null, original_size: 40, compressed_size: null, deduplicated_size: 10, archive_count: 3, canary_ok: null, checks_passed: null };
  expect(poll_rows([repository()], new Map([["vault", { polls: [poll], archives: [] }]]))).toEqual([{ repository: "vault", time: 5, stored: 10, original: 40, archives: 3 }]);
  expect(poll_rows([repository()], new Map())).toEqual([]);
});

test("every card of the default dashboard can be worked out or is drawn by the Overview, and the dashboard saves as it is", () => {
  const offered = [repositories_set, runs_set, hosts_set, host_history_set, stored_history_set];
  const dashboard = default_dashboard();
  for (const card of dashboard.cards) {
    if (card.kind === "chart") expect(card_problem(card, offered.find((found) => found.id === card.data_set)), card.id).toBeNull();
    else expect(ready_cards.map((kind) => kind.name), card.id).toContain(card.name);
  }
  expect(clean_dashboards(JSON.parse(JSON.stringify([dashboard])))).toEqual([dashboard]);
  expect(dashboard.places.map((place) => place.id)).toEqual(dashboard.cards.map((card) => card.id));
  expect(dashboard.places.every((place) => place.x + place.w <= 12)).toBe(true);
});

test("the week's outcomes leave out the runs still going", () => {
  const outcomes = default_dashboard().cards.find((found) => found.id === "outcomes") as ChartCard;
  const rows = ["succeeded", "succeeded", "failed", "running"].map((state) => ({ state, started: now - 60 }));
  expect(run_card(runs_set, rows, outcomes, now * 1000).total).toBe(3);
});
