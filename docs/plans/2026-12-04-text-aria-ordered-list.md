---
canonical: greenharness/greenrack docs/plans/2026-12-04-text-aria-ordered-list.md
canonical-plan-id: p-01M8ZN7032P9E5F5DPJ630S6NJ
phases: [3]
status: active
branch: feat/greenrack-ordered-list
---

# Text forwards aria props; a new OrderedList; duro-app adopts both (pointer)

Part of [the greenrack plan](https://github.com/greenharness/greenrack/blob/main/docs/plans/2026-12-04-text-aria-ordered-list.md).
This repository carries Phase 3: duro-app adopts `<Text aria-hidden>` and
`OrderedList` from `@greenharness/greenrack-ui` 7.15.0.

## Code review

- duro-app: backend, lang:typescript, react, ui-design (architect left out: a dependency bump and two call sites swapped, no new module or contract)
