---
status: done
branch: prog/follow-ups/t24-rearm-abandoned-revocation
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t24-rearm-abandoned-revocation
plan-id: p-01M91FA74WH0FGDT3ZVFN6BNY4
---

# A fresh revoke request re-arms an abandoned revocation

## Review panel

1. 👉 **Decide:** none — approve if a person's revoke request may always reset the attempt cap (the sweeper never does).
2. 📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript, react, ui-design (sonnet), codex.
3. **Changed by review:** `cert.revocation_rearmed` audit replaces a log line (codex); dev CA always succeeds, so the browser check expects completion; selection stays active-only.
4. **Verdicts:** 3 approve, 1 approve-with-changes; 7 carried; words 700 → 988 (×1.41, the audit event the ticket asks for); remove 0, merge 0.

📄 Full reviews: [2026-12-04-rearm-abandoned-revocation.reviews.md](2026-12-04-rearm-abandoned-revocation.reviews.md)

## Picture

```
 sweeper: 20 transient failures -> revoke_attempts = 20 (abandoned)

 today                           after this plan
 -----                           ---------------
 admin panel: no button          admin panel: "Retry revocation"
 owner /devices "Retry?"         owner "Retry?" or admin Retry
   markRevokePending               markRevokePending
   attempts stays 20               attempts = 0
   Vault fails -> 21               Vault fails -> 1
   never swept again               swept again with backoff
```

A person's retry used to leave the count above the cap; after this plan it
resets the count, so a failed retry goes back to the sweeper.

## Goal

A revocation the sweeper abandoned at `MAX_REVOKE_ATTEMPTS` can only be re-armed with SQL today. Every person-initiated revoke already goes through `markRevokePending` or `revokeAllForUser`, but neither resets `revoke_attempts`, so a retry whose inline Vault call fails stays above the cap and is never swept again. Both writes reset the count to 0, and the admin identities cert panel offers a Retry on an unexpired failed row, so an admin can re-arm without SQL.

## Non-goals

- No worker command and no new admin route: the existing `revokeCert` intent is the re-arm.
- No re-arm event from the whole-user paths (`revokeAllForUser`: revoke-all, invite and user revoke, recovery approval). They reset the count too, and their own action is the request; `cert.revoked` still records each completion.
- No confirm step on Retry, matching the existing Revoke button; `revoke_error` is not shown in the panel.
- The homelab rule `ClientCertRevocationAbandoned` is not edited here (another repository); its description is filed as a follow-up if it names SQL as the fix.
- The sweeper's own writes (`markRevokeFailed`, `markRevokeAbandoned`) are unchanged: only a person's request re-arms.

## Code review

- duro-app: backend, lang:typescript, react, ui-design

## Behaviour

