+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# Revoked-cert notice reads as a renewal

## Question

On 2026-12-27 the person opened `home.daddyshome.fr`, was sent to /devices, and
read the presented-revoked notice as "my certificate needs to be renewed",
though their current certificate (renewed 2026-12-24, valid to 2027-03-24) was
fine. The browser was still presenting the certificate that renewal replaced
(serial `6fbc473e…07db`, logged as `presented-cert: the device presented a
revoked certificate of its user`). "Add a device" then offered only the email
path, and the person could not tell why (they asked whether it costs a mail
send, or is a security choice).

Make the notice say what happened and what to do, in this order:

1. This device presented an old certificate that has been revoked. When it was
   replaced by a renewal (or a newer one is active on this account), say so.
2. If you already have the new one, restart the browser so it offers that
   certificate (browsers cache their choice for the whole session), or remove
   the old one from the browser's store.
3. Otherwise, add a device. The link goes by email only while this device
   presents a revoked certificate, so a lost device cannot get a new one from
   the screen. State that reason in the dialog's email-only state as well.

## Look at

- `app/locales/{en,fr}/*.json`: `devices.presentedRevoked.*` and the
  `devices.qr` email-only strings.
- `app/lib/workflows/presented-cert.server.ts` (`emailOnly`, `isRestricted`)
  and `app/routes/devices.tsx` (`emailOnlyWhileRevoked`).
- `app/components/DevicesSection/DevicesSection.tsx`: the `delivery === "email"` state.
- Whether the loader can tell "replaced by a renewal / another active cert
  exists" cheaply (CertificateRepo), to pick the wording in step 1.
- Inbox line of 2026-12-23 (session 695a3ba6): the cert test step's "Another
  certificate answered" is a dead end for the same browser-caching reason; the
  restart advice may belong in both places.

## Answer looks like

Revised en+fr copy for the notice (renewal-replaced and plain-revoked
variants) and for the email-only dialog, with the reason given there.

## Done when

The notice names the old certificate as revoked, gives the restart step before
"Add a device" when another active certificate exists, and the email-only
dialog says why it emails. Tests cover both notice variants.

Filed 2026-12-27 from the person's report (home redirect to /devices, email-only
add-device).

## Resolution

The notice on `/devices` now says what happened, then what to do, in up to three paragraphs:

1. This device presented an old certificate, revoked on its date. A renewal replaced it, or the account has another active certificate, or neither is said.
2. When another active certificate exists: quit the browser completely, reopen it and choose the new certificate; if the old one comes back, remove it from the device. This comes before "Add a device".
3. Otherwise, add a device. The link goes by email only, so that a lost device can't get a new certificate from its screen.

The dialog gives the same reason while it sends the email and once it is sent. The wording is neutral when the server emailed without the page asking for it.

`presentedRevokedNotice` returns `replacedBy` (`renewal`, `other` or `null`), read only on a proven revoked hit and bounded in time. A lookup that fails gives `null`: the notice still shows, without the replacement sentence and the restart step. A certificate whose claim link was never opened, or whose revocation is in flight, does not count as active.

The certificate test step's "Another certificate answered" gives the same restart advice. The email-only rule itself did not change.

decided-by: agent (ADR-0080); reopen: set status = "open" in docs/programmes/follow-ups/steep-bud-revoked-cert-notice-reads-as-a-renewal.md

Plan: `docs/plans/2026-12-27-revoked-notice-says-what-happened.md`.

gist: the revoked notice names the old certificate, puts the browser restart before "Add a device", and says why the link goes by email only
