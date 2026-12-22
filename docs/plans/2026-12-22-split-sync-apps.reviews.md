## Full reviews (reference)

- **backend** (sonnet): approve-with-changes twice; round 1: literal comparison (accepted),
  log inside the helper (accepted), post-merge CI row (rejected: frozen plan). Round 2 (low,
  carried): diff against `origin/main`, naming the helper's and caller's returns. 37k, 94 s.
- **lang:typescript** (sonnet): approve-with-changes twice; test-only commit (rejected: the
  ticket wants unchanged tests), one spread return (accepted). Round 2 (medium, carried):
  check by eye each error message stays in its branch; diff against `origin/main`. 47k, 108 s.
- **codex**: approve-with-changes; medium, carried: bare `git diff` can read an empty diff.
