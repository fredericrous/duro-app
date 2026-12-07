+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# A Revoke result is lost when the admin panel closes mid-request

## Question

The identities cert panel's `CertRow` (`app/components/admin/CertPanelContent.tsx`)
owns the fetcher and its toast. When the admin closes the panel, or switches to
another user, before the request settles, the row unmounts and its answer
(revoked, refused, will be retried) is never shown. Should the result outlive
the row, and where does it surface?

## Look at

- `CertRow` and `useFetcherToast` in `app/components/admin/CertPanelContent.tsx`.
- `app/components/admin/useCertPanel.tsx` (`closeCertPanel`, `useClosePanelOnLeave`).
- The t24 plan's Decision log, round on tree 53b7ada0 (the React review's medium).

## Answer looks like

A Revoke started in the panel still toasts its answer after the panel closes,
with a component test that closes the panel before the fetcher settles. Or
the reason a lost toast is acceptable (the row's state is refetched anyway).

Filed 2026-12-06 from the t24 reviews (deferred medium).

## Resolution

gist: a Revoke or Retry started in the cert panel still toasts its answer after the panel closes or another user opens.

- The result outlives the row: it surfaces as the same toast, shown from the identities page. `CertRow`'s fetcher is keyed `revoke-cert:<serial>`; `RevokeCertToasts` (mounted in `admin.identities.tsx`) watches in-flight requests under those keys and toasts the settled answer (`app/components/admin/RevokeCertToasts.tsx`).
- Test in `CertPanelContent.test.tsx` closes the panel before the action settles and asserts the toast.
- Plan: [docs/plans/2026-12-06-revoke-result-survives-panel-close.md](../../plans/2026-12-06-revoke-result-survives-panel-close.md).
