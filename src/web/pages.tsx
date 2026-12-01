// X-Backups' page on X-App's base page: the overview, then hosts, repositories, sources, jobs, runs, schedules and
// events, each item's page under its row, and the configuration for an admin; Settings holds the users and backups.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { AppPage, AppPages } from "@x-tech-laboratories/x-app/app/web/app_page";

import { app } from "../app.ts";
import { use_chrome } from "./chrome.tsx";
import { data_sources } from "./dashboard_sources.ts";
import { default_dashboard } from "./default_dashboard.ts";
import { ArchiveView } from "./views/archive.tsx";
import { entity_title, EntityView } from "./views/entity_config.tsx";
import { HostsView, HostView } from "./views/hosts.tsx";
import { JobsView, JobView } from "./views/jobs.tsx";
import { NewRepositoryView } from "./views/new_repository.tsx";
import { ready_cards } from "./views/overview.tsx";
import { ConfigView, EventsView, SchedulesView } from "./views/pages.tsx";
import { RepositoriesView } from "./views/repositories.tsx";
import { RepositoryView } from "./views/repository.tsx";
import { RunsView, RunView } from "./views/runs.tsx";
import { SourcesView, SourceView } from "./views/sources.tsx";
import { GrantsEditor, words } from "./views/users.tsx";

// ── Pages ────────────────────────────────────────────────────────────────────

function RepositoryPage({ parts }: { parts: string[] }) {
  const [id, tab, archive] = parts;
  if (id && tab === "archives" && archive) return <ArchiveView id={id} name={archive} />;
  if (id) return <RepositoryView id={id} tab={tab ?? "overview"} />;
  return <RepositoriesView />;
}

function ConfigPage({ parts }: { parts: string[] }) {
  const [kind, name] = parts;
  if (kind === "new" && name) return <EntityView kind={name} name={null} />;
  if (kind && name) return <EntityView kind={kind} name={name} />;
  return <ConfigView />;
}

// A link to a run on the old Jobs page opens it on the Runs page; Jobs now lists the job definitions.
function JobsPage({ parts }: { parts: string[] }) {
  const [name] = parts;
  if (name && /^\d+$/.test(name)) {
    location.hash = `#/runs/${name}`;
    return null;
  }
  return name ? <JobView name={name} /> : <JobsView />;
}

export const pages: AppPage[] = [
  // The Overview is the dashboards each person arranges from the cards and data sets it offers.
  { id: "overview", label: "Overview", view: () => null, dashboard: { data_sources, ready_cards, initial: default_dashboard, place: "only" } },
  { id: "hosts", label: "Hosts", view: ([name]) => (name ? <HostView name={name} /> : <HostsView />), title: ([name]) => name ?? null },
  {
    id: "repositories", label: "Repositories", view: (parts) => <RepositoryPage parts={parts} />,
    title: ([id, tab, archive]) => (tab === "archives" && archive ? archive : (id ?? null)),
  },
  { id: "new-repository", label: "Add repository", in_sidebar: false, active_as: "repositories", view: () => <NewRepositoryView /> },
  { id: "sources", label: "Sources", view: ([name]) => (name ? <SourceView name={name} /> : <SourcesView />), title: ([name]) => name ?? null },
  { id: "jobs", label: "Jobs", view: (parts) => <JobsPage parts={parts} />, title: ([name]) => name ?? null },
  { id: "runs", label: "Runs", view: ([id]) => (id ? <RunView id={Number(id)} /> : <RunsView />), title: ([id]) => (id ? `Run #${Number(id)}` : null) },
  { id: "schedules", label: "Schedules", view: () => <SchedulesView /> },
  { id: "events", label: "Events", view: () => <EventsView /> },
  {
    id: "config", label: "Configuration", view: (parts) => <ConfigPage parts={parts} />,
    title: ([kind, name]) => (kind === "new" && name ? entity_title(name, null) : kind && name ? entity_title(kind, name) : null),
  },
];

// ── App ──────────────────────────────────────────────────────────────────────

export const backups_pages = {
  app,
  brand_icon: "icon.svg",
  pages,
  use_chrome,
  role_text: words.role_text!,
  access_text: words.access_text!,
  access_editor: GrantsEditor,
} satisfies AppPages;
