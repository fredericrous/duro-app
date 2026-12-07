+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# Revocation UI lows left by t24

## Question

The t24 reviews left small UI and accessibility items. Which are worth fixing?

- The bulk dialog's "Nothing to revoke" is not announced (no live region),
  it shows two controls named Close, and its built-in close label reads
  "Close" in French.
- The /devices abandoned toast says "Use Retry" while the button reads
  "Revocation failed. Retry?".
- Focus after the /devices expired refusal is not placed.
- `DevicesSection`'s `restoreFocus` flag stays true after focus lands.
- `onCloseRef.current` is assigned during render in `useCertPanel.tsx`.
- No test fails when the focus move to the pending text, or the
  mark-fails-to-`false` branch of `recordFailure`, is reverted.

## Look at

- `app/components/admin/RevokeDialogs.tsx`, `app/components/DevicesSection/DevicesSection.tsx`,
  `app/components/admin/useCertPanel.tsx`, `app/lib/workflows/cert-revocation.server.ts`.
- The t24 plan's Decision log, rounds of 2026-12-06.

## Answer looks like

Each item fixed with its test, or ruled out with a reason, in the Resolution.

Filed 2026-12-06 from the t24 review lows.

## Resolution

gist: fixed the bulk dialog's announcement and close labels, the toast wording, expired-row focus, a render-time ref and two test gaps; ruled out the restoreFocus flag.

Fixed, each with its test:

- Bulk dialog: a `LiveRegion` (always mounted, visually hidden) announces
  "No active certificate is left to revoke" when the last ticked cert leaves
  the active set; the footer button reads "Done" instead of a second "Close";
  the header close takes its label from `common.close`, so it reads
  "Fermer" in French (`RevokeDialogs.test.tsx`). The single-user dialog's
  close label is localized too.
- Abandoned toast (`devices.list.revokeAbandoned`, en and fr) now quotes the
  button's text by nesting `$t(devices.list.revokeFailed)`, so the two cannot
  drift.
  The new wording has no test of its own beyond the existing toast tests.
- Expired refusal: an expired failed row used to render nothing, dropping
  focus to the page. It now renders a focusable hidden "expired" text, the
  same target the pending text is, so the existing restore effect lands on
  it ("moves focus to the expired text…" test).
- `useCertPanel` assigns `onCloseRef.current` in an effect (cleared on
  unmount), not during render. No test: it is a ref hand-off with no visible
  behaviour.
- Test: reverting the focus move to the pending text fails
  "moves focus to the pending text when the revalidation turns the row
  pending" (checked by mutation).
- Test: making `recordFailure`'s mark-failure branch answer `true` fails
  "answers a retry, never abandoned, when marking the failure itself fails"
  (checked by mutation).

Ruled out:

- `restoreFocus` staying true: the flag is deliberate. It carries focus from
  the trigger on to the pending or expired text when the revalidation removes
  the trigger a moment later; clearing it at the trigger would lose that hop.
  The effect runs only when `confirming` or `revokeState` changes and moves
  focus only when the page has lost it, so a stale true moves nothing.

## Handoff

2026-12-07, from the driver after the person's preview review of 8282598:
the person sent it back to verify. In a real browser (browser-check on the
verify-duro-app dev server), the bulk revoke dialog's "nothing to revoke"
state with its "Done" button and the live-region sentence was never seen:
in 3 of 3 two-tab runs (tab A ticks certs in Alice's Certificates panel, tab
B revokes them, tab A confirms), the dialog showed Cancel / Confirm Revoke
and closed about 185 ms later. Find the real path to that state and show it
live, or, if the dialog closes before it can show, fix that and show it.
Then verify, run implementation-review on the new tree, commit, and stop
before the push: report `HELD preview needed for <head sha>` with the exact
steps that reach the state. Remove this section in that commit.
