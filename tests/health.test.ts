import { describe, expect, it } from "vitest";
import { BorgRepository, type BorgConfig } from "../src/server/borg/repository.ts";
import type { RepositoryState } from "../src/server/borg/types.ts";
import { backup_days, calendar_since, health, repository_health } from "../src/server/health.ts";
import type { Watched } from "../src/server/poller.ts";

const now = 1_800_000_000;
const hour = 3600;
const day = 24 * hour;

// A polled repository whose newest archive, oldest passing check and canary are the given ages.
function watched(config: BorgConfig, ages: { backup: number; check?: number; canary?: number }): Watched {
  const repository = new BorgRepository("orbit", { repo: "/srv/repo", ...config });
  const state: Partial<RepositoryState> = { last_poll_epoch: now, last_backup_epoch: now - ages.backup };
  if (ages.check !== undefined) state.checks = { checks: {}, passed: true, oldest_ok_epoch: now - ages.check };
  if (ages.canary !== undefined) state.canary = { ok: true, checked_epoch: now - ages.canary, detail: "" };
  repository.state = { ...repository.state, ...state };
  return { config: { name: "orbit", host: null, interval_in_seconds: 300, borg: {}, source: "file" } as unknown as Watched["config"], repository, status: "online" };
}

// ── Checks ───────────────────────────────────────────────────────────────────

describe("check reasons", () => {
  it("names each failed or overdue check instead of a bare failure", () => {
    const target = watched({ max_age: "1d" }, { backup: hour });
    target.repository.state.checks = {
      checks: {}, passed: false, oldest_ok_epoch: 0,
      problems: ["extract check last run failed: check-extract exited with status 2", "data check has not run within check_kinds.data of 32 days"],
    };

    expect(repository_health(target, now)).toEqual({ level: "critical", reasons: [
      { level: "critical", text: "extract check last run failed: check-extract exited with status 2" },
      { level: "critical", text: "data check has not run within check_kinds.data of 32 days" },
    ] });
  });

  it("falls back to the general reason for a record kept before problems were stored", () => {
    const target = watched({ max_age: "1d" }, { backup: hour });
    target.repository.state.checks = { checks: {}, passed: false, oldest_ok_epoch: 0 };

    expect(repository_health(target, now).reasons).toEqual([{ level: "critical", text: "a check failed or is overdue" }]);
  });
});

// ── Backup age ───────────────────────────────────────────────────────────────

describe("backup age", () => {
  it("stays ok with no warning age set", () => {
    expect(repository_health(watched({ max_age: "1d" }, { backup: 23 * hour }), now)).toEqual({ level: "ok", reasons: [] });
  });

  it("warns past warn_age and turns critical past max_age", () => {
    const config = { max_age: "1d", warn_age: "12h" };

    expect(repository_health(watched(config, { backup: 13 * hour }), now)).toEqual({
      level: "warning", reasons: [{ level: "warning", text: "last backup 13 hours ago, warning at 12 hours" }],
    });
    expect(repository_health(watched(config, { backup: 25 * hour }), now).reasons).toEqual([
      { level: "critical", text: "last backup 1 day, 1 hour ago, limit 1 day" },
    ]);
  });

  it("refuses a warning age that is not shorter than the maximum", () => {
    expect(() => watched({ max_age: "1d", warn_age: "1d" }, { backup: 0 })).toThrow("warn_age must be shorter than max_age");
  });
});

// ── Check and canary ages ────────────────────────────────────────────────────

describe("check and canary ages", () => {
  it("warns when the oldest passing check is past check_warn_age", () => {
    const result = repository_health(watched({ check_units: ["borg-check.service"], check_max_age: "30d", check_warn_age: "14d" }, { backup: hour, check: 15 * day }), now);

    expect(result).toEqual({ level: "warning", reasons: [{ level: "warning", text: "oldest check passed 2 weeks, 1 day ago, warning at 2 weeks" }] });
  });

  it("warns, then turns critical, as the canary goes without running", () => {
    const config = { canary_path: "/etc/hostname", canary_warn_age: "2d", canary_max_age: "3d" };

    expect(repository_health(watched(config, { backup: hour, canary: day }), now).level).toBe("ok");
    expect(repository_health(watched(config, { backup: hour, canary: 2 * day + hour }), now).level).toBe("warning");
    expect(repository_health(watched(config, { backup: hour, canary: 3 * day + hour }), now).reasons).toEqual([
      { level: "critical", text: "restore canary last ran 3 days, 1 hour ago, limit 3 days" },
    ]);
  });
});

// ── Roll-up ──────────────────────────────────────────────────────────────────

describe("roll-up", () => {
  it("takes the worst level across repositories", () => {
    const fine = watched({ max_age: "1d" }, { backup: hour });
    const late = watched({ max_age: "1d", warn_age: "12h" }, { backup: 13 * hour });

    expect(health([fine, late], now).status).toBe("warning");
    expect(health([fine], now).status).toBe("ok");
  });

  it("counts the repositories at each level and reports each one's ages against its limits", () => {
    const fine = watched({ max_age: "1d" }, { backup: hour, check: day });
    const late = watched({ max_age: "1d", warn_age: "12h" }, { backup: 13 * hour });

    const report = health([fine, late], now);

    expect(report.counts).toEqual({ total: 2, ok: 1, warning: 1, critical: 0 });
    expect(report.calendar_days).toBe(30);
    expect(report.repositories[0]).toMatchObject({
      id: "orbit", name: "orbit", job: "orbit", repository: "orbit", level: "ok", backup_age: hour, max_age: day,
      checks: { passed: true, oldest_ok_epoch: now - day }, canary: null, days: null,
    });
    expect(report.repositories[1]).toMatchObject({ level: "warning", backup_age: 13 * hour, warn_age: 12 * hour });
  });

  it("gives each repository its calendar when the activity is read", () => {
    const report = health([watched({ max_age: "1d" }, { backup: hour })], now, () => ({ archives: [now - hour], failed_backups: [] }));

    expect(report.repositories[0]!.days).toHaveLength(30);
    expect(report.repositories[0]!.days!.at(-1)!.archives).toBe(1);
  });
});

// ── Calendar ─────────────────────────────────────────────────────────────────

describe("calendar", () => {
  // Noon on 9 December 2026 on this machine's clock, so the days fall the same in any time zone.
  const noon = new Date(2026, 11, 9, 12).getTime() / 1000;
  const at = (month: number, date: number, hours: number) => new Date(2026, month, date, hours).getTime() / 1000;

  it("counts archives and failed backups on each local day, oldest day first, today last", () => {
    const days = backup_days({ archives: [at(11, 9, 3), at(11, 9, 9), at(11, 8, 23)], failed_backups: [at(11, 8, 2), at(10, 1, 2)] }, noon, 3);

    expect(days).toEqual([
      { day: "2026-12-07", archives: 0, failed_backups: 0, state: "none" },
      { day: "2026-12-08", archives: 1, failed_backups: 1, state: "warn" },
      { day: "2026-12-09", archives: 2, failed_backups: 0, state: "pass" },
    ]);
    expect(backup_days({ archives: [], failed_backups: [at(11, 9, 1)] }, noon, 1)).toEqual([{ day: "2026-12-09", archives: 0, failed_backups: 1, state: "fail" }]);
  });

  it("starts at midnight of the oldest day it shows", () => {
    expect(calendar_since(noon, 30)).toBe(at(10, 10, 0));
  });
});
