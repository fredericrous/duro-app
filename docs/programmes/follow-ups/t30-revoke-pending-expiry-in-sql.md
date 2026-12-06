+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# markRevokePending re-arms an expired row

## Question

The admin and self-revoke paths refuse an expired `failed` row in TypeScript,
but `markRevokePending` itself has no expiry predicate, so the reveal-link path
can still re-arm and reset an expired row. `pending` rows past their expiry
also keep reading as "Revoking…". Should the database decide expiry
(`not_after > now()` in the update), and what does an expired pending row read as?

## Look at

- `markRevokePending`, `listDueRevocations` in `app/lib/services/CertificateRepo.server.ts`.
- The reveal path (`app/routes/cert.$revealToken.tsx` and its mutation).
- `canRetryRevocation` and `certStatus` in `app/lib/cert-status.ts`.

## Answer looks like

`markRevokePending` leaves an expired row untouched (a repo test on PGlite),
every caller handles "nothing marked", and an expired pending row reads as
expired. Or the reason the TypeScript guards are enough.

Filed 2026-12-06 from the t24 backend review (deferred low).

## Resolution

gist: the database decides expiry: `markRevokePending` has `expires_at > NOW()` and leaves an expired row untouched (0 affected); an expired pending row reads as expired.

Callers already handle 0 (admin "skipped", self "not found", reveal ignores the count). Repo test on PGlite and a `certStatus` test cover it.
