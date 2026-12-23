+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Nothing re-drives a grant with no provisioning job

## Question

A grant whose provisioning enqueue failed twice after an invitation accept (`failedGrantIds`) has no job row, so nothing re-drives it. Add a worker sweep that enqueues jobs for active grants with none, plus an admin "re-activate" action.

## Look at

- `app/lib/workflows/access-invitation.server.ts`: `failedGrantIds` and the `holds-until: 2027-03-31` comment.
- `app/lib/governance/membership-provisioning.server.ts`: its `holds-until: a reconcile job exists` comment.

## Answer looks like

A sweep in the worker and an admin action, both idempotent, with tests.

## Done when

An active grant with no provisioning job gets one from the sweep, and the `holds-until` comment is gone.

Filed 2026-12-23 from the inbox line of 2026-12-16 (session 4e2a0800). The code's `holds-until` is 2027-03-31.
