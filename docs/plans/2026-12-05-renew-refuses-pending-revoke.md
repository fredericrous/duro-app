---
status: done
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
  `{ certError: RENEW_WHILE_REVOKING }` ("A revocation was requested for this certificate, so it can’t be renewed. Add a new device instead.")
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

- [x] Phase 1: refuse, hide and test it. Files: `app/lib/cert-status.ts`, `app/lib/cert-status.test.ts`, `app/lib/mutations/settings.ts`, `app/lib/mutations/settings.test.ts`, `app/components/DevicesSection/DevicesSection.tsx`, `app/components/DevicesSection/DevicesSection.test.tsx`, `docs/programmes/follow-ups/t26-renew-button-pending-revoke.md`

## Decision log

- 2026-12-05: failed is refused too, not only pending. A failed
  revocation is still wanted: the sweep retries it with backoff, or, once
  abandoned (`revoke_next_at` NULL), the row offers "Retry revoke". Renewing would hand the device a cert that
  outlives the revoke the owner asked for.
- 2026-12-05: the row gives no extra note for why Renew is gone; "Revoking…" and "Retry revoke" already say a revocation is under way, and the server message covers the stale-page case.
- 2026-12-05: the server message differs from "Certificate not found"
  because ownership is already proven at that point; a generic answer
  would tell the owner nothing about why Renew failed.
- 2026-12-05: Codex's two medium findings were carried into implementation.
  (1) The Goal's "the renewal saves nothing" and the race non-goal are
  wrong: a reveal revokes only the predecessor
  (`cert-reveal.server.ts:125`), so a replacement minted by a concurrent
  renewal stays usable. The race stays out of scope; this entry corrects
  the rationale. (2) The refusal tests cover email and link delivery and
  assert both the exact answer and an unchanged cert count. Issuance calls
  are not instrumented: the refusal returns before `resendCert`, and the
  5 refusal tests fail on the unguarded handler.
- 2026-12-05: the dev `CertManager` double always revokes successfully, so
  no row can be left `failed` through the UI. For the browser check only,
  its `revokeCert` was patched to fail in the running preview, never
  committed, and reverted after. The `pending` state is not reachable live
  (a self revoke settles inside the request); the component test covers it.
- 2026-12-05: implementation review changed the refusal wording. The
  interface review found "is being revoked" untrue for an abandoned
  `failed` revocation, so the message now reads "A revocation was
  requested for this certificate, so it can’t be renewed. Add a new
  device instead." It is exported as `RENEW_WHILE_REVOKING`. The interface
  review's i18n finding is kept, deliberately: every `certError` in
  `settings.ts` is an English literal today (pre-existing), and moving
  them to the catalogue is not this ticket's work.
- 2026-12-05: backend's round-2 low finding was carried. The handler calls
  `isRevocationInFlight`, the helper the Behaviour names for both sides.

## Verification

- `pnpm vitest run app/lib/mutations/settings.test.ts`, with the cases
  below: `markRevokePending` and `markRevokeFailed`, each under email and
  link delivery, give exactly `{ certError: <refusal> }` with 1 cert left;
  a pending cert issued under 24h ago gives the refusal, not
  `rateLimited`; mallory's pending cert gives "Certificate not found". The
  existing renew cases are unchanged. → 6 new tests pass. With the guard
  disabled (`if (false && …)`), 5 fail and mallory's passes, as intended.
- `isRevocationInFlight` unit test: null, pending, failed, and
  completed-revoked → false, true, true, false. It passes.
- `DevicesSection.test.tsx`: pending, failed and healthy rows, all three
  issued under 24h ago, show exactly one Renew button. "Revoking..." and
  "Revocation failed. Retry?" are present, and "Renewable again" matches
  exactly once (the healthy row), which also proves the matcher matches. A
  renew answered with the refusal `certError` shows the dialog's error
  title and the message. → passes on the final tree (3 files, 99 tests).
- verify-duro-app, /devices, with dev revoke patched to fail as in the
  Decision log:
  - 1280 px before the revoke: two rows, each with Renew (disabled,
    cooldown), Revoke and "Renewable again".
  - After "Yes, revoke" on `00:00:01`: POST 200 with certError "vault
    unreachable", shown as an alert.
  - After reload: that row's actions are only "Revocation failed. Retry?",
    with no Renew, no Revoke and no cooldown line (row 45 px). The other
    row is unchanged (93 px).
  - 390 px: both actions cells are at left 42 px and 306 px wide, with no
    overflow.
  - No console errors, and no requests off 127.0.0.1.
  - Evidence: `attestations/e5e8da9902b8/` (`verify-duro-app-devices-b1-1280.png`, `b4-1280.png`, `b5-390.png`).
- `pnpm typecheck` passes. eslint and prettier are clean on the 6 changed
  source files. `pnpm test` on the final tree: 180 files, 1795 tests passed. The pre-commit
  gate's greenspotter-size warning (DevicesSection functions over 100
  lines) is pre-existing and warn-only.

## Implementation review

- implementation-review (opus): round 1 approve, low regex finding fixed; delta approve-with-changes, plan record only (Behaviour quote, component-test row), fixed. 48k + 26k, 57 s + 27 s.
- backend (sonnet): approve-with-changes, then approve; race comment at the guard, regex and exported constant fixed. 36k + 18k.
- lang:typescript (sonnet): approve-with-changes, then approve; `revokeState` union and RevokeCell branching kept, deliberate: a repo-type change outside this ticket. 38k + 18k.
- react (sonnet): approve, low regex finding fixed. 37k, 14 s.

## Interface review

- Advisory (opus): wording made true for pending and failed, curly apostrophe, fixed. English-literal `certError`, deliberate: pre-existing for every certError, outside the ticket. Focus after a refused renew not verified.

<!-- panel: repos=duro-app reviewers=backend,lang:typescript,react,ui-design,codex body-sha=9fe636f9ebe1 -->