- Audit: admin `revokeCert`, `revokeCertsBatch` and the settings self-revoke read the row (`findBySerial`) before `markRevokePending`; when it was `failed` and the mark claimed it, they emit `cert.revocation_rearmed` (actor = resolved principal id, target `user_certificate`/serial, metadata owner and path `admin` or `self`), whatever the inline CA call then does. An audit failure is logged and never blocks the revoke, as `cert.revoked`'s is. `cert.revoked` stays the completion event.
- `markRevokePending` and `revokeAllForUser` set `revoke_attempts = 0` with `revoke_state = 'pending'`. Their callers are all person-initiated: admin `revokeCert`, `revokeCertsBatch`, `revokeAllCerts(Batch)`, settings self-revoke, the reveal link (`revokeSupersededCert`), invite/user revoke and recovery approval. The sweeper calls neither. The doc comments say so: only an explicit request re-arms. A person can re-arm again and again; each is an explicit request, not a loop, so the bound on automatic retries holds. A sweep in flight during a re-arm is safe: `markRevokeFailed` counts up from the reset, and `markRevokeCompleted` touches only a row with `revoked_at IS NULL`.
- A re-armed row whose inline retry fails transiently gets `revoke_attempts = 1` and is due again after its backoff; the abandoned gauge (`revoke_attempts >= MAX`) drops it, so the alert clears.
- A permanent CA refusal on the retry abandons it again at once (unchanged `markRevokeAbandoned`).
- Admin cert panel (`CertPanelContent`): `canRetry` is `revokeState` `failed` and not expired (`canRetryRevocation(cert, now)`) (`certStatus` says `failed` for expired rows too). The item gets `disabled={!isActive && !canRetry}`, so expired and revoked rows stay disabled. A `canRetry` row shows `CertRevokeButton` with a `label` prop, "Retry revocation", an `aria-label` naming the serial, and the existing `revoking` pending text, posting `intent=revokeCert`. It has no checkbox, so selection stays active-only (the Checkbox alone toggles). It shows on a row still in sweeper backoff too; the reset is harmless there. The server refuses an expired failed row in `admin-users.ts` (`markAndRevokeAdminSerial`): no reset, no re-arm audit, and answers `reason: "expired"` (the panel then says the certificate has expired). On the owner's path, an expired device that is not `failed` can still be revoked; an expired `failed` one is refused (see below). After a transient failure the row stays `failed` with Retry; after success it reads revoked. Who may trigger: an admin on `/admin/identities` (the route's existing admin guard), and the owner through the existing `/devices` "Revocation failed. Retry?" button.
- The Revoke button is named the same way (`admin.users.certs.revokeCertSerial`, the first 16 characters of the serial as the row shows it), so both buttons' spoken names match their visible text.
- Both revoke paths refuse an expired failed row before the mark, with no re-arm, audit or CA call, and read the time once per request. The admin path answers `reason: "expired"` ("This certificate has expired; there is nothing left to revoke."). The owner's self path answers `reason: "expired"` ("This certificate has expired; there is nothing left to revoke."); a serial that is not the person's answers `Certificate not found`, as an unknown serial does, so it does not reveal that the serial exists.
- Admin identities route (`app/routes/admin.identities.tsx`): the batch revoke counts and submits only active certs, and returns without a request when none is left; leaving the page clears the side panel's content, which otherwise keeps the page's callbacks.
- A failed revoke from the panel, Retry or Revoke, now toasts (the Revoke button used to fail silently). Only a `retrying: true` result (`RevokeFailed`: the row went back to the sweeper) says it will be retried; any other error shows the action's own text.

## Phases

