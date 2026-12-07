---
ticket: duro-app:follow-ups/t34-revocation-result-types
status: done
---

# Revocation result types

Tighten the typing left by t24's reviews: `RevokeState` literal union on
`UserCertificate.revokeState` (mapped by `toRevokeState`, a defect on an
unknown value); one `TranslateFn` in `app/lib/translate.ts` replacing the
inline declarations; one `certError` member with an optional `reason` in
`SettingsResult`; an exhaustive `switch` on the self-revoke outcome.

Ruled out: `RevokeFailed.abandoned` on a concurrent completion. The marks
return 0 attempts when no row changed, and `0 >= MAX_REVOKE_ATTEMPTS` is
false, so that case already answers as a retry, not `abandoned`.

## Phases

- [x] `RevokeState` on `UserCertificate`, mapped by `toRevokeState`, with a test that an unknown stored value is a defect.
- [x] `TranslateFn` shared type (files whose lint warnings pre-exist keep their inline type, so a touch does not trip the zero-warning gate).
- [x] `SettingsResult` single `certError` member with optional `reason`.
- [x] Exhaustive self-revoke `switch` with a `never` arm.

## Non-goals

No change to the wire shape the pages read (`retrying`, `reason`), and no change to `RevokeFailed`.

## Verification

- `pnpm typecheck`: exit 0.
- `pnpm lint`: exit 0.
- `pnpm test`: 1821 of 1822 pass; the one failure, cert.$revealToken "walks Safari on iPhone", is a known load flake and passes alone (48 tests, exit 0).

After merging `origin/main` (t29, t30, t31, t35, t39), 2026-12-07:

- Conflict in `CertPanelContent.tsx`: kept main's keyed fetcher and `RevokeCertToasts` and this branch's `TranslateFn`.
- `RevokeCertToasts`, `certBatchRevokeToast` and `auditRevocationRearm` now use `TranslateFn` and `RevokeState`.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`: each exit 0.
- Production (`duro`, read-only query): `revoke_state` holds only NULL (10 rows) and `completed` (25), so the new defect does not fire on stored rows.
- A row set to `revoke_state = 'bogus'`: `findBySerial` dies with `unknown revoke_state: bogus` (`CertificateRepo.server.test.ts`).

After a second merge of `origin/main` (87aa476: t33, t37 and the fold PRs), 2026-12-07:

- CI's typecheck failed on PR #236: t33's new test in `DevicesSection.test.tsx` typed `let state: string | null` and passed it as `revokeState` (TS2322).
- 7ce824a types it `RevokeState | null` and imports the type (`DevicesSection.test.tsx:7`, `:191`). No other bare-string `revokeState` in `app/` reaches a `UserCertificate`; the raw `sql<…>` row shapes in tests read the column directly.
- On 7ce824a: `pnpm typecheck` exit 0; `DevicesSection.test.tsx` passes.

After a third merge of `origin/main` (t42 #245, t43 #244), 2026-12-07:

- Conflict in `RevokeDialogs.tsx`: kept t43's `returnFocusRef` prop and this branch's `TranslateFn` (main still said `Translate`).
- `IdentitiesTable.tsx` keeps its local `Translate`: this branch never touches that file.
- `pnpm typecheck` exit 0; `app/components/admin` and `DevicesSection` tests pass.

## Implementation review

- Round 1 (after the merge): approve-with-changes; verification gap, name `v` and five aliases all fixed. 49k, 57 s.
- Delta: approve. deliberate: the test pins the message, not `Cause.isDie`; the value named is what matters. 57k, 23 s.
- Interface review skipped: type-only change, nothing rendered differs.
