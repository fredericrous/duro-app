+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Settings preference errors are untranslated English

## Question

The preference errors on `/settings` (`error` in `app/lib/mutations/settings.ts`, shown by `app/routes/settings._index.tsx`) are untranslated English literals shown to French users.

## Look at

- `app/lib/mutations/settings.ts`, `app/routes/settings._index.tsx`, `app/locales/{en,fr}/translation.json`.

## Done when

No preference error shown to the user is an untranslated literal, pinned by a test.

Filed 2026-12-23 from the leftovers of ticket casual-acorn-certificate-errors-reach-french-users-in-english.
