+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# The Create Grant button on /admin/grants fails contrast in the dark theme

## Question

The "Create Grant" button on `/admin/grants` measures 1.82:1 contrast in the
dark theme, where 4.5:1 is needed. Find why and fix it, in the app or
upstream in greenrack.

## Look at

- `app/routes/admin.grants.tsx`; the Button variant it uses and its dark tokens.

## Answer looks like

The button reaches 4.5:1 in both themes, measured in a browser.

## Done when

A measured contrast of at least 4.5:1 in the dark theme.

Filed from the fold of inland-raven-inline-translate-types-remain-in-three-files (PR #299); the defect predates that change.
