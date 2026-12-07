---
status: done
branch: prog/follow-ups/t33-revocation-ui-lows
repos: [duro-app]
ticket: duro-app:follow-ups/t33-revocation-ui-lows
---

# Revocation UI lows

Small fixes left by t24; see the ticket's Resolution for each item's outcome.

## Verification

- `vitest` on DevicesSection, admin components, cert-revocation: pass; the
  focus and recordFailure regression tests fail under mutation of the code
  they guard.
