---
canonical: greenharness/greenrack docs/plans/2026-12-04-text-aria-ordered-list.md
canonical-plan-id: p-01M8ZN7032P9E5F5DPJ630S6NJ
phases: [3]
status: done
branch: feat/greenrack-ordered-list
---

# Text forwards aria props; a new OrderedList; duro-app adopts both (pointer)

Part of [the greenrack plan](https://github.com/greenharness/greenrack/blob/main/docs/plans/2026-12-04-text-aria-ordered-list.md).
This repository carries Phase 3: duro-app adopts `<Text aria-hidden>` and
`OrderedList` from `@greenharness/greenrack-ui` 7.15.0.

## Code review

- duro-app: backend, lang:typescript, react, ui-design (architect left out: a dependency bump and two call sites swapped, no new module or contract)

## Phase 3

- [x] greenrack-ui, greenrack-tokens and greenrack-ui-email to `^7.15.0` (ui 7.15.0 depends on tokens `^7.15.0`, so all three move to keep one tokens copy); `NumberedSteps` wraps `OrderedList`; `WizardHeader` uses `<Text aria-hidden>` and an `OrderedList` for its hidden step list.

## Verification results

Input → expected → actual (final tree b9e7394cfe45 unless named):

- `npm view @greenharness/greenrack-ui version` → 7.15.0 → 7.15.0; the lockfile resolves tokens, ui and ui-email to 7.15.0, no 7.11 entry left.
- `pnpm typecheck`, eslint on the changed files → rc 0 → rc 0 each; the pre-commit gate (typecheck, greenrack doctor) passed on both code commits.
- `CertInstallSteps.test.tsx` and `cert.$revealToken.test.tsx` → pass → 53 of 53: role=list kept, the "1." marker `aria-hidden`, an item read aloud without its number, the current wizard step `aria-current="step"` in a role=list `ol`, "Step 3 of 4" `aria-hidden`.
- `browser-check`, 390 px, iPhone Chrome guard, iPhone Safari steps 1–3, Android Chrome step 3 (tree ae60a2b300ca, same component code) → numbers visible, aligned, wrapping under the text, list semantics, the hidden list marking the current step → marker right edges all x=91, content and every wrapped line at x=95, scrollWidth = clientWidth = 390; the verbose accessibility tree reads list → 5 (iOS) or 4 (Android) listitems named without numbers; the hidden list a role=list of 4 with `aria-current` on the current step; no console error.
- `browser-check` on this tree, iPhone Safari step 3 in light at 390 and 1280 px, the guard in dark at 390 → the same → edges equal (x=91 and x=459), text at 95 and 463, no overflow; marker rgb(26,26,26) on rgb(245,245,245) light, rgb(229,229,229) on rgb(26,26,26) dark; `aria-current` on "Install it"; render probes clean. Evidence: `attestations/b9e7394cfe45`.
- Not checked here: a real VoiceOver or TalkBack reading; the native marker (covered by greenrack's Phase 2 unit test, and duro-app ships no native build).

## Implementation review

- implementation-review (opus): round 1 approve-with-changes (86k, 51 s), Delta approve-with-changes, plan record only, made in this commit (22k, 29 s).
- code-review backend, lang:typescript, react (sonnet): round 1 approve-with-changes (79k/42k/38k); Delta approve (15k each). Fixed: a read-aloud assertion and the wizard-header assertions.
- interface-review as ui-design (opus): round 1 approve-with-changes, brief lacked the token rule's exemptions (60k, 86 s); Delta approve with them added (18k, 17 s).
- deliberate: the tests also pass on the base, since this swap keeps the behaviour; native drops `aria-current`, and duro-app is web only.
