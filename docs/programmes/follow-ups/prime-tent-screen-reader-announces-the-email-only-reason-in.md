+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Screen reader announces the email-only reason in add-device

## Question

The add-device dialog's email-only state (`delivery === "email"` in
`app/components/DevicesSection/DevicesSection.tsx`) now states why the link is
only emailed: a lost device cannot get a new certificate from its screen
(PR #306). Check that a screen reader announces that reason, both while the
email is being sent and once it is sent, and that the reason is reachable by
keyboard focus in the dialog.

## Look at

- `app/components/DevicesSection/DevicesSection.tsx` (the `delivery === "email"` state) and the `devices.qr` email-only strings in `app/locales/{en,fr}/*.json`.
- The live region the dialog uses for its sent state, and how greenrack's `LiveRegion` is mounted.
- `docs/programmes/follow-ups/steep-bud-revoked-cert-notice-reads-as-a-renewal.md` (Resolution): the wording and when it shows.

## Answer looks like

The accessibility-tree name and text the dialog exposes in the email-only
state, while sending and once sent, with a verdict on whether the reason is
announced. Any gap is a finding, with the element and its fix named.

## Done when

The email-only reason is confirmed in the accessibility tree, in both states,
at a desktop width, and any finding is recorded with its fix.
