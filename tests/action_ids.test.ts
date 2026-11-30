import { describe, expect, it } from "vitest";

import { actions } from "../src/server/app.ts";
import { CHECK_KINDS } from "../src/server/borg/checks.ts";
import { entity_kinds } from "../src/server/config.ts";
import { action_ids, check_kinds, config_kinds } from "../src/shared/action_ids.ts";

describe("the route table's names", () => {
  it("are the server's own actions, check kinds and config kinds", () => {
    expect([...action_ids].sort()).toEqual(Object.keys(actions).sort());
    expect([...check_kinds].sort()).toEqual(Object.keys(CHECK_KINDS).sort());
    expect([...config_kinds].sort()).toEqual([...entity_kinds].sort());
  });
});
