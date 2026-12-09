// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Calendar, RepositorySummary } from "../../src/web/api.ts";
import { BackupCalendar, BackupHealth, day_cell, short_day } from "../../src/web/views/overview.tsx";

afterEach(cleanup);

const repository = (id: string, name: string) => ({ id, name, host: "orbit", job: name, repository: name }) as RepositorySummary;

describe("the backup calendar", () => {
  it("draws a day in its state, named by what it held", () => {
    expect(day_cell({ day: "2026-12-09", archives: 2, failed_backups: 0, state: "pass" })).toEqual({ state: "pass", title: "2 archives" });
    expect(day_cell({ day: "2026-12-09", archives: 1, failed_backups: 1, state: "warn" })).toEqual({ state: "warn", title: "1 archive, 1 failed backup" });
    expect(day_cell({ day: "2026-12-09", archives: 0, failed_backups: 3, state: "fail" })).toEqual({ state: "fail", title: "3 failed backups" });
    expect(day_cell({ day: "2026-12-09", archives: 0, failed_backups: 0, state: "none" })).toEqual({ state: "none", title: "no archive" });
  });

  it("names a day by its date and month", () => {
    expect(short_day("2026-12-09")).toMatch(/9/);
  });

  it("draws a row per repository the calendar holds, linked to its page", () => {
    const calendar: Calendar = {
      calendar_days: 2,
      repositories: [
        { id: "home", days: [{ day: "2026-12-08", archives: 0, failed_backups: 1, state: "fail" }, { day: "2026-12-09", archives: 1, failed_backups: 0, state: "pass" }] },
      ],
    };

    render(<BackupCalendar repositories={[repository("home", "home"), repository("hidden", "hidden")]} calendar={calendar} />);

    expect(screen.getByText("Last 2 days")).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByLabelText(new RegExp(`: 1 failed backup$`)).className).toBe("cell cell-fail");
    expect(screen.getByLabelText(new RegExp(`: 1 archive$`)).className).toBe("cell cell-pass");
  });
});

describe("the backup health table", () => {
  it("lists the stalest repository first and counts the healthy ones", () => {
    const now = Math.floor(Date.now() / 1000);
    const fresh = { ...repository("fresh", "fresh"), level: "ok", last_backup_epoch: now - 600, max_age: 86400, checks_passed: true, checks_ok_epoch: now - 3600, canary: null };
    const stale = { ...repository("stale", "stale"), level: "critical", last_backup_epoch: now - 2 * 86400, max_age: 86400, checks_passed: false, checks_ok_epoch: null, canary: { ok: true, checked_epoch: now, detail: "" } };

    render(<BackupHealth repositories={[fresh, stale] as RepositorySummary[]} />);

    expect(screen.getByText("1 of 2 targets healthy, stalest first")).toBeTruthy();
    const links = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(links[0]).toContain("stale");
    expect(links[1]).toContain("fresh");
    expect(screen.getByText("failed")).toBeTruthy();
  });
});
