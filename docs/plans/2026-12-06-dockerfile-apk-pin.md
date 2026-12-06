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
- After: the three packages pinned to the Alpine 3.25 index that `node:24-alpine` ships (`python3=3.14.10-r1`, `make=4.4.1-r4`, `g++=15.2.0-r9`), a comment saying to re-pin on a base bump, and the other comment says "the scoped packages".

## Verification

- `hadolint Dockerfile` exits 0; `grep -c duro-app Dockerfile` is 0.
- Versions read from the v3.25 main/community x86_64 APKINDEX. The image build needs a Docker daemon, down in this session; CI builds the image.
