---
status: done
branch: prog/follow-ups/t31-batch-revoke-reports-skipped
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t31-batch-revoke-reports-skipped
plan-id: p-01M96NX7VKAZNXQEBRBKDPNSNW
---

# A batch revoke reports the serials it did not revoke

## Review panel

none — approve if the admin should see the expired and skipped counts in the batch toast.
📍 duro-app · 1 phase · 1 PR · next: Phase 1 (batch answer and toast). Panel: backend (sonnet-5-5), language typescript (sonnet-5-5), Codex (gpt-6-astra).
**Changed by review:** toast composition specified; revoke-all fetcher defaults absent counts to 0; expired fixture is a failed row; duplicate serial asserts totals only.
**Verdicts:** round 1 2 approve-with-changes; round 2 2 approve-with-changes; delta 1 approve, 1 approve-with-changes; Codex approve-with-changes. 6 carried into implementation. Words 567 → 890 (×1.57), the growth from statements the reviewers found wrong. Remove 0, merge 0.

## Picture

```
ticked serials ──► revokeCertsBatch ──► tag per serial
                                          │
          revoked ─────────────┬──────────┤
          failed  ─────────────┤          │
          expired ─────────────┤          │
          skipped ─────────────┘          │
                                          ▼
                    { count, failed, expired, skipped }
                                          │
                                          ▼
                 certBatchRevokeToast ──► panel toast
```

The batch tags each ticked serial, and the answer counts all four tags
before the toast reads them.

## Goal

The admin's batch revoke (`revokeCertsBatch`) answers with the expired and
skipped counts beside the revoked and failed ones, and the identities panel
says them in its toast. Today an expired or no-longer-active serial in a
batch is dropped from the answer, so the toast reports fewer certificates
than the admin ticked, with no reason given.

## Non-goals

- `revokeAllCertsBatch` and `revokeAllCerts` keep their answers: their rows
  come from `revokeAllForUser`, which the admin does not tick one by one.
- No change to the revoke itself: which serials are revoked stays as it is.
  The mark claims a serial only on `revoked_at IS NULL`, so a serial named
  twice in one batch can be revoked twice; exclusive claiming is a follow-up,
  and this change only reports the outcomes it gets.
- No new UI surface: the existing toast carries the counts.
- The failed sentence keeps its "will be retried" copy even for abandoned
  failures, because the batch collapses outcomes to `_tag`; a follow-up
  ticket covers it.

## Code review

- duro-app: backend, lang:typescript (ui left out: no route or component file changes; the toast copy and logic live in `app/lib` and the locales)

## Behaviour

After a batch revoke of N ticked serials, the toast reports:

- the revoked count, as today;
- when some serials were expired, the expired count, and when some were
  already revoked or not found, the skipped count, each stated as not revoked;
- when a serial failed at the CA, the failed count, as today, with the
  error variant; the expired and skipped sentence still follows it.

The toast text is a base sentence, `certsRevoked`, or `certsRevokedWithFailures`
when a serial failed at the CA. When some serials were expired or skipped, one
space and one `certsNotRevoked` sentence follow it, naming both counts. Both
sentences exist in English and French.

The toast variant is `warning` when nothing failed but something was not
revoked, `error` when something failed, `success` when everything ticked was
revoked. `certBatchRevokeToast` returns `"success" | "warning" | "error"`.

The toast render is shared with the revoke-all fetcher, whose answers carry no
`expired` or `skipped`: an absent count is 0, and those answers keep their text
and variant.

## Preview

evidence: the toast copy and variant change only on the batch path the
admin already triggers; the screenshot comparison shows the same panel with
one extra sentence in the toast when a serial was skipped.

## Phases

- [x] Phase 1 — the batch answer and the toast carry the expired and skipped
      counts, with copy and tests: `app/lib/mutations/admin-users.ts`,
      `app/lib/mutations/admin-users.test.ts`, `app/lib/identities.ts`,
      `app/lib/identities.test.ts`, `app/locales/en/translation.json`,
      `app/locales/fr/translation.json`; the `AdminUsersResult` batch member gains
      optional `expired?` and `skipped?` (revoke-all intents unchanged); the toast
      return type gains `warning`; becomes one or more commits

The repository has no `changes/` directory and no `CHANGELOG.md`, so no release
note phase: the change ships with its PR.

## Decision log

- 2026-12-06 — the batch answer carries `expired` and `skipped` as counts
  beside `count` and `failed`, and the toast names them, because the ticket
  asks for the counts the admin can act on, not only the revoked total.
  `revokeAllCerts` keeps its answer, since it has no ticked serials to
  account for.
