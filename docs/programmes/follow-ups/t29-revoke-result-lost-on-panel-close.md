+++
type = "task"
mode = "afk"
status = "open"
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
