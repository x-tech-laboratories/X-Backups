// How healthy each repository is and why, rolled up into one level for X-Monitor and the page, with what each one
// backed up on each of the last 30 days.

import { shift_day, today } from "@x-tech-laboratories/x-app/dates";
import { format_age, format_duration } from "@x-tech-laboratories/x-app/durations";
import { target_key } from "./config.ts";
import type { Watched } from "./poller.ts";
import type { BackupActivity } from "./store.ts";

// ── Levels ───────────────────────────────────────────────────────────────────

export type Level = "ok" | "warning" | "critical";

export interface Reason {
  level: "warning" | "critical";
  text: string;
}

const level_rank: Record<Level, number> = { ok: 0, warning: 1, critical: 2 };

// The worst level among the reasons, or ok when there are none.
export function worst_level(levels: Level[]): Level {
  return levels.reduce<Level>((worst, level) => level_rank[level] > level_rank[worst] ? level : worst, "ok");
}

// ── Reasons ──────────────────────────────────────────────────────────────────

export function overdue(watched: Watched, now = now_seconds()): boolean {
  const epoch = watched.repository.state.last_backup_epoch;
  return !epoch || now - epoch > watched.repository.max_age;
}

export function repository_reasons(watched: Watched, now = now_seconds()): Reason[] {
  const repository = watched.repository;
  const state = repository.state;
  const reasons: Reason[] = [];
  if (watched.status === "unavailable") reasons.push({ level: "warning", text: "the repository could not be reached" });
  if (watched.status === null) reasons.push({ level: "warning", text: "not polled yet" });
  if (state.last_poll_epoch !== null && overdue(watched, now)) {
    reasons.push({
      level: "critical",
      text: state.last_backup_epoch
        ? `last backup ${format_age(now - Math.trunc(state.last_backup_epoch))}, limit ${format_duration(repository.max_age)}`
        : "no backup yet",
    });
  } else if (state.last_backup_epoch && aged(now - state.last_backup_epoch, repository.warn_age)) {
    reasons.push({ level: "warning", text: `last backup ${format_age(now - Math.trunc(state.last_backup_epoch))}, warning at ${format_duration(repository.warn_age)}` });
  }
  if (state.checks?.passed === false) {
    const problems = state.checks.problems ?? [];
    if (problems.length === 0) reasons.push({ level: "critical", text: "a check failed or is overdue" });
    for (const problem of problems) reasons.push({ level: "critical", text: problem });
  } else if (state.checks?.oldest_ok_epoch && aged(now - state.checks.oldest_ok_epoch, repository.check_warn_age)) {
    reasons.push({ level: "warning", text: `oldest check passed ${format_age(now - Math.trunc(state.checks.oldest_ok_epoch))}, warning at ${format_duration(repository.check_warn_age)}` });
  }
  if (state.canary?.ok === false) {
    reasons.push({ level: "critical", text: "the restore canary failed" });
  } else if (repository.canary_path && state.canary) {
    const since = now - Math.trunc(state.canary.checked_epoch);
    if (aged(since, repository.canary_max_age)) {
      reasons.push({ level: "critical", text: `restore canary last ran ${format_age(since)}, limit ${format_duration(repository.canary_max_age)}` });
    } else if (aged(since, repository.canary_warn_age)) {
      reasons.push({ level: "warning", text: `restore canary last ran ${format_age(since)}, warning at ${format_duration(repository.canary_warn_age)}` });
    }
  }
  // A failed poll the reasons above do not explain is named on its own, pointing at the events that say why.
  if (watched.status === "failed" && !reasons.some((reason) => reason.level === "critical")) {
    reasons.push({ level: "critical", text: "the last poll failed; its events say why" });
  }
  return reasons;
}

// Whether an age is past a limit that is set; a limit of zero is off.
function aged(age: number, limit: number): boolean {
  return limit > 0 && age > limit;
}

// ── Roll-up ──────────────────────────────────────────────────────────────────

