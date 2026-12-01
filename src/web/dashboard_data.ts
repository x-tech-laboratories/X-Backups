// What X-Backups offers a dashboard's cards: the repositories and hosts as they are now, the runs that ran, and the
// host readings and repository polls kept over time, each as plain rows with named fields a card filters, groups and
// measures.

import type { DataField, DataRow, DataSet } from "@x-tech-laboratories/x-app/dashboard";
import { duration, size } from "@x-tech-laboratories/x-app/web/format";
import type { History, HostRow, HostSample, RepositorySummary, Run } from "./api.ts";
import { overdue } from "./attention.ts";
import { agent_state } from "./views/hosts.tsx";

// ── Shared values ────────────────────────────────────────────────────────────

const percent = (value: number): string => `${Math.round(value)}%`;
const whole = (value: number): string => Math.round(value).toLocaleString();

const time_field = (id: string, label: string): DataField => ({ id, label, kind: "time", clock: "seconds" });

function share(part: number, whole_amount: number): number | null {
  return whole_amount > 0 ? part / whole_amount * 100 : null;
}

// ── Repositories ─────────────────────────────────────────────────────────────

const health_colors: Record<string, string> = { OK: "var(--status-success)", Warning: "var(--status-warning)", Critical: "var(--status-danger)" };

const backup_colors: Record<string, string> = { "Up to date": "var(--status-success)", Overdue: "var(--status-danger)", "No archive yet": "var(--text-tertiary)" };

const check_colors: Record<string, string> = { Passed: "var(--status-success)", Failed: "var(--status-danger)", "Not checked": "var(--text-tertiary)" };

const check_field = (id: string, label: string): DataField => ({ id, label, kind: "text", order: ["Passed", "Failed", "Not checked"], colors: check_colors });

export const repositories_set: DataSet = {
  id: "repositories",
  label: "Repositories",
  fields: [
    { id: "name", label: "Repository", kind: "text" },
    { id: "host", label: "Host", kind: "text" },
    { id: "job", label: "Job", kind: "text" },
    { id: "health", label: "Health", kind: "text", order: ["OK", "Warning", "Critical"], colors: health_colors },
    { id: "backup", label: "Backup", kind: "text", order: ["Up to date", "Overdue", "No archive yet"], colors: backup_colors },
    check_field("checks", "Checks"),
    check_field("canary", "Canary"),
    { id: "since_backup", label: "Time since last backup", kind: "number", format: duration },
    { id: "max_age", label: "Max age", kind: "number", format: duration },
    { id: "archives", label: "Archives", kind: "number", format: whole },
    { id: "stored", label: "Stored", kind: "number", format: size },
    { id: "original", label: "Original size", kind: "number", format: size },
    { id: "quota_used", label: "Quota used", kind: "number", format: percent },
    { id: "disk_used", label: "Disk used", kind: "number", format: percent },
  ],
};

function check_name(passed: boolean | null | undefined): string {
  if (passed === null || passed === undefined) return "Not checked";
  return passed ? "Passed" : "Failed";
}

export function repository_row(repository: RepositorySummary, now_in_seconds: number): DataRow {
  const stored = repository.stats?.deduplicated_size ?? null;
  const storage = repository.storage;
  return {
    name: repository.name,
    host: repository.host,
    job: repository.job,
    health: { ok: "OK", warning: "Warning", critical: "Critical" }[repository.level],
    backup: repository.last_backup_epoch === null ? "No archive yet" : overdue(repository) ? "Overdue" : "Up to date",
    checks: check_name(repository.checks_passed),
    canary: check_name(repository.canary?.ok),
    since_backup: repository.last_backup_epoch === null ? null : Math.max(0, now_in_seconds - repository.last_backup_epoch),
    max_age: repository.max_age,
    archives: repository.archive_count,
    stored,
    original: repository.stats?.original_size ?? null,
    quota_used: repository.quota > 0 && stored !== null ? share(stored, repository.quota) : null,
    disk_used: storage === null ? null : share(storage.size - storage.available, storage.size),
  };
}

// ── Runs ─────────────────────────────────────────────────────────────────────

export const run_states = ["succeeded", "warning", "failed", "cancelled", "running"] as const;

export const run_colors: Record<string, string> = {
  succeeded: "var(--status-success)",
  warning: "var(--status-warning)",
  failed: "var(--status-danger)",
  cancelled: "var(--text-tertiary)",
  running: "var(--accent)",
};

