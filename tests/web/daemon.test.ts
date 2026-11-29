import { afterEach, describe, expect, it, vi } from "vitest";

// The page picks its host when the module loads, so each test loads it afresh on the window it sets up.
let native = false;
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => native } }));

async function load(window_fields: Record<string, unknown> = {}) {
  vi.resetModules();
  vi.stubGlobal("window", { setTimeout, clearTimeout, ...window_fields });
  return await import("../../src/web/daemon.ts");
}

afterEach(() => {
  native = false;
  vi.unstubAllGlobals();
});

describe("in a browser", () => {
  it("sends requests to the daemon that served the page", async () => {
    const fetch = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetch);
    const daemon = await load();

    expect(daemon.host).toBe("browser");
    expect(daemon.is_portal).toBe(false);
    expect(daemon.connections).toBeNull();
    expect(daemon.certificates).toBeUndefined();
    await daemon.daemon_fetch("/api/runs");
    expect(fetch).toHaveBeenCalledWith("/api/runs", undefined);
  });

  it("follows the change stream with an EventSource and closes it when stopped", async () => {
    const sources: { url: string; close: ReturnType<typeof vi.fn>; onmessage?: (message: { data: string }) => void; onopen?: () => void }[] = [];
    vi.stubGlobal("EventSource", class {
      close = vi.fn();
      onmessage?: (message: { data: string }) => void;
      onopen?: () => void;
      readonly url: string;
      constructor(url: string) {
        this.url = url;
        sources.push(this);
      }
    });
    const daemon = await load();
    const on_message = vi.fn();
    const on_open = vi.fn();

    const stop = daemon.follow_daemon_stream("/api/stream", { on_open, on_message, on_error: vi.fn() });
    sources[0]!.onopen?.();
    sources[0]!.onmessage?.({ data: "{\"a\":1}" });
    stop();

    expect(sources[0]!.url).toBe("/api/stream");
    expect(on_open).toHaveBeenCalled();
    expect(on_message).toHaveBeenCalledWith("{\"a\":1}");
    expect(sources[0]!.close).toHaveBeenCalled();
  });

  it("has no daemon to change", async () => {
    const daemon = await load();
    const stop = daemon.on_daemon_changed(vi.fn());

    expect(() => stop()).not.toThrow();
  });
});

describe("save_from_daemon", () => {
  function stub_document() {
    const anchor = { href: "", download: "", click: vi.fn() };
    vi.stubGlobal("document", { createElement: () => anchor });
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:file", revokeObjectURL: vi.fn() }));
    return anchor;
  }

  it("saves the file under the name the daemon gives it", async () => {
    vi.stubGlobal("fetch", async () => new Response("data", { headers: { "content-disposition": "attachment; filename*=UTF-8''my%20archive.tar" } }));
    const anchor = stub_document();
    const daemon = await load();

    await daemon.save_from_daemon("/api/archives/1/download");

    expect(anchor.download).toBe("my archive.tar");
    expect(anchor.href).toBe("blob:file");
    expect(anchor.click).toHaveBeenCalled();
  });

  it("names a file the daemon leaves unnamed", async () => {
    vi.stubGlobal("fetch", async () => new Response("data"));
    const anchor = stub_document();
    const daemon = await load();

    await daemon.save_from_daemon("/api/file");

    expect(anchor.download).toBe("download");
  });

  it("says why the daemon refused, or its status when it gives no reason", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ error: "No such archive" }, { status: 404 }));
    const daemon = await load();
    await expect(daemon.save_from_daemon("/api/x")).rejects.toThrow("No such archive");

    vi.stubGlobal("fetch", async () => new Response("not json", { status: 500 }));
    const again = await load();
    await expect(again.save_from_daemon("/api/x")).rejects.toThrow("The daemon answered 500.");
  });
});

describe("in the desktop app", () => {
  function desktop_window() {
    const listeners = new Map<string, (value: unknown) => void>();
    const x_backups = {
      http_fetch: vi.fn(async () => ({ status: 200, status_text: "OK", headers: [["content-type", "text/plain"]], body: new TextEncoder().encode("from main") })),
      http_stream: vi.fn(),
      http_stream_cancel: vi.fn(),
    };
    const x_backups_events = {
      on: vi.fn((name: string, handler: (value: unknown) => void) => {
        listeners.set(name, handler);
        return () => listeners.delete(name);
      }),
    };
    return { fields: { x_backups, x_backups_events, x_certificates: { trusted: vi.fn() } }, listeners, x_backups };
  }

  it("is a portal whose connections and certificates are the main process's", async () => {
    const { fields } = desktop_window();
    const daemon = await load(fields);

    expect(daemon.host).toBe("desktop");
    expect(daemon.is_portal).toBe(true);
    expect(daemon.connections).toBe(fields.x_backups);
    expect(daemon.certificates).toBe(fields.x_certificates);
  });

  it("asks the main process to send each request on", async () => {
    const { fields, x_backups } = desktop_window();
    const daemon = await load(fields);

    await daemon.daemon_fetch("http://localhost/api/runs").catch(() => null);

    expect(x_backups.http_fetch).toHaveBeenCalled();
  });

  it("hears when the user picks another daemon", async () => {
    const { fields, listeners } = desktop_window();
    const daemon = await load(fields);
    const listener = vi.fn();

    const stop = daemon.on_daemon_changed(listener);
    listeners.get("daemon_changed")?.(null);
    stop();

    expect(listener).toHaveBeenCalled();
    expect(listeners.has("daemon_changed")).toBe(false);
  });
});

describe("on Android", () => {
  function stub_storage() {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    });
  }

  it("is a portal that keeps its own list of daemons", async () => {
    native = true;
    stub_storage();
    const daemon = await load();

    expect(daemon.host).toBe("android");
    expect(daemon.is_portal).toBe(true);
    expect(daemon.connections).not.toBeNull();
    expect(typeof daemon.on_daemon_changed(vi.fn())).toBe("function");
  });

  it("refuses a request before a daemon is chosen", async () => {
    native = true;
    stub_storage();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const daemon = await load();

    await expect(daemon.daemon_fetch("/api/runs")).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});
