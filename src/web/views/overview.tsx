// The Overview's cards: tiles that open filtered views, what needs attention and why (by target, agent and task), the
// backup flow from folders through jobs to repositories, backup ages, health and sizes, each target's last 30 days,
// runs and archives over time, host
// health, what runs now and next, and every target. The page's dashboards place them beside chart cards over the
// data sets of `dashboard_data`.

import { start_of_day } from "@x-tech-laboratories/x-app/dates";
import { age, duration, now_seconds, plural, size, stamp, until } from "@x-tech-laboratories/x-app/web/format";
import { Chip } from "@x-tech-laboratories/x-app/web/react/badges";
import { Segmented } from "@x-tech-laboratories/x-app/web/react/controls";
import { Tile, Tiles } from "@x-tech-laboratories/x-app/web/react/layout";
import { Empty, Loaded, Skeleton, use_resource } from "@x-tech-laboratories/x-app/web/react/states";
import type { ReadyCardKind } from "@x-tech-laboratories/x-app/web/react/dashboard";
import { use_pref } from "@x-tech-laboratories/x-app/web/react/prefs";
import { one_of } from "@x-tech-laboratories/x-app/web/prefs";
import { link } from "@x-tech-laboratories/x-app/web/router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { failing, overdue, repository_reasons, timer_problem } from "../attention.ts";
import { api, query, repository_path, type BackupDay, type Calendar, type History, type HostRow, type HostSample, type Run, type RepositorySummary, type TaskView, type TimerRow } from "../api.ts";
import { DayGrid, LineChart, Meters, Timeline, type DayCell, type Meter } from "@x-tech-laboratories/x-app/web/react/charts";
import { DataTable } from "@x-tech-laboratories/x-app/web/react/table";
import { Age } from "@x-tech-laboratories/x-app/web/react/time";
import { HealthBadge, RunBadge, use_changes } from "../ui.tsx";
import { agent_away, HostHealth } from "./hosts.tsx";
import { MapCard } from "./map.tsx";
import { RepositoryCard, status_rank, target_label, touches } from "./shared.tsx";
import { task_label } from "./tasks.tsx";

const day_in_seconds = 86400;
const stored_span_in_days = 90;
// A backup meter is full at twice its repository's max age, so the max age sits at its middle.
const backup_scale = 2;

type Span = "24h" | "7d";

const span_choices: { value: Span; label: string }[] = [{ value: "24h", label: "24h" }, { value: "7d", label: "7d" }];

// ── Fleet ────────────────────────────────────────────────────────────────────

interface Fleet {
  repositories: RepositorySummary[];
  runs: Run[];
  timers: TimerRow[];
  samples: HostSample[];
  hosts: HostRow[];
  tasks: TaskView[];
}

// How long cards drawn together share one load of the fleet, rather than each asking the server for it again.
const shared_for_milliseconds = 2000;

let shared_fleet: { at: number; answer: Promise<Fleet> } | null = null;

function load_fleet(): Promise<Fleet> {
  if (shared_fleet !== null && Date.now() - shared_fleet.at < shared_for_milliseconds) return shared_fleet.answer;
  const answer = Promise.all([
    api<RepositorySummary[]>("/api/repositories"),
    api<Run[]>(`/api/runs${query({ since: Math.floor(now_seconds() - 7 * day_in_seconds), limit: 2000 })}`),
    api<TimerRow[]>("/api/timers"),
    api<HostSample[]>(`/api/hosts/samples${query({ since: Math.floor(now_seconds() - day_in_seconds) })}`),
    api<HostRow[]>("/api/hosts"),
    api<TaskView[]>("/api/tasks").catch((): TaskView[] => []),
  ]).then(([repositories, runs, timers, samples, hosts, tasks]) => ({ repositories, runs, timers, samples, hosts, tasks }));
  shared_fleet = { at: Date.now(), answer };
  answer.catch(() => { shared_fleet = null; });
  return answer;
}

