---
status: done
branch: prog/vertical-slices/bright-basin-update-duro-app-ci-paths-and-coverage-globs-for
repos: [duro-app, decisions]
adrs: [ADR-0125]
ticket: decisions:vertical-slices/bright-basin-update-duro-app-ci-paths-and-coverage-globs-for
plan-id: p-01MB2YXBRHJHAW49Q9P6N2QAAK
---

# Refresh the verify skill hash

## Review panel

👉 **Decide:** none — approve if a hash backed by one full skill run is proof enough.
📍 duro-app, decisions · 1 phase · 1 release · 418 words · next: Phase 1, the hash line. Panel: backend (sonnet-5-6), codex (gpt-6-astra).
**Changed by review:** Verification now covers the coverage globs, the UI filter and the skill's brief step.
**Verdicts:** backend approve-with-changes, then approve; codex approve; 0 carried; words 384 → 418 (×1.09).
📄 Full reviews: [reviews](2026-12-30-refresh-the-verify-skill-hash.reviews.md)

## Picture

```
ticket asks for           on main after #309, #310      this plan
UI handoff filter     ->  matches slices             -> nothing
coverage exclusions   ->  same 17 files as before    -> nothing
verify skill hashes   ->  15 of 16 match             -> package.json line
```

The migration already did most of the ticket; one hash went stale the day after.

## Goal

The workflow triggers, the coverage exclusions and the verify skill's hashes
match the sliced tree, with CI green.

Goal of the programme this serves, copied from its map:

- G3: duro-app is organised by slices on main, with its slice contract green in CI.

What was measured on `origin/main` `0ca3b09b`:

- `.github/workflows/ui-handoff.yml` watches `.tsx` and `.css` files under
  `app/slices/`, `app/shell/` and `app/shared/`. On #309 its filter reported a
  UI change and the handoff job ran.
- The path exclusions for api, auth and health routes in `vitest.config.ts`
  select 17 files, the same 17 routes the old globs selected before the
  migration. The merged coverage gate is green on main.
- The verify skill lists 16 files. Only `package.json` differs: #310 moved
  `node-forge` from `^1.4.4` to `^1.6.0` after the hashes were taken.

## Non-goals

- No change to the workflow or to `vitest.config.ts`: both are already right.
- The handoff filter does not gain `app/root.tsx` or `app/styles/`: it did not
  watch them before the migration either.
- No automatic check that the skill's hashes are fresh.

## Code review

- duro-app: none — markdown only
- decisions: none — markdown only

## Behaviour

In `.claude/skills/verify-duro-app/SKILL.md`, the `package.json` line holds
`9673e0279c08`. The skill's steps do not change: they were run on the tree with
that `package.json` and all passed.

## Phases

- [x] Phase 1 — the hash line: `.claude/skills/verify-duro-app/SKILL.md`

The ticket is closed in decisions once this branch is merged:
`docs/programmes/vertical-slices/bright-basin-update-duro-app-ci-paths-and-coverage-globs-for.md`

No release: the skill is not in the built image.

## Decision log

- 2026-12-30 — The skill is run before its hash is refreshed, because a fresh
  hash states that its steps still hold.

## Implementation review

- implementation-review (opus): approve-with-changes, three findings, all in this
  file and all fixed here. 82k, 54 s.

## Verification

Observed on 2026-12-30:

- Each listed hash against `git hash-object`. Expected: 16 of 16 match. Actual:
  16 of 16.
- The api, auth and health route exclusions in `vitest.config.ts`, expanded on
  `0ca3b09b`. Expected: the routes the old globs selected before #309. Actual: 17
  files, the same 17 routes.
- The `Detect UI changes` filter on #309's run. Expected: `ui` true. Actual: the
  handoff job, which runs only then, ran and passed.
- The skill's launch, doctor, brief (catalog), drive (home, catalog, settings,
  admin) and cleanup, on the tree of the hash commit (`b13b1fca7c3e`). Expected:
  each exits 0. Actual: each exited 0, 11 seeded apps, evidence in
  `attestations/1e4fca7b`.

## Outcome

The hash line. The workflow and the coverage exclusions needed no change: the
migration had already moved them.

<!-- panel: repos=duro-app,decisions adds= reviewers=backend body-sha=94a88de0569b -->
