---
status: done
branch: prog/follow-ups/fond-rain-cert-reveal-rows-pass-date-behind-string-types
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/fond-rain-cert-reveal-rows-pass-date-behind-string-types
plan-id: p-01MASCCNQE21A8AZ8969N432DT
---

# Reveal rows return ISO strings

## Review panel

👉 **Decide:** none — approve if one shared `toIso` for both certificate mappers is the right home for the conversion.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript (sonnet-5-6), codex.
**Changed by review:** the test states each field's expected value and seeds a `serialNumber`.
**Verdicts:** round 2: 2 approve; codex approve; 0 carried; words 457 → 478 (×1.05); remove 0, merge 0.
📄 Full reviews: [2026-12-26-reveal-rows-return-iso-strings.reviews.md](2026-12-26-reveal-rows-return-iso-strings.reviews.md)

## Picture

```
 today                                    after this plan
 -----                                    ---------------
 timestamptz -> Date                      timestamptz -> Date
   toRow: passes the Date through           toRow: toIso(Date)
   CertRevealToken says `string`            CertRevealToken says `string`
   at run time: Date  (type false)          at run time: string (type true)
   workflow: converts it again              workflow: row.expiresAt as is
```

The conversion moves from each reader into the row mapper, so the declared type holds.

## Goal

`CertRevealRepo` returns `createdAt`, `expiresAt` and `revealedAt` as the ISO-8601 strings its `CertRevealToken` type promises, as `CertificateRepo` has since t21. A reader of the type no longer has to know that the driver returns a `Date`.

## Non-goals

- Other repositories with their own conversions (`app/lib/governance/`, `app/lib/settings/user-activity.server.ts`).
- Typing the `r: any` row parameter.
- Any change to when a reveal link expires, or to the loader and action payloads.

## Code review

- duro-app: backend, lang:typescript

## Stock option

`Coerced.DateString` in `app/lib/governance/types.ts` already converts a `Date`, but passes any string through unchecked and serves Schema-decoded governance rows. The new file adds no logic: it gives `CertificateRepo`'s existing one-line `toIso` a home both mappers import.

## Behaviour

- `findByTokenHash`, `findLatestLive` and `findBySerial` return `createdAt` and `expiresAt` as ISO-8601 strings, and `revealedAt` as an ISO-8601 string, or `null` while unset.
- A timestamp that does not parse throws, a defect, as in `CertificateRepo`: `created_at` and `expires_at` are NOT NULL.
- `findPendingClaim` and `reissueClaimLink` return the same `expiresAt` value as today, without converting it again.

## Phases

- [x] Phase 1 — convert in the row mapper: `app/lib/db/timestamps.server.ts` (new; `toIso` and its comment move here from the certificate repository), `app/lib/services/CertificateRepo.server.ts` (imports it), `app/lib/services/CertRevealRepo.server.ts` (`toRow` uses it), `app/lib/workflows/cert-reveal.server.ts` (`findPendingClaim` and `reissueClaimLink` return `row.expiresAt`; the comment that explains the conversion goes), `app/lib/services/CertRevealRepo.server.test.ts` (one test, its row created with a `serialNumber`: from each of the three finders, `expiresAt` equals the input's `toISOString()` and `createdAt` is a string equal to `new Date(createdAt).toISOString()`; `revealedAt` is null before `markRevealed` and after it a string that passes the same round-trip); one commit.

## Decision log

- 2026-12-26 — one shared `toIso` rather than a second copy, because both mappers convert the same driver value and must fail the same way. decided-by: agent (ADR-0080).
- 2026-12-26 — the fleet pack refresh rides this branch as its own commit, because worktree-task refreshes a behind pack at Start (`greentopo add`, not a hand edit). The same refresh reached main first, so the rebase dropped the commit.
- 2026-12-26 — held with Phase 1 open: relais run `run-6638a62c32246-161` ended `budget_exhausted`, so the candidate is not accepted. The ticket's Handoff says what is next.
- 2026-12-26 — the hold is over: verify-only relais run `run-6638b7c92afe6-ac2a` accepted the same candidate, and the ticket's Handoff was removed when the ticket closed.

## Verification

- `pnpm vitest run app/lib/services/CertRevealRepo.server.test.ts` (PGlite, the real mapper) → all pass, the new test included. → by hand: 5 passed.
- The new test against `origin/main`'s `CertRevealRepo.server.ts` → fails, a timestamp being an object. → by hand: 1 failed, 4 passed; the new test reports a `Date` where it expects the string.
- `pnpm vitest run app/lib/services/CertificateRepo.server.test.ts app/lib/workflows/cert-reveal.server.test.ts app/lib/mutations/settings.test.ts` → all pass: the moved helper and the workflow's callers behave as before. → by hand, with the first file: 140 passed.
- `pnpm typecheck` → exit 0. → by hand: exit 0.
- On the rebased tree: the four test files of the rows above → 142 passed; `pnpm typecheck` → exit 0; relais run `run-6638b7c92afe6-ac2a` (typecheck, lint, test) → accepted.
- Not piloted on a running app: no payload changes, and the focused test drives the real database mapper.

## Outcome

The reveal rows return ISO-8601 strings, `revealedAt` null while unset, through one `toIso` shared with `CertificateRepo`.

## Implementation review

- implementation-review (opus, 83k, 37 s): approve-with-changes; fixed: plan closed, the removed Handoff noted.
- backend profile (sonnet, 62k, 41 s): approve; no findings.
- lang:typescript profile (sonnet, 60k, 25 s): approve; no findings.
- earlier round, before the rebase: all three approve-with-changes, their findings fixed.

<!-- panel: repos=duro-app adds= reviewers=backend,lang:typescript,codex body-sha=ab11e6513328 -->
