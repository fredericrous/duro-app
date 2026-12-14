# Full reviews: Restore the reveal test's visibility spy on every path

## Round 1

- backend (sonnet, 20k, 32 s): approve-with-changes. 1 the hydration test's `console.error` spy has the same skip-on-throw shape (its "last test in the file" claim was wrong; fixed in code instead of a Non-goals line); 2 merge the ticket phase into Phase 1 (applied); 3 Verification needs a command and expectation (applied); 4 Code review reason (applied).
- lang:typescript (sonnet, 18k, 25 s): approve-with-changes. 1 Review panel placeholder (rejected: filled at the end); 2 mark the Observed probe as manual (applied); 3 the `console.error` spy at 362-371 (fixed in code); 4 getter spy restore is sound (no change).

## Round 2

- backend (23k, 12 s): approve-with-changes. 1-4 resolved. Carried: 5 say why no committed guard test exists (a guard would be a deliberately failing test); 6 date the first Observed probe (2026-12-13); 7 long Phases line (cosmetic).
- lang:typescript (20k, 8 s): approve. Carried into implementation and done in code: unmount the hydrated root in the `finally` too.
