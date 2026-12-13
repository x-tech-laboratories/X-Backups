// X-Backups' own badges on the shared ones, the theme choice, and the hook a view listens to the server's changes with.

import { MonitorBadge, monitor_status_words, state_words, WordBadge, type StateWord, type Tone } from "@x-tech-laboratories/x-app/web/react/badges";
import { LevelBadge as SharedLevelBadge } from "@x-tech-laboratories/x-app/web/react/events_list";
import { theme_choice } from "@x-tech-laboratories/x-app/web/theme";
import { useEffect, useRef } from "react";
import type { Change, EventLevel, Level, Run, RunState, Status } from "./api.ts";
import { on_changes } from "./live.ts";

// ── Theme ────────────────────────────────────────────────────────────────────

// The light, dark or system theme this browser keeps for X-Backups.
export const theme = theme_choice("x-backups-theme");

// ── Badges ───────────────────────────────────────────────────────────────────

// A status's tone, the same as its word in X-App's shared vocabulary, so a tile and its badge agree.
export function status_tone(status: Status | null): Tone {
  return (status === null ? undefined : state_words[monitor_status_words[status]][1]) ?? "none";
}

// A status in X-App's shared words; one never polled is Not checked.
export function StatusBadge({ status }: { status: Status | null }) {
  return <MonitorBadge status={status} />;
}

const run_words: Record<RunState, StateWord> = { running: "running", succeeded: "succeeded", warning: "warning", failed: "failed", cancelled: "cancelled" };

export function RunBadge({ state }: { state: RunState }) {
  return <WordBadge word={run_words[state]} />;
}

// A run's state, or what keeps it from going: waiting for its host's agent, or lost when the agent no longer knew it.
export function RunStateBadge({ run }: { run: Pick<Run, "state" | "condition"> }) {
  if (run.condition === "waiting_for_agent") return <WordBadge word="waiting" detail="Its host's agent is away; the run carries on there and is followed again when it connects" />;
  if (run.condition === "lost") return <WordBadge word="lost" detail="The agent no longer knew this run, so its outcome is unknown" />;
  return <RunBadge state={run.state} />;
}

const health_words: Record<Level, StateWord> = { ok: "ok", warning: "warning", critical: "failed" };

// How healthy a job or a target is, as the server judges it.
export function HealthBadge({ level, detail }: { level: Level | null; detail?: string }) {
  if (level === null) return <WordBadge word="none" text="No targets" detail={detail} />;
  return <WordBadge word={health_words[level]} detail={detail} />;
}

// A log level as X-App's shared word for it.
export function LevelBadge({ level }: { level: EventLevel }) {
  return <SharedLevelBadge level={level} />;
}

// ── Changes ──────────────────────────────────────────────────────────────────

// Calls the latest listener with each batch of changes from the server's stream while the component is shown.
export function use_changes(listener: (changes: Change[] | null) => void): void {
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => on_changes((changes) => latest.current(changes)), []);
}
