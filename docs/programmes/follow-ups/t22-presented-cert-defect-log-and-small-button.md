+++
type = "task"
mode = "afk"
status = "closed"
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

## Resolution

gist: presented-cert logs a defect at Error and a failure at Warning; the pending-claim resume button is at default size on both paths.

- Defects: `Cause.isDie` picks the level in the check's `catchAllCause`. A
  die in the lookup or the joined CA check, alone or mixed with a failure,
  logs `presented-cert: check died (a defect)` at Error with the pretty
  cause; a typed failure or a lone interrupt keeps the Warning. The status
  is `Unavailable` either way. Four tests capture the log level and
  payload; three fail on the old code. A CA daemon that dies after its
  request timed out is outside the handler (unchanged).
- Button: the `size` prop is gone, so "Show the link again" matches the
  email path's default size. Measured at 390 px: 129.8×28 px → 161.5×39 px
  with a fine pointer; 44 px tall before and after on touch (greenrack's
  coarse-pointer minimum). The ticket's 22 px estimate was stale: the small
  button was 28 px, already over WCAG 2.5.8's 24 px.
- Plan: docs/plans/2026-12-04-presented-cert-defect-log-button.md.
