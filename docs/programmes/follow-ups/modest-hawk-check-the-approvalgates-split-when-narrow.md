+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Check the ApprovalGates split when narrow

## Question

`ApprovalGates` uses `Grid layout="split"`, which collapses below 640 px of its own container. Does it render as intended where its container is narrow?

## Look at

- `app/components/ApprovalGates/ApprovalGates.tsx` (the `Grid layout="split"`).
- `app/routes/admin.applications.$id.tsx`, which renders `ApprovalGates`.

## Answer looks like

A browser check of the approvals tab at narrow container widths, with a fix or a note that the collapse is intended.

## Done when

The observed layout is recorded and any defect is fixed.

Filed 2026-12-23 from the inbox line of 2026-12-16 (session 4e2a0800). Found while fixing the invitation picker.
