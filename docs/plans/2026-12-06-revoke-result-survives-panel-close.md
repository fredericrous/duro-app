---
status: done
branch: prog/follow-ups/t29-revoke-result-lost-on-panel-close
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t29-revoke-result-lost-on-panel-close
---

# A Revoke's answer outlives the cert panel

Panel: not run (small component change; the implementation review covers it).

## Picture

- Before: `CertRow` owned the fetcher and the toast; closing the panel
  mid-request unmounted both, so the answer was never shown.
- After: the row's fetcher is keyed (`revoke-cert:<serial>`). `RevokeCertToasts`,
  mounted on the identities page, sees any such request in flight and mounts a
  watcher with a fetcher under the same key, which toasts the settled answer
  and then goes. Same copy as before.
- Test: closes the panel before the action settles; the toast still shows.

## Verification

- Input: `npx vitest run app/components/admin` ("a Revoke answered after the
  panel closed still toasts its answer"). Expected: the retrying toast shows
  once the row is unmounted. Actual: 15 of 15 pass; the first attempt, with
  `useFetchers` alone (no watcher), failed all four toast tests.
- `pnpm typecheck` and `pnpm lint`: 0 errors.
- Re-run on the final tree: vitest 15 of 15, typecheck and lint 0 errors. The
  watcher's removal on settle is checked by reading the code, not by a test.
