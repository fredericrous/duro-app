+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# A long app name overflows the Overview heading

## Question

An app name with no spaces passes the content edge in the Overview heading row at 390 px (right edge 477.6 against 366, measured with "ProductionObservabilityIncidentDashboard"). Try `minWidth: 0` wrappers around the Heading and the name group.

## Look at

- `app/components/AppOverview/AppOverview.tsx`: the header row (`Cluster` with `Heading level={3}` and the badges).
- The `feat/one-invitation` branch also edits this file; check what landed first.

## Answer looks like

The long name wraps or truncates inside the content box.

## Done when

A browser check at 390 px with an unbroken 40-character name shows no element past the content edge.

Filed 2026-12-23 from the inbox line of 2026-12-07 (session e09346a6). t38's Resolution names it as not covered.
