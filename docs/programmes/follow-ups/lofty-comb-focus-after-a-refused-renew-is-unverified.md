+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Focus after a refused renew is unverified

## Question

Focus after a refused renew on `/devices` is unverified: revalidation removes the Renew trigger, so closing the claim dialog may drop focus to `body`. Does it?

## Look at

- `app/components/DevicesSection/DevicesSection.tsx`: the Renew button, the claim dialog, and the focus restore that the revoke cell already has.

## Answer looks like

A browser check of a refused renew showing where focus lands, and a fix with a test when it lands on `body`.

## Done when

After closing the dialog on a refused renew, focus is on a control or a named target.

Filed 2026-12-23 from the inbox line of 2026-12-05 (session 5b16f7d3). From t26's interface review.
