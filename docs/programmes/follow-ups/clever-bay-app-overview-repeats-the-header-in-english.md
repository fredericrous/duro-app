+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# App Overview repeats the header, in English

## Question

On `/admin/applications/:id`:

- the Overview heading repeats the page header's name and badges;
- the Overview shows English on the French page: Application details, Grant access, request, Enabled, Owner, Description, Provisioning, Sync now;
- the page header runs the Disabled/Enabled badge into the description with no break.

## Look at

- `app/components/AppOverview/AppOverview.tsx`.
- `app/routes/admin.applications.$id.tsx`: the header block above the tabs.
- The `feat/one-invitation` branch also edits both files; check what landed first.

## Answer looks like

The Overview drops the repeated name and badges or says why they stay, every string comes from the catalog, and the header has a break before the description.

## Done when

The French page shows no English in the Overview, and a browser check shows the badge and description apart.

Filed 2026-12-23 from the inbox line of 2026-12-07 (session e09346a6). It also carries the line of 2026-12-07 from session f42819c4 (seen in the t42 browser check), the same defect.
