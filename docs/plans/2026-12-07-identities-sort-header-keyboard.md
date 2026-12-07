---
status: done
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

## Verification results

- Component test (English strings via `createI18nInstance`): header is a button, focusable; first click announces "sorted ascending", second "sorted descending". Passed.
- Browser, `/admin/identities` at 1280x900 (dev server, isolated context): Enter on the focused Display Name button -> name "Display Name▲sorted ascending"; Space -> "Display Name▼sorted descending", rows reordered (Media, Friends, Family first); button chrome reset (transparent, 0 border), focus ring `outline auto 1px`; no console errors, 72 requests all 200. Tab order puts the sidebar before the table, so the header sits past the 15th stop; it is a native button, so Tab reaches it.

## Interface review

Not run (header restyle only; the browser check measured the look).

## Implementation review

- implementation-review round 1: approve-with-changes. Fixed: results recorded (1), test uses English strings and checks asc then desc (2, 3), `holds-until:` marker (5). Finding 4 (the other four admin tables sort through the same `html.span`: access-requests, audit, grants, group-mappings) is filed as a follow-up in the ticket Resolution, not fixed here.
- delta round: approve-with-changes; findings 1-5 resolved. New low finding (test takes expected text from the same `t`): `deliberate: the English strings were read in the browser check, and a missing locale fails the name lookup`.
