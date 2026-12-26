+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# a stalled revocation sweep pages nobody

## Question

Once `CertificateRepo.listDueRevocations` fails on one bad row (decided in [floral-slate](floral-slate-certificaterepo-torow-reads-an-untyped-row.md)), every ten-minute sweep fails the same way and no due certificate is revoked. Does anything alert when `duro_revocations_pending` stays above zero or `worker: revocation sweep failed` keeps repeating? If nothing does, a stalled sweep goes unnoticed. Add the alert, or record why the existing signal is enough.

## Look at

- `app/lib/workflows/revocation-sweep.server.ts` and the worker loop: the `worker: revocation sweep failed` log line and the `duro_revocations_pending` gauge.
- Where the metrics and logs are scraped and where alert rules live (the homelab monitoring manifests under `kubernetes/homelab/` in the homelab repository, and any Prometheus rule that reads `duro_revocations_pending`).

## Answer looks like

A stated answer: either an alert rule that fires when the pending gauge stays above zero, or the repeated failure log line, for longer than one sweep interval, with the rule's location in the repository; or a recorded reason that the existing signal already pages, with the rule that does it.
