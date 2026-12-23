+++
type = "task"
mode = "afk"
status = "closed"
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

## Resolution

gist: certError is now a code from a closed union, worded on the page in English and French; raw causes go to the server log only.

The settings mutation answers one of 14 codes (`app/lib/cert-errors.ts`), and
the toast and the claim dialog on `/devices` both word it through
`certErrorKey`. A value that is not a code gets a generic text and is never
shown as is. `cert-errors.test.ts` pins an English and a different French text
for every code, and a raw string put in `certError` fails `typecheck`.

The plan is
[Certificate errors in the reader's language](../../plans/2026-12-23-certificate-errors-in-the-readers-language.md).
