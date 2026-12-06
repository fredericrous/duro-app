+++
type = "task"
mode = "afk"
status = "open"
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
