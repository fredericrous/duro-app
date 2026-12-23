+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Users bulk revoke drops focus to the page

## Question

The users bulk revoke (ActionBar) drops focus to `body` after Confirm: `resetRowSelection` removes the opener.

## Look at

- `app/routes/admin.identities.tsx`: the `ActionBar` and `resetRowSelection`.
- `app/components/admin/RevokeDialogs.tsx`: `focusIfDropped` returns focus only for the `certs` kind.

## Answer looks like

Focus moves to a named target after a users bulk revoke.

## Done when

A test confirms a users bulk revoke and finds focus on that target.

Filed 2026-12-23 from the inbox line of 2026-12-07 (session 55790c6c). A t43 non-goal.
