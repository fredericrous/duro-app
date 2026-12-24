+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# cert approve page restores aria-disabled

## Question

The approval page's Approve and Deny buttons should announce
`aria-disabled` while a decision is being sent. greenrack-ui 7.15.0's
`Button` drops the prop, so the page guards with `onSubmit` inside an
`aria-busy` region instead.

## Look at

- `app/routes/cert.approve.$id.tsx` (`DecisionForm`)
- `package.json` (`@greenharness/greenrack-ui` version)

## Answer looks like

Once greenrack-ui is bumped past 7.15.0 to a `Button` that forwards
`aria-disabled`, pass `aria-disabled={submitting}` on both buttons, keep the
`onSubmit` guard, and add a test asserting the attribute while submitting.