- [x] Phase 1 — (files: `app/routes/admin.identities.tsx` and the split modules in `app/components/admin/` (`IdentitiesTable`, `IdentityColumns`, `RevokeDialogs`, `RevokedUsersSection`, `useCertPanel`, `useIdentitiesTable`, `useIdentityRevocation`), `app/components/DevicesSection/DevicesSection.tsx`, `app/lib/cert-status.ts`, `app/lib/mutations/settings.ts`, `app/routes/admin.identities.tsx`, `app/routes/admin.identities.test.tsx`, `app/components/admin/CertPanelContent.tsx`, `app/components/admin/AdminDetailSurface.test.tsx`, `app/components/admin/CertPanelContent.test.tsx`, `app/lib/mutations/admin-users.ts`) reset in both repo writes with doc comments; `cert.revocation_rearmed` emitted by the three single-serial paths, with mutation tests (a failed row re-armed with a transiently failing CertManager records the event and attempts 1; an active row records none); admin panel Retry button with `admin.users.certs.retryRevoke` in `en` and `fr`; tests: a repo test (abandon → not due → `markRevokePending` and, on another row, `revokeAllForUser` → attempts 0, not due for its 2 minutes, due after a backdate), a workflow test (abandon → re-arm + `revokeSerialForUser` with a transiently (not permanent) failing CertManager → attempts 1 → backdate `revoke_next_at` → in `listDueRevocations` → `sweepRevocations` with a succeeding CertManager → revoked), a `CertPanelContent` test (one Retry button on a failed unexpired row; none on a failed expired or active row; the failed row has no checkbox beside an active row that has one; a Retry the CA refuses again toasts that it will be retried, any other error shows the action's own text); ticket Resolution: `app/lib/services/CertificateRepo.server.ts`, `app/lib/mutations/admin-users.ts`, `app/lib/mutations/settings.ts`, `app/lib/workflows/cert-revocation.server.ts`, `app/lib/mutations/admin-users.test.ts`, `app/lib/mutations/settings.test.ts`, `app/lib/services/CertificateRepo.server.test.ts`, `app/lib/workflows/revocation-sweep.server.test.ts`, `app/components/admin/CertPanelContent.tsx`, `app/components/admin/CertPanelContent.test.tsx`, `app/components/admin/AdminDetailSurface.test.tsx`, `app/lib/cert-status.ts`, `app/lib/db/seed-dev-revocations.server.ts`, `app/lib/db/seed-dev-revocations.server.test.ts`, `app/lib/db/client.server.ts`, `app/locales/en/translation.json`, `app/locales/fr/translation.json`, `docs/programmes/follow-ups/t24-rearm-abandoned-revocation.md`

## Decision log

- 2026-12-06 — Final round (the profile reviews of 5a7ab3c3): the bulk selection is cleared when the panel is closed or switched to another user, and when the type facet changes (Back and Forward included, the table's type filter follows the URL). The owner's stale /devices Retry after expiry gets the catalog answer (`devices.list.revokeExpired`); a serial that is not the person's still answers "Certificate not found", so it does not reveal itself. Full suite 1812 of 1812 passed on this code. Deferred to follow-up tickets: the none-left dialog still shows the irreversible warning and a Confirm label; the reveal-link path can re-arm an expired failed row (`markRevokePending` has no expiry predicate); `pending` rows past their expiry read as revoking; `revokeState` is a plain string type; the translate-function type is declared five times; the sort header is not keyboard-reachable.

- 2026-12-06 — Round 5 (reviews of fd11ef2f, fixes applied): `canRetryRevocation(cert, now)` takes the time as a parameter (the server reads `Clock.currentTimeMillis`, the panel and /devices pass their render time), and checks `revokeState === "failed"` directly instead of going through `certStatus`. Both refusal paths are the same. /devices offers no action on a failed row past its expiry. A change of filter (facet or name) clears the bulk selection, so a hidden row cannot be revoked. The bulk Confirm stays enabled and shows the none-left toast when no active cert is left: a disabled button can lose focus while the dialog is open. Deferred to follow-up tickets: the sort header is not keyboard-reachable (moved from the old route), the type filter does not follow back/forward, the expiry guard is not in `markRevokePending` itself (the renewal reveal path reaches it), and the remaining naming and typing items.

- 2026-12-06 — The identities page is split (`admin.identities.tsx` 166 lines; table, columns, revoke dialogs, cert panel and revocation handlers moved to `app/components/admin/`), so its function passes the size gate. This is a refactor with no behaviour change; the route tests pass unchanged. Relais ran the split (run `run-661f0bd64fc49-13ff3`, accepted), and the header rows of `IdentitiesTable` were then moved into their own component for the size gate.

- 2026-12-06 — Round 4 (the four reviews of 2086fc54c893, fix A–D): the self-revoke path (`settings.ts` `handleRevokeCert`) now refuses an expired failed row like the admin path, answering "Certificate not found", so it neither re-arms, audits nor calls the CA. The admin path answers `reason: "expired"`, and the panel says "This certificate has expired; there is nothing left to revoke." (en) / fr equivalent instead of "not found". The bulk confirm, when every ticked cert has turned non-active, shows a warning toast ("No active certificate is left to revoke.") instead of closing silently. Lows (the checkbox's spoken serial, the pending name, the ellipsis, the French narrow no-break space) are not in this change.

- 2026-12-06 — Round 3 (implementation review delta, fc8dd04745b7): `app/routes/admin.identities.tsx` is in this change: the batch counts and confirms only active certs (a row that turned `failed` after it was ticked is left out, and an empty batch returns), and an unmount effect clears the panel content, since the content keeps the page's callbacks. The route has one test for the panel's names (`admin.identities.test.tsx`); it does not cover the batch filter when a ticked row turns `failed`, nor the unmount cleanup. Both are untested gaps, not covered behaviour. The Revoke button's spoken name carries the first 16 characters of its serial too (`revokeCertSerial`), like Retry; the tests match it by that pattern, not by the prefix `Revoke `, which would also match "Revoke All".

- 2026-12-05 — The panel's badge uses the shared `statusVariant`, so a `pending` row shows amber (`warning`) instead of red, matching `/devices`. The earlier red badge for pending was a leftover, not a decision.

- 2026-12-04 — Re-arm in the existing pending writes rather than a new `rearmRevocation` method, because every caller of them is already a person's fresh revoke request, and a separate method would leave the /devices Retry button broken.

- 2026-12-04 — The dev store is in-memory and seeded at boot, so the browser check needs a seeded abandoned row: `app/lib/db/seed-dev-revocations.server.ts` (bob's `aa:bb:cc:dd:00:00:00:06`, `failed`, 20 attempts), called from `client.server.ts`. Its own file, not `seed-dev.server.ts`, because touching that file gates on a warning already on main (`seedDevGovernance` cognitive complexity 24); `20` written out because importing `MAX_REVOKE_ATTEMPTS` would close a module cycle through `client.server`.
- 2026-12-04 — `markAndRevokeAdminSerial` extracted in `admin-users.ts`: the re-arm audit put `handleAdminUsersMutation` at 109 lines (limit 100); `revokeCert` and `revokeCertsBatch` share it.

- 2026-12-06 — Review round on tree 103eb8b0 (commit 4a31c70): the interface review's medium makes the self-service path answer `retrying` (the sweeper retries it) instead of the CA's raw error, and `/devices` shows the localized "will be retried" sentence (`devices.list.revokeFailedRetrying`, en and fr). The React review's medium returns focus to the row's Revoke or Retry button when the confirm step closes; a row that turns pending has no focusable control, so focus still falls to the page there (deferred). A row the revalidation turned pending shows "Revoking…" even mid-confirm, so "Yes, revoke" does not come back on it. Lows, deferred: the self-service path still falls through to `certRevoked` for an unknown outcome (the admin path is exhaustive now); the `default` arm throws nothing at runtime; the four fixes of the last two rounds have no test that fails when they are reverted; the bulk dialog's Close is announced to a screen reader without its reason (a live region is needed); the dialog's built-in close reads "Close" in French too.

- 2026-12-06 — Review round on tree 53b7ada0 (commit fa1f9d2): the implementation review's blocking name (`result` in the test) is renamed, the TypeScript review's medium makes `revokeCertResult` exhaustive over the outcome tags (a new tag is a compile error, not a success), the implementation review's medium moves focus to Cancel when the bulk dialog loses its last active cert, the interface review's low gives that dialog a "Nothing to revoke" title and a Close button, and the React review's medium makes `/devices` close the confirm step on any settled answer, so a failed CA call does not leave "Yes, revoke" on a pending row. Deferred to follow-up tickets (lows, or a medium that needs its own change): a Revoke result is lost when its row unmounts before the request settles (the React review's medium; the panel closing mid-request); the reveal path's `markRevokePending` has no expiry predicate in SQL (backend low, the database should decide expiry); a batch reports neither the expired nor the skipped serials (backend low); focus after the /devices expired refusal (interface low); the `pending` rows past their expiry.

- 2026-12-06 — Fix of the high and the small mediums of the last reviews (commit 20769b8): a refused Revoke still toasts after its row turns pending, since the fetcher and its toast move into a per-row component keyed by cert id. The expired answers are typed (`reason: "expired"`), and the bulk dialog hides its warning and danger Confirm when no active cert is left, so the none-left case no longer reads as irreversible. The chip toggles lose a redundant `aria-label`. Still deferred to follow-up tickets: the reveal-link path (`markRevokePending` has no expiry predicate), `pending` rows past expiry, the `revokeState` string type, the translate-function type declared five times, the reason field label, and the facet stored twice.

## Preview

evidence: the admin identities cert panel at 1440 px with a seeded abandoned row, before (no button) and after (Retry revocation), via verify-duro-app and browser-check.

## Verification

- Phase 1: the workflow test, written first, on main's repo → fails at attempts (21, not 1) and the row not due → failed on main's `CertificateRepo`: `expected 21 to be 1`; passes with the reset.
- Phase 1: the new tests pass; `pnpm typecheck`, `pnpm lint` (0 errors), full `pnpm test` → typecheck 0 errors, lint 0 errors, 181 files and 1789 tests passed (tree e0889ac0228c). Again on the rebased pushed tree 02eee5415f45: typecheck and lint 0 errors; 1795 of 1796 tests passed, the one failure `cert.$revealToken.test.tsx` "forgets the kept password once the link is consumed" (a file this branch does not touch) passed 48/48 on three reruns alone: a flake under load (load average near 50), filed as a follow-up. Final tree ad6d7dadfe6b (HEAD 021b211, after the rebase's closing-brace fix): typecheck 0 errors, lint 0 errors, full `pnpm test` 182 files and 1807 tests passed. Round 2 tree (after the admin refusal, the accessible names and the batch guard): typecheck 0 errors, lint 0 errors, full `pnpm test` 182 files and 1808 tests passed.
- Phase 1: verify-duro-app: seed a cert with `revoke_state='failed'`, `revoke_attempts=20`, open its identity's cert panel → the row shows the failed badge and "Retry revocation"; the button is not dimmed and is clickable at 1440 px and in the narrow Drawer; with the dev `CertManagerDev` (its revoke always succeeds) clicking Retry completes the revocation and the panel shows revoked, with `cert.revocation_rearmed` emitted (in dev, `AuditServiceDev` logs it; `settings.test.ts` proves the `audit_events` row on PGlite). The transient-failure path is proven by the mutation and workflow tests, not the browser. → browser-check (tree e0889ac0228c): Bob's panel at 1280 shows the failed row with badge "Failed", no checkbox, one button "Retry revocation" named "Retry revocation of aa:bb:cc:dd:00:0" (the first 16 characters of the serial, as the row shows it), opacity 1 and pointer-events auto (row and button); clicking the row text shows no batch footer; Retry posts `intent=revokeCert`, `serialNumber=…:06` to `/admin/identities.data`, 200, and the row reads "Revoked"; at 390 the Drawer shows the now-revoked row. The dev audit is a logging double (`AuditServiceDev`, nothing in `audit_events`): the server log shows `emit cert.revocation_rearmed` (actor `p-dev`, target the serial) then `emit cert.revoked`. No console errors; every request to 127.0.0.1. `drive home catalog settings admin` passed. Evidence: `attestations/e0889ac0228c`.
- Review round (code of commit caba4db, tree 001ea77b): `pnpm typecheck` 0 errors, `pnpm lint` 0 errors, prettier clean. Full `pnpm test` run before the last test edit: 1812 passed and one failure, `settings.test.ts` "re-arms it and audits who did, even when the CA fails again", which pinned the old self-service answer; its expectation now reads `{ retrying: true }`, and `settings.test.ts` passes 61 of 61 on the edited tree. The rest of the suite passed on the same code. `greenspotter-size` warns on three `DevicesSection.tsx` functions (warn-only, not waived).
- Review round (code of commit 074cf25, tree 9b72fa4d): `pnpm typecheck` 0 errors, `pnpm lint` 0 errors (21 warnings, all outside the changed files), prettier clean on the changed files, full `pnpm test` 182 files and 1813 of 1813 passed. `greenspotter-size` still warns on three `DevicesSection.tsx` functions (warn-only, not waived here).
- Fix round (code of commit 20769b8, tree a985e36f1839): `pnpm typecheck` 0 errors, `pnpm lint` 0 errors, prettier clean on the changed files, full `pnpm test` 1813 of 1813 passed (182 files). `greenspotter-size` warns on `DevicesSection.tsx` (three functions over 100 lines, warn-only, not waived here).
- Final round (code of tree 16b489d6fdeb, commit 43699a6): `pnpm typecheck` 0 errors, `pnpm lint` 0 errors, full `pnpm test` 1812 of 1812 passed (182 files). Untested (recorded as gaps): the selection cleared on panel switch and on a facet change, and the /devices toast for an expired serial.
- Phase 1, round 5 (code of commit 11cc506): `pnpm typecheck` 0 errors, `pnpm lint` 0 errors, full `pnpm test` 1810 of 1811 passed. The one failure, `cert.$revealToken.test.tsx` "offers the same advance as 'I'm back' once the tab returns from Settings" (a timeout under a load average of 66), passed alone, 48 of 48. Browser: the preview at 11cc506 was approved by the person. Untested (recorded as gaps, not covered by a test): /devices showing no action on an expired failed device; a filter change clearing the bulk selection; the bulk Confirm's none-left toast.
- Phase 1, round 3 (code of tree 2086fc54c893; this commit changes only the plan text): `pnpm typecheck` 0 errors, `pnpm lint` 0 errors, full `pnpm test` passed (run via `greenbelay quiet`, exit 0).
- Phase 1, round 3 (tree after the delta review fixes, on the dev server at 55231): browser-check (Playwright, 1280 px): bob's panel shows the failed row with "Retry revocation" named "Retry revocation of aa:bb:cc:dd:00:0" and the active row with "Revoke" named "Revoke aa:bb:cc:dd:00:0"; both 16-character names match the visible text's serial. No console errors. Screenshot: `attestations/nosha/bob-certs-1280.png` (no sha: the check ran outside a git directory).

## Outcome

Shipped: a person's revoke request resets `revoke_attempts` (`markRevokePending`, `revokeAllForUser`), so an abandoned revocation is retried again; admin gets "Retry revocation" on an unexpired failed row of the identities cert panel; admin `revokeCert`, `revokeCertsBatch` and the settings self-revoke emit `cert.revocation_rearmed`. Not shown in the browser: the failure toast (the dev CA always succeeds; component tests cover both toasts). Follow-up filed: the homelab `ClientCertRevocationAbandoned` description still says nothing retries them.

## Implementation review

- implementation-review (opus; r1 66k 58 s, deltas 37k 50 s, 26k 31 s, 28k 9 s): approve-with-changes; fixed: un-failable row-click assertion, duplicated expiry clock (`canRetryRevocation`), toast promising a retry on every error, stale comment, plan record.
- backend (sonnet; r1 44k 29 s, deltas 23k 13 s, 17k 6 s): approve; fixed: audit-failure log names serial and actor, seed pinned to the cap by a test; deliberate: read-then-mark may audit a re-arm twice under concurrency; reveal link and whole-user paths reset without a re-arm event (no principal id; own action is the request).
- lang:typescript (sonnet; r1 34k 17 s, delta 22k 8 s): approve; deliberate: test fixtures cast as the sibling tests do; two button branches kept.
- react (sonnet; r1 39k 15 s, delta 21k 12 s): approve; fixed: aria-label dropped while pending, mock reset, catalog-built matchers; round 3 (delta on fc8dd04745b7): the Revoke name now carries the serial too; the test matchers are anchored to it.
- ui-design via interface-review (opus; r1 55k 76 s, deltas 39k 47 s, 23k 25 s, 25k 12 s): approve; fixed: failed Retry now toasts (catalog en/fr), only promising a retry when one is due; brief carries traits and the token rule.

<!-- panel: repos=duro-app adds= reviewers=backend,lang:typescript,react,ui-design,codex body-sha=409f76569ab8 -->
