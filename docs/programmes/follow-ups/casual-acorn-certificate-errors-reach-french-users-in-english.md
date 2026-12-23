+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Certificate errors reach French users in English

## Question

Every `certError` in the settings mutation is an English literal shown raw in the claim dialog and in toasts, so French users see English.

## Look at

- `app/lib/mutations/settings.ts`: the `certError` results, `RENEW_WHILE_REVOKING` and the `errorMessage` fallbacks.
- `app/components/DevicesSection/DevicesSection.tsx`: where `certError` is rendered.
- `app/locales/en/translation.json`, `app/locales/fr/translation.json`.

## Answer looks like

Codes (or catalog keys) returned by the mutation and translated in the component, with en and fr text.

## Done when

No `certError` shown to the user is an untranslated literal, pinned by a test.

Filed 2026-12-23 from the inbox line of 2026-12-05 (session 5b16f7d3). From t26's interface review.
