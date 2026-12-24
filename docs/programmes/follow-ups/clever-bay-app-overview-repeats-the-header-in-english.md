+++
type = "task"
mode = "afk"
status = "closed"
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

## Resolution

gist: the application page states the name, access mode and enabled state once, in the header, and the Overview reads every string from the catalog

decided-by: agent (ADR-0080): the readiness badge stays in the Overview, labelled,
because the header does not show it; reopen: set status = "open" in
docs/programmes/follow-ups/clever-bay-app-overview-repeats-the-header-in-english.md.

The header in `app/routes/admin.applications.$id.tsx` is three rows: the name, the
slug with its two badges, and the description as a paragraph. `AppOverview.tsx` takes
its strings from `admin.applications.overview` and existing keys, and "Last sync" is
greenrack's `relative` measured from the loader's `now`. The dialog that "Grant access"
opens has its own English literals and is not covered.
`feat/one-invitation` had not landed; it rebases over this change.
Plan: `docs/plans/2026-12-24-app-overview-says-it-once.md`.
