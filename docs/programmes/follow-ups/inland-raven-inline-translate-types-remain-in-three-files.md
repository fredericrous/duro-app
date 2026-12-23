+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Inline translate types remain in three files

## Question

`GitKeysSection`, `admin.grants` and `admin.invitations` still declare the translate type inline. Use `TranslateFn` once those warnings are cleared.

## Look at

- `app/components/GitKeysSection/GitKeysSection.tsx`, `app/routes/admin.grants.tsx`, `app/routes/admin.invitations.tsx`.
- `app/lib/translate.ts`.
- The `feat/one-invitation` branch also edits `admin.invitations.tsx`.

## Answer looks like

The three files import `TranslateFn`, with their lint warnings cleared.

## Done when

No inline translate function type remains in the three files and lint passes on them.

Filed 2026-12-23 from the inbox line of 2026-12-07 (session 4de5a7ed). t34 skipped these files for their old lint warnings.