// The fleet for one card, loaded again whenever the server says something it shows has changed.
function use_fleet() {
  const fleet = use_resource(load_fleet, []);
  use_changes((changes) => { if (touches(changes, null, ["repository", "run", "timers", "hosts", "config", "tasks"])) fleet.reload(true); });
  return fleet;
}

// A card drawn from the fleet once it has loaded.
function FleetCard({ children }: { children: (fleet: Fleet) => ReactNode }) {
  return <Loaded resource={use_fleet()}>{children}</Loaded>;
}

let shared_histories: { at: number; ids: string; answer: Promise<Map<string, History>> } | null = null;

// Every repository's history over the stored span, shared like the fleet by the cards that need it.
function load_histories(repositories: RepositorySummary[]): Promise<Map<string, History>> {
  const ids = repositories.map((repository) => repository.id).join("\n");
  if (shared_histories !== null && shared_histories.ids === ids && Date.now() - shared_histories.at < shared_for_milliseconds) return shared_histories.answer;
  const answer = fetch_histories(repositories);
  shared_histories = { at: Date.now(), ids, answer };
  return answer;
}

// A card drawn from the fleet and every repository's history; the history is fetched again only when a poll or the
// config may have added to it.
function HistoryCard({ children }: { children: (fleet: Fleet, histories: Map<string, History>) => ReactNode }) {
  const fleet = use_resource(load_fleet, []);
  const [histories, set_histories] = useState<Map<string, History> | null>(null);
  const history_wanted = useRef(true);
  use_changes((changes) => {
    if (!touches(changes, null, ["repository", "run", "config"])) return;
    if (touches(changes, null, ["repository", "config"])) history_wanted.current = true;
    fleet.reload(true);
  });
  useEffect(() => {
    if (fleet.data === null || (!history_wanted.current && histories !== null)) return;
    history_wanted.current = false;
    void load_histories(fleet.data.repositories).then(set_histories);
  }, [fleet.data]);
  return <Loaded resource={fleet}>{(found) => (histories ? children(found, histories) : <Skeleton />)}</Loaded>;
}

// ── Cards ────────────────────────────────────────────────────────────────────

function ActivityCard() {
  const [span, set_span] = use_pref<Span>("x-backups.overview.span", "7d", one_of("24h", "7d"));
  return (
    <>
      <Segmented label="Period" choices={span_choices} value={span} on_change={set_span} />
      <HistoryCard>{(fleet, histories) => <ActivityTimeline repositories={fleet.repositories} runs={fleet.runs} histories={histories} span={span} />}</HistoryCard>
    </>
  );
}

function by_status(repositories: RepositorySummary[]): RepositorySummary[] {
  return [...repositories].sort((first, second) => status_rank(first) - status_rank(second) || first.name.localeCompare(second.name));
}

