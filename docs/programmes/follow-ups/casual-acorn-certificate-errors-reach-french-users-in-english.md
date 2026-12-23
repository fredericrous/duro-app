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

## Handoff

2026-12-23, stopped mid-phase: the person asked every session to stop before a
Mac restart.

- Done: the plan (`docs/plans/2026-12-23-certificate-errors-in-the-readers-language.md`)
  is reviewed and committed. Phase 1 is written in full, 9 files, as the relais
  candidate `run-6634b4fc2a25c-304`/1: commit `fd4826e9`, ref
  `refs/relais/candidates/run-6634b4fc2a25c-304/1`, local to this Mac.
- That run ended `cancelled`: its worker hit the wall time in a loaded queue.
  Its successor `run-6634c799149fc-e48a` was verifying the candidate when it was
  cancelled for the restart. No check has a verdict on the candidate yet. The
  session read its diff except the last edit to `settings.test.ts`, and found
  nothing to change against the plan.
- Next: a relais `verify` run with `candidate: {run: "run-6634b4fc2a25c-304"}`
  from this worktree. Then the plan's two typecheck probes, the browser check of
  `/devices` in French, the Resolution, the implementation review with the
  declared profiles (backend, lang:typescript, react, ui-design), the land and
  the merge. The pull request body needs a `Mockup: none` line.
