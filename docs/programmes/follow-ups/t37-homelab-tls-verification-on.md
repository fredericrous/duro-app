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

2026-12-07, held on the person. Plan:
`docs/plans/2026-12-07-homelab-tls-verification-on.md` (its `.reviews.md`
holds the findings carried into implementation: read them before Phase 4).

- Done: `v1.71.0` released; homelab #1478 (chart 1.71.0) merged and live
  (`crl: published` from the new worker, both flags still `"0"`).
- Waiting on the person: merge homelab #1479, which touches the trust root
  (CI and the review-bot approval are on it):
  <https://git.daddyshome.fr/fredericrous/homelab/pulls/1479>
- Next, once #1479 is merged: check `duro/nas-vault-ca` has a `ca.crt` with
  subject `nas-vault-internal-ca`, run the pre-C handshakes, then Phases 4
  and 5.
