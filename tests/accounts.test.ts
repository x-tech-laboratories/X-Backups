import { describe, expect, it } from "vitest";

import { check_grants, has_role } from "../src/server/auth.ts";



describe("grants", () => {
  it("keeps each grant once and refuses anything but job and repository grants", () => {
    expect(check_grants([{ job: "web" }, { repository: "media" }, { job: "web" }])).toEqual([{ job: "web" }, { repository: "media" }]);
    expect(check_grants(null)).toBeNull();
    expect(() => check_grants(["orbit"])).toThrow("Grants must be");
    expect(() => check_grants([{ job: "orbit", repository: "orbit" }])).toThrow("Grants must be");
  });

  it("orders the roles", () => {
    expect(has_role("admin", "operator")).toBe(true);
    expect(has_role("viewer", "operator")).toBe(false);
  });
});

