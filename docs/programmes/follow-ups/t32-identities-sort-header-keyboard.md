+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# The identities sort header is not keyboard-reachable

## Question

The /admin/identities table's sortable header (moved unchanged from the old
route into `app/components/admin/IdentityColumns.tsx`) sorts on click only: it
takes no focus and has no `aria-sort`. How does a keyboard user sort?

## Look at

- `IdentityColumns.tsx`, `IdentitiesTable.tsx`.
- greenrack's table header component (`mcp__greenrack__greenrack_lookup`).

## Answer looks like

The header is a button with `aria-sort` on its cell, sortable with Enter and
Space, with a component test, checked in a browser. Or the greenrack ticket
that owns it.

Filed 2026-12-06 from the t24 interface review (deferred).

## Resolution

gist: the identities sort header is a real button (Tab, Enter, Space) whose name carries a hidden "sorted ascending/descending"; greenrack's HeaderCell takes no `aria-sort`, so the cell cannot carry it.

`SortHeaderButton` in `IdentitiesTable.tsx`, with a component test and the
`admin.cols.sortedAsc` / `sortedDesc` keys. Gap: `Table.HeaderCell` has no
`aria-sort` prop (greenrack 7.11); when it gains one, swap the hidden text
for it. Checked in a browser: see the PR.

Follow-up for the driver: admin.access-requests, admin.audit, admin.grants and
admin.group-mappings sort through the same click-only `html.span`; the
`SortHeaderButton` pattern applies to each.
