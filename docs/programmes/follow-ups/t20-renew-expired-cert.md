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

gist: Envoy Gateway can do it (`clientValidation.allowExpiredCertificate` beside `crl.refs`), but an expired cert cannot reach Authelia for the fresh login, so the build waits on Phase 5 and a choice of second factor.

2026-12-04. Researched on duro-app 7219cbe and homelab 2113a0b47. Nothing
was built: this answers the question and sketches the build.

**Envoy Gateway: yes.** The vendored ClientTrafficPolicy CRD (gateway-crds-helm
v1.9.1, `kubernetes/homelab/crds/envoy-gateway/gateway.envoyproxy.io_clienttrafficpolicies.yaml:1466`)
has `tls.clientValidation.allowExpiredCertificate`. It skips only the NotAfter
check ("expired but otherwise valid (CA chain, signature)"). It is a sibling
of `clientValidation.crl.refs` (`:1547`), so both fit on one listener. A CEL
rule (`:1796`) allows it only when `mode` is unset, `VerifyIfGiven` or
`RequireAndVerify`. In Envoy the flag ignores only the expiry errors in the
verify callback, so a revoked serial still fails the handshake with
`certificate revoked`. The scratch loop below has to confirm that on the
cluster.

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

1. _Recommended:_ **email-only renewal on the renew host, no OIDC.** The new
   cert's claim link is mailed to the account address. It opens on
   `join.daddyshome.fr` (`INVITE_BASE_URL`, listener `duro-public-https`), so
   a device without a valid cert can open it. Holding the expired key then
   gets an email sent and nothing more: the second factor is the mailbox. A
   leaked key from a lost device renews nothing unless the thief also reads
   the mail. This matches the person's lean past 14 days. The cost: there is
   no QR on screen for a cert that expired under 14 days, which the person's
   rule wanted. Within 14 days the user can still scan a QR from another,
   valid device on /devices.
2. **A second Authelia hostname behind the renew listener**
   (for example `auth-renew.daddyshome.fr`), with the same
   `allowExpiredCertificate` + CRL CTP. This keeps the person's full flow
   (QR + email) under 14 days. It is unverified on two counts: whether
   Authelia derives its OIDC issuer from the request host, and whether its
   session cookie domain covers the new host. duro's `OIDC_ISSUER_URL` is
   fixed (`app/lib/services/OidcClient.server.ts:73`), so duro needs a second
   OIDC client config for the renew flow. It needs a prototype before a plan.

Either way, "fresh" means more than an existing session. duro sends no
`prompt=login` or `max_age` today. Under option 2 the renew flow asks for
`max_age=0` (or `prompt=login`), checks `auth_time` is within a few minutes,
and checks that the OIDC username equals the cert row's username.

**Sketch (homelab), for either option:**

- Listener `duro-renew-https` in `security/gateways/envoy-gateway/homelab-gateway.yaml`,
  hostname `renew.daddyshome.fr`. Add the name to the `daddyshome-fr-san-tls`
  SANs and external-dns.
- A hand-written ClientTrafficPolicy `mtls-duro-renew-https` in
  `security/gateways/envoy-gateway/`, outside both Kyverno generators:
  `tls.clientValidation` with `mode: RequireAndVerify`,
  `allowExpiredCertificate: true`, `caCertificateRefs: [daddyshome-ca-cert]`
  (pki-client only, never the break-glass bundle),
  `crl: {refs: [{kind: Secret, name: client-crl}], onlyVerifyLeafCertificate: true}`,
  and `headers.xForwardedClientCert: {mode: SanitizeSet, certDetailsToAdd: [Cert]}`.
- An HTTPRoute `duro-renew` annotated `kyverno.homelab.io/skip-mtls: "true"`
  only, so neither generator writes this CTP and
  `validate-listener-mtls-consistency` sees one mode per listener. It routes
  only `/renew` (and `/renew.data`), plus `/auth/*` under option 2.
- The renew route on the duro side is reached only from that listener. It
  refuses any request whose `Host` is not `renew.daddyshome.fr`, because no
  other listener should ever forward an expired cert.

**Sketch (duro): route `/renew`.** It reads the presented serial with
`parseXfccCert` + `canonicalSerial` (`app/lib/client-cert.server.ts`), as
`presentedCertStatus` does. It offers renewal only when **check 1** passes,
and under option 2 only after **check 2**:

- _Check 1, the cert:_ the serial maps to a row
  (`CertificateRepo.findBySerialCanonical`) of a known, active user;
  `revoked_at IS NULL` **and** `revoke_state IS NULL`; and `ClientCaTrust`
  says `issued` (not `not-issued`, and not `unknown`, which fails closed). The
  revoke-state test matters: `markRevokePending`
  (`CertificateRepo.server.ts:289`) sets `revoke_state = 'pending'` and leaves
  `revoked_at` null, and a pending or failed revocation is not on the CRL yet.
  The CRL is the outer check, and the DB row is the authoritative one. The cert
  must have expired at most 30 days ago (the cap: the CRL keeps revoked serials
  because no tidy is configured, but duro keeps its own bound anyway). It must
  not already have a successor (`findLatestRenewalOf`). An unexpired cert is
  sent to /devices instead. Delivery, under the person's rule: expired under
  14 days, the full flow (option 2) or email (option 1); 14 to 30 days, email
  only; past 30 days, refused and sent to an admin.
- _Check 2, the person (option 2 only):_ the OIDC callback's `auth_time` is
  fresh and its username equals the cert row's username.
- Then the existing `resendCert(..., {renewedFromSerial, delivery})` path,
  whose `cert.issued` audit row gains `path: "expired-renew"`.
  `consumeReveal` already revokes the old serial when the new cert is claimed.

**Tests that prove each check:**

- vitest, check 1, in `app/lib/workflows/expired-renew.server.test.ts`
  (new), one case each, each refused: revoked; `revoke_state` pending;
  `revoke_state` failed; unknown serial; another user's serial; expired past
  30 days; signed by the break-glass CA (`not-issued`); CA check `unknown`;
  already renewed. Allowed: expired 3 days (full flow) and 20 days (email
  only). Sent to /devices: not expired. Refused: a wrong `Host`.
- vitest, check 2 (option 2): a stale `auth_time` is refused; an OIDC user
  different from the cert's username is refused.
- homelab: a kyverno test that no generated CTP carries
  `allowExpiredCertificate`. The Phase 4 `s_client` scratch loop is rerun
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