// The cards X-Backups draws itself on the Overview's dashboards.
export const ready_cards: ReadyCardKind[] = [
  { name: "tiles", label: "At a glance", default_size: { w: 12, h: 5 }, render: () => <FleetCard>{(fleet) => <OverviewTiles {...fleet} />}</FleetCard> },
  { name: "attention", label: "Needs attention", default_size: { w: 6, h: 7 }, render: () => <FleetCard>{(fleet) => <AttentionList {...fleet} />}</FleetCard> },
  { name: "map", label: "What is backed up where", default_size: { w: 12, h: 10 }, render: () => <MapCard /> },
  { name: "backup_ages", label: "Time since last backup", default_size: { w: 6, h: 7 }, render: () => <FleetCard>{(fleet) => <BackupAges repositories={fleet.repositories} />}</FleetCard> },
  { name: "backup_health", label: "Backup health", default_size: { w: 12, h: 7 }, render: () => <FleetCard>{(fleet) => <BackupHealth repositories={fleet.repositories} />}</FleetCard> },
  { name: "calendar", label: "Last 30 days", default_size: { w: 12, h: 7 }, render: () => <CalendarCard /> },
  { name: "storage", label: "Storage per repository", default_size: { w: 6, h: 7 }, render: () => <FleetCard>{(fleet) => <StorageBars repositories={fleet.repositories} />}</FleetCard> },
  { name: "activity", label: "Activity", default_size: { w: 12, h: 7 }, render: () => <ActivityCard /> },
  { name: "host_health", label: "Host health", default_size: { w: 12, h: 5 }, render: () => <FleetCard>{(fleet) => <HostHealth samples={fleet.samples} />}</FleetCard> },
  { name: "running", label: "Running now", default_size: { w: 6, h: 5 }, render: () => <FleetCard>{(fleet) => <RunningList runs={fleet.runs} />}</FleetCard> },
  { name: "next_up", label: "Next up", default_size: { w: 6, h: 5 }, render: () => <FleetCard>{(fleet) => <UpcomingList timers={fleet.timers} tasks={fleet.tasks} />}</FleetCard> },
  { name: "stored", label: "Stored over time", default_size: { w: 6, h: 6 }, render: () => <HistoryCard>{(fleet, histories) => <StoredChart repositories={fleet.repositories} histories={histories} />}</HistoryCard> },
  {
    name: "targets", label: "Targets", default_size: { w: 12, h: 10 },
    render: () => <FleetCard>{(fleet) => <div className="grid">{by_status(fleet.repositories).map((repository) => <RepositoryCard key={repository.id} repository={repository} />)}</div>}</FleetCard>,
  },
];

// ── Tiles ────────────────────────────────────────────────────────────────────

interface TilesProps {
  repositories: RepositorySummary[];
  timers: TimerRow[];
  runs: Run[];
  hosts: HostRow[];
  tasks: TaskView[];
}

function OverviewTiles({ repositories, timers, runs, hosts, tasks }: TilesProps) {
  const bad = repositories.filter(failing).length;
  const away = hosts.filter(agent_away).length;
  const waiting = tasks.filter((task) => task.waiting !== null).length;
  const late = repositories.filter((repository) => repository.last_poll_epoch !== null && overdue(repository)).length;
  const timer_trouble = timers.filter((timer) => timer_problem(timer) !== null).length;
  const running = runs.filter((run) => run.state === "running").length;
  const failed_today = runs.filter((run) => run.state === "failed" && run.started_epoch > now_seconds() - day_in_seconds).length;
  const total = repositories.reduce((sum, repository) => sum + (repository.stats?.deduplicated_size ?? 0), 0);
  return (
    <Tiles>
      <Tile label="targets" value={repositories.length} href={link(["repositories"])} value_first />
      <Tile label="failing" value={bad} href={link(["repositories"], { status: "failing" })} tone={bad > 0 ? "bad" : "none"} value_first />
      <Tile label="overdue" value={late} href={link(["repositories"], { status: "overdue" })} tone={late > 0 ? "bad" : "none"} value_first />
      <Tile label="agents away" value={away} href={link(["hosts"], { state: "away" })} tone={away > 0 ? "bad" : "none"} value_first />
      <Tile label="tasks waiting" value={waiting} href={link(["schedules"], { state: "problem" })} tone={waiting > 0 ? "info" : "none"} value_first />
      <Tile label="timer problems" value={timer_trouble} href={link(["schedules"], { state: "problem" })} tone={timer_trouble > 0 ? "bad" : "none"} value_first />
      <Tile label="runs in progress" value={running} href={link(["runs"], { state: "running" })} tone={running > 0 ? "info" : "none"} value_first />
      <Tile label="failed runs, 24 h" value={failed_today} href={link(["runs"], { state: "failed" })} tone={failed_today > 0 ? "bad" : "none"} value_first />
      <Tile label="stored" value={size(total)} value_first />
    </Tiles>
  );
}

// ── Attention ────────────────────────────────────────────────────────────────

