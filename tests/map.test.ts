import { describe, expect, it } from "vitest";
import { parse_config } from "../src/server/config.ts";
import { backup_map, map_entry, repo_location } from "../src/server/map.ts";

describe("repo_location", () => {
  it("reads the host and path of an ssh URL", () => {
    expect(repo_location("ssh://borg@hearth.lan/Storage/Files/Backups/Laptop/Borgmatic")).toEqual({ host: "hearth.lan", path: "/Storage/Files/Backups/Laptop/Borgmatic" });
    expect(repo_location("ssh://ridge.lan:2222/./repo")).toEqual({ host: "ridge.lan", path: "/./repo" });
    expect(repo_location("ssh://borg@[fd00::1]:22/repo")).toEqual({ host: "fd00::1", path: "/repo" });
  });

  it("reads borg's scp-like form", () => {
    expect(repo_location("borg@hearth.lan:/srv/repo")).toEqual({ host: "hearth.lan", path: "/srv/repo" });
  });

  it("leaves a plain path on the host borg runs on", () => {
    expect(repo_location("/Storage/Files/Backups/Laptop/Borgmatic")).toEqual({ host: null, path: "/Storage/Files/Backups/Laptop/Borgmatic" });
  });
});

describe("backup_map", () => {
  it("joins a host's names and runs each job from its folders to the repositories it writes to", () => {
    const map = backup_map([
      { id: "on-disk", job: "laptop", repository: "on-disk", host: "orbit.lan", repo: "/Storage/Files/Backups/Laptop/Borgmatic", source_paths: ["/Storage"] },
      { id: "to-hearth", job: "laptop", repository: "to-hearth", host: "orbit.lan", repo: "ssh://borg@hearth.lan/Storage/Files/Backups/Laptop/Borgmatic", source_paths: ["/Storage"] },
      { id: "server", job: "server", repository: "server", host: null, repo: "/Storage/Backups/Server", source_paths: ["/Storage/Services", "/Storage/Apps"] },
      { id: "watched", job: null, repository: "watched", host: "10.0.0.6", repo: "/srv/repo", source_paths: [] },
    ], "Hearth");

    expect(map.hosts).toEqual([
      { id: "orbit", name: "Orbit" },
      { id: "hearth", name: "Hearth" },
      { id: "10.0.0.6", name: "10.0.0.6" },
    ]);
    expect(map.sources.map((source) => source.id)).toEqual(["orbit:/Storage", "hearth:/Storage/Apps", "hearth:/Storage/Services"]);
    expect(map.jobs).toEqual([
      { id: "laptop", sources: ["orbit:/Storage"] },
      { id: "server", sources: ["hearth:/Storage/Services", "hearth:/Storage/Apps"] },
    ]);
    expect(map.repositories).toEqual([
      { id: "on-disk", stored_on: "orbit", path: "/Storage/Files/Backups/Laptop/Borgmatic" },
      { id: "to-hearth", stored_on: "hearth", path: "/Storage/Files/Backups/Laptop/Borgmatic" },
      { id: "server", stored_on: "hearth", path: "/Storage/Backups/Server" },
      { id: "watched", stored_on: "10.0.0.6", path: "/srv/repo" },
    ]);
    expect(map.targets).toEqual([
      { id: "on-disk", job: "laptop", repository: "on-disk", sources: ["orbit:/Storage"] },
      { id: "to-hearth", job: "laptop", repository: "to-hearth", sources: ["orbit:/Storage"] },
      { id: "server", job: "server", repository: "server", sources: ["hearth:/Storage/Services", "hearth:/Storage/Apps"] },
      { id: "watched", job: null, repository: "watched", sources: [] },
    ]);
  });
});

describe("map_entry", () => {
  it("places targets by the configured hosts rather than their URLs", () => {
    const config = parse_config(JSON.stringify({
      hosts: [{ name: "orbit", address: "10.0.0.5" }, { name: "hearth" }, { name: "vault", kind: "storage-only" }],
      repositories: [
        { name: "offsite", host: "vault", repo: "ssh://borg@10.0.0.9/./offsite" },
        { name: "server", host: "hearth", repo: "/Storage/Backups/Server", repo_by_host: { orbit: "ssh://borg@hearth.lan/Storage/Backups/Server" } },
      ],
      sources: [{ name: "home", host: "orbit", source_paths: ["/home"] }],
      jobs: [{ name: "daily", sources: ["home"], repositories: ["offsite", "server"] }],
    }), "test.json");

    const map = backup_map(config.repositories.map((target) => map_entry(target, config.entities!)), "Hearth");

    expect(map.hosts).toEqual([{ id: "orbit", name: "Orbit" }, { id: "vault", name: "Vault" }, { id: "hearth", name: "Hearth" }]);
    expect(map.jobs).toEqual([{ id: "daily", sources: ["orbit:/home"] }]);
    expect(map.repositories).toEqual([
      { id: "offsite", stored_on: "vault", path: "/./offsite" },
      { id: "server", stored_on: "hearth", path: "/Storage/Backups/Server" },
    ]);
    expect(map.targets).toEqual([
      { id: "daily:orbit:offsite", job: "daily", repository: "offsite", sources: ["orbit:/home"] },
      { id: "daily:orbit:server", job: "daily", repository: "server", sources: ["orbit:/home"] },
    ]);
  });

  it("draws a flat config as it reads its URLs, as its own job", () => {
    const config = parse_config(JSON.stringify({ repositories: [{ name: "to-hearth", host: "orbit.lan", repo: "ssh://borg@hearth.lan/srv/repo", source_paths: ["/home"] }] }), "test.json");

    const map = backup_map(config.repositories.map((target) => map_entry(target, config.entities!)), "Hearth");

    expect(map.repositories).toEqual([{ id: "to-hearth", stored_on: "hearth", path: "/srv/repo" }]);
    expect(map.targets).toEqual([{ id: "to-hearth", job: "to-hearth", repository: "to-hearth", sources: ["orbit:/home"] }]);
  });
});
