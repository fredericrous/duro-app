+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# The Renew button on /devices fails contrast

## Question

The "Renew" button text on a certificate row in `DevicesSection` measured 2.99:1 contrast at 12px (4.5:1 is needed), seen at 390 px on `/devices`. Does it still, and what fixes it?

## Look at

- `app/components/DevicesSection/DevicesSection.tsx`: the row's Renew `Button` (`size="small"`, `variant` `primary` when at risk, else `secondary`).
- The measurement was not repeated at filing; find which variant and theme it was.

## Answer looks like

The measured ratio on current `main`; a fix here, or a greenrack change when the variant's colours are the design system's.

## Done when

The button text measures at least 4.5:1 in both themes at 390 px.

Filed 2026-12-23 from the inbox line of 2026-12-04 (session bcc129bf). Seen during t22.