function AttentionList({ repositories, timers, hosts, tasks }: Omit<TilesProps, "runs">) {
  const items = [
    ...repositories.flatMap((repository) => repository_reasons(repository).map((reason) => ({
      tone: reason.tone, href: link(["repositories", repository.id]), name: target_label(repository), text: reason.text,
    }))),
    ...hosts.filter(agent_away).map((host) => ({
      tone: "bad" as const, href: link(["hosts", host.name]), name: host.name,
      text: host.enrolled || host.agent_key !== null ? `agent offline${host.last_seen_epoch ? `, last seen ${age(host.last_seen_epoch)}` : ""}` : "agent never enrolled",
    })),
    ...tasks.filter((task) => task.waiting !== null).map((task) => ({
      tone: "warn" as const, href: task.owner_kind === "job" ? link(["jobs", task.owner]) : link(["schedules"]), name: `${task_label(task)} of ${task.owner}`, text: task.waiting!,
    })),
    ...timers.flatMap((timer) => {
      const problem = timer_problem(timer);
      return problem ? [{ tone: "warn" as const, href: link(["schedules"]), name: `${timer.unit} on ${timer.host}`, text: problem }] : [];
    }),
  ].sort((first, second) => (first.tone === "bad" ? 0 : 1) - (second.tone === "bad" ? 0 : 1));
  if (items.length === 0) return <div className="all-good"><span aria-hidden="true">✓ </span>Everything looks healthy.</div>;
  return (
    <ul className="attention">
      {items.map((item, index) => (
        <li key={index} className={`tone-edge-${item.tone}`}>
          <span className={`badge tone-${item.tone}`}>{item.tone === "bad" ? "problem" : "warning"}</span>
          <a href={item.href}>{item.name}</a>
          <span>{item.text}</span>
        </li>
      ))}
    </ul>
  );
}

// ── Backups and storage ──────────────────────────────────────────────────────

// One meter per repository of the time since its newest archive, the stalest against its max age first.
function BackupAges({ repositories }: { repositories: RepositorySummary[] }) {
  const now = now_seconds();
  const stale = (repository: RepositorySummary) => repository.last_backup_epoch ? (now - repository.last_backup_epoch) / repository.max_age : Infinity;
  const rows = [...repositories].sort((first, second) => stale(second) - stale(first) || first.name.localeCompare(second.name)).map((repository): Meter => {
    const scale = repository.max_age * backup_scale;
    const since = repository.last_backup_epoch ? Math.max(0, now - repository.last_backup_epoch) : null;
    const warns = repository.warn_age > 0 && repository.warn_age < repository.max_age;
    const color = since === null || since > repository.max_age ? "var(--status-danger)"
      : warns && since > repository.warn_age ? "var(--status-warning)" : "var(--accent)";
    return {
      label: target_label(repository),
      href: link(["repositories", repository.id]),
      value_text: since === null ? "no archive yet" : age(repository.last_backup_epoch),
      percent: since === null ? 100 : Math.min(100, since / scale * 100),
      color,
      marks: [...(warns ? [repository.warn_age / scale * 100] : []), 100 / backup_scale],
      title: `Max age ${duration(repository.max_age)}${warns ? `, warning at ${duration(repository.warn_age)}` : ""}${repository.last_backup_epoch ? `; newest archive ${stamp(repository.last_backup_epoch)}` : ""}`,
    };
  });
  return <Meters rows={rows} message="No repositories yet." />;
}

// How stale a repository is against its max age, a repository with no archive the stalest of all.
function staleness(repository: RepositorySummary, now: number): number {
  return repository.last_backup_epoch ? (now - repository.last_backup_epoch) / repository.max_age : Infinity;
}

