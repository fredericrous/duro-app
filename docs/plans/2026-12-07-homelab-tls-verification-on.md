---
status: active
branch: prog/follow-ups/t37-homelab-tls-verification-on
repos: [duro-app, homelab]
adrs: []
ticket: duro-app:follow-ups/t37-homelab-tls-verification-on
plan-id: p-01M98GK7J6CGHEF67Q5ABZK99E
---

# Turn TLS verification back on for duro in homelab

## Review panel

👉 **Decide:** none; the one thing for the person is merging homelab pull request B (trust root).
📍 duro-app, homelab · 5 phases · 2 steps for you · next: Phase 5's signed-in checks (cert issue, admin revoke, OIDC login, invite mail), by the person. Panel: backend, platform (sonnet-5-5), codex (gpt-6-astra).
**Changed by review:** reverse-order rollback; handshake from both pods before pull request C; rotation staleness stated.
**Verdicts:** 5 approve-with-changes; 6 carried; words 645 → 818 (×1.27, fixes of unsafe or wrong statements); remove 0, merge 0.
📄 Full reviews: [reviews](2026-12-07-homelab-tls-verification-on.reviews.md)

## Picture

```
 today                           after this plan
 -----                           ---------------
 duro --TLS, unchecked--> NAS    nas-integration/nas-vault-ca
                                      | reflected (PR B)
                                      v
                                 duro/nas-vault-ca + vault-internal-ca
                                      | ca-bundle init (PR C)
                                      v
                                 worker (PR C), then web (PR D) --TLS, verified--> NAS
```

A call to NAS Vault used to be accepted whatever certificate answered; after this plan it is checked against the NAS Vault CA.

## Goal

duro's web and worker stop running with `NODE_TLS_REJECT_UNAUTHORIZED=0`, so every outbound TLS connection (NAS Vault above all, which carries the duro-pki token) is verified.

## Non-goals

No app code change. No change to the chart (t19 shipped it). No change to how the NAS Vault CA itself is produced or rotated.

## Code review

