// What X-Backups shows around its pages on the base app's page: the search and the runs in progress in the top bar,
// whether the change stream is live under the sidebar, and who is signed in, read once before any page draws.

// ── Imports ──────────────────────────────────────────────────────────────────

import type { AppChrome } from "@x-tech-laboratories/x-app/app/web/app_page";
import { stamp } from "@x-tech-laboratories/x-app/web/format";
import { StatusPill } from "@x-tech-laboratories/x-app/web/react/badges";
import { Suggestions } from "@x-tech-laboratories/x-app/web/react/suggestions";
import { link } from "@x-tech-laboratories/x-app/web/router";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { api, query, type Run, type SearchResults } from "./api.ts";
import { connect, stream_up } from "./live.ts";
import { load_me, me } from "./session.ts";
import { use_changes } from "./ui.tsx";

// ── Who is signed in ─────────────────────────────────────────────────────────

// Reads who is signed in once, so views show only what that role may do, and follows the server's changes after.
function SignedIn({ children }: { children: ReactNode }) {
  const [ready, set_ready] = useState(me() !== null);
  useEffect(() => {
    if (ready) return;
    void load_me().then(() => {
      set_ready(true);
      connect();
    }, () => set_ready(true));
  }, [ready]);
  return ready ? children : null;
}

// ── Runs in progress ─────────────────────────────────────────────────────────

function RunningChip() {
  const [runs, set_runs] = useState<Run[]>([]);

  const update = () => void api<Run[]>(`/api/runs${query({ state: "running", limit: 100 })}`).then(set_runs, () => {});
  useEffect(update, []);
  use_changes((changes) => {
    if (changes === null || changes.some((change) => change.kind === "run")) update();
  });

  if (runs.length === 0) return null;
  const [first] = runs;
  return (
    <a className="chip chip-info running-chip" href={runs.length === 1 ? link(["runs", String(first.id)]) : link(["runs"], { state: "running" })}>
      {runs.length === 1 ? `${first.kind} running on ${first.target_id}` : `${runs.length} runs in progress`}
    </a>
  );
}

// ── Stream state ─────────────────────────────────────────────────────────────

// Whether the change stream is up, at the foot of the sidebar.
function StreamState() {
  const [up, set_up] = useState<boolean | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => set_up(stream_up()), 2000);
    return () => clearTimeout(timer);
  }, []);
  use_changes(() => set_up(stream_up()));
  if (up === null) return null;
  return (
    <div className="stream-state" role="status">
      <StatusPill tone={up ? "good" : "warn"} busy={!up} label={up ? "Live" : "Reconnecting; refreshing every 15 s"} />
    </div>
  );
}

// ── Search ───────────────────────────────────────────────────────────────────

interface Found {
  kind: "repository" | "archive";
  key: string;
  text: string;
  detail: string | null;
  href: string;
}

// The repositories and archives whose names hold the text.
async function find(text: string): Promise<Found[]> {
  if (!text) return [];
  const answer = await api<SearchResults>(`/api/search${query({ q: text })}`).catch(() => null);
  if (answer === null) return [];
  return [
    ...answer.repositories.map((repository): Found => ({
      kind: "repository", key: `repository-${repository.id}`, text: repository.name, detail: null, href: link(["repositories", repository.id]),
    })),
    ...answer.archives.map((archive): Found => ({
      kind: "archive", key: `archive-${archive.target_id}-${archive.name}`, text: archive.name, detail: `in ${archive.target_id}, ${stamp(archive.epoch)}`,
      href: link(["repositories", archive.target_id, "archives", archive.name], { tab: "changes" }),
    })),
  ];
}

function Search() {
  const [text, set_text] = useState("");
  const [wanted, set_wanted] = useState("");
  const timer = useRef<number | undefined>(undefined);

  // The server is asked once typing pauses.
  function typed(value: string): void {
    set_text(value);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => set_wanted(value.trim()), 200);
  }

  function picked(item: Found): void {
    set_text("");
    set_wanted("");
    location.hash = item.href;
  }

  return (
    <div className="search" role="search">
      <Suggestions value={wanted} source={find} key_of={(item) => item.key} label="Search results" on_take={picked}
        render={(item) => <><span className="chip">{item.kind}</span> {item.text}</>} detail={(item) => item.detail}>
        {(field) => (
          <input {...field} id="search" type="search" placeholder="Search repositories and archives" aria-label="Search repositories and archives"
            autoComplete="off" value={text} onChange={(event) => typed(event.currentTarget.value)} />
        )}
      </Suggestions>
    </div>
  );
}

// ── Chrome ───────────────────────────────────────────────────────────────────

export function use_chrome(): AppChrome {
  return {
    tools: <><Search /><RunningChip /></>,
    sidebar: <StreamState />,
    around: (view) => <SignedIn>{view}</SignedIn>,
  };
}
