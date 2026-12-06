---
status: done
branch: prog/follow-ups/t19-tls-verification-off
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t19-tls-verification-off
---

# Let the chart trust the internal CAs, so the TLS flag can go

Panel: not run (chart-only change, no UI; the implementation review covers it).

## Picture

- Before: `env.NODE_TLS_REJECT_UNAUTHORIZED: "0"` shared by web and worker.
- After: the flag lives in `web.env` and `worker.env` (still `"0"`, so a
  release changes nothing by itself), each droppable with `null`.
  `NODE_EXTRA_CA_CERTS=/certs/ca.crt` is set when `internalCA.enabled`.
  `internalCA.extra` lists more CA secrets; an init container concatenates
  them with the main one into a memory emptyDir bundle, since Node reads one
  file.
- Live check (read-only, from the worker pod): a bundle of `vault-internal-ca`
  plus `nas-vault-ca` verifies NAS Vault, Stalwart 465 and the public hosts.
- Render check: `helm template` with `internalCA.extra=[{secretName: nas-vault-ca}]`
  gives the `ca-bundle` init container, a `ca-src` projected volume
  (`0-internal.crt`, `1-extra.crt`) and `NODE_EXTRA_CA_CERTS` on both
  deployments; `web.env.NODE_TLS_REJECT_UNAUTHORIZED=null` drops the flag
  from web only; without `extra` no init container renders.
- The homelab stages are filed by the driver as a follow-up; the flag stays
  `"0"` until then.
