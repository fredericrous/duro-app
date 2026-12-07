# Full reviews: turn TLS verification back on

Round 1 (sonnet-5-5): backend approve-with-changes (67k, 151 s), 1 high, 3 medium, 1 low, all applied. Platform approve-with-changes (41k, 105 s), 2 high: reverse-order rollback applied; splitting pull request C rejected, since a handshake with the reflected CA from both pods before C proves the same.

Round 2: backend approve-with-changes (37k, 88 s); platform approve-with-changes (49k, 136 s). Final: codex (gpt-6-astra, high) approve-with-changes.

## Carried into implementation

- Rollback order ends with A: never revert the chart bump while C or D is merged (1.70.0 has no `internalCA.extra`, the `null` still drops the flag).
- The rotation signals are `ClientCRLPublishStale` (about 12 h) and `ClientCRLPublisherAbsent`; web cert issue has no alert.
- Run the forgejo-teams host check from both pods; any error stops C.
- Before merging C, check a server-side dry-run keeps the `null`; after C, `/certs/ca.crt` holds two certificates.
- CRL gate: `crl: published` needs changed content; prefer the worker's `/metrics` (`duro_crl_published_timestamp_seconds` after start, `duro_crl_missing_serials` 0), within 5 minutes.
- Enforcement pair: after C in the worker, after D in web, a native `fetch` of `${NAS_VAULT_ADDR}/v1/sys/health` in a fresh process succeeds, and fails certificate verification with `NODE_EXTRA_CA_CERTS` removed.
