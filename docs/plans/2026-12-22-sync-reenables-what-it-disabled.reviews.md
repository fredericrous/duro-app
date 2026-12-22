# Full reviews (reference)

- backend r1 (sonnet, 48k, 87 s): approve-with-changes. Checks for unchanged save and mid-pass change; rollback note; claim narrowed; counting; post-deploy check. All applied.
- lang:typescript r1 (sonnet, 67k, 92 s): approve-with-changes. Unchanged-save mechanism; stale-snapshot tests; counting; two-pass harness. All applied.
- backend r2 (sonnet, 58k, 116 s): approve-with-changes. Carried: the post-deploy check must require `last_synced_at` to advance.
- lang:typescript r2 (sonnet, 50k, 51 s): approve-with-changes. Carried: test that a renamed and re-enabled app counts once.
- codex: approve-with-changes. High, applied as a trigger: old-release web pods can toggle a marked row without clearing it. Medium, carried: re-enable inside the existing per-app transaction, count and log after commit, test a failed seed then a retry.
- backend delta on the trigger (sonnet, 33k, 26 s): approve-with-changes, no new finding.
