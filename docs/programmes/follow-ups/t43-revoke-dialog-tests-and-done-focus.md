+++
type = "task"
mode = "afk"
status = "open"
blocked_by = ["t33-revocation-ui-lows"]
+++

# Pin the revoke dialogs' labels in tests and land focus after Done

## Question

t33's implementation review (2026-12-07) approved with three lows:

- No test pins the bulk dialog's footer "Done" label (`common.done`):
  `RevokeDialogs.test.tsx` only counts the controls named Close, so a
  revert to `common.cancel` passes.
- The single-user revoke dialog's localized header Close has no test.
- After "Done" closes the bulk dialog, focus lands on the page body, not on
  a control. Return it to a named target (the cert table's selection area or
  the panel heading).

Also check, by hand, that `admin.users.certs.revokeAbandoned` ("Use Retry
revocation") still names its own button's label.

## Look at

- `app/components/admin/RevokeDialogs.tsx` and its test.
- t33's plan `docs/plans/2026-12-07-revocation-ui-lows.md` (lines 32-39).

## Answer looks like

A merged PR with the two tests and the focus return, and a browser check of
the two-tab "Nothing to revoke" flow showing where focus lands after Done.

Filed 2026-12-07 from t33's review findings.
