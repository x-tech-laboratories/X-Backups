// X-Backups held to the Application Standard's checks on its own define_app, which X-App runs.

import { conformance_findings } from "@x-tech-laboratories/x-app/app/conformance";
import { describe, expect, it } from "vitest";

import { app } from "../src/app.ts";

describe("the app", () => {
  it("breaks none of the standard's rules", () => {
    expect(conformance_findings(app)).toEqual([]);
  });

  it("keeps its sync port in X-App's range, at the old 7711 moved up by 20000", () => {
    expect(app.ports.peer).toBe(27711);
  });
});
