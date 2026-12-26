+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# On /settings/git the 'Still no git account' line after a recheck is not announced to screen readers

## Question

On `/settings/git`, the "Still no git account" line that appears after a
recheck is not announced to screen readers (`AccountMissingPanel` in
`app/components/GitKeysSection/GitKeysSection.tsx`). Make it a live region
so the result of the recheck is announced.

## Look at

- `AccountMissingPanel` in `GitKeysSection.tsx`; greenrack `LiveRegion`.

## Answer looks like

The line is announced when it appears, with a test that pins it.

## Done when

The line sits in a live region and a test selects it by its role.

Filed from the fold of inland-raven-inline-translate-types-remain-in-three-files (PR #299); the defect predates that change.