- duro-app: none — markdown only (the chart version bump is the release run's)
- homelab: platform (backend left out: Kubernetes manifests only, no service code)

## Behaviour

After Phase 5, neither duro deployment has `NODE_TLS_REJECT_UNAUTHORIZED` in its env; both have `NODE_EXTRA_CA_CERTS=/certs/ca.crt`, a bundle of `vault-internal-ca` and the NAS Vault CA. Cert issue, revoke, CRL publish, OIDC login and invite mail work as before.

The NAS Vault CA reaches the `duro` namespace as a Reflector copy of `nas-integration/nas-vault-ca`. Reflector copies nothing unless the source allows it, and the source is under `kubernetes/homelab/security/configs/`, which is homelab's trust root: the merge bot holds that pull request and the person merges it. The other route, substituting `NAS_VAULT_CA_B64` into `apps/duro`, is no way around it: the variable is only in `cluster-vars`, and duro's Flux Kustomization (also trust root) substitutes only from `cluster-config`.

## Phases

- [x] Phase 1: release duro-app `v1.71.0`, which carries t19's chart change. Tag only; the release run bumps `chart/duro-app/Chart.yaml`.
- [x] Phase 2, homelab pull request A (merge bot): chart `1.70.0` to `1.71.0` in `kubernetes/homelab/apps/duro/helm-release.yaml`. Both flags stay `"0"` (chart default), so only the release itself changes.
- [x] Phase 3, homelab pull request B (trust root, the person merges): allow reflection to `duro` on the source in `kubernetes/homelab/security/configs/nas-integration/nas-vault-ca-secret.yaml`, and add the empty reflected `duro/nas-vault-ca` Secret to `kubernetes/homelab/apps/duro/internal-ca-reflector.yaml`. No pod changes.
- [x] Phase 4, homelab pull request C (merge bot), only after `duro/nas-vault-ca` has a non-empty `ca.crt`: set `internalCA.extra: [{secretName: nas-vault-ca}]` and `worker.env.NODE_TLS_REJECT_UNAUTHORIZED: null` in `kubernetes/homelab/apps/duro/helm-release.yaml`.
- [ ] Phase 5, homelab pull request D (merge bot), only after Phase 4's checks pass: set `web.env.NODE_TLS_REJECT_UNAUTHORIZED: null` in `kubernetes/homelab/apps/duro/helm-release.yaml`.

### 🧑 Your steps

- Sign out of `https://home.daddyshome.fr` and back in — because the OIDC login check needs your session.
- On `/admin/invites`, invite your own address, tagged `+t37`, with the least privileged group, then revoke that invite — because cert issue, invite mail and admin revoke need a signed-in admin.

## Decision log

- 2026-12-07: Reflector over a literal copy of the certificate in `apps/duro`, because a literal sidesteps the trust root. The copy is not rotation-proof: `NAS_VAULT_CA_B64` is a bootstrap-time snapshot that is kept once set, so after a NAS CA rotation it must be refreshed in `cluster-vars` by hand or duro's NAS calls fail verification. The worker-side signal is the CRL-not-published alert in homelab's `client-crl-alerts.yaml`.
- 2026-12-07: pull request B holds no values change, because the chart's CA sources are not optional and `duro-worker` uses the `Recreate` strategy: `internalCA.extra` before the copy exists would leave the worker down.

## Verification

- Phase 1: `amont land --tag v1.71.0`, then the release run, the charts pull request and the chart index: all green, merged, and `duro-app-1.71.0` served.
- Phase 2: HelmRelease Ready on `1.71.0`; web and worker pods Ready; worker logs `crl: published` after its restart (the publisher ticks at start) and no `crl: publish failed`.
- Phase 3: `duro/nas-vault-ca` has a `ca.crt` whose certificate subject is `nas-vault-internal-ca`. Before pull request C, from the web pod and from the worker pod, `tls.connect` to `nas-vault.vault.mesh:15443` (SNI the same) with `rejectUnauthorized: true` and `ca` = Node's root certificates plus that reflected `ca.crt` (piped on stdin) reports `authorized: true`; any error stops C.
- Before pull request C: read the `forgejoUrl` of each installed `forgejo-teams` plugin; if it is `https`, a `tls.connect` to that host with `rejectUnauthorized: true` and the same CAs plus `vault-internal-ca` reports `authorized: true`.
- Phase 4: both pods Ready, init container `ca-bundle` exit 0; worker env has no flag and has `NODE_EXTRA_CA_CERTS`; worker logs `crl: published`. Then, in the web pod with the flag unset (`env -u`), a `tls.connect` with `rejectUnauthorized: true` to NAS Vault, the OIDC issuer and Stalwart 465 reports `authorized: true` for each.
- Phase 5: web env has no flag; pod Ready; no certificate error in the logs; one cert issue, one admin revoke of that cert, one OIDC login and one invite mail to an own address.
- Rollback: revert in reverse order only (D, then C, then B). C is not reverted while D is merged (web would verify without the NAS CA), and B is not reverted while C is merged (`internalCA.extra` sources are not optional, so the `Recreate` worker could not start). Reverting B is again a trust-root merge by the person.

## Observed

- Phase 1: `amont land --tag v1.71.0` landed `2f6b73c`; release run `success`; charts #546 merged; the index serves `duro-app-1.71.0`.
- Phase 2: homelab #1478 merged; HelmRelease `Ready` on `duro-app@1.71.0`; new web and worker pods Ready on image `1.71.0`; worker logged `crl: published revoked=18` at 15:33:33Z, `duro_crl_missing_serials 0`, no certificate error; both flags still `0`.
- Phase 3, before the push of homelab #1479: `kubectl kustomize kubernetes/homelab/apps/duro` gives `duro/nas-vault-ca` with `reflects: nas-integration/nas-vault-ca` (as expected); `kubectl kustomize` of `security/configs/nas-integration` shows both `reflection-allowed` annotations on the source (as expected). The reflected certificate and the handshakes are checked after the merge and gate pull request C.
- Phase 3, after the merge of homelab #1479: `duro/nas-vault-ca` has a `ca.crt` with subject `CN=nas-vault-internal-ca` (as expected). With `rejectUnauthorized: true`, from the web pod and from the worker pod, NAS Vault 15443, the OIDC issuer, Stalwart 465 and the three `https` plugin hosts (`forgejoUrl`, `immichUrl`, `plexUrl`) each report `authorized: true` (as expected).
- Phase 4, before the push of homelab #1483: a server-side dry-run keeps `worker.env.NODE_TLS_REJECT_UNAUTHORIZED: null`; `helm template` of chart 1.71.0 with these values drops the flag on the worker, keeps `"0"` on web and bundles both CAs (as expected).
- Phase 4, live after homelab #1483 (16:39Z): both pods Ready, `ca-bundle` exit 0, `/certs/ca.crt` holds two certificates; the worker env has no flag and has `NODE_EXTRA_CA_CERTS`; the worker logged `crl: published revoked=18` at 16:39:56Z, `duro_crl_missing_serials 0`; in the worker a `fetch` of `${NAS_VAULT_ADDR}/v1/sys/health` answers 200 and, with `NODE_EXTRA_CA_CERTS` unset, fails `UNABLE_TO_VERIFY_LEAF_SIGNATURE`; in the web pod with the flag unset the six handshakes report `authorized: true` (all as expected).
- Phase 5, before the push of homelab #1485: a server-side dry-run keeps `web.env.NODE_TLS_REJECT_UNAUTHORIZED: null`; `helm template` renders no flag and `NODE_EXTRA_CA_CERTS` on both workloads (as expected).
- Phase 5, live after #1485 (16:52Z): HelmRelease `Ready` (`duro.v158`); web env has no flag; both pods Ready, 0 certificate errors in either log. In the web pod, a `fetch` of NAS Vault health answers 200 with the bundle and fails `UNABLE_TO_VERIFY_LEAF_SIGNATURE` without it; OIDC discovery and JWKS 200; NAS Vault `token/lookup-self` 200 (all as expected).
- Phase 5, not run: cert issue, admin revoke, OIDC login and invite mail. They need a signed-in admin, and the person's Chrome had remote debugging off.
- Mail, unexpected: nodemailer `verify()` with the mailer's own `ca` fails `ESOCKET` when `SMTP_HOST` is the configured hostname (trailing dot), whether it resolved to the IPv4 or the IPv6 address of `stalwart-mail-external`. It succeeds against the IPv4 literal with a dotless `servername`. Raw TLS to the IPv6 address resets before any certificate; raw TLS by hostname and to IPv4 succeeds. The cause is not known. It fails the same with the flag `0` and with `vault-internal-ca` alone, so this plan did not cause it; the invite mail is likely to fail until it is fixed.

## Implementation review

- homelab #1478: approve (implementation, platform).
- homelab #1479: approve on the final tree; round 1 asked for the pre-push results to be recorded (see Observed).
- homelab #1483: implementation approve after one delta (plan record only), platform approve.
- homelab #1485: approve (implementation, platform).
- duro-app record of #1483 and #1485: approve-with-changes, stale panel line fixed.

<!-- panel: repos=duro-app,homelab reviewers=backend,platform,codex body-sha=eb516e3472c5 -->
