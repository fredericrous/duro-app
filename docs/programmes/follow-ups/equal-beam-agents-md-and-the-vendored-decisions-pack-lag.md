+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# AGENTS.md and the vendored decisions pack lag

## Question

`AGENTS.md` is behind what greengate 6.26.0 generates, and the vendored
decisions pack is behind its source (it holds `4e40927`; the latest seen was
`8e4841b`). Bring both up to date in one PR.

## Look at

- `greengate agents-md` (regenerates `AGENTS.md` and the generated block of
  `CLAUDE.md`), and `amont agents-md` for the generated block.
- `greentopo add github:fredericrous/decisions` to refresh the vendored pack,
  then `greentopo heads --write`.

## Answer looks like

One PR that regenerates `AGENTS.md` and refreshes the pack, with checks green.

## Done when

`greengate agents-md` and a pack refresh leave no diff on `main`.

Filed 2026-12-26 by the fold of indigo-bottle (PR #296), from its leftovers.