- 2026-12-06 — t30 (`prog/follow-ups/t30-revoke-pending-expiry-in-sql`,
  unmerged) widens the `"expired"` answer to every expired row, not only
  expired failed ones, and edits `markAndRevokeAdminSerial`. This plan does
  not touch that function; it counts whatever tag the batch receives, so it
  holds under either rule. The two land in either order, with a textual
  rebase at most.
- 2026-12-07 — `userIdentity` was extracted from `buildIdentities` only to
  pass the lint cognitive-complexity gate on a touched file, already over it on
  main; no behaviour change.
- 2026-12-07 — rebased onto main with t30: one doc-comment conflict in
  `admin-users.ts`, resolved to t30's rule (any expired row is refused).

## Verification

- Phase 1: mutation test, a batch of one active serial, one expired failed
  row and one unknown serial → the answer is
  `{ certsRevoked: true, count: 1, failed: 0, expired: 1, skipped: 1 }`
  → observed in `pnpm test`.
- Phase 1: toast unit tests for warning (expired or skipped only, including
  count 0), error with failures plus expired/skipped (sentence order), success
  (none), and the unchanged `{certsRevoked: true, count: 3}` answer from
  `revokeAllCerts*` → observed in `pnpm test`.
- Phase 1: mutation test for a batch of all skipped serials → `count: 0`,
  `skipped: N`; a toast unit test shows that answer is `warning`, not `success`
  → observed in `pnpm test`.
- Phase 1: mutation test for a batch naming one serial twice, on the mock that
  claims a serial once → `count: 1, skipped: 1`: every copy lands in the tally
  (real SQL can revoke both; exclusive claiming is the follow-up); the
  `markAndRevokeAdminSerial` doc comment is updated to say expired and skipped
  are counted → observed in `pnpm test`.
- Phase 1: the expired fixture is an expired `failed` row, which is `expired`
  under today's rule and under t30's widened rule → observed in `pnpm test`.
- Phase 1: `{count:2, failed:1, expired:3, skipped:4}` → error toast whose toast passes
  all four counts to the sentences (the catalog test checks both locales name
  `{{expired}}` and `{{skipped}}`); the revoke-all answer with no
  `expired` or `skipped` keeps its text → observed in `pnpm test`.

## Implementation review

- implementation-review (opus): round 1 rework, delta approve-with-changes; findings fixed, extraction and plan rows recorded here.
- backend (sonnet): round 1 approve-with-changes (run-on toast, tests); delta approve-with-changes, two low notes deliberate: placeholder-only catalog test.
- lang:typescript (sonnet): round 1 and delta approve-with-changes/approve; cast and four-filter tally deliberate: closed tag set.
- after rebase (delta): implementation-review (opus) approve-with-changes, plan row moved; backend and lang:typescript approve.

## Outcome

Phase 1 shipped: the batch answer carries `expired` and `skipped`; the toast says them with a `warning` variant. Observed in `pnpm test` (identities and admin-users suites green), typecheck and lint clean. The toast is not rendered in a browser: it is copy and variant only.

After the rebase: typecheck, lint and the identities, admin-users and admin component tests green on the rebased tree.

## Full reviews (reference)

- **backend** (sonnet): round 1 approve-with-changes; round 2 approve-with-changes; delta approve. Carried into implementation: the toast cast widens to `expired?`/`skipped?`; the `AdminUsersResult` union member is typed against the batch return; the sum invariant `count + failed + expired + skipped === N` on every batch fixture; the duplicate-serial test is a documented double-revoke that changes with the exclusive-claiming follow-up; the `abandoned` failure copy is a Non-goal.
- **language typescript** (sonnet): round 1 approve-with-changes; round 2 approve-with-changes; delta approve; final delta approve-with-changes (low: none new beyond the carries). Carried into implementation: the toast cast widening; the "always names both counts" wording of `certsNotRevoked`; the duplicate-serial assertion on totals only; the toast total can exceed distinct serials ticked until the follow-up.
- **codex** (gpt-6-astra, high effort, read only): approve-with-changes. Its P2 (the duplicate-serial split is not guaranteed by the SQL claim) was applied to the body; the test is now a deterministic mock asserting the actual aggregation.
- Ledger: rounds 1 to 3 recorded for `85da1b7afed5`; the body that Codex and the final delta reviewed, `6e0badca6f20`, was not itself saved as a round.

<!-- panel: repos=duro-app reviewers=backend,lang:typescript body-sha=6e0badca6f20 -->
