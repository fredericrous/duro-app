# Full reviews: duro-app enforces app access

## Full reviews (reference)

- backend: approve-with-changes. Backfill, base roles, one job per member, rollback and measures accepted. Left open: stale retry (👉), queue drain before reverting Phase 2, non-zero diff blocks the merge.
- architect: approve-with-changes. Seeding and backfill, GroupSyncService enqueue owner, guard query accepted. Carried: nullable column and queue drain; recompute at run time.
- po: approve-with-changes. Member list source, measure source accepted. Carried: Seerr-only first slice stated in Phases; revocation latency bound unset.
- lang:typescript: round 1 rework (expansion could not deprovision), round 2 approve. Carried: entitlement-to-role mapping for the guard; no-op remove enqueues nothing.
- platform: approve-with-changes. Authelia nested subject syntax, validate-config, rollback accepted. Carried: re-run the diff before merge and after reload; log retention beyond the pod.
- codex (final): approve-with-changes. Entitlement grants and manual membership accepted; stale-retry serialisation turned into the 👉 decision.
- Not applied: security code-review profile (none exists), numbers in Context, a richer Picture.
