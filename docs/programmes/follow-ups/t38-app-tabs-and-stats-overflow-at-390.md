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

decided-by: agent (scrolling tab row, wrapping stat grid, wrapping heading row; plan docs/plans/2026-12-07-app-tabs-stats-390.md)

gist: the app detail tab row scrolls horizontally inside its own box and `StatGrid` wraps by `minColumnWidth` (2 columns at 390, 4 at 1280) and the Overview heading row wraps so "Grant access" stays inside the content box; `documentElement.scrollWidth` is 390 on `/admin/applications/<id>` and `/admin`, every tab reachable, measured in a browser.

Follow-ups, filed in the inbox: ArrowRight focus can leave a tab partly clipped in the scroller; `10rem` is a raw length that wants a token (or an upstream smaller min-column token); the 1600 px tab scroller is not measured (320, 768, 1600 and 1920 px stat cards were).

Heading row (asked after the preview review): a right-edge sweep found no element past the content edge at 320, 390, 768, 1280, 1600 and 1920 px, since `scrollWidth` cannot see what an ancestor clips. Not covered: an app name with no spaces wider than the box still passes it ("ProductionObservabilityIncidentDashboard" at 390: heading right edge 477.6 against 366; badges and button stay inside).
