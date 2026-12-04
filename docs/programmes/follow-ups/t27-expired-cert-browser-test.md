+++
type = "task"
mode = "hitl"
status = "open"
blocked_by = []
repos = ["homelab"]
+++

# Do your browsers still present an expired client cert

## Question

The expired-cert renewal (t20) assumes Safari on iOS and the macOS browsers
still offer an expired client identity in the TLS handshake. Some client-cert
stores filter expired identities out. If they do, the renewal build is not
worth doing. Only the person's devices can answer it; curl passing proves
nothing.

## Checklist (the person)

1. Issue a short-TTL client cert (for example 10 minutes) from pki-client and
   install it on the iPhone and the Mac.
2. Let it expire.
3. Open a scratch listener whose ClientTrafficPolicy sets
   `tls.clientValidation.allowExpiredCertificate: true` (sketch in the t20
   Resolution) in Safari iOS, Safari macOS and the Mac's other browser.
4. Record, per browser: was the cert offered (200 / XFCC carries the serial),
   or did the handshake go without one.

## Answer looks like

One line per browser: offered or filtered. Any "filtered" on the person's
primary devices closes the renewal build as not worth doing.

Filed 2026-12-04 from the t20 report (PR #211).
