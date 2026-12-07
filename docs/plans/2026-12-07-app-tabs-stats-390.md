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

👉 **Decide:** none — approve if the right-edge sweep at 390 passes and 1280 keeps its boxes.
📍 duro-app · 2 phases · next: the person's preview, then push. Panel: backend, typescript, react, ui-design (sonnet).
**Changed by review:** right-edge sweep replaces `scrollWidth`; unused `Inline` import dropped; long unbroken names not a pass condition.
**Verdicts:** Phase 2 delta: all approve-with-changes; 6 carried; Phase 1 verdicts in the full reviews; remove 0, merge 0.
📄 Full reviews: `docs/plans/2026-12-07-app-tabs-stats-390.reviews.md`

## Picture

```
 390 px, /admin/applications/<id>, Overview

 [Overview][Roles][Entitle  >>   tab row scrolls (Phase 1)
 Uptime Kuma (req)(on)           heading row wraps (Phase 2)
 (prov)                          badges wrap if needed
 [ Grant access ]
 [ stat ][ stat ]                cards pair up (Phase 1)
 [ stat ][ stat ]
```

The app Overview at 390 px after both phases: nothing passes the right edge.

## Goal

On `/admin/applications/<id>` and `/admin` at 390 px touch, nothing passes the 342 px content box: the eight tabs scroll sideways inside their own row and the stat cards form a 2-column grid, and the Overview heading row keeps "Grant access" inside the content box. Desktop is unchanged.

## Non-goals

- No change to tab labels, panel content or the action row.
- No new component; no menu or select replacing the tabs.
- The Overview heading repeating the page header's name and badges (untranslated) is left for a follow-up ticket.

## Code review

- duro-app: react, lang:typescript (no server, Effect or SQL change in this diff)

## Behaviour

- The `Tabs.List` in `app/routes/admin.applications.$id.tsx` sits in a div with `overflowX: auto` and `maxWidth: 100%`. At 390 the row is 342 wide and 761 of tabs scroll inside it; every tab is reachable by scrolling (measured); arrow-key focus scrolls too, but one tab sat partly clipped (see Verification). At 1280 all eight fit with no scroll.
- `StatGrid` in `app/components/AppOverview/StatGrid.tsx` swaps `columns={4}` for `minColumnWidth="10rem"`: 2 columns at 390, 4 at 1280 (the same count as before; both callers pass 4 stats; a fifth track would need a container over about 840 px plus one more 10rem track). It serves the app overview and the `/admin` dashboard.
- The Overview heading row in `app/components/AppOverview/AppOverview.tsx` and its inner name-and-badges group swap `Inline` for `Cluster` (`gap="sm"`, `align="center"`, the `Inline` defaults; the row keeps `justify="between"`), and the then-unused `Inline` import is dropped. At 390 the badges wrap within the name group as needed and "Grant access" wraps below it, left-aligned; at 1280 the row stays one line with the same boxes. The check is each element's right edge, not `scrollWidth`, because an ancestor clips.

## Preview

evidence: the only visible change is the tab row scrolling, the cards pairing up and "Grant access" wrapping at 390 px; at 1280 px the layout is unchanged, measured in the browser.

Mockup: none — layout fix to an existing screen; the PR carries before/after screenshots at 390 and 1280.

## Phases

- [x] Phase 1 — `app/routes/admin.applications.$id.tsx` and `app/components/AppOverview/StatGrid.tsx`; ticket Resolution in `docs/programmes/follow-ups/t38-app-tabs-and-stats-overflow-at-390.md`
- [x] Phase 2 — `app/components/AppOverview/AppOverview.tsx`: the heading row wraps; ticket Resolution in `docs/programmes/follow-ups/t38-app-tabs-and-stats-overflow-at-390.md`

## Decision log

- 2026-12-07 — `ScrollArea` (custom scrollbar for tall content) not used: it adds a viewport and thumb the tab row does not need; a plain `overflowX: auto` div keeps `Tabs` semantics, and the page's `overflowX: clip` ancestor is not relied on. `10rem` is a Grid prop length (lint passes), chosen so 4 cards fit at the 840 px desktop content width.
- 2026-12-07 — scrolling tabs, not stacked or a select: keeps the greenrack `Tabs` semantics; cards use the Grid's own `minColumnWidth` rather than a media query. `gridColXs` (200 px) gave one column per row at 390, so a 10rem relative length gives pairs.
- 2026-12-07 — the person's preview review of the first build found "Grant access" cut off at 390 and chose to fix it on this branch. Wrap, as t14 did for the action row; no menu or icon-only button.
- 2026-12-07 — `buildGrantRows`, `actionToast` and `OverviewCallouts` were split out of the route, behaviour unchanged, to clear a complexity-lint suppression.
- 2026-12-07 — a `tabTrack` div with `minWidth: min-content` keeps the tab rule as wide as the tabs; `max-content` was tried and rejected, it stopped labels wrapping and made 1280 scroll (896 px of tabs).

