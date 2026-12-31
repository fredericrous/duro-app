---
status: done
branch: prog/vertical-slices/supple-apron-bump-duro-app-ci-greenspotter-pin-to-0-27-0
repos: [duro-app, decisions]
adrs: [ADR-0125]
ticket: decisions:vertical-slices/supple-apron-bump-duro-app-ci-greenspotter-pin-to-0-27-0
plan-id: p-01MB4QQPXW4TM16TQTP8BBP6RY
---

# Bump the CI greenspotter pin

## Review panel

👉 **Decide:** none — approve if one linux run of the edited step before the merge is proof enough.
📍 duro-app, decisions · 1 phase · 1 release · 365 words · next: Phase 1, the pin. Panel: backend, platform (sonnet-5-6), codex (gpt-6-astra).
**Changed by review:** the edited step runs on linux before the merge; the ticket closes after main's own run.
**Verdicts:** 2 approve-with-changes, then 2 approve; codex approve; 0 carried; words 303 → 365 (×1.20).

## Picture

```
app/slices/x/index.ts        CI today (0.25.0)     this plan (0.27.0)
export { a } from './a'  ->  passes            ->  passes
export * from './a'      ->  passes unseen     ->  fails, names the file
```

CI starts to check that a slice's entry file names what it exports.

## Goal

duro-app's CI runs greenspotter 0.27.0, the first version that reports
`export *` in a slice's entry file, with the sliced tree still green.

Goal of the programme this serves, copied from its map:

- G3: duro-app is organised by slices on main, with its slice contract green in CI.

## Non-goals

- greentopo and ast-grep keep their pins: 0.27.0 works with both.
- No change to `greenspotter.toml` or to any slice: no entry file uses `export *`.
- No automatic bump of these pins.

## Code review

- duro-app: platform (backend left out: three pinned values, no server code)
- decisions: none — markdown only

## Behaviour

In the `Slice contract` step of `.github/workflows/ci.yml`, three values move:

- the archive name, to `greenspotter-0.27.0-x86_64-unknown-linux-gnu`;
- the release tag, to `v0.27.0`;
- the SHA256, to `50a0b0421456dbd63c58c402c83d55169fea0b9f52bba77e29898a2d5da7d7ab`,
  the line for that archive in the release's `SHA256SUMS`.

The step's command stays `greenspotter check app`.

## Phases

- [x] Phase 1 — the pin: `.github/workflows/ci.yml`

The ticket is closed in decisions once `Slice contract` has succeeded on main:
`docs/programmes/vertical-slices/supple-apron-bump-duro-app-ci-greenspotter-pin-to-0-27-0.md`

No release: the workflow is not in the built image.

## Implementation review

- implementation-review (opus): approve-with-changes; three findings, all in this file, all fixed here. 61k, 18 s.
- code-review-platform (sonnet): approve, no finding. 38k, 12 s.

## Verification

Observed on 2026-12-31, on the tree of the pin commit:

- The downloaded linux archive against `SHA256SUMS` and the pin. Expected: equal.
  Actual: equal, `50a0b042…d7ab`.
- The edited step's script run on linux/amd64 (an Ubuntu 24.04 container).
  Expected: exit 0. Actual: three `sha256sum` lines `OK`, exit 0.
- `greenspotter check app` on macOS with 0.27.0, greentopo 3.0.0 and ast-grep
  0.51.0. Expected: exit 0. Actual: exit 0.
- The same with `export * from './zz'` added to `app/slices/applications/index.ts`,
  then removed. Expected: 0.27.0 fails, 0.25.0 passes. Actual: 0.27.0 exits 1 on
  `architecture.slice-isolation`, naming that file and `./zz`, on linux and macOS;
  0.25.0 exits 0.

A pull request skips `Slice contract` in `rnd` mode. Its result on main's push run,
and the revert if it fails, are followed in the pull request and the ticket.

## Outcome

CI pins greenspotter 0.27.0. No slice needed an edit.

## Full reviews (reference)

[reviews](2026-12-31-bump-the-ci-greenspotter-pin.reviews.md)

<!-- panel: repos=duro-app,decisions adds= reviewers=backend,platform body-sha=5252bd8a87ee -->
