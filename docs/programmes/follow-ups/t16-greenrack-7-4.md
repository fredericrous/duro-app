+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
due = "2026-12-05"
repos = ["duro-app"]
+++

# Move duro-app to greenrack 7.4

## Question

greenrack 7.3 and 7.4 shipped on 2026-11-21 (Field's native validation message, Combobox). duro-app runs 7.2.1. Move it to 7.4.x; the doctor row `@greenharness/greenrack-cli@^7` and the postcss/vite `node_modules` src glob move with it.

## Look at

- `package.json` and the lockfile, the doctor row, the postcss and vite configs.
- greenrack's CHANGELOG for 7.3.0 and 7.4.0.

## Answer looks like

A merged PR on greenrack 7.4.x, with a browser check of the screens that use Field and Combobox, compared with the 7.2.1 build.

## Resolution

gist: already done: duro-app runs greenrack 7.15.0, past the 7.4 the ticket asked for; nothing to change.

- `package.json` pins `@greenharness/greenrack-ui`, `-tokens` and `-ui-email` at `^7.15.0`; `pnpm-lock.yaml` resolves `greenrack-ui@7.15.0`. The move came after the ticket was filed (the sweep PR #183, 2026-11-22, then later bumps).
- The doctor row in `greengate.conf` is `@greenharness/greenrack-cli@^7 doctor`; run on this tree it reports "no problems found".
- The postcss glob is `node_modules/@greenharness/greenrack-tokens/src/**/*.{ts,tsx}` and the vite rule matches `node_modules/@greenharness/greenrack-tokens/`; both work on 7.15.0.
- No 7.2.1 build exists to compare against, so the browser comparison is moot. Field and Combobox screens ship on 7.15.0 already.
- The session hook's "version-skew 7.11.0" warning came from a stale `node_modules` in the live checkout, not from the repo. `pnpm install` there clears it.
