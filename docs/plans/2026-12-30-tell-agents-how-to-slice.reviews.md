# Reviews: tell agents how to slice

## backend, round 1 (sonnet): approve-with-changes, 38k, 76 s

1. [high] The trial can pass without crossing a slice: app data comes from the
   shared kernel and no check requires a peer import. Accepted.
2. [high] The trial agent can read the plan's checks in its worktree. Accepted.
3. [medium] Step 2 covers navigation for `/settings` and `/admin` only; a
   top-level page needs its link in the Header. Accepted.
4. [low] No outcome is stated when the third trial fails. Accepted.

## backend, round 2 (sonnet): approve, 21k, 27 s

All four resolved. Re-run on the Codex edit: approve, 15k, 11 s.

## codex (gpt-6-astra): approve-with-changes

1. [medium] The guidance says only that the kernel never imports a slice; the
   contract also refuses other files outside slices and shared, except the
   runtime. Carried into implementation.
2. [high] The trial can accept an invalid public entry: CI's greenspotter 0.25.0
   does not check named exports. Accepted: entries are inspected, `pnpm build`
   joins the guidance and the trial.
3. [medium] The negative control accepts any exit 1 and omits the restoration.
   Carried into implementation.
