+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Revoke reason field has no visible label

## Question

The reason field in `RevokeUserDialog` has only a placeholder and no visible label (WCAG 3.3.2 Labels or Instructions).

## Look at

- `app/components/admin/RevokeDialogs.tsx`: `RevokeUserDialog`, the reason input.
- The greenrack form kit (`greenrack Field`, `greenrack Textarea`).

## Answer looks like

The reason input sits in a greenrack `Field` with a visible label (en and fr strings); the placeholder, if kept, is only a hint.

## Done when

A test finds the reason field by its label (`getByLabelText`) and the label is visible in the open dialog.

Filed 2026-12-26 by the fold of famed-oar (PR #298), from its leftovers.