export const runs_set: DataSet = {
  id: "runs",
  label: "Runs",
  time_field: "started",
  fields: [
    { id: "target", label: "Target", kind: "text" },
    { id: "host", label: "Host", kind: "text" },
    { id: "job", label: "Job", kind: "text" },
    { id: "repository", label: "Repository", kind: "text" },
    { id: "kind", label: "Kind", kind: "text" },
    { id: "task", label: "Task", kind: "text" },
    { id: "state", label: "Outcome", kind: "text", order: run_states, value_labels: { warning: "with warnings" }, colors: run_colors },
    time_field("started", "Started"),
    { id: "seconds", label: "Time taken", kind: "number", format: duration },
  ],
};

export function run_row(run: Run): DataRow {
  return {
    target: run.target_id,
    host: run.host,
    job: run.job,
    repository: run.repository,
    kind: run.kind,
    task: run.task ?? "By hand",
    state: run.state,
    started: run.started_epoch,
    seconds: run.ended_epoch === null ? null : run.ended_epoch - run.started_epoch,
  };
}

// ── Hosts ────────────────────────────────────────────────────────────────────

const agent_names: Record<ReturnType<typeof agent_state>, string> = {
  built_in: "Built in",
  connected: "Connected",
  offline: "Offline",
  never_enrolled: "Never enrolled",
  storage_only: "No agent",
};

const agent_colors: Record<string, string> = {
  "Built in": "var(--series-1)",
  Connected: "var(--status-success)",
  Offline: "var(--status-danger)",
  "Never enrolled": "var(--status-warning)",
  "No agent": "var(--text-tertiary)",
};

const reading_fields: DataField[] = [
  { id: "load", label: "Load", kind: "number", format: percent },
  { id: "memory_used", label: "Memory used", kind: "number", format: percent },
  { id: "disk_used", label: "Disk used", kind: "number", format: percent },
];

export const hosts_set: DataSet = {
  id: "hosts",
  label: "Hosts",
  fields: [
    { id: "name", label: "Host", kind: "text" },
    { id: "kind", label: "Kind", kind: "text", order: ["Managed", "Storage-only"] },
    { id: "agent", label: "Agent", kind: "text", order: Object.values(agent_names), colors: agent_colors },
    { id: "sources", label: "Sources", kind: "number", format: whole },
    { id: "repositories", label: "Repositories", kind: "number", format: whole },
    ...reading_fields,
  ],
};

type Reading = Omit<HostSample, "host" | "epoch">;

function reading_values(reading: Reading | null): Record<string, number | null> {
  return {
    load: reading === null ? null : share(reading.load1, reading.cpus),
    memory_used: reading === null ? null : share(reading.memory_total - reading.memory_available, reading.memory_total),
    disk_used: reading === null ? null : share(reading.disk_size - reading.disk_available, reading.disk_size),
  };
}

export function host_row(host: HostRow): DataRow {
  return {
    name: host.name,
    kind: host.kind === "managed" ? "Managed" : "Storage-only",
    agent: agent_names[agent_state(host)],
    sources: host.sources.length,
    repositories: host.repositories.length,
    ...reading_values(host.health),
  };
}

// ── Readings over time ───────────────────────────────────────────────────────

export const host_history_set: DataSet = {
  id: "host_history",
  label: "Host readings",
  time_field: "time",
  fields: [{ id: "host", label: "Host", kind: "text" }, time_field("time", "Time"), ...reading_fields],
};

export function host_sample_row(sample: HostSample): DataRow {
  return { host: sample.host, time: sample.epoch, ...reading_values(sample) };
}

export const stored_history_set: DataSet = {
  id: "stored_history",
  label: "Repository polls",
  time_field: "time",
  fields: [
    { id: "repository", label: "Repository", kind: "text" },
    time_field("time", "Time"),
    { id: "stored", label: "Stored", kind: "number", format: size },
    { id: "original", label: "Original size", kind: "number", format: size },
    { id: "archives", label: "Archives", kind: "number", format: whole },
  ],
};

// Each poll of each repository as a row, under the repository's name.
export function poll_rows(repositories: readonly RepositorySummary[], histories: ReadonlyMap<string, History>): DataRow[] {
  return repositories.flatMap((repository) => (histories.get(repository.id)?.polls ?? []).map((poll) => ({
    repository: repository.name,
    time: poll.epoch,
    stored: poll.deduplicated_size,
    original: poll.original_size,
    archives: poll.archive_count,
  })));
}
