---
status: active
branch: prog/follow-ups/t26-renew-button-pending-revoke
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t26-renew-button-pending-revoke
plan-id: p-01M92K9E1EHECY42T73VM44P8K
---

# Renew refuses a cert whose revocation is pending

## Review panel

👉 **Decide:** none — approve if a revocation under way should block Renew on the server and hide it on the row.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript, react, ui-design (sonnet), codex.
**Changed by review:** the refusal shows in the claim dialog, not a toast; tests pin refusal-before-cooldown; exact verify state asserted.
**Verdicts:** round 2: 4 approve; codex approve-with-changes; 4 carried; words 698 → 949 (×1.36, test detail, decided-by: agent); remove 0, merge 0.
📄 Full reviews: [2026-12-05-renew-refuses-pending-revoke.reviews.md](2026-12-05-renew-refuses-pending-revoke.reviews.md)

## Picture

```
 /devices row            today                    after this plan
 ------------            -----                    ---------------
 revoke_state = null     [Renew] [Revoke]         [Renew] [Revoke]
 revoke_state = pending  [Renew] Revoking…        Revoking…
 revoke_state = failed   [Renew] [Retry revoke]   [Retry revoke]
 renewCert on pending    a replacement is minted  certError, no cert
 or failed (stale page)
```

A row whose revocation is under way loses its Renew button, and the
server refuses a renewal that a stale page still sends.

## Goal

A certificate whose revocation is pending or failed (`revoke_state` set,
`revoked_at` still null) can no longer be renewed. `handleRenewCert` refuses
it, and /devices stops offering Renew on that row. Someone asked for that
certificate to be revoked. Renewing it would mint a replacement for a
device the owner or an admin is cutting off, and the replacement's reveal
then revokes the old one anyway, so the renewal saves nothing.

## Non-goals

- The revocation sweep, `markRevokePending` and the revoke states do not
  change (t24, re-arming an abandoned revocation, is its own ticket).
- The refusal for a missing, not-owned or revoked serial stays
  "Certificate not found". The new message is given only once the caller
  owns the cert, so it reveals nothing about anyone else's serials.
- Superseded rows have no Renew button today and gain none.
- A revoke marked between the renew's read and its issue is not guarded: the replacement's reveal revokes the old cert anyway, so no lock is added.

## Code review

- duro-app: backend, lang:typescript, react (ui-design left out: the change removes a button from a row on one state and adds no design value)

## Behaviour

- `handleRenewCert` (`app/lib/mutations/settings.ts`): after the
  ownership and `revokedAt` check and before the cooldown check, a cert
  whose `certStatus` is `pending` or `failed` answers
  `{ certError: "This certificate is being revoked, so it can't be renewed. Add a new device instead." }`
  and issues nothing. Reaching it takes a stale page or a hand-built
  request, since the button is gone. The message is shown where a renew
  `certError` is shown today: the claim dialog's error state
  (`claimStateFrom`), since Renew opens that dialog and does not use the
  row's fetcher toast. A component test covers the dialog showing it.
- `app/lib/cert-status.ts` gains `isRevocationInFlight(cert)`: true for
  `pending` or `failed`, reading `cert.revokeState` like `certStatus` does. The server and the row both use it, so the two
  cannot disagree. `certStatus` tests `revokeState` before `revokedAt`, but a completed revoke has `revoke_state='completed'`, so it stays on the "Certificate not found" path.
- `DeviceRow` (`app/components/DevicesSection/DevicesSection.tsx`): when
  `isRevocationInFlight(cert)` holds, the Renew button and the cooldown
  line are not rendered. The RevokeCell is unchanged: it shows
  "Revoking…" for pending and the retry button for failed, and those
  stay the row's only action. A failed row's danger "Retry revoke" is then its sole button; that is intended, because the owner asked for the revoke. Its actions cell must not shift column alignment against healthy rows (checked in the 390 px screenshot).

## Preview

evidence: the only visible change is the Renew button (and its cooldown line) gone from a /devices row whose revocation is pending or failed, which this plan decides. Screenshots of /devices at 1280 px and 390 px, before and after, with one row driven into the pending or failed state by its own Revoke, show nothing else changed on the healthy rows.

## Phases

- [ ] Phase 1: refuse, hide and test it. Files: `app/lib/cert-status.ts`, `app/lib/mutations/settings.ts`, `app/lib/mutations/settings.test.ts`, `app/components/DevicesSection/DevicesSection.tsx`, `app/components/DevicesSection/DevicesSection.test.tsx`, `docs/programmes/follow-ups/t26-renew-button-pending-revoke.md`

## Decision log

- 2026-12-05: failed is refused too, not only pending. A failed
  revocation is still wanted: the sweep retries it with backoff, or, once
  abandoned (`revoke_next_at` NULL), the row offers "Retry revoke". Renewing would hand the device a cert that
  outlives the revoke the owner asked for.
- 2026-12-05: the row gives no extra note for why Renew is gone; "Revoking…" and "Retry revoke" already say a revocation is under way, and the server message covers the stale-page case.
- 2026-12-05: the server message differs from "Certificate not found"
  because ownership is already proven at that point; a generic answer
  would tell the owner nothing about why Renew failed.

## Verification

- `pnpm vitest run app/lib/mutations/settings.test.ts`: a cert marked with `markRevokePending` → renew answers the new `certError` and the user still has 1 cert; a cert marked with `markRevokeFailed` → the same; mallory's pending cert → "Certificate not found"; existing renew cases unchanged. Seed the two refusal tests with the default old cert so the unpatched handler mints; add a third case seeded with an issuedAt less than 24h ago, which pins that the refusal precedes the cooldown. The new refusal tests must fail on the unpatched handler.
- A unit test of `isRevocationInFlight`: null → false, pending → true, failed → true, revoked → false.
- A component test in `DevicesSection.test.tsx`, driving `DevicesSection` through `renderRoute` (DeviceRow is not exported) with certs whose `revokeState` is `pending` and `failed`: `queryByRole("button", { name: t("devices.renew") })` is null, the Revoking… or retry action is still present, and no cooldown line shows for one issued less than 24h ago; a healthy cert keeps the Renew button. A second case: a renew answering the new `certError` shows it in the claim dialog.
- verify-duro-app, /devices at 1280 px and 390 px: revoke one of the dev user's seeded certs (Vault is a dead port; record which state the revoke leaves, `pending` shows "Revoking…", `failed` shows "Retry revoke", and assert that exact one); after reload that row has no Renew button and shows that state; reset the seeded cert afterwards; the other rows keep Renew; no console errors, no failed requests other than the revoke's own error answer.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`.

<!-- panel: repos=duro-app reviewers=backend,lang:typescript,react,ui-design,codex body-sha=9fe636f9ebe1 -->
