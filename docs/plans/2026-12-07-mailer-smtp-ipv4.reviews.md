# Full reviews: mailer dials SMTP over IPv4

- backend (sonnet), approve-with-changes after round 2: round 1 (41k, 91 s): probe proves nothing about the release (high), resend failed mail, release gate and migrations, picture. All resolved but the picture. Round 2 (51k, 21 s).
- lang:typescript (sonnet), approve: the mocked-transport test only restated the option; the pod verify proves nothing. Both resolved (43k, 99 s; 47k, 7 s).
- platform (sonnet), approve: release guard, chart publication check, rollback and migrations. All resolved (51k, 67 s; 55k, 5 s).
- codex, approve-with-changes.

## Carried into implementation

1. (backend, low) The Picture should draw today's path and the fixed path separately.
2. (backend, low) The test leaves `SMTP_PORT` unset (587), so the dial goes through `net.connect`; 465 would use `tls.connect`.
3. (codex, medium) The chart workflow copies its dispatch ref, not the tag: before the charts pull request merges, compare its `charts/duro-app` with `chart/duro-app` at `v1.72.0`, allowing only `version` and `appVersion`.
