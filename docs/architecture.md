---
title: Architecture
sidebar:
  order: 3
---

How X-Backups is built today. What is planned and not built yet is in the [roadmap](/roadmap/); how to use it is
in the [user guide](/user/).

X-Backups follows the X-Tech [Application Standard](https://x-tech-laboratories.github.io/standards/application/):
TypeScript run directly by Node 24, Fastify on the server, React on the page, SQLite through `node:sqlite`, shared
widgets and server pieces from [X-Libs](https://github.com/x-tech-laboratories/X-Libs) and styling from Halon.

## The shape of it

```
             browser page  ── /api, /api/stream (SSE) ──┐
   desktop and Android apps ── same, with a device token ┤
   AI client (MCP)         ── /api/mcp ─────────────────┤
   X-Monitor, Prometheus   ── /api/health, /metrics ────┤
                                                        ▼
  ┌──────────────────────────────── X-Backups server (one Node process) ───────────────────────────────┐
  │  config + sources ─► targets ─► poller ◄── scheduler        store (SQLite)       access + auth       │
  │                                   │                                                                  │
  │                                   ▼                                                                  │
  │                               agent hub ── built-in agent (the server's own machine)                 │
  └───────────────────────────────────┼──────────────────────────────────────────────────────────────────┘
                                      │  WebSocket /api/agent, dialled out by each agent
                     ┌────────────────┼────────────────┐
                     ▼                ▼                ▼
               agent on host A  agent on host B   agent on host C ── borg ── ssh:// ──► storage-only host
```

One Node process is the single place backups are defined, started and watched. It never runs borg itself: it builds
shell command lines and sends them to the agent on the host each command belongs to, then reads their output.

- `src/server/borg/` builds borg commands and reads their output, and runs nothing.
- The **agents** run the commands. Each managed host runs one; the server's own machine has one built in.
- The **store** keeps state and history in SQLite.
- The **poller** reads each target's state and runs its actions; the **scheduler** starts tasks when they fall due.
- **Fastify routes** expose all of it, and the **page** shows it.

## Entity model

The config describes four kinds of entity, and X-Backups derives two more:

- **Host:** one machine. A *managed* host runs an agent; a *storage-only* host only holds repositories reached through
  `borg serve` or a hosted service.
- **Repository:** a borg repository on a host, with its URL, passphrase, quota and borg version, and its own tasks:
  compact and repository check.
- **Source:** paths and excludes on one managed host.
- **Job:** any number of sources to any number of repositories, with retention, compression, archive naming and
  freshness limits, and its tasks: backup, prune, archive check and restore canary.
- **Target** (derived): one per job, source host and repository, named `job:host:repository`. It holds status and
  freshness, and is what the poller watches. A repository no job writes to is a target of its own, still watched.
- **Task** and **run:** a task is a step of a job or a repository with its own schedule; a run is one execution of a
  task, or of an action started by hand.

Sources on one host go into one archive named `{prefix}-{host}-{time}`, and prune and freshness read only archives of
that name, so targets sharing a repository stay apart. Compact and the repository check act on the whole repository,
so only the target polling from the repository's `poll_via` host offers them.

An older flat entry, holding every field at once, still loads: it expands into one host, repository, source and job of
its name and keeps its name as its target and archive prefix.

## Source layout

X-Backups runs on X-App's base app. `src/app.ts` is its `define_app`: its name, ports (the web server on 7710, the
sync port 27711 that X-App's range of 10000 to 32767 asks for), state database and backups, and its REST routes as one
route table, `borg`, which MCP and OpenAPI reach as calls. Its server is the only copy of its data, so nothing syncs
and nothing listens on the sync port, and the desktop and phone apps are portals onto it.

```
src/
  app.ts             the define_app every part runs from
  server/            the server on X-App's run_server
    main.ts          starts run_server with X-Backups' services and routes
    services.ts      starts the config's sources, the store, the agent hub, the poller and the scheduler
    routes.ts        the routes X-Backups adds beside the base's, with the rule saying what each needs
    app.ts           the REST routes themselves
    config.ts        reads and checks entities, expands jobs into targets, defines every config field
    sources.ts       combines the declared file with the page's config.json by config mode
    store.ts         the SQLite store and its migrations
    poller.ts        polls targets and runs their actions on agents
    scheduler.ts     starts each task when it falls due
    schedule.ts      parses and describes schedules: durations, presets, times of day, cron
    auth.ts          which routes are open, and who acted, for the events
    health.ts        ok, warning or critical per repository, with reasons, ages and a 30-day calendar
    metrics.ts       Prometheus text for /metrics
    map.ts           the backup flow drawn on the Overview
    timers.ts        reads a host's systemd backup timers
    borg/            one borg repository: commands, output readers, actions, checks
    agents/          the agent hub, per-host tokens
  agent/             the agent each managed host runs
  shared/            the route table, the names it offers, and the agent protocol
  web/               the React page on X-App's render_app
    pages.tsx        the pages in the sidebar, each item's page under its row
    dashboard_data.ts   the Overview's data sets: repositories, runs, hosts and their history as rows
    dashboard_sources.ts how each data set is loaded
    default_dashboard.ts the dashboard the Overview starts with
    chrome.tsx       the search, the runs in progress and the stream's state around the pages
    views/           one file per page
  main/, preload/    the desktop app, one call each to X-App's run_desktop and run_preload
config/              the TypeScript, Vite, Electron, Vitest and electron-builder configs, from X-App's presets
tests/               one *.test.ts per behaviour, mirroring src/
nix/                 the flake on X-App's Nix lib, agent-package.nix, borg2.nix, module.nix, agent-module.nix
```

## Config

`config.ts` reads `hosts`, `repositories`, `sources` and `jobs`, checks every field against `borg_fields` (the one
list of config fields, which the page's config form is also built from), cross-references them, applies the file's
top-level `defaults`, and compiles each job into its targets. Each target becomes the `BorgRepository` the poller
drives.

`sources.ts` reads two files: the declared one named by `X_BACKUPS_CONFIG`, which the NixOS module writes, and a
page-managed `config.json` in `X_BACKUPS_STATE_DIR`. `X_BACKUPS_CONFIG_MODE` decides how they combine:

- `declarative`: only the declared file counts and the page edits nothing.
- `mixed`: the declared entities are locked, and the page may add its own.
- `page`: the declared file is optional.

A declared entity shadows a page one of the same kind and name. Saving from the page applies at once: the poller adds,
replaces or drops targets without a restart. Passphrases typed on the page are written once into
`passphrases/<name>` (mode 0600) and never sent back.

## Agents

The agent is X-Libs' agent with X-Backups' protocol on top (`src/shared/agent_protocol.ts`): each task is a shell
command line, and the agent also answers `health` with its host's load, memory and root filesystem use.

- The agent dials the server's `/api/agent` WebSocket, so a host needs no open port, and dials again whenever the
  connection drops.
- It logs in with its host's ed25519 key: it names its host in the `X-Backups-Agent-Host` header, the server sends a
  nonce, and the agent's hello carries its signature of `x-backups-agent-v1|<host>|<nonce>`, checked against the
  host's declared `agent_public_key`. A host with no declared key logs in with a token issued on the page, of which
  only a digest is kept. A host with a key refuses tokens.
- A long run (backup, prune, check, compact, restore, delete, purge) keeps going on the agent across a dropped
  connection or a restart of either side. The agent keeps its output in its state folder, and the server follows it
  from the last sequence number it read. While the agent is away the run shows as waiting; a run the agent no longer
  knows is marked lost.
- The URL must be `wss://`, since passphrases travel over it; `ws://` is accepted only to the agent's own machine.
- The server's own machine is the managed host with no `address`, run by an X-Libs `LocalAgent` inside the server
  whose long runs keep their output under the state folder.

`hub.ts` holds the agents by host name, adds the token store and health samples, and is what the poller sends
commands through.

## Borg

`src/server/borg/repository.ts` is one repository watched and driven on its host's agent, with borg 1 or borg 2 as
`borg_version` says.

- **A poll** lists archives as JSON, plus `borg info --json` when `collect_stats` is on, as separate commands run one
  after another so they never fight over borg's cache lock. It also reads check freshness, the restore canary, free
  space by `df` for a local repository, and the host's timers. A borg error, an empty repository or a newest archive
  past `max_age` is failed; an unreachable host, missing borg, an unreadable repository, a lock borg gave up on or
  unreadable output is unavailable.
- **Actions** each have one method that builds the command and one that reads the result: Run Backup, Dry Run, Verify
  Restore, Check, Compact, Prune Preview, Prune, Purge Preview, Purge Excluded and Break Lock, plus browsing,
  diffing, restoring, downloading and deleting archives. The long ones are `LongRunPlan`s the agent keeps going.
- **The passphrase** never appears on a command line: the shell reads it once from stdin into a variable, and each
  borg call gets it piped in with `BORG_PASSPHRASE_FD=0`, so no process list shows it, under sudo too.
- **Preflight** checks such as `skip_while_active`, a job lock and `systemd-inhibit` while a backup runs are wrapped
  around each run in `shell.ts`.
- **Downloads** stream a file through `extract --stdout`, or folders and picks as a gzipped `export-tar`.
  A download holds borg's lock, so it is refused while a run is going,
  and it is stopped when its host's next backup timer is due, so that timer's backup does not fail waiting on the lock.

`parsing.ts` holds the pure readers for borg's JSON and text output, `checks.ts` reads check freshness and the
canary verdict, and `types.ts` the shapes all of them share, from `Command` to `RepositoryState`.

## Polling and scheduling

`poller.ts` polls each target at startup, then on its `interval` (an hour by default), and every ten seconds while one
of its runs is going, with at most one poll per target at a time. A host's targets are polled again as soon as its
agent connects.

`scheduler.ts` starts tasks when they fall due, through the poller's action paths, so every run is recorded under its
task id (`job:<name>:<kind>` or `repository:<name>:<kind>`, with a check's kind after it).

- When a task is next due comes from the store: the start of its newest run on each target, or of an action of the
  same kind started by hand; for a task `after: "backup"`, the end of the newest successful backup. A restart picks up
  where it left off.
- A task never run on a duration is due at once; one never run on a calendar schedule waits for its next time, so
  checks taken over from another tool keep their days.
- One run goes at a time on a repository, and on one job's targets from one host; the rest queue. A task whose agent
  is away waits and runs once when it connects. A start that is refused or skipped tries again after ten minutes.
- Enable, disable and Run now from the page are kept in `task_overrides`, over the declared config.

`schedule.ts` reads durations (`30m`, `1h30m`), presets, `daily HH:MM`, `weekly <day> HH:MM` and five-field cron
lines, in `X_BACKUPS_TIMEZONE` or the server's zone, and describes each in words with its next times.

## Store

`store.ts` keeps one SQLite file under `X_BACKUPS_STATE_DIR`. Each row sits beside the host, job and repository its
target is built from.

| Table                                   | Holds                                                         |
| :-------------------------------------- | :------------------------------------------------------------ |
| `repository_states`                     | each target's latest typed state                              |
| `polls`                                 | poll history: sizes, archive counts, check and canary results |
| `archives`                              | archives seen per target                                      |
| `runs`, `run_output`                    | every run and its output                                      |
| `events`                                | the event log                                                 |
| `timers`, `timer_runs`, `timer_upcoming` | host systemd timers, their runs and missed runs, the coming week |
| `host_samples`                          | agent health samples                                          |
| `agent_tokens`                          | digests of hosts' agent tokens                                |
| `task_overrides`, `task_first_seen`     | the page's enable and disable, and when each calendar task first appeared |

The database is backed up
once a day into `<X_BACKUPS_STATE_DIR>/backups` by X-Libs' SQLite backups, keeping 14; a restore picked in Settings is
staged beside the database and taken in before the store opens on the next start.

## Access and sign-in

An install has one owner, with no other users, roles or grants and no Users page (X-App's `server/account_store` and
`server/account_sign_in`). Signing in, Settings → Your account, second factors, sessions, API tokens, OIDC and
reverse-proxy sign-in are X-App's base app, the accounts kept in `accounts.db` beside the state database. The owner
signs in with the password whose hash is in `X_BACKUPS_PASSWORD_HASH_FILE` (`owner_password`); a bare hash or an
older `name:hash` line both load, and single sign-on or a trusted proxy lets in only the name the config's
`admin_name` gives (`admin` unless set). Tokens stay for devices, programs and MCP.

`auth.ts` says what each of X-Backups' routes needs: `/api/health` and `/api/agent` are open, every other route needs
the owner's session or a token, and `/metrics` takes either. A read-only token makes only GET requests, as X-App
checks. The base decides its own paths: its calls, its change feed at `/api/events`, MCP, and the state database's
backups under `/api/backups/`. `actor` names who acted in the events and running downloads: the owner, a device, a
program, or a declared token by its name. Every route shows everything, and the change stream reaches every page.

## Health, metrics and MCP

- `health.ts` turns each repository's state into ok, warning or critical with its reasons, from `max_age`,
  `warn_age` and the check and canary ages, naming each failed or overdue check from the problems the last poll
  recorded. `/api/health` reports the worst and answers 503 when critical.
- `metrics.ts` writes the repositories' state in Prometheus' text format at `/metrics`.
- The route table (`src/shared/backups_api.ts`) offers the API as MCP tools at `/api/mcp` and documents it in
  `/api/openapi.json`. Each tool runs its route inside the server as the caller, so it sees and may do exactly what
  the page lets them, a read-only token only reading. Downloads, agent tokens and config editing stay on the page;
  the base adds its backup tools.

## The page

`src/web/main.tsx` starts X-App's `render_app`, which draws the sign-in or, in a portal, Connections, the shell and
Settings, and routes between X-Backups' pages by the URL's hash (`src/web/pages.tsx`): Overview, the page dashboards
X-App draws from the data sets in `dashboard_data.ts` (loaded by `dashboard_sources.ts`), the cards `views/overview.tsx`
draws itself (tiles, needs-attention list, the backup map drawn with X-App's `FlowMap`) and the dashboard each person
starts with in `default_dashboard.ts`; Hosts, Repositories with tabs, an archive page
with Changes and Files tabs, Sources, Jobs, Runs, Schedules, Events and Configuration, with the search and the runs in
progress in the top bar (`src/web/chrome.tsx`). Settings is X-App's Settings page: the theme, Connections, Your account
with its tokens, the state database's backups and Daemon settings; there is no Users page.

Pages draw with X-App's React widgets and Halon's tokens and styles; `app.css` holds layout only. Each request goes
through `page().fetch`, the server's own routes on every host. In a browser one server-sent event stream,
`/api/stream`, carries run state and output, poll results and config changes; the
page refetches after a reconnect and polls only while the stream is down and the tab is visible. The event log is at
`/api/events/history`, since the base's change feed answers at `/api/events`.

## Desktop and Android apps

The desktop app (Electron) and the Android app (Capacitor) draw the same `src/web` page as X-App's portals
(`desktop: "portal"`, `phone: "portal"`): X-Backups' server belongs on one host, where it reaches the agents, so
neither app runs a server of its own. Settings → Connections adds a server by its address, name and password, which
signs the device in for a token of its own; the app opens there until a server is chosen. Their requests go to the
chosen server with that token, the desktop's through its main process so the page never sees a token, and they
refresh on the base's change feed in place of `/api/stream`, which needs a browser's own sign-in. An archive download
is fetched and saved as a file rather than followed as a link.

## Packaging

The flake exposes:

The flake lives in `nix/`, reached as `github:x-tech-laboratories/X-Backups?dir=nix`.

- `packages.default`: the server and the built page, from X-App's Nix lib, its npm packages read from
  `package-lock.json`, so there is no deps hash to update.
- `packages.agent`: the agent alone.
- `packages.borg2`: the borg 2 beta, as `borg2`, to sit beside borg 1.
- `nixosModules.default`: the server as a systemd service with `DynamicUser`, a state folder, passphrase files loaded
  as credentials, and hosts, repositories, sources and jobs declared as Nix attributes and written out as the JSON
  config, beside the base app's own keys (the state database, its backups, the owner's name for single sign-on and the proxy sign-in).
  With `configMode` declarative, a job naming an undeclared source or repository fails evaluation.
  `KillMode=process` keeps the built-in agent's runs going when the server restarts.
- `nixosModules.agent`: the agent as the system user `x-backups-agent`, with sudo allowed, its state in
  `/var/lib/x-backups-agent` and the system CA bundle trusted through `NODE_EXTRA_CA_CERTS`.

## Tests

`tests/` holds one `*.test.ts` per behaviour, run by Vitest. `tests/borg/testing.ts` gives a repository in-memory
stores and a cycle driver, so it is exercised without a host or a database; `tests/agents/` has a fake agent for the
server's side and runs the real agent against the hub;
`tests/app.test.ts` drives the routes on X-App's own server with Fastify's `inject` (`tests/helpers/backups_app.ts`),
and `tests/server_process.test.ts` starts the server as its command does. CI runs X-App's actions: build, tests and
lint on every push and pull request, and on every push to main the desktop AppImage and Flatpak and the Android APK,
released as the latest GitHub release.

## Settled decisions

- **2026-10-26:** X-Backups aims to do at least what each other borg tool does, including what was once out of scope.
- **2026-10-29:** agents replace SSH, written in TypeScript in this repository; the NixOS module declares hosts,
  repositories, sources and jobs; X-Backups starts every backup itself.
- **2026-12-16:** one owner per install, as X-App and the Application Standard have it: the viewer, operator and admin
  roles, per-job grants and the Users page are gone; tokens for devices, agents and MCP stay. The sync port moved from
  7711 to 27711, into X-App's range.
- X-Backups keeps no version history of its items, which the Application Standard asks of apps whose users edit items:
  its entities come from the config, and the rest is polls, runs and events, which are a log.
