---
status: done
branch: prog/follow-ups/t36-reveal-token-test-flake
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t36-reveal-token-test-flake
---

# Make the reveal-token effect tests wait for their effects

Panel: not run (test-only change; the implementation review covers it).

Two tests in `app/routes/cert.$revealToken.test.tsx` assert on state set by
mount effects right after finding a rendered element. Wrap both in `waitFor`.

## Verification

- `pnpm vitest run app/routes/cert.$revealToken.test.tsx` x6 alone: 48/48 each.
- Same file x3 in parallel under 12 busy loops (load ~38): 48/48 each.

## Implementation review

- implementation-review: approve, no findings; mockup line needed in PR body (test-only, `Mockup: none`).
