---
title: Getting started
sidebar:
  order: 1
---

X-Backups is two programs: the **server**, which holds the config, keeps the history and serves the page, and the
**agent**, which runs on every machine whose files are backed up and runs borg there. The server's own machine needs no
separate agent; one is built in.

## On NixOS

Add the flake as an input and import its modules:

```nix
inputs.x-backups.url = "github:x-tech-laboratories/X-Backups?dir=nix";
```

On the server, `nixosModules.default` runs X-Backups as a service:

```nix
services.x-backups = {
  enable = true;
  passwordHashFile = "/run/secrets/x-backups-password-hash";
  hosts = {
    fileserver.address = "fileserver.example.org";
    storage = { kind = "storage-only"; address = "storage.example.org"; };
  };
  repositories.offsite = {
    host = "storage";
    repo = "ssh://borg@storage.example.org/./fileserver";
    passphraseFile = "/run/secrets/borg-offsite";
  };
  sources.fileserver-data = { host = "fileserver"; source_paths = [ "/srv/data" ]; };
  jobs.nightly = {
    sources = [ "fileserver-data" ];
    repositories = [ "offsite" ];
    keep_daily = 7;
    tasks = { backup = "daily 02:00"; prune.after = "backup"; };
  };
};
```

On every other machine with files to back up, `nixosModules.agent` runs the agent; see [Agents](/user/agents/) for its
key. Borg on the server reaches an `ssh://` repository through the system's ssh, whose host keys come from
`programs.ssh.knownHosts`.

Put the server behind a reverse proxy with HTTPS: agents connect over `wss://`, since repository passphrases travel
over that connection.

## The owner's password

An install has one owner, who signs in with the password whose hash is in `adminsFile`
(`X_BACKUPS_PASSWORD_HASH_FILE` outside NixOS). Write that file with:

```sh
npm run hash-password -- <file>
```

It asks for the password and writes the file readable only by you. Single sign-on and a reverse proxy know the owner
as `admin` unless `adminName` (`admin_name` in the config) says otherwise; see
[Signing in and access](/user/users-and-access/).

## Without NixOS

Build and start the server with Node 24:

```sh
npm install
npm run build
X_BACKUPS_CONFIG=config.json X_BACKUPS_PASSWORD_HASH_FILE=password.hash npm start
```

`npm start` serves the API and the page together on port 7710. `X_BACKUPS_HOST` and `X_BACKUPS_PORT`, or `--host` and
`--port`, change where it listens; `--help` lists the options. `config.example.json` in the repository is a complete config to start
from. The server needs `borg` and `ssh` on its `PATH` for the built-in agent.

| Variable                       | What it sets                                                     |
| :----------------------------- | :--------------------------------------------------------------- |
| `X_BACKUPS_CONFIG`             | the declared config file, which also names the state database (`database`), its backups (`backups_folder`) and the owner's name for single sign-on (`admin_name`) |
| `X_BACKUPS_PASSWORD_HASH_FILE` | the owner's password hash                                        |
| `X_BACKUPS_STATE_DIR`          | where the database and page-managed config live, `state/` by default |
| `X_BACKUPS_CONFIG_MODE`        | `declarative`, `mixed` or `page`; see [Editing from the page](/user/editing-from-the-page/) |
| `X_BACKUPS_TIMEZONE`           | the time zone schedules are read in, the server's own by default |

Run the agent on other hosts as described in [Agents](/user/agents/).

## First sign-in

Open the page and sign in with the owner's password. The Overview shows every target's health as soon as the first polls finish,
and the Hosts page shows which agents have connected. From there, see [Using the page](/user/using-the-page/).

## Desktop and Android apps

The same page also comes as a Linux desktop app (an AppImage or a Flatpak) and an Android app, built by CI from every
push to `main`. Neither runs a server of its own: each shows the X-Backups server you point it at, wherever it runs.

1. Open the app. With no server chosen yet it opens on Settings → Connections.
2. Enter the server's address, such as `https://backups.example.org` (`https://` is added when you leave it out), your
   user name and password, and the code if you use a second factor, then press **Add daemon**.
3. The app signs this device in for a token of its own, named "X-Backups on <device>", and opens the Overview. The
   token appears among your tokens on the Account page, where you can revoke it.

A server with a self-signed certificate asks once whether to trust it. Add more servers the same way and switch with
**Connect**; **Remove**, or Sign out, forgets the server in use and gives its token back. The Android app talks to the
server straight from the phone, so the server must be reachable from it.
