+++
type = "task"
mode = "afk"
status = "closed"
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

## Resolution

gist: greenbelay's span matcher refuses any backticked path containing `$`; name such a file by its directory until greenbelay accepts it.

Yes, the matcher fails on `$`. `path_in_span` in
`crates/greenbelay-process/src/file_types.rs` (line 67 on greenbelay
origin/main, 2026-12-15) returns `None` for a span containing any of
`= < > ( ) { } * $ | '`, to reject shell fragments such as `$HOME/x` or
`$(cmd)`. A route file like `app/routes/cert.$revealToken.test.tsx` is
dropped by that guard before the extension check runs, so the plan names no
TypeScript path. Nothing in the shell or regex layers is involved; the test
`a_span_is_a_path_only_when_it_looks_like_one` has no `$` case either way.

Way to name such a file today: name its directory (`app/routes/`, which the
matcher accepts as a directory path) and declare the area by hand, as t46 did.

Not fixed here: the defect is in greenbelay, outside this ticket's repo
(`repos = ["duro-app"]`). The fix is to refuse `$` only when it starts a span
or follows `/`-less shell syntax (`$(`, `${`, a leading `$`, `$[A-Za-z_]+`
at a path start) and accept it inside a file name, with a test that
`app/routes/cert.$revealToken.test.tsx` yields that path. Filed as a
follow-up for the driver to route to greenbelay.
