+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app", "homelab"]
+++

# Offer renewal to a user whose cert expired

## Question

A user whose client cert has expired, but which the CA still signs and does
not list as revoked, gets a TLS refusal and no way back short of an admin.
Could duro recognise that cert and offer the renew workflow?

The gateway refuses expired certs during the handshake, so this needs a
dedicated listener that ignores certificate dates but still checks the CRL: a
cert that is both revoked and expired gets no offer. Every other listener
keeps `optional: false` and its date check.

Holding the expired key must never be enough on its own. Otherwise a key
leaked from a lost device renews itself forever, and the CRL never catches
it, because every new serial starts out unrevoked. The renewal on that
listener also needs a fresh OIDC login as the same user, and it is offered
only within a cap after expiry (30 days unless the answer argues for
another).

Start after Phase 5 of
`docs/plans/2026-11-25-gateway-enforces-client-cert-revocation.md`
(enforcement on every listener).

## Look at

- Envoy Gateway's ClientTrafficPolicy `tls.clientValidation`: whether it
  exposes Envoy's `allow_expired_certificate`, and whether that combines with
  `crl.refs` on one listener.
- `kubernetes/homelab/security/configs/kyverno-policies/generate-mtls-client-traffic-policy.yaml`
  (the per-listener CTP data after Phase 5).
- duro's renewal path: `renewed_from_serial` in `CertificateRepo.server.ts`
  and the settings cert flow, plus how duro would tell the presented
  serial's state apart from the forwarded client-cert header.

## Answer looks like

Yes or no on Envoy Gateway support, with the CTP field or the gap named. If
yes, a sketch of the listener (host, CTP, CRL ref) and of the duro route that
reads the presented serial. It offers renewal only to an unrevoked cert of a
known user that expired within the cap, and only after a fresh OIDC login as
that user. Both checks are named, with the test that proves each.

Filed 2026-11-26 from the cert-revocation Phase 1 session's inbox.

## The person's rule (2026-11-26)

For a family homelab: security, but simple.

- A certificate expired less than 14 days ago and not revoked keeps the full
  flow, a QR code and an email, as before the revoked-cert-notice branch.
- A revoked certificate is email-only and confined to /devices.
- Past 14 days it is undecided. The lean is email-only plus a fresh sign-in,
  not a hard refusal.

The revoked-cert-notice code already treats a merely expired, unrevoked cert
as NotRevoked, so it needs no change. The work is the dedicated listener.

## Resolution

gist: Envoy Gateway can do it (`clientValidation.allowExpiredCertificate` beside `crl.refs`), but an expired cert cannot reach Authelia for the fresh login, so the build waits on Phase 5, a second Authelia host prototype and a browser test.

2026-12-04. Researched on duro-app 7219cbe and homelab 2113a0b47. Nothing
was built: this answers the question and sketches the build.

**Envoy Gateway: yes.** The vendored ClientTrafficPolicy CRD (gateway-crds-helm
v1.9.1, `kubernetes/homelab/crds/envoy-gateway/gateway.envoyproxy.io_clienttrafficpolicies.yaml:1466`)
has `tls.clientValidation.allowExpiredCertificate`, documented as skipping the
NotAfter check ("expired but otherwise valid (CA chain, signature)"); Envoy's
callback likely also ignores not-yet-valid, which does no harm here. It is a sibling
of `clientValidation.crl.refs` (`:1547`), so both fit on one listener. A CEL
rule (`:1796`) allows it only when `mode` is unset, `VerifyIfGiven` or
`RequireAndVerify`. In Envoy the flag ignores only the validity-date errors in
the verify callback, so a revoked serial should still fail the handshake with
`certificate revoked`. Which check BoringSSL reports first is unproven: the
scratch loop below has to confirm it on the cluster.

**Gate: Phase 5 has not landed.** On homelab 2113a0b47, neither generator
(`generate-mtls-client-traffic-policy.yaml`, `generate-mtls-xfcc-client-traffic-policy.yaml`)
emits a `crl` key, so Phase 4 (pilot) has not landed either. The sketch below
needs only Phase 3's `client-crl` Secret, but the ticket starts the build
after Phase 5. A renew listener that refuses revoked certs is no use while
every other host still lets them in.

**Main finding: the fresh OIDC login cannot happen through
`auth.daddyshome.fr`.** Listener `https-authelia` keeps `optional: false` and
its date check (break-glass bundle, no CRL). A device whose only cert has
expired fails the TLS handshake there, so the redirect to Authelia dies before
the login form. Relaxing `https-authelia` would break this ticket's rule that
every other listener keeps its date check, so it is rejected. The options:

