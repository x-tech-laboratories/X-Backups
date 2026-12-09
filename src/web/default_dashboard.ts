// The dashboard the Overview starts with, and goes back to on Reset: the fleet at a glance, what needs attention, how
// the week's runs went, what is backed up where, backup ages and storage, each target's health and last 30 days, activity, host health, what runs now and
// next, what is stored over time, and every target.

import { new_chart_card, type ChartCard, type Dashboard, type DashboardCard, type DashboardPlace, type DataSet } from "@x-tech-laboratories/x-app/dashboard";
import { runs_set } from "./dashboard_data.ts";

const last_week = { count: 7, unit: "day" } as const;

function chart(id: string, title: string, data_set: DataSet, changes: Partial<ChartCard>): ChartCard {
  return { ...new_chart_card(id, data_set), title, ...changes };
}

const ready = (name: string): DashboardCard => ({ id: name, kind: "ready", name });

const finished = { op: "and", children: [{ field: "state", op: "not_is", value: "running" }] } as const;

// Each card with its width and height in cells, in reading order; a row holds twelve cells.
const cards: [card: DashboardCard, width: number, height: number][] = [
  [ready("tiles"), 12, 5],
  [ready("attention"), 6, 8],
  [chart("outcomes", "Run outcomes, last 7 days", runs_set, { group_by: "state", period: last_week, filter: finished, view: "donut" }), 6, 8],
  [chart("runs_per_day", "Runs per day", runs_set, { group_by: "started", bucket: "day", split_by: "state", period: last_week, view: "stacked_bars" }), 12, 6],
  [ready("map"), 12, 10],
  [ready("backup_ages"), 6, 7],
  [ready("storage"), 6, 7],
  [ready("backup_health"), 12, 7],
  [ready("calendar"), 12, 7],
  [ready("activity"), 12, 7],
  [ready("host_health"), 12, 5],
  [ready("running"), 6, 5],
  [ready("stored"), 6, 7],
  [ready("next_up"), 6, 5],
  [ready("targets"), 12, 10],
];

const columns = 12;

// The cards laid out left to right, a new row starting when the next card does not fit.
function places_of(sized: typeof cards): DashboardPlace[] {
  let x = 0;
  let y = 0;
  let row_height = 0;
  return sized.map(([card, w, h]) => {
    if (x + w > columns) {
      x = 0;
      y += row_height;
      row_height = 0;
    }
    const place = { id: card.id, x, y, w, h };
    x += w;
    row_height = Math.max(row_height, h);
    return place;
  });
}

export function default_dashboard(): Dashboard {
  return { id: "overview", name: "Overview", cards: cards.map(([card]) => card), places: places_of(cards) };
}
