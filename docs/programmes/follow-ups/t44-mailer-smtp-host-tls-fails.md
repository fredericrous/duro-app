+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
+++

# The mailer cannot open TLS to SMTP_HOST by name

## Question

Found while verifying t37 on 2026-12-07: nodemailer's `verify()`, with the
mailer's own `ca`, fails `ESOCKET` when `SMTP_HOST` is the configured
hostname (it has a trailing dot), whether the name resolves to the IPv4 or
the IPv6 address of `stalwart-mail-external`. It succeeds against the IPv4
literal with a dotless `servername`. Raw TLS to the IPv6 address resets
before any certificate; raw TLS by hostname and to IPv4 succeeds. It fails
the same with `NODE_TLS_REJECT_UNAUTHORIZED=0` and with `vault-internal-ca`
alone, so t37 did not cause it. Invite and notification mail likely fail
in production until it is fixed.

Why does the connection by name fail, and what is the smallest fix (the
trailing dot reaching SNI or the certificate's name check, an address
family choice, or the Stalwart listener)?

## Look at

- `docs/plans/2026-12-07-homelab-tls-verification-on.md`, section Observed,
  the Mail line: the probes already run.
- The mailer's transport options (`host`, `servername`, `tls.ca`) in
  `app/lib/`, and the `SMTP_HOST` value in homelab's duro release.
- Stalwart's external service and its listeners in homelab.

## Answer looks like

The cause in one sentence, backed by a probe that fails before the fix and
passes after; the transport change (or homelab change) as a PR.

## Done when

An invite sent from `/admin/invites` in production arrives, the mailer's
`verify()` passes by hostname, and a test pins the transport options that
fix it.