1. _Recommended:_ **a second Authelia hostname behind the renew listener**
   (for example `auth-renew.daddyshome.fr`), with the same
   `allowExpiredCertificate` + CRL CTP. It is the only option that keeps the
   ticket's fresh OIDC login (password + 2FA), and the person's full flow
   (QR + email) under 14 days. It is unverified on two counts: whether
   Authelia derives its OIDC issuer from the request host, and whether its
   session cookie domain covers the new host. duro's `OIDC_ISSUER_URL` is
   fixed (`app/lib/services/OidcClient.server.ts:73`), so duro needs a second
   OIDC client config for the renew flow. It needs a prototype before a plan.
2. **Email-only renewal on the renew host, no OIDC.** The new cert's claim
   link is mailed to the account address. It opens on `join.daddyshome.fr`
   (`INVITE_BASE_URL`, listener `duro-public-https`), so a device without a
   valid cert can open it. This **departs from the ticket's requirement** of a
   fresh OIDC login: the second factor becomes the mailbox. On a lost phone
   the mail app is usually still signed in, which is exactly the leaked-key
   case the ticket guards against, so the thief gets the new cert too. It
   also fails if the account mailbox sits behind an mTLS listener
   (`mail.daddyshome.fr` is one). Only the person can accept that trade-off;
   it matches their lean past 14 days, but not their full flow under 14.

"Fresh" means more than an existing session. duro sends no `prompt=login` or
`max_age` today. The renew flow asks for `max_age=0` (or `prompt=login`),
checks `auth_time` is within a few minutes, checks that the OIDC username
equals the cert row's username, and binds the round-trip to the serial: the
serial rides in the OIDC state cookie, and the callback's XFCC must present
the same serial.

**Sketch (homelab), for either option:**

- Listener `duro-renew-https` in `security/gateways/envoy-gateway/homelab-gateway.yaml`,
  hostname `renew.daddyshome.fr`. Add the name to the `daddyshome-fr-san-tls`
  SANs and external-dns.
- Under option 1, a second listener `authelia-renew-https`, hostname
  `auth-renew.daddyshome.fr`, routed to Authelia, with the same SAN and DNS
  additions.
