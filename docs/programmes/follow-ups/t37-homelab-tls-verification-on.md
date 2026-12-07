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
