+++
type = "task"
mode = "afk"
status = "open"
blocked_by = ["t40-release-audit-advisories", "t41-release-audit-every-severity"]
repos = ["homelab", "duro-app"]
+++

# Turn TLS verification back on for duro in homelab

## Question

t19 shipped the chart side: `NODE_EXTRA_CA_CERTS`, `internalCA.extra` with a
bundling init container, and `NODE_TLS_REJECT_UNAUTHORIZED` moved to
`web.env` / `worker.env` (both still `"0"`). The flag goes only once homelab
gives duro the NAS Vault CA. Release the chart, then in homelab: reflect
`nas-vault-ca` (secret `nas-integration/nas-vault-ca`) into `duro`, set
`internalCA.extra: [{secretName: nas-vault-ca}]`, and set
`worker.env.NODE_TLS_REJECT_UNAUTHORIZED: null`; check the worker's next
`crl: published`. Then the same for `web.env`, and check a cert issue, an
admin revoke, an OIDC login and an invite mail.

## Look at

- The t19 Resolution ([t19](t19-tls-verification-off.md)): the endpoint and CA table.
- `docs/plans/2026-12-06-tls-verification-off.md`.
- homelab `kubernetes/homelab/apps/duro/helm-release.yaml`.

## Answer looks like

A chart release carrying t19's change, then two homelab PRs (worker, then
web), each with its live check recorded. Rollback is reverting the values.

Filed 2026-12-06 from the t19 Resolution.

## Handoff

2026-12-07, held on the person: only the signed-in checks are left. Plan:
`docs/plans/2026-12-07-homelab-tls-verification-on.md` (Observed).

- Done: homelab #1479, #1483 and #1485 are merged and live. Web and worker
  run without `NODE_TLS_REJECT_UNAUTHORIZED` and verify against NAS Vault's CA.
- Waiting on the person: sign out of duro and back in; invite your own
  address, tagged `+t37`, on `/admin/invites` (least privileged group); check
  the certificate was issued and whether the mail arrived; revoke that invite.
  Or turn on `chrome://inspect/#remote-debugging` and resume the drive.
- Expect the invite mail to fail: the mailer's connection to `SMTP_HOST` by
  name fails with or without this change (see the plan's Observed; cause not
  known, IPv6 alone does not explain it). A socket error is that fault, not
  TLS verification.
- Next, once checked: record the results, tick Phase 5, set the plan `done`,
  write the Resolution and close.
- Rollback if a check fails on a certificate error: revert homelab #1485.
