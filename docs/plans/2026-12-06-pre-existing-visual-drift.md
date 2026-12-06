---
status: done
branch: prog/follow-ups/t17-pre-existing-visual-drift
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t17-pre-existing-visual-drift
---

# Fix the pre-existing visual drift

Panel: not run (small CSS, one root-layout hook, one docs hash refresh; the implementation review covers it).

## Code review

duro-app: none — small change, covered by the implementation review.

## Preview

evidence: the 404 page now follows the theme cookie and the app-owned dark variables match the design system; before/after measured below.

## Verification

- `/no-such-page` with `__duro_theme=light`, unmodified `origin/main` code: `data-theme` dark, body rgb(15,15,15) (observed, bug confirmed).
- Same with this change: `data-theme` light, body rgb(255,255,255), text rgb(26,26,26); with `dark`: rgb(15,15,15) / rgb(229,229,229); `/` light: white; no hydration warnings (observed).
- Narrow cert panel on main: modal dialog opens, focus stays on the trigger (observed; design-system issue greenharness/greenrack#200, not changed here). Wide: the DetailPanel takes focus (observed).
- `pnpm typecheck` and eslint on `app/root.tsx` exit 0.

## Outcome

Dark `--color-text-muted`/`--color-accent`/`--color-accent-hover` now match the DS dark values (`#b0b0b0`, `#6aaffc`, `#93c5fd`). The root `Layout` adopts the pre-paint `data-theme` when the root loader did not run (404). verify-duro-app hashes refreshed.

## Implementation review

- implementation-review: approve. One low finding (no test for the 404 theme) kept as `deliberate: browser-measured before and after; a Layout render test is a new ticket's work`. First-paint flash and `system` not following the OS live on a 404 noted, accepted. 51k tokens, 76 s.
