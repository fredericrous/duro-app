+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# No test guards the 404 page's theme

## Question

t17 made the root `Layout` adopt the pre-paint `data-theme` when the root
loader did not run (a 404), checked only in the browser. A render test of
`Layout` with no loader data and a theme cookie would catch a regression.
Is one feasible with the current test setup?

## Look at

- `app/root.tsx` (`Layout`).
- `docs/plans/2026-12-06-pre-existing-visual-drift.md` (Implementation review).

## Answer looks like

A vitest case that fails on main's `Layout` and passes now. Or the reason
the browser check is the only guard.

Filed 2026-12-06 from the t17 implementation review (deliberate low).

## Resolution

gist: yes, feasible: `app/root.layout.test.tsx` hydrates `Layout` with no loader data over a pre-set `data-theme` and fails if it is forced back to dark.

React treats `<html>` as a singleton, so a plain `render` stamps its own `data-theme` over the pre-paint one and hides the bug. The test server-renders `Layout`, loads that markup into the document and uses `hydrateRoot(document, …)`, as the browser does. Checked by mutation: main's pre-t17 `Layout` (theme always the SSR default) fails the light case, expected light, received dark.
