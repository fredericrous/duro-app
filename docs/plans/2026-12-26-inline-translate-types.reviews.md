# Full reviews: one translate type, two simpler functions

## Round 1

- backend: approve-with-changes (41k, 53 s). 1 high: the shared reset must not move focus. 2 medium:
  assert errors per field, not by text; test Cancel and the prefill after reopening. 3 medium: prove the
  loader's wiring. 4 low: unknown entitlement. All accepted.
- lang:typescript: rework (49k, 83 s). 1 blocking: three extractions leave the component near 20, so a form
  hook is needed. 2 medium: an exhaustive `Record`. 3 low: status driven by the loader. All accepted.
- react: approve-with-changes (43k, 62 s). 1 high: hook plus form component. 2 medium: per-field assertions.
  3 low: the decision log's claim. All accepted.
- ui-design: approve-with-changes (35k, 43 s). 1 medium: focus. 2 medium: pending states. 3 medium: code
  table. 4 low: compare the three statuses. All accepted.

The accepted edits took the body past ×1.25; each fixes a goal that could not be met or a check that could
not observe its claim.

## Round 2

- lang:typescript: approve (46k, 34 s).
- backend: approve-with-changes (43k, 26 s); react: approve-with-changes (43k, 50 s); ui-design:
  approve-with-changes (32k, 16 s).

Carried into implementation:

1. backend, react (medium): the failed-add table covers all 20 `GitKeysErrorCode` values.
2. backend (medium): a draft survives ready, unavailable, ready.
3. backend, ui-design (low): a confirmed delete focuses the "Add" wrapper.
4. codex (medium): add, delete and the toast keep the one fetcher, and the add and delete tests assert the
   posted intent and fields.

## Codex

approve-with-changes, one medium finding (item 4 above).
