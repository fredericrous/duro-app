---
status: done
branch: prog/follow-ups/inland-raven-inline-translate-types-remain-in-three-files
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/inland-raven-inline-translate-types-remain-in-three-files
plan-id: p-01MASCER13YBNXW0NFCCWV42QZ
---

# One translate type, two simpler functions

## Review panel

👉 **Decide:** none — approve if clearing the two lint warnings by extraction is right.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript, react, ui-design (sonnet), codex.
**Changed by review:** a form hook and form component added; reset sets state only; error codes become an exhaustive `Record`.
**Verdicts:** round 2: 1 approve, 3 approve-with-changes; codex approve-with-changes; 4 carried; words 595 → 759 (×1.28); remove 0, merge 0.
📄 Full reviews: [reviews](2026-12-26-inline-translate-types.reviews.md)

## Picture

none: a type import and a few extractions change no mechanism

## Goal

The last three files that spell out i18next's `t` type import `TranslateFn`
instead, and `eslint` reports nothing on them. Today it warns twice about
`sonarjs/cognitive-complexity` (limit 15): the `GitKeysSection` component is at
25 and the `loader` of `admin.grants.tsx` at 18.

## Non-goals

- No change a person can see: same text, layout, focus and requests.
- The lint warnings of other files.
- No lint waiver: neither warning is silenced with a disable comment.
- No clean-up of `admin.invitations.tsx` beyond its one signature:
  `feat/one-invitation` also edits that file.

## Code review

- duro-app: react, lang:typescript (backend and ui-design left out: the loader's extraction is a pure mapping and nothing visible changes)

## Behaviour

- `GitKeysSection.tsx`, `admin.grants.tsx` and `admin.invitations.tsx` hold no
  inline `(key: string…) => string`; each imports `TranslateFn` from
  `~/lib/translate`.
- `GitKeysSection` keeps the "ready" state. Five pieces move out of it, in the
  same file and unexported:
  - a `useAddKeyDraft` hook, called by `GitKeysSection` so a typed draft survives
    a status change: the add form's fields, errors, refs and handlers, its reset,
    and the reaction to each action result;
  - an `AddKeyForm` component, which renders the form from that hook's result;
  - the "account missing" panel, which owns the recheck button;
  - the "unavailable" panel, which owns the retry button;
  - the mapping from a `GitKeysErrorCode` to its form field, a
    `Record<GitKeysErrorCode, "title" | "key" | null>` (`null`: only the toast
    speaks), so `tsc` rejects a new, unmapped code.
- "I checked once already" stays state of `GitKeysSection`, passed to the first
  panel: a status that goes account missing, unavailable, account missing still
  shows "still missing", as today.
- The two copies of the add-form reset become one function that only sets state.
  Cancel still focuses the "Add" wrapper; a successful add still focuses the new row.
- The grants `loader` hands each grant to a pure function,
  `nameGrant(grant, maps)`, in `app/lib/governance/grant-naming.ts` beside
  `audit-naming.ts`. It holds the fallbacks: the raw id when a name is unknown,
  "—" for no role or no application, `null` for no entitlement. The
  `GrantWithNames` type moves with it.

## Stock option

none, because the new file only receives lines the loader already holds: a pure
mapping over this app's own grant and role types. `audit-naming.ts` names audit
targets, not grants, and returns `null` where a grant shows its raw id.

## Preview

evidence: nothing visible changes; the screenshots compare equal.

The PR body carries `Mockup: none`.

## Phases

- [x] Phase 1 — tests that pin today's behaviour, then the change:
      `app/components/GitKeysSection/GitKeysSection.test.tsx`,
      `app/components/GitKeysSection/GitKeysSection.tsx`,
      `app/lib/governance/grant-naming.ts`, `app/lib/governance/grant-naming.test.ts`,
      `app/routes/admin.grants.tsx`, `app/routes/admin.invitations.tsx`; the ticket's Resolution in
      `docs/programmes/follow-ups/inland-raven-inline-translate-types-remain-in-three-files.md`.

## Decision log

- 2026-12-26: clear the warnings by extraction, not by a disable comment: each
  extracted piece hides something its caller no longer needs (the
  revalidation of the two panels, the add-form draft, the code's field, the name
  fallbacks).
  decided-by: agent (ADR-0080).
- 2026-12-26: the private-key fixture of `GitKeysSection.test.tsx` carries
  `greengate:allow-secret`. It predates the plan, its body is the word "openssh", and the
  secrets gate refuses any commit of that file without it. decided-by: agent (ADR-0080).

## Verification

- `npx eslint` on the three files and the two new ones → no warning, no error → observed 2026-12-26: none
- a search of the three files for an inline `(key: string` type → no match → observed: no match
- `GitKeysSection.test.tsx`, new cases, run on the base component first, then on the
  changed one. The test's action result and the status its loader returns are
  configurable; field errors are asserted on the textbox (invalid state and
  description), since the toast repeats the text →
  - a table of failed adds: `title_taken`, `title_required`, `title_too_long` mark the title
    field only; `key_in_use`, `unknown` the key field only; `unavailable`, `unauthorized`,
    `unconfigured`, `account_missing` neither;
  - a successful add closes the form and focuses the new row; Cancel focuses the "Add"
    wrapper; after either, the reopened form is empty, without error, and a pasted key
    prefills the title again;
  - while a recheck or a retry is pending its button is disabled with its pending label;
    after a recheck "still missing" shows, and again after the status passes through
    "unavailable" → observed: 34 of 34 pass on the base component and on the changed one
- `grant-naming.test.ts`, a table → role grant, entitlement grant, unknown role, unknown
  entitlement, unknown application, unknown principal and granter each give the names listed in Behaviour → observed: 7 of 7 pass
- browser on the dev server, `/admin/grants` (the seed's 8 role grants, through the
  real loader; it seeds no entitlement grant, which the table above covers) and the Git access
  settings page in its three statuses (a loopback stand-in for Forgejo), at 1280 and
  390 px, on the base and on this branch → same text, no console error, no hydration warning → observed (tree
  ee2d8ab1010a): text identical in all 10 states; 9 of 10 screenshot pairs byte-identical, the tenth
  differs by the 1 × 17 px text caret; add, refused title, Cancel and delete put focus and errors
  where the plan says; no console error, no hydration warning

## Implementation review

- implementation-review: approve-with-changes, both fixed (marker's cause, banner); delta approve-with-changes, its Decision log line added.
- react: approve-with-changes, fixed (racing focus test, doc comment); delta approve.
- lang:typescript: approve-with-changes, fixed (three test types); delta approve.

## Outcome

The three files import `TranslateFn` and lint clean. relais run
`run-6638a6e2241f9-95f2` was accepted. The function-size check (100 lines, a
warning) names `useAddKeyDraft` (147), `AddKeyForm` (107) and `GitKeysSection`
(132): no further split, since what is left is one form's state, one
form's markup and one list. Left for follow-ups: the recheck result is not
announced to screen readers, and "Create Grant" measures 1.82:1 in contrast.

<!-- panel: repos=duro-app reviewers=backend,lang:typescript,react,ui-design body-sha=d59a0afe2d13 -->
