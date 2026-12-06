---
status: active
branch: prog/follow-ups/t15-dockerfile-comment-and-apk-pin
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t15-dockerfile-comment-and-apk-pin
---

# Pin the Dockerfile's apk packages and drop its stale comment

Panel: not run (three-line Dockerfile change, no UI; the implementation review covers it).

## Picture

- Before: `apk add --no-cache python3 make g++` (hadolint DL3018) and a comment naming `@duro-app`.
- After: the three packages pinned to the Alpine 3.25 index that `node:24-alpine` ships (`python3=3.14.10-r1`, `make=4.4.1-r4`, `g++=15.2.0-r9`), all three `FROM` lines on `node:24-alpine3.25` so base and pins move together, a `holds-until:` comment naming both triggers, and the other comment says "the scoped packages".

## Code review

duro-app: none — three-line Dockerfile change, covered by the implementation review.

## Verification

- `hadolint Dockerfile` → exit 0 (observed). `grep -c duro-app Dockerfile` → 0 (observed).
- `node:24-alpine` image layer 0 `/etc/alpine-release` → `3.25.0` (read through the registry API); tag `node:24-alpine3.25` exists (manifest HTTP 200).
- `python3-3.14.10-r1`, `make-4.4.1-r4`, `g++-15.2.0-r9` .apk files under alpine/v3.25/main/x86_64 → HTTP 200 each.
- Not run: `docker build` (Docker daemon will not start, no podman machine). No PR-time CI job builds this Dockerfile (`pr-image` runs only on migration changes; release.yml on a tag), so nothing has built it yet. Ticket left open; HELD for a build on a host with a daemon.
