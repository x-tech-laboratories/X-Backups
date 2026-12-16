---
title: Signing in and access
sidebar:
  order: 8
---

An install of X-Backups has one owner, who may do everything: see every host, repository, source, job, run and event,
run actions, restore, read and download what is inside archives, change the config and issue agent tokens. There are
no other users, roles or per-job grants, and no Users page; X-App's Settings page holds the rest.

The owner signs in with the password whose hash is in `adminsFile` (`X_BACKUPS_PASSWORD_HASH_FILE` outside NixOS); see
[Getting started](/user/getting-started/). A hash file an older version wrote as one `name:hash` line still works.

## Signing in

Signing in and Settings → Your account are the accounts every X-app shares.

- Unless **Keep me signed in** is ticked, a session ends when the browser closes; ticked, it lasts until it is signed
  out from the Account page. Sessions survive a restart of the server.
- On the Account page the owner changes the password, turns on a second factor (an authenticator app, with recovery
  codes), sees where they are signed in and signs those out, and makes tokens.
- One address may try five wrong passwords in five minutes; then it waits.

## Tokens

Tokens stay for devices, programs and MCP: the desktop and Android apps sign in for a device token, and the owner
makes others on the Account page, read-only unless they untick that. Send one as `Authorization: Bearer <token>`. A
read-only token can only make GET requests and run the MCP tools that read. A token cannot manage the account or other
tokens. Each host's agent has a token or key of its own; see [Agents](/user/agents/).

The events name who acted: the owner, a device, a program, or a token declared in the config by its name.

## Single sign-on

Two other ways in, both only for the owner, named by the config's `admin_name` (`admin` unless set):

- **OIDC:** set `X_BACKUPS_OIDC_ISSUER`, `X_BACKUPS_OIDC_CLIENT_ID`, `X_BACKUPS_OIDC_CLIENT_SECRET_FILE` and
  `X_BACKUPS_OIDC_REDIRECT_URL` (the public URL of `/api/auth/oidc/callback`). The `preferred_username` claim names
  who signed in; `X_BACKUPS_OIDC_USERNAME_CLAIM` picks another.
- **A reverse proxy's header:** the config's `proxy_user_header`, believed only from `trusted_proxies` (default
  `127.0.0.1` and `::1`). The proxy must strip that header from what clients send.

The NixOS module has the same as `adminName`, `oidc.*` and `proxyLogin.*`.

## Updating from roles

Earlier versions had viewer, operator and admin roles, users added under Settings → Users and jobs granted to each.
Since the move to one owner those users can no longer sign in: the owner's hash file is the only password. Anyone who
should only read gets a read-only token instead.
