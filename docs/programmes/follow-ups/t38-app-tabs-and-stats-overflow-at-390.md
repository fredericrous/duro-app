+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# The app detail tab row and stat cards overflow at 390

## Question

On `/admin/applications/<id>` at 390 px touch, the tab row and the stat
cards overflow the 366 px content box by far more than the 15 px the
action row did (t14 fixed only the action row). How should they fit: a
scrolling tab list, cards that stack, or greenrack parts that already do?

## Look at

- `app/components/AppOverview/AppOverview.tsx` and the route that renders its tabs.
- `docs/plans/2026-12-06-action-row-390.md` (Non-goals, Verification).
- greenrack `Tabs` and `Grid` (`mcp__greenrack__greenrack_lookup`).

## Answer looks like

At 390 px touch `documentElement.scrollWidth` is 390 or less and every tab
stays reachable, measured in a browser, with a preview. Or the greenrack
ticket that owns it.

Filed 2026-12-06 from the t14 Outcome (sibling residual).

## Resolution

decided-by: agent (scrolling tab row, wrapping stat grid; plan docs/plans/2026-12-07-app-tabs-stats-390.md)

gist: the app detail tab row scrolls horizontally inside its own box and `StatGrid` wraps by `minColumnWidth` (2 columns at 390, 4 at 1280); `documentElement.scrollWidth` is 390 on `/admin/applications/<id>` and `/admin`, every tab reachable, measured in a browser.

Follow-ups, filed in the inbox: ArrowRight focus can leave a tab partly clipped in the scroller; `10rem` is a raw length that wants a token (or an upstream smaller min-column token); the 1600 px tab scroller is not measured (320, 768, 1600 and 1920 px stat cards were).

## Handoff

2026-12-07, from the driver after the person's preview review of 21a1372:
the person chose to fix one more overflow on this branch. At 390 px on
`/admin/applications/<id>`, the "Grant access" button in the Overview heading
row is cut off at the right edge (an ancestor clips it, so `scrollWidth`
still reads 390). Make that row's actions fit at 390 (wrap or stack, as t14
did for the action row) with 1280 unchanged. Then verify (tests, lint,
typecheck, browser-check at 390 and 1280 with the new TREE line), run
implementation-review on the new tree, commit, and stop before the push:
report `HELD preview needed for <head sha>`, so the driver can serve the new
preview. Remove this section in that commit.
