# Full reviews: bulk revoke dialog exit labels

Every seat ran on sonnet; Codex ran last, once.

## Round 1

- backend, approve-with-changes (48k, 65 s): 1 medium, the browser check names no environment and has no control run; 2 low, `kind` stays live for X, Escape and backdrop; 3 low, an unguarded set loops and the focus effect must read live props. All applied.
- typescript, approve-with-changes (32k, 48 s): 1 medium, no test for focus moving to Done while open; 2 low, the exit tests miss the warning. Both applied.
- react, approve-with-changes (32k, 38 s): 1 medium and 2 low, the same as backend 3. Rejected as duplicates.
- ui-design, approve-with-changes (30k, 39 s): 1 medium, record the whole text in the browser; 2 low, a duplicate of backend 1; 3 low, `Mockup: none` in the PR. 1 and 3 applied.

## Round 2

- backend approve (30k, 20 s); typescript approve (25k, 12 s); react approve (20k, 13 s); ui-design approve (17k, 9 s). Every finding resolved, none new.

## Codex

- approve-with-changes: 1 medium, seed the browser recorder with the open dialog's content before the click, and record removal apart from content. Carried into implementation.
