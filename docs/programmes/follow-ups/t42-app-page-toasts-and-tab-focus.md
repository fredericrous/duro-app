+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = ["t38-app-tabs-and-stats-overflow-at-390"]
+++

# Guard the app page's action toasts and keep a focused tab in view

## Question

t38's reviews (implementation, react, typescript; 2026-12-07) approved with
changes on `app/routes/admin.applications.$id.tsx`:

- `actionToast` toasts on any `success`, even with an empty `message`
  (main required `d.success && d.message`), which renders the key
  `admin.applications.action.` as text. Bring back the guard.
- The settings fetcher's effect does not use `actionToast`: an
  `{error: "invalid_settings"}` reply shows no toast, while the create
  fetcher toasts errors. Route both through `actionToast`.
- `actionToast`'s parameter is a hand-written shape and its `key` a bare
  `string`: derive the reply type from the action, narrow the key to the
  known codes, and fall back to a generic error key for an untranslated code
  (such as `"Unknown intent"`).
- At 390 px a keyboard-focused tab can sit clipped to about 31 px
  (Approvals, reached with ArrowRight), which fails WCAG 2.4.11 focus
  visibility: add `scrollPaddingInline` on the tab scroller, or scroll the
  active tab into view, and measure Approvals again.
- `OverviewCallouts` still wraps its Review button in `Inline`; use
  `Cluster` as `AppOverview` now does.

## Look at

- `app/routes/admin.applications.$id.tsx` (`actionToast`, the two fetcher
  effects, `OverviewCallouts`, `tabScroller`).
- t38's plan `docs/plans/2026-12-07-app-tabs-stats-390.md` (Verification).

## Answer looks like

A merged PR with render tests for the success toast, the no-toast
`success: false` and empty-message replies, and the settings error toast;
a browser check at 390 showing a focused Approvals tab fully in view; 1280
unchanged.

Filed 2026-12-07 from t38's review findings.

## Resolution

gist: app page toasts are typed and guarded, and the selected tab is scrolled whole at 390.

- Both fetchers use `useFetcherToast`. An empty message or `success: false`
  is silent, an untranslated code or a text reply shows a generic error, and
  `invalid_settings` has en and fr text. A new server code fails typecheck
  until it is listed.
- The tab row writes its own `scrollLeft` when the selected tab changes. At
  390 touch every tab focused by arrow keys is whole in English (Approvals
  98 of 98 px, was about 31); in French the worst is 0.4 px short, sub-pixel
  rounding. 1280 is unchanged (840 of 840, no scroll).
- `OverviewCallouts` uses `Cluster`.
- Plan: `docs/plans/2026-12-07-app-toasts-tab-focus.md`.
