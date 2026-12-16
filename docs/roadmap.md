---
title: Roadmap
sidebar:
  order: 4
---

Where X-Backups is going. Each piece of work is a
[GitHub issue](https://github.com/x-tech-laboratories/X-Backups/issues); what X-Backups does today is in the
[architecture](/architecture/), and what each release changed is on the
[releases page](https://github.com/x-tech-laboratories/X-Backups/releases).

The goal, decided on 2026-10-26, is that X-Backups does at least everything each of the other borg tools does (see the
[app reviews](/app-reviews/)), including what was once out of scope.

## Managing repositories

Create or import a repository from the page
([#72](https://github.com/x-tech-laboratories/X-Backups/issues/72)), pause one or mark it append-only
([#75](https://github.com/x-tech-laboratories/X-Backups/issues/75)), guard append-only repositories against archives
that vanish ([#76](https://github.com/x-tech-laboratories/X-Backups/issues/76)), and mirror one offsite with rclone
([#79](https://github.com/x-tech-laboratories/X-Backups/issues/79)).

## What goes into a backup

Hooks around a run ([#80](https://github.com/x-tech-laboratories/X-Backups/issues/80)), database dumps into the
archive ([#81](https://github.com/x-tech-laboratories/X-Backups/issues/81)), and awareness of a host's own borgmatic
([#77](https://github.com/x-tech-laboratories/X-Backups/issues/77)).

## Getting data back

Stronger restore checks ([#74](https://github.com/x-tech-laboratories/X-Backups/issues/74)), FUSE mounts
([#78](https://github.com/x-tech-laboratories/X-Backups/issues/78)), finding a file across every archive
([#82](https://github.com/x-tech-laboratories/X-Backups/issues/82)), and downloads that do not block a host's own
backups ([#83](https://github.com/x-tech-laboratories/X-Backups/issues/83)).

## Telling people

Notifications through Apprise, SMTP and webhooks ([#73](https://github.com/x-tech-laboratories/X-Backups/issues/73)),
and poll history that keeps its size ([#84](https://github.com/x-tech-laboratories/X-Backups/issues/84)).

## Confidence

A NixOS VM test ([#85](https://github.com/x-tech-laboratories/X-Backups/issues/85)), single sign-on against a real
provider ([#86](https://github.com/x-tech-laboratories/X-Backups/issues/86)) and stricter types
([#71](https://github.com/x-tech-laboratories/X-Backups/issues/71)).

## Superseded

Replaced by the agents and the scheduler, decided on 2026-10-29: running jobs as transient systemd units on each host
(the agent keeps long runs going itself), backup plans written as host systemd timers (X-Backups schedules every task
itself), and a separate HTTPS agent for hosts SSH cannot reach (every managed host now runs the WebSocket agent).
Users declared in the NixOS configuration went with the one-owner change
([#64](https://github.com/x-tech-laboratories/X-Backups/issues/64)).
