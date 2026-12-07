---
status: active
branch: prog/follow-ups/t32-identities-sort-header-keyboard
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t32-identities-sort-header-keyboard
---

# Make the identities sort header keyboard-reachable

Panel: not run (one-component change under an approved programme; the implementation review covers it).

## Picture

- Before: the sortable header is an `html.span` with `onClick`: no focus, no state for a screen reader.
- After: an `html.button type="button"` (Tab reaches it, Enter and Space sort), with a visually hidden "sorted ascending/descending" in its name while sorted.
- greenrack's `Table.HeaderCell` takes no `aria-sort` (props: children, width, label, aria-label), so the cell cannot carry it; the hidden text stands in. The ticket records this as a greenrack gap.

## Verification

- Component test `IdentitiesTable.test.tsx`: the header is a button, focusable, a click cycles asc then desc and the name announces it.
- Browser check on `/admin/identities`: Tab reaches the header, Enter sorts, Space sorts.

## Preview

evidence: the header looks as before (button chrome reset); browser-check report and screenshots in the PR.

## Code review

Declared code review for duro-app: none — single component and a locale key.
