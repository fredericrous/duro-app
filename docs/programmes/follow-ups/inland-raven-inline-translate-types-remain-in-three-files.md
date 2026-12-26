+++
type = "task"
mode = "afk"
status = "closed"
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

## Resolution

gist: `GitKeysSection`, `admin.grants` and `admin.invitations` import `TranslateFn`, and eslint reports nothing on them.

- The two complexity warnings are cleared by extraction, with no disable
  comment and no visible change. `GitKeysSection` hands its add form to
  `useAddKeyDraft` and `AddKeyForm`, its two other statuses to a panel each,
  and an error code's field to an exhaustive `Record`. The grants loader names
  a grant through `nameGrant` in `app/lib/governance/grant-naming.ts`.
- New tests pin the behaviour; the `GitKeysSection` ones pass on the old
  component too.
- `feat/one-invitation` meets this change in `admin.invitations.tsx` only at
  the `invitationToast` signature.
- Plan: `docs/plans/2026-12-26-inline-translate-types.md`.
- decided-by: agent (ADR-0080); reopen: set status = "open" in
  `docs/programmes/follow-ups/inland-raven-inline-translate-types-remain-in-three-files.md`.