export function repository_health(watched: Watched, now = now_seconds()) {
  const reasons = repository_reasons(watched, now);
  return { level: worst_level(reasons.map((reason) => reason.level)), reasons };
}

// How many days the calendar in the health report covers, today included.
export const calendar_days = 30;

// How a day went: archives and no failed backup, archives and a failed one, only failures, or nothing.
export type DayState = "pass" | "warn" | "fail" | "none";

// One day of a repository's calendar: the archives made and the backup runs that failed on that local day.
export interface BackupDay {
  day: string;
  archives: number;
  failed_backups: number;
  state: DayState;
}

export function day_state(archives: number, failed_backups: number): DayState {
  if (archives > 0) return failed_backups > 0 ? "warn" : "pass";
  return failed_backups > 0 ? "fail" : "none";
}

// The local day an epoch falls on, such as "2026-12-09".
function local_day(epoch: number): string {
  return today(new Date(epoch * 1000));
}

// The first moment of the calendar: the start of the oldest day it shows.
export function calendar_since(now = now_seconds(), days = calendar_days): number {
  const [year, month, date] = shift_day(local_day(now), 1 - days).split("-").map(Number);
  return Math.floor(new Date(year!, month! - 1, date!).getTime() / 1000);
}

// The last `days` local days up to today, oldest first, each with what the activity holds for it.
export function backup_days(activity: BackupActivity, now = now_seconds(), days = calendar_days): BackupDay[] {
  const last = local_day(now);
  const calendar = Array.from({ length: days }, (_, index): BackupDay => ({ day: shift_day(last, index + 1 - days), archives: 0, failed_backups: 0, state: "none" }));
  const by_day = new Map(calendar.map((entry) => [entry.day, entry]));
  for (const epoch of activity.archives) { const entry = by_day.get(local_day(epoch)); if (entry) entry.archives += 1; }
  for (const epoch of activity.failed_backups) { const entry = by_day.get(local_day(epoch)); if (entry) entry.failed_backups += 1; }
  for (const entry of calendar) entry.state = day_state(entry.archives, entry.failed_backups);
  return calendar;
}

// One repository as the health report gives it: its names, level and reasons, backup, check and canary ages against
// their limits, and its calendar when the activity is given.
export function repository_report(watched: Watched, now = now_seconds(), activity: BackupActivity | null = null) {
  const repository = watched.repository;
  const state = repository.state;
  const key = target_key(watched.config);
  return {
    id: repository.id,
    name: repository.name,
    host: key.host,
    job: key.job,
    repository: key.repository,
    poll: watched.status,
    ...repository_health(watched, now),
    last_poll_epoch: state.last_poll_epoch,
    last_backup_epoch: state.last_backup_epoch,
    backup_age: state.last_backup_epoch ? Math.max(0, now - Math.trunc(state.last_backup_epoch)) : null,
    max_age: repository.max_age,
    warn_age: repository.warn_age,
    archive_count: state.archive_count,
    checks: state.checks ? { passed: state.checks.passed, oldest_ok_epoch: state.checks.oldest_ok_epoch } : null,
    canary: repository.canary_path && state.canary ? { ok: state.canary.ok, checked_epoch: state.canary.checked_epoch } : null,
    days: activity ? backup_days(activity, now) : null,
  };
}

// The overall level, how many repositories sit at each level, and each repository's report, so X-Monitor can alert on
// the one top field and draw each repository's age and calendar.
export function health(repositories: Watched[], now = now_seconds(), activity: ((id: string) => BackupActivity) | null = null) {
  const rows = repositories.map((watched) => repository_report(watched, now, activity ? activity(watched.repository.id) : null));
  const count = (level: Level) => rows.filter((row) => row.level === level).length;
  return {
    status: worst_level(rows.map((row) => row.level)),
    counts: { total: rows.length, ok: count("ok"), warning: count("warning"), critical: count("critical") },
    calendar_days,
    repositories: rows,
  };
}

function now_seconds(): number {
  return Math.floor(Date.now() / 1000);
}
