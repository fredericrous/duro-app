---
status: active
branch: prog/follow-ups/alert-bunny-a-client-side-tab-change-does-not-switch-tabs
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/alert-bunny-a-client-side-tab-change-does-not-switch-tabs
plan-id: p-01MAH53V6DHDSN26S9G033DR5S
---

# Tab param follows navigation

## Review panel

👉 **Decide:** none — approve if keeping local tab state synced from the param is enough.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript, react, ui-design (sonnet-5-5); ⚠ codex: usage limit.
**Changed by review:** effect also keyed on `location.key`; more tests; 390px browser check.
**Verdicts:** round 2: 3 approve, 1 approve-with-changes; 1 carried; words 414 → 575 (×1.39, verification only).

## Picture

```
 today                             after this plan
 -----                             ---------------
 nav ?tab= --> mount only          nav ?tab= --> every arrival
               read, consume                     read, consume
 later nav --> ignored             later nav --> tab switches
```

A navigation that carries the tab param used to be read only at mount; after
this plan every arrival selects its tab and is then consumed.

## Goal

On `/admin/applications/:id`, a client-side navigation to the same application
with `?tab=` selects that tab. The params are still removed from the URL.

## Non-goals

- The URL does not become the source of truth: clicking a tab writes no param.
- No validation of unknown `tab` values: one selects no tab and shows an empty panel, as on a first
  load today; a later navigation now does the same.
- No change to what a navigation to another application keeps.

## Code review

- duro-app: react, lang:typescript (backend left out: no server code changes; ui-design left out: no element or copy changes)

## Behaviour

- A first load with `?tab=X` renders tab X on the first render, as today.
- A later navigation on the same page with `?tab=X` selects tab X, also when X
  was already consumed once and another tab was clicked since.
- A later navigation with `?grant=open` opens the quick-grant dialog, as a
  first load does. Without this the new consumption would drop the param unread.
- `tab` and `grant` are removed with a history replace; other params stay.
- A navigation with neither param changes nothing.

## Preview

evidence: the only visible change is the tab that a later navigation selects,
which this plan decides; every screen looks as before on a first load.

## Phases

- [x] Phase 1 — `app/routes/` (the application page `admin.applications.$id.tsx`; `$` in a path
      is not parsed, t49) and `app/test/tab-param.test.tsx`:
      the mount-only effect becomes an effect on `location.key` and the search params (not the params alone,
      which do not change when the same URL is followed while the replace is still loading) that applies
      `tab` and `grant` only when present, then consumes them; the old `eslint-disable` comment goes;
      `useState` initial values stay.

## Decision log

- 2026-12-23: keep local tab state and sync it from the param, rather than
  deriving the tab from the URL, because the ticket keeps the params consumed.
  decided-by: agent (ADR-0080).
- 2026-12-23: `feat/one-invitation` (live session) edits other lines of the same
  route; whichever merges second rebases.

## Verification

- Phase 1, tests (links and a location readout come from `renderRoute`'s `parentComponent`; select by
  role and accessible name) → observed 2026-12-23: `app/test/tab-param.test.tsx`, 5 of 5 passed:
  - from `?tab=roles`, follow `?tab=grants` → Grants is selected, the search is empty; click Roles,
    follow it again → Grants is selected;
  - from Roles, follow `?grant=open` → the dialog opens, Roles stays selected, no `grant` remains; close
    it, follow again → it reopens;
  - with Roles selected, follow `?other=1` → Roles stays, the param stays; follow `?tab=grants&x=1` →
    Grants, search `?x=1`, navigation type `REPLACE`;
  - hold the loader of the consuming replace, click Roles, follow `?tab=grants` again, release →
    Grants is selected, no `tab` remains;
  - the first commit of a `?tab=roles` load already has Roles selected.
- Phase 1, browser: on the dev server, load an application and run
  `window.__reactRouterDataRouter.navigate(location.pathname + "?tab=grants")` → Grants is selected and
  the URL has no `tab`; repeat at 390 px → the Grants tab is wholly visible in the tab row → observed
  2026-12-23 (tree e2b9adb9804c): Grants selected and search empty, also after a click on Roles;
  `?grant=open` opened "Grant access" with Roles still selected and search empty; at 390 px the Grants
  tab ended 0.2 px past the row's right edge (366.2 of 366), Settings wholly inside, no page scroll;
  no console error.

## Handoff

2026-12-23: relais run `run-6634a3278f85f-8b32` ended `budget_exhausted` (wall
time, mostly the host-slot queue and the install) after its worker finished, so
the ticket is held. Its candidate is committed on this branch, reviewed and
checked (Verification). Left: Resolution, the F4b closing record, PR (with a
`Mockup: none` line), merge.

## Implementation review

- implementation-review: approve-with-changes, fixed (test timeout, catalog strings, comment); confirming delta approve.
- react: approve. lang:typescript: approve; low, unnarrowed `tab` string, deliberate: the plan's non-goal.

## Outcome

## Full reviews (reference)

- backend: approve-with-changes, then approve (38k, 112 s; 30k, 33 s). Effect missed a re-followed link; verification gaps; profile reasons.
- lang:typescript: approve-with-changes twice (32k, 159 s; 37k, 35 s). Untested claims; location.key; first-render guard. Carried: observe the first commit with a React Profiler, not findByRole.
- react: approve-with-changes, then approve (28k, 197 s; 24k, 24 s). Untested behaviours.
- ui-design: approve-with-changes, then approve (24k, 43 s; 18k, 23 s). Unknown values; narrow screens.
- codex: exit 1 twice, usage limit until 12:05.

<!-- panel: repos=duro-app adds=lang:typescript,ui reviewers=backend,lang:typescript,react,ui-design body-sha=f8c546b73317 -->
