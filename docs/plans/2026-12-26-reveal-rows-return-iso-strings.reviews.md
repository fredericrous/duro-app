# Reveal rows return ISO strings: full reviews

Plan: [2026-12-26-reveal-rows-return-iso-strings.md](2026-12-26-reveal-rows-return-iso-strings.md)

## Full reviews (reference)

### backend (sonnet-5-6)

- Round 1 (50k, 46 s): approve-with-changes. Finding 1, low: the test's "equal to the stored instant" is known only for `expiresAt`; state each field's expected value and seed a `serialNumber`. Accepted, patch applied.
- Round 2 (52k, 5 s): approve; finding 1 resolved.

### lang:typescript (sonnet-5-6)

- Round 1 (40k, 39 s): approve-with-changes. Finding 1, low: no test shows that an unparseable timestamp throws. Rejected: the columns are NOT NULL `timestamptz`, so the database cannot produce the value; the test would assert `Date.toISOString`, and the helper moves unchanged.
- Round 2 (41k, 7 s): approve; rejection accepted.

### codex

- Final review: approve, no findings.
