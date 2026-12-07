---
status: done
branch: prog/follow-ups/t42-app-page-toasts-and-tab-focus
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t42-app-page-toasts-and-tab-focus
plan-id: p-01M98HAQ497RYBW3PK24PSSKN3
---

# Guard app toasts and keep focused tab visible

## Review panel

👉 **Decide:** none — approve if every selected tab is whole at 390 and no reply renders a raw key.
📍 duro-app · 1 phase · next: implement. Panel: backend, typescript, react, ui-design (sonnet), codex.
**Changed by review:** only `scrollLeft` moves (no `scrollIntoView`); non-object replies toast generically; en/fr copy written.
**Verdicts:** 3 approve-with-changes, 1 approve; codex approve-with-changes; 5 carried; words 627 → 823 (×1.31, each addition fixes an unverifiable check or a crash).
📄 Full reviews: `docs/plans/2026-12-07-app-toasts-tab-focus.reviews.md`

## Picture

```
 390 px, /admin/applications/<id>, ArrowRight to Approvals

 before   [..Requests (0)][App|        31 px of the focused tab visible
 after    ..ts (0)][Approvals (0)][Se  focused tab whole, row scrolled

 reply {success, message: ""}   -> no toast
 reply {error: "invalid_settings"} -> error toast, translated
 reply {error: <untranslated>}  -> error toast, generic text
```

The tab row follows the selected tab, and each action reply maps to one toast or none.

## Goal

An admin on `/admin/applications/<id>` sees a translated toast for every create or settings reply, never a raw translation key, and a tab selected with the keyboard at 390 px is wholly visible.

## Non-goals

- No server change: reply codes and shapes stay as they are.
- `syncNow`, `createGrant` and the approval gates keep their own feedback (own fetchers).
- No change to greenrack `Tabs`, tab labels or the 1280 layout; no scroll affordance (accepted in t38).

## Code review

- duro-app: react, lang:typescript (backend left out: no server, Effect or SQL change)

## Behaviour

- `actionToast` takes the reply type derived from the route action (`useFetcher<typeof action>` data), not a hand-written shape.
  - `{error}` gives an error toast. A code with a translation uses `admin.applications.action.<code>`; any other (such as `"Unknown intent"`) uses the new `admin.applications.action.failed`.
  - `{success: true, message}` gives a success toast only when `message` is a translated code. `success: false` or an empty message gives none.
  - The translated codes are one `const` record checked with `satisfies Record<ActionCode, boolean>` (`false` means excluded), where `ActionCode` is the union of the reply's `error` and `message` literals. A type assertion that `string extends ActionCode` is false guards against a server code widening the union, so a new server code fails typecheck until it is listed or excluded.