// Every repository's health in one table, stalest first: its level, last backup against its max age, checks and canary.
export function BackupHealth({ repositories }: { repositories: RepositorySummary[] }) {
  const now = now_seconds();
  const rows = [...repositories].sort((first, second) => staleness(second, now) - staleness(first, now) || first.name.localeCompare(second.name));
  const healthy = repositories.filter((repository) => repository.level === "ok").length;
  if (repositories.length === 0) return <Empty title="No repositories yet." />;
  return (
    <>
    <p className="muted small">{`${healthy} of ${plural(repositories.length, "target")} healthy, stalest first`}</p>
    <DataTable<RepositorySummary> rows={rows} row_key={(repository) => repository.id} caption="Backup health"
      columns={[
        { label: "Target", cell: (repository) => <a href={link(["repositories", repository.id])}>{target_label(repository)}</a> },
        { label: "Health", cell: (repository) => <HealthBadge level={repository.level} /> },
        { label: "Last backup", cell: (repository) => <Age epoch={repository.last_backup_epoch} missing="never" /> },
        { label: "Max age", cell: (repository) => duration(repository.max_age) },
        { label: "Checks", cell: (repository) => verdict(repository.checks_passed, repository.checks_ok_epoch) },
        { label: "Canary", cell: (repository) => verdict(repository.canary?.ok ?? null, repository.canary?.checked_epoch ?? null) },
      ]} />
    </>
  );
}

// A check's or canary's outcome and when it last passed, or a dash when none is set up.
function verdict(passed: boolean | null, epoch: number | null): ReactNode {
  if (passed === null) return <span className="muted">—</span>;
  return <span className={passed ? undefined : "tone-bad"}>{passed ? "passed" : "failed"}{epoch ? `, ${age(epoch)}` : ""}</span>;
}

// ── Calendar ─────────────────────────────────────────────────────────────────

const day_legend: [string, string][] = [
  ["backed up", "var(--status-success)"],
  ["backed up after a failure", "var(--status-warning)"],
  ["only failures", "var(--status-danger)"],
  ["nothing", "var(--border-default)"],
];

// A day's cell: green with archives and no failed backup, amber with both, red with only failures, grey with neither.
export function day_cell(day: BackupDay): DayCell {
  const parts = [...(day.archives > 0 ? [plural(day.archives, "archive")] : []), ...(day.failed_backups > 0 ? [plural(day.failed_backups, "failed backup")] : [])];
  const state = day.archives > 0 ? (day.failed_backups > 0 ? "warn" : "pass") : day.failed_backups > 0 ? "fail" : "none";
  return { state, title: parts.length > 0 ? parts.join(", ") : "no archive" };
}

// A day such as "2026-12-09" as "9 Dec".
export function short_day(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year!, month! - 1, date!).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function CalendarCard() {
  const calendar = use_resource(() => api<Calendar>("/api/calendar"), []);
  use_changes((changes) => { if (touches(changes, null, ["repository", "run", "config"])) calendar.reload(true); });
  return <FleetCard>{(fleet) => <Loaded resource={calendar}>{(found) => <BackupCalendar repositories={fleet.repositories} calendar={found} />}</Loaded>}</FleetCard>;
}

// One row per repository of its last 30 days, by name.
export function BackupCalendar({ repositories, calendar }: { repositories: RepositorySummary[]; calendar: Calendar }) {
  const days_of = new Map(calendar.repositories.map((entry) => [entry.id, entry.days]));
  const shown = [...repositories].filter((repository) => days_of.has(repository.id)).sort((first, second) => target_label(first).localeCompare(target_label(second)));
  const days = calendar.repositories[0]?.days.map((day) => short_day(day.day)) ?? [];
  return (
    <DayGrid title={`Last ${calendar.calendar_days} days`} days={days} legend={day_legend} message="No repositories yet."
      rows={shown.map((repository) => ({ label: target_label(repository), href: link(["repositories", repository.id]), cells: days_of.get(repository.id)!.map(day_cell) }))} />
  );
}

// A storage bar turns amber at the first share of its limit and red at the second, as BorgWarehouse colours its quota bars.
const storage_warning_percent = 75;
const storage_danger_percent = 90;

