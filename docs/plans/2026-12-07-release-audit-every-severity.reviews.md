---
status: done
---

# Full reviews: clear every audit advisory a release refuses

## backend (sonnet-5-5), 37k tokens, 88 s; delta 40k, 9 s

Round 1 approve-with-changes: the audit-js row must show it ran; the lockfile
rule has no check and ignores terser peer suffixes; no frozen-lockfile row;
`pnpm build` does not run terser. All applied. Round 2 approve-with-changes:
add a Verification row for the lockfile diff (low, carried into
implementation).

## lang:typescript (sonnet-5-5), 40k tokens, 69 s

Approve-with-changes: lockfile rule could not be met as written (peer
suffixes); build does not exercise terser; VaultPki tests are the node-forge
guard. All applied.

## codex (gpt-6-astra)

Approve-with-changes: `greengate` prints only a clean verdict, never a line per
lockfile; use the tracked lockfiles plus the two direct audits as the evidence
(medium, carried into implementation).
