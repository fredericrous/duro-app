+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# A client-side ?tab= change does not switch tabs

## Question

On `/admin/applications/:id`, a client-side navigation to the same app with `?tab=` does not switch tabs: the state is read once.

## Look at

- `app/routes/admin.applications.$id.tsx`: `useState(initialTab)` and the mount-only effect that consumes the `grant` and `tab` params.

## Answer looks like

The tab follows the `tab` param on a later navigation, and the params are still consumed.

## Done when

A test navigates to the same route with `?tab=grants` and sees that tab selected.

Filed 2026-12-23 from the inbox line of 2026-12-07 (session f42819c4). Found by the t42 plan review.

## Resolution

gist: `?tab=` and `?grant=open` are applied on every navigation to the application page, then removed from the URL

decided-by: agent (ADR-0080): the tab stays local state synced from the param,
not derived from the URL, because the params are still consumed.

The mount-only effect in `app/routes/admin.applications.$id.tsx` now depends on
`location.key` and the search params. `location.key` covers the same link
followed again while the consuming replace is still loading.
`app/test/tab-param.test.tsx` follows `?tab=grants` on the same route and sees
Grants selected with an empty search.
Plan: `docs/plans/2026-12-23-tab-param-follows-navigation.md`.
