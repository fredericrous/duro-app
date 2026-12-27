+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Check the revoked notice on /devices with a real certificate

## Question

After the next release, check the revoked-certificate notice on `/devices`
(PR #306) with a real revoked certificate through the production gateway. Also
check whether the browser asks for a certificate again after a restart, and
whether the notice's restart step (quit, reopen, choose the new certificate)
matches what the browser does.

## Look at

- `docs/programmes/follow-ups/steep-bud-revoked-cert-notice-reads-as-a-renewal.md` (Resolution): what the notice now says, and when it names a replacement.
- `app/lib/workflows/presented-cert.server.ts` (`presentedRevokedNotice`, `replacedBy`) and `app/routes/devices.tsx`.
- A session has no client certificate of its own: a browser-check run against the production URL cannot present one. If the session cannot obtain a revoked certificate to present, it holds the ticket with that reason; it does not simulate one.

## Answer looks like

For each case (a revoked certificate with a renewal that replaced it, and one
with no active replacement): the notice text shown on `/devices`, the browser
behaviour after a restart, and a note of whether the restart step matched it.

## Done when

Both cases are observed through the production gateway, or the ticket is held
with the reason it could not present a revoked certificate.
