+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# StatGrid 3+1 row and dispatcher result types

## Question

Two items from the app detail page:

1. `StatGrid` auto-fill can give a 3+1 row between about 560 and 736 px viewport (unmeasured). Does it?
2. Type the admin-application dispatcher's results against `AdminApplicationResult`: `success` widens to `boolean`.

## Look at

- `app/components/AppOverview/StatGrid.tsx` (`minColumnWidth="10rem"`).
- `app/lib/mutations/admin-application.server.ts`: `AdminApplicationResult` and `handleAdminApplicationMutation`.
- `app/routes/admin.applications.$id.tsx`: `ActionReply` and `CheckedReply`.

## Answer looks like

A measurement of the card rows at widths in that range with a fix when 3+1 shows, and a dispatcher typed so `success` is the literal `true`.

## Done when

The measured widths are recorded, and typecheck passes with the dispatcher's return typed as `AdminApplicationResult`.

Filed 2026-12-23 from the inbox line of 2026-12-07 (session e09346a6).
