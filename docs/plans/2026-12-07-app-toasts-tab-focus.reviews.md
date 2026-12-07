# Full reviews: app toasts and focused tab

## Round 1 (sonnet), all approve-with-changes

- backend (54k, 142 s): high scrollIntoView (fixed: scrollLeft only); low scroll padding (removed); medium narrow `render` (fixed); medium settle signal (react's taken); medium locale and two-creates checks (added).
- lang:typescript (51k, 98 s): high jsdom stub and spy (not needed with scrollLeft); high 404 Response reply (fixed); medium exhaustive `satisfies` (fixed); medium mount run (rejected: only scrollLeft moves).
- react (42k, 152 s): high scrollIntoView (fixed); high `render` narrowing (fixed); medium vacuous no-toast tests (fixed).
- ui-design (42k, 78 s): medium error copy (written); medium French and deep-link checks (added); low scroll padding (removed).

## Round 2 (sonnet)

- backend (43k, 48 s): approve-with-changes. lang:typescript (36k, 38 s): approve-with-changes. react (31k, 31 s): approve-with-changes. ui-design (21k, 13 s): approve.

## Carried into implementation

1. Run the no-toast cases on the settings fetcher; wait for Save to be enabled again before the next submit.
2. Add a render test where the settings action answers the string `Not Found`.
3. Accepted limit: an identical string reply repeated on one fetcher toasts once (hook dedupes by value).
4. codex: the no-vertical-movement claim covers only the new code (greenrack still calls `focus()`); measure with the tab row visible.
5. codex: a same-route client navigation to `?tab=` does not change the tab; this predates the plan, which means a page load by "`?tab=` link". File as a follow-up.

## Codex (gpt, high effort)

Verdict: approve-with-changes

Findings:

1. [medium] remove: The claim that horizontal-only writes guarantee no vertical movement is false. Greenrack still calls unrestricted `focus()` before the effect; changing panel height can also affect scrolling. Evidence: `node_modules/@greenharness/greenrack-ui/src/components/Tabs/useTabKeys.ts:87–92`; plan:69. Edit: Limit the guarantee to the new scrolling code and measure actual vertical movement at both widths with the tab row already visible.

2. [medium] Same-route `?tab=` navigation is promised but not implemented by observing `activeTab`. The URL initializes state only once, and parameter consumption also runs only on mount. A client-side link to `?tab=settings` while this component remains mounted leaves the previous tab selected. Evidence: `app/routes/admin.applications.$id.tsx:296–315`. Edit: Synchronize valid incoming tab parameters with selection, consume them without resetting selection, and test navigation without remounting.

What I would measure: Selected tab containment within 1 CSS pixel after keyboard navigation; document and scrollable ancestors’ vertical offsets before/after switching; selected tab and visible settings content after same-route query navigation.
