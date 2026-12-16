// @vitest-environment jsdom
import { set_page_api } from "@x-tech-laboratories/x-app/app/web/page";
import { afterEach, describe, expect, it, vi } from "vitest";

import { daemon_fetch, host, is_portal, save_from_daemon } from "../../src/web/daemon.ts";
import { backups_pages, pages } from "../../src/web/pages.tsx";

afterEach(() => vi.unstubAllGlobals());

function page_on(page_host: "web" | "desktop" | "android", fetch: typeof globalThis.fetch) {
  set_page_api({ host: page_host, calls: {} as never, device: null, backups: null, fetch, on_change: () => () => undefined });
}

const page_of = (id: string) => pages.find((page) => page.id === id)!;
const view_name = (id: string, parts: string[]) => {
  const view = page_of(id).view(parts) as { type?: { name?: string } } | null;
  return view?.type?.name ?? null;
};

describe("the pages", () => {
  it("open each item's page under its row, and the list without one", () => {
    expect(view_name("hosts", [])).toBe("HostsView");
    expect(view_name("hosts", ["orbit"])).toBe("HostView");
    expect(view_name("sources", [])).toBe("SourcesView");
    expect(view_name("sources", ["home"])).toBe("SourceView");
    expect(view_name("runs", [])).toBe("RunsView");
    expect(view_name("runs", ["12"])).toBe("RunView");
    expect(view_name("schedules", [])).toBe("SchedulesView");
    expect(view_name("events", [])).toBe("EventsView");
    expect(view_name("new-repository", [])).toBe("NewRepositoryView");
  });

  it("give the Overview to the dashboards each person arranges, starting from its own", () => {
    const { dashboard } = page_of("overview");
    expect(dashboard?.place).toBe("only");
    expect(dashboard?.initial?.().name).toBe("Overview");
    expect(dashboard?.ready_cards?.map((kind) => kind.name)).toContain("attention");
  });

  it("name the window after the item shown", () => {
    expect(page_of("hosts").title!(["orbit"])).toBe("orbit");
    expect(page_of("hosts").title!([])).toBeNull();
    expect(page_of("runs").title!(["12"])).toBe("Run #12");
    expect(page_of("repositories").title!(["vault", "archives", "nightly-2026"])).toBe("nightly-2026");
    expect(page_of("repositories").title!(["vault"])).toBe("vault");
    expect(page_of("jobs").title!(["nightly"])).toBe("nightly");
    expect(page_of("sources").title!([])).toBeNull();
    expect(page_of("config").title!([])).toBeNull();
    expect(page_of("config").title!(["hosts", "orbit"])).toEqual(expect.any(String));
    expect(page_of("config").title!(["new", "jobs"])).toEqual(expect.any(String));
  });

  it("keep the old Settings routes' editor under Configuration and a moved run under Runs", () => {
    const config = page_of("config").view(["hosts", "orbit"]) as { props: { parts: string[] } };
    expect(config.props.parts).toEqual(["hosts", "orbit"]);
    expect(page_of("new-repository")).toMatchObject({ in_sidebar: false, active_as: "repositories" });
  });

  it("have no Users page or role words, since an install has one owner", () => {
    expect(backups_pages.pages.map((page) => page.id)).not.toContain("users");
    expect(backups_pages).not.toHaveProperty("role_text");
    expect(backups_pages).not.toHaveProperty("access_editor");
  });
});

describe("where the page's requests go", () => {
  it("sends them to the server through the host's fetch, a browser's own or a portal's", async () => {
    const fetch = vi.fn(async () => new Response("[]"));
    page_on("android", fetch);

    await daemon_fetch("/api/runs");

    expect(fetch).toHaveBeenCalledWith("/api/runs", undefined);
    expect(is_portal()).toBe(true);
    expect(host()).toBe("android");
    page_on("web", fetch);
    expect(is_portal()).toBe(false);
  });

  it("saves a download under the name the server gives it, and says why the server refused", async () => {
    const anchor = { href: "", download: "", click: vi.fn() };
    vi.spyOn(document, "createElement").mockReturnValue(anchor as never);
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:file", revokeObjectURL: vi.fn() }));
    page_on("desktop", vi.fn(async () => new Response("data", { headers: { "content-disposition": "attachment; filename*=UTF-8''home%20folder.tar" } })));

    await save_from_daemon("/api/repositories/vault/download");

    expect(anchor.download).toBe("home folder.tar");
    expect(anchor.click).toHaveBeenCalled();
    page_on("desktop", vi.fn(async () => Response.json({ error: "No such archive" }, { status: 404 })));
    await expect(save_from_daemon("/api/x")).rejects.toThrow("No such archive");
  });
});
