---
status: active
branch: prog/follow-ups/t44-mailer-smtp-host-tls-fails
repos: [duro-app, homelab]
adrs: []
ticket: duro-app:follow-ups/t44-mailer-smtp-host-tls-fails
plan-id: p-01M994TVC8958JVVZMVDTZR8R7
---

# Mailer dials SMTP over IPv4

## Review panel

👉 **Decide:** none (programme drive); the invite check in production is the one step for the person.
📍 duro-app, homelab · 3 phases · 2 releases · 2 steps for you · next: Phase 1. Panel: backend, typescript, platform (sonnet), codex.
**Changed by review:** real-nodemailer test; release gates and chart publication checked; proof is bundles plus a real invite.
**Verdicts:** 2 approve, 2 approve-with-changes; 3 carried; words 515 → 742 (×1.44, verifiability fixes); remove 0, merge 0.
📄 Full reviews: [reviews](2026-12-07-mailer-smtp-ipv4.reviews.md)

## Picture

```
 nodemailer: A + AAAA, IPv6 first
   |
 localAddress 0.0.0.0 -> keep IPv4 addresses only        [fix]
   |
 IPv6 -> ztunnel accepts -> Stalwart binds 0.0.0.0 only -> reset  [today]
 IPv4 -> Stalwart 465 -> TLS verified, AUTH OK                    [fixed]
```

duro's mailer binds its socket to an IPv4 address, so nodemailer only dials the family Stalwart listens on.

## Goal

Mail from duro leaves again: `verify()` passes against `SMTP_HOST` by name from the web and worker pods.

## Cause

`stalwart-mail-external` is dual-stack but every Stalwart listener binds `0.0.0.0` (its `/proc/net/tcp6` is empty). nodemailer 10.5 resolves both families itself and dials IPv6 first; the duro namespace is in the ambient mesh, which completes that TCP connect, so nodemailer never falls back to IPv4 and the TLS handshake is reset. The trailing dot in `SMTP_HOST` is not involved.

## Non-goals

No homelab change to Stalwart's listeners or its Service (filed as a follow-up). No change to `SMTP_HOST`. No new setting. No mail sent by the agent.

## Code review

- duro-app: backend, lang:typescript (platform left out: only the release run writes the chart file)
- homelab: platform (backend left out: one version number in a manifest, no service code)

## Behaviour

`EmailServiceLive` creates its transport with `localAddress: "0.0.0.0"`. nodemailer then keeps only the IPv4 addresses of `SMTP_HOST`; SNI and the certificate check still use the host name. Limit: an SMTP host with only IPv6 addresses cannot be reached; none is used.

## Phases

- [x] Phase 1: add the option with a comment giving the reason in `app/lib/services/EmailService.server.ts`, and a test in `app/lib/services/EmailService.server.test.ts` that builds `EmailServiceLive` with the real nodemailer, configured through `ConfigProvider.fromMap` (not `process.env`). It stubs `os.networkInterfaces` (one external IPv4 and one external IPv6), `dns.Resolver.prototype.resolve4`/`resolve6` (one address each) and `net.connect` (captures its options, then throws, so no network is used), calls `sendNotificationEmail`, expects `EmailError`, and asserts the dial went to the IPv4 address with `localAddress: "0.0.0.0"`.
- [x] Phase 2: release duro-app `v1.72.0` with `amont land --tag v1.72.0`, once main CI (including typecheck) is `success` on the commit to be tagged; if a gate refuses, stop and fix it, never push the tag by hand (tag only; the release run bumps `chart/duro-app/Chart.yaml`). It also carries the other fixes merged since `v1.71.0`.
- [x] Phase 3, homelab pull request (merge bot): chart `1.71.0` to `1.72.0` in `kubernetes/homelab/apps/duro/helm-release.yaml`.

### 🧑 Your steps

- On `https://home.daddyshome.fr/admin/invites`, invite your own address tagged `+t44` with the least privileged group, check the mail arrives, then revoke the invite — because it needs a signed-in admin.
- On the same page, count the invites marked failed during the outage and send again those still wanted. Certificate renewal and notification mails from that period are not resent by this fix; ask those users to retry if needed.

## Verification

