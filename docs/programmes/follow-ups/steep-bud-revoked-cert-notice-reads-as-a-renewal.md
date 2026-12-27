+++
type = "task"
mode = "afk"
status = "open"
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
