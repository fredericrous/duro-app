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

- Bulk dialog: the body text sits in an always-mounted `LiveRegion`, which
  announces
  "No active certificate is left to revoke" when the last ticked cert leaves
  the active set; the footer button reads "Done" instead of a second "Close";
  the header close takes its label from `common.close`, so it reads
  "Fermer" in French (`RevokeDialogs.test.tsx`). The single-user dialog's
  close label is localized too.
  The state shows only when the page reloads its data while the dialog is
  already open (the return to the tab, or the 45 s poll). Confirming on
  stale data closes the dialog as any confirm does.
- Abandoned toast (`devices.list.revokeAbandoned`, en and fr) now quotes the
  button's text by nesting `$t(devices.list.revokeFailed)`, so the two cannot
  drift.
  The new wording has no test of its own beyond the existing toast tests.
- Expired refusal: an expired failed row used to render nothing, dropping
  focus to the page. It now renders a focusable, visible "Nothing to revoke"
  text, the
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
