+++
type = "task"
mode = "afk"
status = "open"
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