// One bar per repository: what it stores against its quota, or how full its filesystem is, or failing both what it stores
// against the largest, with its original size drawn faintly beneath.
function StorageBars({ repositories }: { repositories: RepositorySummary[] }) {
  const sized = repositories.filter((repository) => repository.stats?.deduplicated_size != null || repository.storage !== null);
  const largest = Math.max(1, ...sized.map((repository) => Math.max(repository.stats?.deduplicated_size ?? 0, repository.stats?.original_size ?? 0)));
  const rows = sized.sort((first, second) => (second.stats?.deduplicated_size ?? 0) - (first.stats?.deduplicated_size ?? 0)).map((repository): Meter => {
    const { original_size: original, deduplicated_size: stored } = repository.stats ?? { original_size: null, deduplicated_size: null };
    const limited = (percent: number, value_text: string, title: string): Meter => ({
      label: repository.name,
      href: link(["repositories", repository.id]),
      value_text,
      percent: Math.min(100, percent),
      color: percent >= storage_danger_percent ? "var(--status-danger)" : percent >= storage_warning_percent ? "var(--status-warning)" : "var(--series-3)",
      marks: [storage_warning_percent, storage_danger_percent],
      title,
    });
    if (repository.quota > 0) {
      const percent = (stored ?? 0) / repository.quota * 100;
      return limited(percent, `${size(stored)} of ${size(repository.quota)} quota · ${Math.round(percent)}%`, "Stored against the quota set for this repository");
    }
    if (repository.storage !== null) {
      const used = repository.storage.size - repository.storage.available;
      const percent = used / repository.storage.size * 100;
      return limited(percent, `${size(repository.storage.available)} free of ${size(repository.storage.size)} · ${Math.round(percent)}% full`,
        `The filesystem holding the repository, read ${age(repository.storage.read_epoch)}; it stores ${size(stored)}`);
    }
    return {
      label: repository.name,
      href: link(["repositories", repository.id]),
      value_text: `${size(stored)} of ${size(original)}`,
      percent: (stored ?? 0) / largest * 100,
      color: "var(--series-3)",
      marks: [],
      title: original && stored ? `${(original / stored).toFixed(1)}× smaller than the original` : null,
      behind: { percent: (original ?? 0) / largest * 100, color: "var(--series-1)" },
    };
  });
  return <Meters rows={rows} message="No sizes yet; they appear after a poll reads each repository's stats." />;
}

// ── Runs ─────────────────────────────────────────────────────────────────────

// One lane per repository over the period: each run as a span in its outcome's color, and each archive as a tick when it was made.
function ActivityTimeline({ repositories, runs, histories, span }: { repositories: RepositorySummary[]; runs: Run[]; histories: Map<string, History>; span: Span }) {
  const now = now_seconds();
  const from = now - (span === "24h" ? day_in_seconds : 7 * day_in_seconds);
  const rows = [...repositories].sort((first, second) => first.name.localeCompare(second.name)).map((repository) => ({
    label: repository.name,
    href: link(["repositories", repository.id]),
    marks: [
      ...runs.filter((run) => run.target_id === repository.id && (run.ended_epoch ?? now) >= from).map((run) => ({
        start: run.started_epoch, end: run.ended_epoch ?? now, color: run_color(run.state),
        title: `${run.kind} #${run.id} ${run.state}, ${stamp(run.started_epoch)}, took ${duration((run.ended_epoch ?? now) - run.started_epoch)}`,
      })),
      ...(histories.get(repository.id)?.archives ?? []).filter((archive) => archive.epoch >= from).map((archive) => ({
        start: archive.epoch, end: null, color: "var(--text-heading)", title: `archive ${archive.name}, ${stamp(archive.epoch)}`,
      })),
    ],
  }));
  return (
    <Timeline title={span === "24h" ? "Last 24 hours" : "Last 7 days"} rows={rows} from={from} to={now}
      legend={[...outcome_parts.map(([, label, color]): [string, string] => [label, color]), ["archive", "var(--text-heading)"]]}
      message="No runs or archives in this period." />
  );
}

function run_color(state: Run["state"]): string {
  return outcome_parts.find(([candidate]) => candidate === state)![2];
}

