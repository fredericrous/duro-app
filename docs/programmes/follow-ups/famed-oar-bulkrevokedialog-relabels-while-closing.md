+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# BulkRevokeDialog relabels while closing

## Question

`BulkRevokeDialog` relabels while closing (`kind` is `null`): Done flips to Cancel, Confirm revoke reappears, and the users dialog shows the certs title.

## Look at

- `app/components/admin/RevokeDialogs.tsx`: the title, body and footer read `kind` and `noneLeft`; `lastKindRef` is used only for focus.

## Answer looks like

The dialog renders from the last non-null kind (and its none-left state) until the exit finishes.

## Done when

A test closes each variant and sees the same title and buttons during the exit.

Filed 2026-12-23 from the inbox line of 2026-12-07 (session 55790c6c). From t43's ui-design review.

## Resolution

gist: a closing bulk revoke dialog keeps the title, sentence and buttons it had while open.

- `BulkRevokeDialog` keeps the last open kind and both counts in state and
  renders from them. The counts matter because Confirm clears the selection
  before the exit animation ends.
- While open nothing changed: losing the last active cert still announces
  "nothing left" and moves focus to Done. A second Confirm click during the
  exit still revokes nothing.
- Tests close each variant (Done, Cancel, Confirm; certs and users) and
  compare the closing dialog with the open one.
- Plan: `docs/plans/2026-12-26-bulk-revoke-dialog-exit-labels.md`.