## Verification

- Before (390 touch, app page): scrollWidth 390 but tab row 24 to 785 and last stat card to 484, clipped by an ancestor; dashboard fourth card to 480.
- After (390): scroller client 342, scroll 761, `Settings` reachable at scrollLeft 419 and clickable; cards at lefts 24 and 203, right edge 366, no overlap; documentElement.scrollWidth 390 on both routes.
- After (1280): 8 tabs fit, cards in 4 columns on both routes.
- Final check, tree 7297e9cdcc24, 6 widths, both routes: `documentElement.scrollWidth` equals the viewport at 320, 390, 768, 1280, 1600, 1920. Cards: 1 column at 320, 2 at 390, 4 at 768 and above (168 px tracks at 768, 198 px at 1280 and up), no empty track, no clipped text. Tabs: scroller 840 wide holds all 8 at 1280 and 1920, scrolls at 768 (720 against 761), 390 and 320. The 1600 px tab scroller was not measured.
- The scroller is not a tab stop (tabindex -1); the tablist is the stop. ArrowRight at 390, visible px per tab: Overview 94, Roles 68, Entitlements 115, Resources 53, Grants 76, Requests 93, Approvals 31, Settings 87.
- Known gap, filed in the inbox for a follow-up ticket: Approvals is clipped to about 31 px when focused with ArrowRight. No scroll affordance marks the hidden tabs: accepted trade-off. A long unbroken app name may still pass the edge in the heading row (`Heading` cannot lower its min-content width): a greenrack gap to raise upstream, not worked around here. `10rem` is a raw Grid length, a token follow-up.
- No automated test: jsdom cannot measure layout, so the guard is the browser measurements above (same call as the t14 action row).
- Heading row before (390 touch, tree db1ae47e4f45): button 339 to 459 against the 366 content edge, row scrollWidth 435 on 342, while `documentElement.scrollWidth` read 390.
- Heading row before (1280): one line, name and badges 376 to 748, button 1095 to 1216 at top 341, 39 high.
- Heading row after, to pass: a right-edge sweep, not `scrollWidth`. At 320, 390, 768, 1280, 1600 and 1920, no Overview element (setup rows and a pending-request callout included) passes the content edge, also at 390 with a long multi-word app name (a long unbroken name is measured and recorded, not a pass condition); at 1280 the boxes match the line above.
- Heading row after, actual, final tree ab6aaa55372d: at 320, 390, 768, 1280, 1600, 1920 no element outside the tab scroller passes the content edge (max right 296, 366, 744, 1216, 1376, 1536); at 1280 "Grant access" 1095 to 1216 at top 341, 39 high, as before; at 390 it sits at 24 to 145 on its own line and opens its dialog.
- Tabs, same tree: 761 px of tabs in 272, 342 and 720 px at 320, 390, 768 (as in Phase 1); 840 in 840 at 1280, 1600, 1920; `Settings` selects at 390.
- Long names at 390 (heading code of 5f920e6, unchanged since): "Production Observability And Incident Response Dashboard" wraps, 0 elements past 366; "ProductionObservabilityIncidentDashboard" reaches 477.6, recorded in the ticket.
- Pending-request callout (tree c4ef6e99883c): "Review" right edge 279 of 296 at 320 and 349 of 366 at 390; it opens the Requests tab.
- Lint, typecheck and 40 tests of the app route and overview pass; commit gate 27 checks pass, one size warning (the route component was already over the limit).

## Interface review

- Advisory (opus). deliberate: no scrollbar on the tab row; a tab cut at the edge is the cue, `ScrollArea` stays rejected (Decision log).
- deliberate: auto-fill may give 3+1 cards between the measured widths; filed as a follow-up. `10rem` token and tablist naming filed too.

## Implementation review

- implementation-review (opus): first build approve-with-changes, fixed. Phase 2 round: `accessMode` union and parameter name fixed; final approve-with-changes, this commit answers both.
- code-review react (sonnet): approve; tab rule fixed, pre-existing tablist ARIA filed. Its final pass read c4ef6e99883c.
- code-review typescript (sonnet): approve. deliberate: server success values not typed against `AdminApplicationResult`, no server change in this plan.
- Not recorded for this round: token counts per seat beyond the transcript.

<!-- panel: repos=duro-app adds= reviewers=backend,lang:typescript,react,ui-design body-sha=a500aba26d08 -->