const outcome_parts: [state: Run["state"], label: string, color: string][] = [
  ["succeeded", "succeeded", "var(--status-success)"],
  ["warning", "with warnings", "var(--status-warning)"],
  ["failed", "failed", "var(--status-danger)"],
  ["cancelled", "cancelled", "var(--text-tertiary)"],
  ["running", "running", "var(--accent)"],
];

function day_start(epoch: number): number {
  return start_of_day(new Date(epoch * 1000)).getTime() / 1000;
}

// ── Next ─────────────────────────────────────────────────────────────────────

function RunningList({ runs }: { runs: Run[] }) {
  const running = runs.filter((run) => run.state === "running");
  if (running.length === 0) return <Empty title="Nothing is running." />;
  return (
    <ul className="plain-list">
      {running.map((run) => (
        <li key={run.id}>
          <RunBadge state={run.state} />{" "}
          <a href={link(["runs", String(run.id)])}>{`${run.kind} #${run.id}`}</a>
          <span className="muted">{` on ${run.target_id}, started ${age(run.started_epoch)}`}</span>
          {run.progress && <div className="muted small">{run.progress}</div>}
        </li>
      ))}
    </ul>
  );
}

// The soonest task and timer runs together, a task marked as one.
function UpcomingList({ timers, tasks }: { timers: TimerRow[]; tasks: TaskView[] }) {
  const next = [
    ...tasks.filter((task) => task.enabled && task.next_due !== null).map((task) => ({
      epoch: task.next_due!, task: true, name: `${task_label(task)} of ${task.owner}`, where: task.description,
    })),
    ...timers.filter((timer) => timer.next_epoch !== null).map((timer) => ({ epoch: timer.next_epoch!, task: false, name: timer.unit, where: `on ${timer.host}` })),
  ].sort((first, second) => first.epoch - second.epoch).slice(0, 8);
  if (next.length === 0) return <Empty title="Nothing scheduled." hint="Tasks show once a job has a schedule, and timers are read from each host's systemd." />;
  return (
    <ul className="plain-list">
      {next.map((item, index) => (
        <li key={index}>
          <strong title={stamp(item.epoch)}>{item.epoch <= now_seconds() ? "due now" : until(item.epoch)}</strong>{" "}
          {item.task && <Chip>task</Chip>}{item.task ? " " : null}
          <span>{item.name}</span><span className="muted">{` · ${item.where}`}</span>
        </li>
      ))}
    </ul>
  );
}

// ── Stored ───────────────────────────────────────────────────────────────────

// Every repository's history over the stored span, an empty one for any that fails to load.
async function fetch_histories(repositories: RepositorySummary[]): Promise<Map<string, History>> {
  const since = Math.floor(now_seconds() - stored_span_in_days * day_in_seconds);
  const histories = await Promise.all(repositories.map((repository) =>
    api<History>(`${repository_path(repository.id)}/history${query({ since })}`).catch((): History => ({ polls: [], archives: [] }))));
  return new Map(repositories.map((repository, index) => [repository.id, histories[index]]));
}

// Sums every repository's stored size per day, carrying each one's last reading forward over days it was not polled.
function StoredChart({ repositories, histories: by_repository }: { repositories: RepositorySummary[]; histories: Map<string, History> }) {
  const histories = repositories.map((repository) => by_repository.get(repository.id) ?? { polls: [], archives: [] });
  const days = new Set<number>();
  for (const history of histories) for (const poll of history.polls) days.add(day_start(poll.epoch));
  const ordered = [...days].sort((first, second) => first - second);
  const sums = (field: "deduplicated_size" | "original_size") => ordered.map((day): [number, number | null] => {
    let total = 0;
    for (const history of histories) {
      const last = history.polls.filter((poll) => poll.epoch < day + day_in_seconds && poll[field] !== null).at(-1);
      total += last?.[field] ?? 0;
    }
    return [day, total];
  });
  return (
    <LineChart title="All repositories" format={size} series={[
      { label: "original", color: "var(--series-1)", points: sums("original_size") },
      { label: "stored", color: "var(--series-3)", points: sums("deduplicated_size") },
    ]} />
  );
}
