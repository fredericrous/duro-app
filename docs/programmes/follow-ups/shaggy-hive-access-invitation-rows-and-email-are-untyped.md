+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Access invitation rows and email are untyped

## Question

`AccessInvitationRepo`'s helpers (`toItemView`, `withItems`, `toEnriched`) read `any`-typed rows: decode them with a Schema or row interfaces. Also move the invitee email subject and body (`notifyInviteeOfInvitation`) to catalog keys.

## Look at

- `app/lib/governance/AccessInvitationRepo.server.ts`.
- `app/lib/workflows/access-invitation.server.ts`: `notifyInviteeOfInvitation`.
- The `feat/one-invitation` branch rewrites the email subject; check what landed first.

## Answer looks like

Typed or decoded rows, and the email text read from the catalog.

## Done when

No `any` remains in those helpers and the email has no English literal in the code.

Filed 2026-12-23 from the inbox line of 2026-12-16 (session 4e2a0800).
