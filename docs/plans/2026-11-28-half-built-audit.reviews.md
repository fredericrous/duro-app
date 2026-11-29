# duro-app: finish the nine half-built items: full reviews

## Full reviews (reference)

- backend (opus): r1 approve-with-changes, 10 findings (1 blocking: adds=contract), 45k/61s; r2 13 findings resolved, #11–13 carried; final approve-with-changes.
- lang:typescript (opus): r1 approve-with-changes, 7 (audit `actor.id` + transaction, scopes, labelled helper, plugin jobs), 58k/100s; r2 #8 high (register m0039) applied, #9 dup.
- platform (opus): r1 approve-with-changes, 5 (revoke_error pointer, delta alert, labels, run.sh, rollback), 45k/53s; r2 all resolved, #6 dup, #7 note.
- react (opus): r1 approve-with-changes, 5 (variant, tests by role, empty state, scope, sub null), 40k/57s; r2 #6 dup of ts#8, #7 carried.
- ui-design (opus): r1 approve-with-changes, 4 (variant, Alert slot, empty state + claim-failure disable, two flags), 38k/42s; r2 #5, #6 carried.
- po (opus): approve-with-changes, 4 (order dup, contract series-count check applied, HELP text and post-deploy values carried), 38k/44s.
- architect (opus): approve-with-changes, 4 (order dup; worker-level snapshot, HELP text, alert cross-reference carried), 44k/53s.
- codex: rework, 4. #1 blocking `actor_id REFERENCES principals(id)` (verified at 0009:85), applied and widened to admin revokes; #2 high (audit role/entitlement/resource creates) applied; #4 applied (wrong statement about the integration suite); #3 carried.

Carried into implementation: pending HELP text reworded (po#3, architect#3); worker-level snapshot in `metrics.ts`, exhausted query beside the requeue in `worker.ts` (architect#2); name both `openClaimDialog` triggers, devices flags wording (react#7, ui-design#6); one-off firing at deploy (backend#11, ui-design#5); expected post-deploy values + rollback trigger (po#4); CRL alert cross-references (architect#4); single worker replica (backend#12); migration 0039 disables gitea-teams connected systems and `ProvisioningService` treats `PluginNotFound` as terminal (codex#3, backend#13).