- The create fetcher and the settings fetcher both go through `useFetcherToast` (`app/lib/useFetcherToast.ts`, the app's existing once-per-submission hook) with a `render` callback that narrows the `unknown` data and returns `ToastOptions`; the two hand-written effects and their refs go. A reply that is not an object (the settings 404 `Response` can arrive as a string) gives the generic error toast.
- `invalid_settings` and `failed` are added to the `en` and `fr` translations, each naming a way to recover: `invalid_settings` = "Settings not saved. Check the fields and save again." / "Paramètres non enregistrés. Vérifiez les champs puis enregistrez à nouveau."; `failed` = "The action failed. Reload the page and try again." / "L’action a échoué. Rechargez la page puis réessayez."
- When the active tab changes (arrow keys, click, the Review button, a `?tab=` link), the tab row scrolls horizontally so that tab is whole (a ref on the `tabScroller` div finds `[role="tab"][aria-selected="true"]` and adjusts only the scroller's `scrollLeft` by the overflow between the two `getBoundingClientRect()` results; no `scrollIntoView`, which jsdom lacks and which also scrolls the page; no smooth motion).
- `OverviewCallouts` uses `Cluster` instead of `Inline`; the `Inline` import goes if unused.

## Preview

evidence: the only visible changes are the tab row following the selected tab at 390 px and toast text replacing missing or raw text; 1280 px is measured unchanged.

Mockup: none — fixes to an existing screen; the PR carries 390 and 1280 screenshots.

## Phases

- [x] Phase 1 — toasts, tab scroll, callout wrap and render tests: `app/routes/admin.applications.$id.tsx`, `app/routes/admin.applications.$id.test.tsx`, `app/locales/en/translation.json`, `app/locales/fr/translation.json`; ticket Resolution in `docs/programmes/follow-ups/t42-app-page-toasts-and-tab-focus.md`

## Decision log

- 2026-12-07 — reuse `useFetcherToast` rather than keep two effects: same once-per-result contract, and one code path for both fetchers.
- 2026-12-07 — scroll the selected tab from an effect on `activeTab`; `focus()` is not relied on, because a browser may not scroll a partly visible element; only `scrollLeft` changes, so the page never moves vertically.
- 2026-12-07 — code review: the reply guard's type claims only what it checks (`CheckedReply`), so `actionToast` takes that rather than the full action type; the derived type still feeds the exhaustiveness check.
- 2026-12-07 — code review: the code list moved to `app/lib/application-action-codes.ts`, outside the Phase 1 file list, so the route module exports nothing extra (Fast Refresh).
- 2026-12-07 — interface review: the `invalid_settings` text says "Reload the page and save again" (fr: "Rechargez la page puis enregistrez à nouveau"), because no field the admin can edit causes it.

## Verification

- Render tests (route test file): success reply with a message shows its translated toast; `{success: false}` and `{success: true, message: ""}` show no toast and no `admin.applications.action.` text, each silent case followed by a successful reply on the same fetcher, asserting that only the second toast appears (proof the first reply settled); a settings submit answering `{error: "invalid_settings"}` shows the translated error toast; `{error: "Unknown intent"}` shows the generic one.
- Browser, 390 touch: focus the Overview tab, press ArrowRight through all eight; each focused tab's visible width equals its full width (Approvals was 31 px). ArrowLeft back and Home/End too. Repeat the ArrowRight pass in French, and load `?tab=settings` directly: the Settings tab is whole on first render.
- Browser, 1280: all eight tabs fit, the scroller does not scroll, no vertical page jump on tab change.
- Browser, 390: the pending-request callout's Review button stays inside the content edge and opens Requests with that tab visible, in English and French.
- Locales: for each code in the translated record, and for `failed`, `admin.applications.action.<code>` resolves in both `en` and `fr`.
- Two consecutive successful creates show two toasts; the revalidation adds none.
- `pnpm typecheck`, `pnpm lint`, the route test file.

Observed, final tree 10946f4896aa unless said otherwise:

- Route test file: 35 of 35 pass, covering the success, silent, three error and two-creates cases and the locale check. Typecheck passes; lint 0 errors, 19 warnings.
- 390 touch, English: ArrowRight through all eight leaves each tab whole (Approvals 98 px, scrollLeft 328), page scrollY 0. End, Home, ArrowLeft and the wrap: whole (tree 0decb17428b8).
- 390, French (tree 0decb17428b8): ArrowRight pass whole except "Ressources" 0.2 px and "Paramètres" 0.4 px short, accepted as sub-pixel rounding.
- 390, `?tab=settings` load: Settings whole at once and after 2 s (tree 0decb17428b8).
- 390, callout: "Review" right edge 144 (French 156) of 366; it selects Requests, tab whole.
- 1280: tab row 840 of 840, no scroll, scrollY 0 through arrow keys; Save toasts "Settings updated"; creating a role toasts "Role created" (tree 0decb17428b8).

## Interface review

- Advisory (opus). deliberate: focus ring at the scroller edge, greenrack draws the tab ring inset.
- Copy for `invalid_settings` fixed. deliberate: an identical text reply twice toasts once (planned limit).

## Implementation review

- implementation-review (opus): approve-with-changes twice; test fixed, plan records written in this commit. 46k+34k tokens, 53+41 s.
- code-review react (sonnet): approve after the code list moved. 64k+22k tokens, 126+15 s.
- code-review typescript (sonnet): approve-with-changes; guard types fixed. 61k+23k tokens, 82+16 s.
- deliberate: a code the action stops returning still passes typecheck; it costs one unused text.

<!-- panel: repos=duro-app adds=ui,lang:typescript reviewers=backend,lang:typescript,react,ui-design body-sha=0e8bcf080ce9 -->
