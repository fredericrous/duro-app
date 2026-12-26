+++
type = "task"
mode = "afk"
status = "closed"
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

## Resolution

gist: 2.99:1 was the disabled Renew button in the dark theme; every enabled Renew button passes at 7.16:1 or more, so nothing changes.

decided-by: agent (ADR-0080); reopen: set status = "open" in docs/programmes/follow-ups/indigo-bottle-the-renew-button-on-devices-fails-contrast.md.

Measured 2026-12-26 on `main` at 36822362 (greenrack-ui 7.15.0), in a real browser on `/devices` at 390 px, text 12px weight 500:

| Renew button                           | Dark    | Light   |
| -------------------------------------- | ------- | ------- |
| primary (expires in 3 days)            | 9.15:1  | 8.72:1  |
| primary, hovered                       | 11.65:1 | 10.24:1 |
| secondary (healthy)                    | 8.03:1  | 8.13:1  |
| secondary, hovered                     | 7.16:1  | 7.43:1  |
| secondary, disabled (24 h cooldown)    | 2.99:1  | 2.41:1  |
| "Renewable again <date>" note below it | 8.03:1  | 8.13:1  |

- **What was seen in t22.** The dev seed issues its certificate at boot, so that row is always inside the renewal cooldown and its button is always disabled. greenrack's `Button` draws a disabled button at `opacity: 0.5`, which turns `textMuted` on the dark card into exactly the 2.99:1 that was filed.
- **Why no fix.** WCAG 1.4.3 exempts the text of an inactive control, and greenrack's colour tokens state the same for disabled text. The 4.5:1 condition is met by every Renew button a person can press. The disabled one stays below it, on purpose. The reason it is disabled is the note under it, which passes.
- **How the enabled rows were reached.** Two extra certificates (issued 10 days ago, expiring in 80 and in 3 days) were added to the dev seed for the measurement only, and not committed.
