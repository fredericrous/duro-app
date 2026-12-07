---
status: done
branch: prog/follow-ups/t33-revocation-ui-lows
repos: [duro-app]
ticket: duro-app:follow-ups/t33-revocation-ui-lows
---

# Revocation UI lows

Small fixes left by t24; see the ticket's Resolution for each item's outcome.

## Code review

Declared code review for duro-app: none — fixes of one dialog, one cell and one hook; no new screen or layout.

## Verification

- `vitest` on DevicesSection, admin components, cert-revocation after the
  rebase: 7 files, 61 tests pass. Mutations seen to fail: reverting the focus
  move to the pending text ("moves focus to the pending text…"), and making
  `recordFailure`'s mark-failure branch answer `true` ("answers a retry,
  never abandoned…").
- Input: the bulk dialog with certCount 2, then 0; expected: one status
  region, its text set on the change, one control named Close; actual: as
  expected (`RevokeDialogs.test.tsx`).
- Input: a revoke whose revalidation turns the row pending or expired;
  expected: focus on the cell's text, not the body; actual: as expected.
- Real browser (browser-check, dev server, 1280x800). Input: in tab A tick
  two of Alice's certs and open "Revoke selected"; in tab B revoke the same
  two; return to tab A. Expected: "Nothing to revoke", one "Done", the
  sentence in a status region; actual: as expected, focus on Done, no console
  error (`attestations/c79895f8e8c5`). Run again on tree 6f553f81: the
  sentence occurs once, in a visible status region
  (`attestations/6f553f8180bb`).
- Not seen in a browser: the /devices expired failed row. The dev seed holds
  only unexpired certificates; "moves focus to the expired text…" covers it.
- Seen there, not fixed: after Done, focus is on the body because the
  "Revoke selected" trigger is gone. Filed in the repository inbox and
  reported to the driver.

## Implementation review

- Earlier tree: round 1 approve-with-changes (6 findings, all fixed or declared); delta approve.
- Tree c79895f8, after rebase and browser check: approve-with-changes, plan-text edits only, made.
- Tree 6f553f81, delta: approve-with-changes, plan-text edits only, made; 44k tokens, 35 s.
- Kept: toast nesting has no independent-text test (`deliberate: copy-only`).

## Interface review

- Medium, expired row's focus target was hidden text: fixed, visible "Nothing to revoke" ("moves focus to the expired text…").
- Low, dialog's empty-state sentence was said twice: fixed, the body is the live region (`RevokeDialogs.test.tsx`).
- Low, toast quotes the two-sentence button label: `deliberate: t24's button label is not this ticket's to rename`.
