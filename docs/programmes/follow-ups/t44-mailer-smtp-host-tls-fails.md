+++
type = "task"
mode = "afk"
status = "closed"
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

## Resolution

gist: nodemailer dials the IPv6 address of stalwart-mail-external first, Stalwart listens on IPv4 only and the ambient mesh accepts then resets the connect; the mailer now binds `localAddress: "0.0.0.0"` so it dials IPv4.

- Cause: the trailing dot was not involved (a dotless host fails the same, and raw TLS with the dotted name verifies). nodemailer 10.5 resolves A and AAAA itself and dials IPv6 first with `autoSelectFamily`. `stalwart-mail-external` is dual-stack, but every Stalwart listener binds `0.0.0.0` (`/proc/net/tcp6` is empty). The duro namespace is in the ambient mesh, so ztunnel completes the IPv6 TCP connect, the fallback never runs and the TLS handshake is reset.
- Probe, 2026-12-07, web and worker pods on `1.71.0`: `verify()` with the mailer's options fails `ESOCKET` 4 of 4; the same options plus `localAddress: "0.0.0.0"` pass 4 of 4, by host name.
- Fix: `app/lib/services/EmailService.server.ts`, pinned by a test in `EmailService.server.test.ts` that drives the real nodemailer with stubbed DNS and `net.connect`, and fails without the option. Plan: `docs/plans/2026-12-07-mailer-smtp-ipv4.md`. It reaches production with duro-app `v1.72.0` and the homelab chart bump.
- Open for the person: send an invite to their own address from `/admin/invites` in production, and resend the invites that failed during the outage.
- Follow-up, homelab: `stalwart-mail-external` advertises an IPv6 ClusterIP that no Stalwart listener serves, and any client in the mesh that prefers IPv6 breaks the same way. Either bind the listeners on `[::]` or make the Service single-stack.
