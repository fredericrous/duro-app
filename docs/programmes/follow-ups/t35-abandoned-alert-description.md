+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["homelab"]
+++

# The abandoned-revocation alert says nothing retries

## Question

Since t24, a person's revoke request re-arms an abandoned revocation (admin
"Retry revocation" on /admin/identities, or Retry on /devices). The homelab
rule `ClientCertRevocationAbandoned` still describes the row as stuck for
good. Its description should name the Retry path instead of SQL.

## Look at

- The rule `ClientCertRevocationAbandoned` in homelab
  `kubernetes/homelab/monitoring/configs/client-crl-alerts.yaml`, and its test
  `tests/prometheus/client-crl-alerts.test.yaml`.
- The t24 Resolution ([t24](t24-rearm-abandoned-revocation.md)).

## Answer looks like

A homelab PR whose rule description points to Retry on the identities cert
panel. Or the reason it already does.

Filed 2026-12-06 from the t24 plan's Outcome.

## Resolution

gist: the `ClientCertRevocationAbandoned` description now names Retry revocation on the identities cert panel (and Retry on /devices) instead of SQL, and says a permanent CA refusal fails again and an expired cert is refused (homelab PR #1469).

- Rule and promtool test changed together; `tests/prometheus/run.sh` -> client-crl-alerts.test.yaml SUCCESS with the new description at eval 10m (see the plan).
- Plan: [docs/plans/2026-12-07-abandoned-alert-description.md](../../plans/2026-12-07-abandoned-alert-description.md).
