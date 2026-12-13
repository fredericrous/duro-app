+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# The other admin tables sort by click only

## Question

t32 made the identities sort header a keyboard-reachable button with its
sort state in the accessible name (`SortHeaderButton` in
`IdentitiesTable.tsx`). The admin tables below still sort through a
click-only `html.span`, so a keyboard user cannot sort them: the tables
for `admin.access-requests`, `admin.audit`, `admin.grants` and
`admin.group-mappings`. Does each one need the same fix?

## Look at

- `SortHeaderButton` in `IdentitiesTable.tsx`, and its component test, as
  the pattern to copy.
- The `admin.cols.sortedAsc` / `sortedDesc` keys the pattern uses.
- The sort header of each of the four tables, found by the `html.span`
  click handler.

## Answer looks like

Each of the four sort headers is a button sortable with Enter and Space,
with its sort state in the name, a component test per table or one shared
test, and the browser check of the rendered table.

## Done when

Each of the four tables sorts from the keyboard in a test, and no
`html.span` sort header is left in `app/`.

Filed 2026-12-13 from t32's Resolution (PR #230).
