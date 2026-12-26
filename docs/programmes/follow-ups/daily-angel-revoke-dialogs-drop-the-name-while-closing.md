+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Revoke dialogs drop the name while closing

## Question

`RevokeUserDialog` and the API key revoke dialog clear their target on close, so the user's or key's name drops out of the sentence during the exit fade. Seen in the code, not yet in a browser.

## Look at

- `app/components/admin/RevokeDialogs.tsx`: `RevokeUserDialog`.
- `app/components/ApiKeysSection/ApiKeysSection.tsx`: the revoke dialog.
- `BulkRevokeDialog` in the same file keeps its last open state for the exit (PR #298); the same pattern applies.

## Answer looks like

Each dialog renders from the last open target until the exit finishes.

## Done when

A test closes each dialog and sees the same title, sentence (with the name) and buttons during the exit.

Filed 2026-12-26 by the fold of famed-oar (PR #298), from its leftovers.