- Before the fix, observed 2026-12-07 on `1.71.0`, web and worker pods: nodemailer `verify()` with the mailer's options fails `ESOCKET` 4 of 4; the same options plus `localAddress: "0.0.0.0"` pass 4 of 4.
- Phase 1: the new test fails without the option and passes with it; `pnpm typecheck`, `pnpm lint`, `pnpm test` pass.
- Phase 2: release run `success`; the `Update Helm Chart` run it dispatches `success`; it commits the chart bump to main directly; ghcr serves OCI chart `charts/duro-app` `1.72.0`. The homelab pull request is opened only after that.
- Phase 3: HelmRelease Ready on `1.72.0`; web and worker Ready on image `1.72.0`; the web server bundle and `build/worker/worker.js` both contain `localAddress`; in each pod `verify()` with `localAddress` passes by `SMTP_HOST` (a network check only, it also passed on `1.71.0`).
- End to end: the `+t44` invite from Your steps is recorded as sent and the mail arrives.
- Rollback: revert the homelab chart bump through a pull request (back to `1.71.0`; mail fails again, as today). Before Phase 3, confirm `git diff --stat v1.71.0 v1.72.0 -- app/lib/db/migrations` is empty, so the revert leaves no schema newer than the code; if it is not empty, state here what `1.71.0` does with the new data.

## Observed

- Phase 1, after review: 9 of 9 pass; with the option removed both new cases fail (587 through `net.connect`, 465 through `tls.connect`, which also asserts the SNI host name).
- Phase 1, first take: 8 of 8 pass; with the option removed the new test fails (`expected { port: 587, … } to match object { host: '192.0.2.10', … }`); typecheck and lint pass; the pre-commit gate passed 28 checks.
- No migration between `v1.71.0` and this branch (`git diff --stat v1.71.0 HEAD -- app/lib/db/migrations` is empty).
- The relais run for Phase 1 stayed queued without starting; it was cancelled and the change was written by hand.
- Phase 2, 2026-12-07: tag `v1.72.0` on `454655c` (PR #247), landed by `amont land --tag v1.72.0` (gates and audit-js passed). Release run 47925109060 `success` (Build & Test, Build & push image, Security Scan, Release). `Update Helm Chart` run `success`; it committed `87c8997` (Chart.yaml `1.72.0`) to main. ghcr serves image `duro-app:1.72.0` and OCI chart `charts/duro-app` `1.72.0` (the HelmRepository is `oci://ghcr.io/fredericrous/charts`, so there is no `index.yaml`).
- Rollback check, before Phase 3: `git diff --stat v1.71.0 v1.72.0 -- app/lib/db/migrations` is empty, so reverting the homelab bump leaves no schema newer than the code. `git diff v1.71.0 v1.72.0 -- chart/` changes only `Chart.yaml`'s version lines: no values key or template the HelmRelease relies on moved.
- Phase 3, 2026-12-07: homelab #1490 (chart `1.72.0`, with a plan pointer) approved by the review bot after an implementation and a platform review, merged by the merge bot at `88216fb`. HelmRelease `duro` Ready: "Helm upgrade succeeded for release duro/duro.v159 with chart duro-app@1.72.0". Pods `duro` and `duro-worker` Ready on image `ghcr.io/fredericrous/duro-app:1.72.0`, 0 restarts.
- Phase 3, in each pod: nodemailer `verify()` with the app's options (`SMTP_HOST`, port 465, `/certs/ca.crt`, `localAddress: "0.0.0.0"`) passes by hostname. `build/server/index.js` contains `localAddress: "0.0.0.0"`. `build/worker/worker.js` does not, and it holds no `SMTP_HOST` or `createTransport` at all: the worker sends no mail, so the Verification line that expects it there was wrong, and only the web pod's mailer carries the fix.

## Implementation review

- implementation-review (opus): approve after one delta; fixed: two weak names, `holds-until:` marker, `EmailError` assertion; ticket closed at merge kept deliberately (programme protocol).
- backend (sonnet): approve after delta; fixed: 465 `tls.connect` case asserting SNI, `holds-until:` marker.
- lang:typescript (sonnet): approve after delta; fixed: typed stub casts, `EmailError` assertion, redundant `Effect.scoped`.

## Decision log

- 2026-12-07: transport option over a homelab fix (Service single-stack, or Stalwart binding `[::]`), because it is the smallest change that mail depends on, a test can pin it, and the address-family posture of the mail Service is not this ticket's to decide.

<!-- panel: repos=duro-app,homelab reviewers=backend,lang:typescript,platform,codex body-sha=234aa1616cec -->
