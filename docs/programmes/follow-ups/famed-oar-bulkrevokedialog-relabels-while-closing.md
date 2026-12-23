+++
type = "task"
mode = "afk"
status = "open"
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
