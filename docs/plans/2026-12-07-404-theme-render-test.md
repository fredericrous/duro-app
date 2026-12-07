---
status: done
branch: prog/follow-ups/t39-404-theme-render-test
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t39-404-theme-render-test
---

# Guard the 404 page's theme with a render test

Panel: not run (one test file, no product code; the implementation review covers it).

## Code review

duro-app: none — test-only change, covered by the implementation review.

## Verification

- `pnpm vitest run app/root.layout.test.tsx`: 2 pass on this tree.
- Mutation: with `Layout`'s effect forcing `data-theme` to the SSR default again (pre-t17 behaviour), the "light" case fails (expected light, received dark).

### 🧑 Your steps

None.

## Implementation review

- approve-with-changes (round 1, ~42k tokens, 74 s): root now unmounted in `afterEach` (fixed); Resolution's mutation wording matches the plan (fixed); dark case renamed as a control (fixed); no-phases note: deliberate, test-only.