- One hand-written ClientTrafficPolicy `duro-renew-expired` (no `mtls-`
  prefix, so it never collides with a generator's `mtls-<section>` name) in
  `security/gateways/envoy-gateway/`, outside both Kyverno generators. Its
  `targetRefs` list exactly `duro-renew-https` and, under option 1,
  `authelia-renew-https`. It sets:
  `tls.clientValidation` with `mode: RequireAndVerify`,
  `allowExpiredCertificate: true`, `caCertificateRefs: [daddyshome-ca-cert]`
  (pki-client only, never the break-glass bundle),
  `crl: {refs: [{kind: Secret, name: client-crl}], onlyVerifyLeafCertificate: true}`,
  and `headers.xForwardedClientCert: {mode: SanitizeSet, certDetailsToAdd: [Cert]}`.
- An HTTPRoute `duro-renew` annotated `kyverno.homelab.io/skip-mtls: "true"`
  only, so neither generator writes this CTP and
  `validate-listener-mtls-consistency` sees one mode per listener. It routes
  only `/renew` (and `/renew.data`), plus `/auth/*` under option 1. The
  Authelia route on `authelia-renew-https` carries the same `skip-mtls`
  annotation, so the generator writes no `mtls-authelia-renew-https` beside
  `duro-renew-expired` (two CTPs on one listener would conflict).
- The renew HTTPRoute sets a request header (`x-duro-listener: renew`, via a
  `RequestHeaderModifier` filter that overwrites any client value), and duro
  serves `/renew` only when it is present. Every other duro HTTPRoute
  (`duro-home`, `duro-health`, the admin-API and public routes) removes that
  header with its own `RequestHeaderModifier`, so a client on
  `home.daddyshome.fr` cannot forge it. `Host` alone is client-controlled.
  A Kyverno rule refuses a duro-namespace HTTPRoute on any other listener
  that lacks the header-removal filter, so a future route cannot forget it.
- A Kyverno validate policy refuses `allowExpiredCertificate: true` on any
  ClientTrafficPolicy unless its name is `duro-renew-expired`, it sets no
  `targetRef` and no `targetSelectors`, and every `targetRefs` entry has a
  `sectionName` of `duro-renew-https` or `authelia-renew-https`. So
  every other listener keeps its date check by rule, not by convention.

**Sketch (duro): route `/renew`.** It reads the presented serial with
`parseXfccCert` + `canonicalSerial` (`app/lib/client-cert.server.ts`), as
`presentedCertStatus` does. It offers renewal only when **check 1** passes,
and under option 1 only after **check 2**:

- _Check 1, the cert:_ the serial maps to a row
  (`CertificateRepo.findBySerialCanonical`) of a known, active user;
  `revoked_at IS NULL` **and** `revoke_state IS NULL`; and `ClientCaTrust`
  says `issued` (not `not-issued`, and not `unknown`, which fails closed). The
  revoke-state test matters: `markRevokePending`
  (`CertificateRepo.server.ts:289`) sets `revoke_state = 'pending'` and leaves
  `revoked_at` null, and a pending or failed revocation is not on the CRL yet.
  The CRL is the outer check, and the DB row is the authoritative one.
  But the row is not enough on its own: `revokeAllForUser`
  (`CertificateRepo.server.ts:346-348`) and `listDueRevocations` (`:334`) skip
  rows with `expires_at <= NOW()`, so an admin revoke-all, or a recovery
  approved with `revokeOthers`, leaves an already-expired cert with both
  columns NULL and off the CRL. So the build changes those two paths too: an
  expired row (every one, with no cap, so no second copy of the cap can drift)
  gets `revoked_at = NOW()` and
  `revoke_state = 'completed'` in the DB, with no Vault call. The DB is what
  check 1 reads, and an expired cert is refused at every other listener's
  handshake anyway. The cert
  must have expired at most 30 days ago (the cap: the CRL keeps revoked serials
  because no tidy is configured, but duro keeps its own bound anyway). It
  follows `handleRenewCert`'s cooldown (`app/lib/mutations/settings.ts`): no
  renewal while the cert or its latest successor (`findLatestRenewalOf`) is
  younger than 24 h, so an unclaimed successor delays the user, never locks
  them out. An expired serial renews at most twice: on the second request,
  the first one's unclaimed reveal link is invalidated and its successor row
  is revoked (it would otherwise be a valid serial nobody can claim), and a
  third is
  refused and sent to an admin. That bounds the claim links a leaked key can
  produce before the cap. An unexpired cert is
  sent to /devices instead. Delivery, under the person's rule: expired under
  14 days, the full flow (option 1) or email (option 2); 14 to 30 days, email
  only; past 30 days, refused and sent to an admin.
- _Check 2, the person (option 1):_ the OIDC callback's `auth_time` is
  fresh, its username equals the cert row's username, and its XFCC serial
  equals the one in the state cookie.
- Then the existing `resendCert(..., {renewedFromSerial, delivery})` path,
  whose `cert.issued` audit row gains `path: "expired-renew"`.
  `consumeReveal` already revokes the old serial when the new cert is claimed.

**Tests that prove each check:**

- vitest, check 1, in `app/lib/workflows/expired-renew.server.test.ts`
  (new), one case each, each refused: revoked; `revoke_state` pending;
  `revoke_state` failed; unknown serial; another user's serial; expired past
  30 days; signed by the break-glass CA (`not-issued`); CA check `unknown`;
  expired row after an admin revoke-all (now marked revoked); expired row
  after a recovery approved with `revokeOthers` (same); successor younger
  than 24 h; a third renewal of one serial. Allowed:
  expired 3 days (full flow), 20 days (email only), and an unclaimed
  successor older than 24 h (its reveal link is then invalidated and its
  successor revoked). Sent to
  /devices: not expired. Refused: no `x-duro-listener` header. Repo tests:
  `revokeAllForUser` marks an expired row revoked in the DB without a Vault
  call.
- vitest, check 2 (option 1): a stale `auth_time` is refused; an OIDC user
  different from the cert's username is refused; a callback whose XFCC
  serial differs from the state cookie's is refused.
- homelab, kyverno tests of the validate policies. Refused:
  `allowExpiredCertificate` on a CTP of any other name; `duro-renew-expired`
  targeting `duro-https`; one using `targetRef`; one using
  `targetSelectors`; one with a `targetRefs` entry without `sectionName`; a
  duro route on `duro-https` without the header-removal filter. Admitted:
  `duro-renew-expired` targeting the renew listeners. And no `mtls-*` CTP is
  generated for either renew listener.
- homelab, HTTP: with an expired, unrevoked cert, `x-duro-listener: renew`
  sent to `home.daddyshome.fr/renew` fails at the handshake. With a valid
  cert, duro's `/renew` answers 404 there with a log line saying the header
  was absent. The Phase 4 `s_client` scratch loop is rerun
  with a short-TTL cert left to expire. On `renew.daddyshome.fr`, expired and
  unrevoked gets 200, expired and revoked gets `alert certificate revoked`.
  The same expired cert on `home.daddyshome.fr` is refused at the handshake.

**Open, outside this answer:**

- Browser precondition, untested: the design assumes Safari on iOS and the
  macOS browsers still present an expired client identity. Some client-cert
  stores filter expired identities. Only the person's devices can test it
  (short-TTL cert, let it expire, open a scratch listener with the flag);
  curl passing does not prove it. This is a hitl check, and it decides
  whether the build is worth doing at all.
- `handleRenewCert` (`app/lib/mutations/settings.ts`) checks only
  `revokedAt`. It renews a cert whose revocation is pending, which today is
  reachable only from /devices with a valid cert. Worth a one-line fix.
