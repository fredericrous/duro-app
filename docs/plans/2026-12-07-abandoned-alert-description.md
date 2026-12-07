---
status: done
branch: prog/follow-ups/t35-abandoned-alert-description
repos: [homelab, duro-app]
adrs: []
ticket: duro-app:follow-ups/t35-abandoned-alert-description
---

# The abandoned-revocation alert names Retry

Panel: not run (a text change to one alert annotation and its test).

- homelab `client-crl-alerts.yaml`: the `ClientCertRevocationAbandoned`
  description drops the SQL and the "Nothing retries them" claim, and names
  Retry revocation on /admin/identities and Retry on /devices (t24).
- homelab `tests/prometheus/client-crl-alerts.test.yaml`: the expected
  annotation follows. Verified with `tests/prometheus/run.sh`.
- duro-app: this plan and the ticket Resolution (homelab PR #1469).
