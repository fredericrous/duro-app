+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# presented-cert logs a defect as a warning; a small phone button

## Question

`presented-cert.server.ts` uses `catchAllCause` and logs a defect at `logWarning`, the same as a repo failure. Should `Cause.isDie` be logged at `logError` instead? Separately, the DevicesSection pending-claim "Show the link again" button is `size=small` (about 22 px) on the phone path, under the 24 px target of WCAG 2.5.8.

## Look at

- `app/lib/workflows/presented-cert.server.ts` (the `catchAllCause`).
- `app/components/DevicesSection/DevicesSection.tsx` (the pending-claim Alert's button).

## Answer looks like

Defects are logged at `logError` with a test. The button is at default size, checked at 390 px.

Filed 2026-11-28 from the duro-app inbox (revoked-cert-notice implementation-review and interface-review).
