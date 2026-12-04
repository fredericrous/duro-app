---
status: active
branch: prog/follow-ups/t22-presented-cert-defect-log-and-small-button
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t22-presented-cert-defect-log-and-small-button
plan-id: p-01M91C0DGHG288NB3H2HPFAFHE
---

# Presented-cert defects at error; a full-size resume button

## Review panel

👉 **Decide:** none — approve if a defect deserves Error and the QR resume button belongs at default size.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript, react, ui-design (sonnet), codex.
**Changed by review:** log capture named (level and payload); message covers the CA check; before/after height check on the QR path.
**Verdicts:** round 2: 3 approve, backend approve-with-changes (low); codex approve-with-changes; 4 carried; words 437 → 521 (×1.19); remove 0, merge 0.
📄 Full reviews: [2026-12-04-presented-cert-defect-log-button.reviews.md](2026-12-04-presented-cert-defect-log-button.reviews.md)

## Picture

```
 today                               after this plan
 -----                               ---------------
 lookup --fails--> logWarning        lookup --fails--> logWarning
 lookup --dies---> logWarning        lookup --dies---> logError
        (a bug reads as an outage)          (a bug reads as a bug)
```

A lookup that dies used to log at Warning like a database outage; after this
plan it logs at Error, and both still answer `Unavailable`.

## Goal

The presented-cert check logs a defect (a die in the certificate lookup or
the CA check) at `logError`, so an operator tells a bug from a database
that was briefly down; a typed failure stays at `logWarning`. The
pending-claim "Show the link again" button on the devices page is at
default size, over the 24 px target of WCAG 2.5.8.

## Non-goals

- The check's outcome does not change: a defect still answers
  `Unavailable`, never a 500.
- The timeout log lines stay at `logWarning`.
- No other `size="small"` button on the devices page changes (the cert
  row actions, the dialog's retry): they are outside the ticket.

## Code review

- duro-app: backend, lang:typescript, react (ui-design left out: one prop removed, the size is the greenrack Button default and no new design value is introduced (ui.measures))

## Behaviour

- `presentedCertStatus`: when the lookup's cause holds a defect
  (`Cause.isDie`), it logs `presented-cert: check died (a defect); its status is unknown` at Error (the cause covers the lookup and the CA check) with the pretty cause; any
  other cause (a typed failure, or an interrupt alone) logs the existing warning. Both return `Unavailable`.
- `DevicesSection`: the pending-claim Alert's button renders at the
  Button's default size on both paths, QR ("Show the link again") and
  email ("Email me the link"), so the `size` prop is gone. Only the QR
  path changes: the email path already used the default size.

## Preview

evidence: the only visible change is the pending-claim button growing from `small` to the default size, which this plan decides; a screenshot at 390 px of the devices page with a pending claim and no presented revoked certificate (the QR path), before and after, shows nothing else.

## Phases

- [ ] Phase 1 — log defects at Error, test it, and default-size the resume button: `app/lib/workflows/presented-cert.server.ts`, `app/lib/workflows/presented-cert.server.test.ts`, `app/components/DevicesSection/DevicesSection.tsx`, `docs/programmes/follow-ups/t22-presented-cert-defect-log-and-small-button.md`

## Decision log

- 2026-12-04 — `Cause.isDie` picks the level, because a cause that mixes a
  failure and a defect still carries a bug, and the defect is the part an
  operator must see.

## Verification

- `pnpm vitest run app/lib/workflows/presented-cert.server.test.ts`: with a capturing `Logger.replace(Logger.defaultLogger, Logger.make(...))` recording `logLevel._tag`: a repo that dies → exactly one Error line, status `Unavailable`; a repo that fails → exactly one Warning line, no Error; a mixed fail+die cause → Error; a `ClientCaTrust` that dies → one Error line. The die test must fail on the unpatched code → <result>
- verify-duro-app at 390 px, `/settings/devices` with a pending claim: the
  "Show the link again" button's bounding box height, measured before the change (small) and after (default): after is at least 24 px and larger than before →
  <result>
- `pnpm typecheck`, `pnpm lint`, `pnpm test` → <result>

<!-- panel: repos=duro-app reviewers=backend,lang:typescript,react,ui-design,codex body-sha=f0aa170c1a4d -->
