+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# The plan review tool does not recognise a file name containing `$`

## Question

On 2026-12-14, during t46 (PR #258), the plan review tool did not recognise
`app/routes/cert.$revealToken.test.tsx` in a plan. The plan named
`app/routes/` instead and declared the TypeScript area by hand. Does the
review's file matching fail on `$`, the character React Router uses for
dynamic route segments, and should it accept such names?

## Look at

- The plan-review file matching (the plan-review panel hook in greenbelay),
  for how it reads file names from a plan.
- Any escaping of `$` in the matcher or in the shell or regex it passes
  through.
- Route file names with `$` in `app/routes/`, which this repository has many of.

## Answer looks like

The matcher recognises a route file whose name contains `$`, with a test on a
plan that names one; or the reason it refuses, with the way to name such a
file in a plan.

## Done when

A plan that names `app/routes/cert.$revealToken.test.tsx` is recognised by the
plan review, shown by a test or a reproduction.

Filed 2026-12-14 from t46's Resolution (PR #258). The defect is in the review
tooling (greenbelay); filed here as t25 was, because the file names are this
repository's.
