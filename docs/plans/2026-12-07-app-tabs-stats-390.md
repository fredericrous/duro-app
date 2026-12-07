---
status: done
branch: prog/follow-ups/t38-app-tabs-and-stats-overflow-at-390
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t38-app-tabs-and-stats-overflow-at-390
plan-id: p-01M97MFYC435XRZ9Y9KQ0WFFWN
---

# Fit the app tab row and stat cards at 390

## Review panel

none — approve if the browser measurements at 390 and 1280 show no overflow.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, typescript, react, ui-design (sonnet).
**Changed by review:** known focus-clipping gap filed as a follow-up; `Mockup: none`; `ScrollArea` and `10rem` justified.
**Verdicts:** round 1: 4 approve-with-changes; round 2: 4 approve-with-changes; 6 medium items carried into implementation (320, 768, 1600, 1920 px measurements; `10rem` token follow-up; follow-up id); words 350 → 527 (×1.5, all edits fix unverifiable claims); remove 0, merge 0.
📄 Full reviews: `docs/plans/2026-12-07-app-tabs-stats-390.reviews.md`

## Goal

On `/admin/applications/<id>` and `/admin` at 390 px touch, nothing passes the 342 px content box: the eight tabs scroll sideways inside their own row and the stat cards form a 2-column grid. Desktop is unchanged.

## Non-goals

- No change to tab labels, panel content or the action row.
- No new component; no menu or select replacing the tabs.

## Code review

- duro-app: react, lang:typescript (no server, Effect or SQL change in this diff)

## Behaviour

- The `Tabs.List` in `app/routes/admin.applications.$id.tsx` sits in a div with `overflowX: auto` and `maxWidth: 100%`. At 390 the row is 342 wide and 761 of tabs scroll inside it; every tab is reachable by scrolling (measured); arrow-key focus scrolls too, but one tab sat partly clipped (see Verification). At 1280 all eight fit with no scroll.
- `StatGrid` in `app/components/AppOverview/StatGrid.tsx` swaps `columns={4}` for `minColumnWidth="10rem"`: 2 columns at 390, 4 at 1280 (the same count as before; both callers pass 4 stats; a fifth track would need a container over about 840 px plus one more 10rem track). It serves the app overview and the `/admin` dashboard.

## Preview

evidence: the only visible change is the tab row scrolling and the cards pairing up at 390 px; at 1280 px the layout is unchanged, measured in the browser.

Mockup: none — layout fix to an existing screen; the PR carries before/after screenshots at 390 and 1280.

## Phases

- [x] Phase 1 — `app/routes/admin.applications.$id.tsx` and `app/components/AppOverview/StatGrid.tsx`; ticket Resolution in `docs/programmes/follow-ups/t38-app-tabs-and-stats-overflow-at-390.md`

## Decision log

- 2026-12-07 — `ScrollArea` (custom scrollbar for tall content) not used: it adds a viewport and thumb the tab row does not need; a plain `overflowX: auto` div keeps `Tabs` semantics, and the page's `overflowX: clip` ancestor is not relied on. `10rem` is a Grid prop length (lint passes), chosen so 4 cards fit at the 840 px desktop content width.
- 2026-12-07 — scrolling tabs, not stacked or a select: keeps the greenrack `Tabs` semantics; cards use the Grid's own `minColumnWidth` rather than a media query. `gridColXs` (200 px) gave one column per row at 390, so a 10rem relative length gives pairs.

## Verification

- Before (390 touch, app page): scrollWidth 390 but tab row 24 to 785 and last stat card to 484, clipped by an ancestor; dashboard fourth card to 480.
- After (390): scroller client 342, scroll 761, `Settings` reachable at scrollLeft 419 and clickable; cards at lefts 24 and 203, right edge 366, no overlap; documentElement.scrollWidth 390 on both routes.
- After (1280): 8 tabs fit, cards in 4 columns on both routes.
- Final check, tree 7297e9cdcc24, 6 widths, both routes: `documentElement.scrollWidth` equals the viewport at 320, 390, 768, 1280, 1600, 1920. Cards: 1 column at 320, 2 at 390, 4 at 768 and above (168 px tracks at 768, 198 px at 1280 and up), no empty track, no clipped text. Tabs: scroller 840 wide holds all 8 at 1280 and 1920, scrolls at 768 (720 against 761), 390 and 320. The 1600 px tab scroller was not measured.
- The scroller is not a tab stop (tabindex -1); the tablist is the stop. ArrowRight at 390, visible px per tab: Overview 94, Roles 68, Entitlements 115, Resources 53, Grants 76, Requests 93, Approvals 31, Settings 87.
- Known gap, filed in the inbox for a follow-up ticket: Approvals is clipped to about 31 px when focused with ArrowRight. No scroll affordance marks the hidden tabs: accepted trade-off. `10rem` is a raw Grid length, a token follow-up.
- No automated test: jsdom cannot measure layout, so the guard is the browser measurements above (same call as the t14 action row).

## Implementation review

- implementation-review (opus): approve-with-changes. Fixed: the complexity suppression is gone (the route's overview callouts moved to a small component, warning cleared); `10rem` carries a `holds-until` naming its ceiling; plan and Resolution agree. Deliberate: none.
- code-review react (sonnet): approve-with-changes. `10rem` marked as deferral. Deliberate: focus-into-view on tab focus left to a follow-up (no rsd focus event hook verified); scroller is not a tab stop (tabindex -1, measured).
- code-review typescript (sonnet): approve-with-changes. Suppression removed as above.
- Delta: implementation-review resolved all four, one naming finding (`d` in `actionToast`) fixed; react approve; typescript approve-with-changes (`accessMode: string` left loose, deliberate: low); browser recheck on the final tree: scrollWidth 390, 2-column cards, Overview, Grants and Requests render.

<!-- panel: repos=duro-app adds= reviewers=backend,lang:typescript,react,ui-design body-sha=f41d505b3270 -->
