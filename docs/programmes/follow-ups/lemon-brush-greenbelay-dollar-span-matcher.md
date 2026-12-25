+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["greenbelay"]
+++

# The plan review's span matcher refuses any `$` in a file name

## Question

t49 (PR #263) found that greenbelay's span matcher drops a backticked path
containing `$`, so the plan review does not recognise
`app/routes/cert.$revealToken.test.tsx`. `path_in_span` in
`crates/greenbelay-process/src/file_types.rs` (line 67 on greenbelay
origin/main, 2026-12-15) returns `None` for any span containing one of
`= < > ( ) { } * $ | '`; the guard exists to drop shell fragments such as
`$HOME/x` or `$(cmd)`. Should the guard refuse `$` only where it starts
shell syntax, and accept it inside a file name?

## Look at

- `path_in_span` and its guard in `crates/greenbelay-process/src/file_types.rs`,
  in the greenbelay repository.
- The test `a_span_is_a_path_only_when_it_looks_like_one`, which has no `$`
  case either way.

## Answer looks like

The guard refuses `$` only at the start of a span or in shell syntax
(`$(`, `${`, a leading `$VAR`), and accepts it inside a file name; the test
gains a case that `app/routes/cert.$revealToken.test.tsx` yields that path,
and cases that `$HOME/x.rs` and `$HOME/x/` are still refused. Those two are
refused by the `$` guard alone; `$HOME/x` and `$(cmd)` are refused without it,
so they would not test it.

## Done when

A plan that names `app/routes/cert.$revealToken.test.tsx` is recognised by
the plan review, shown by a test in greenbelay or a reproduction. Until
then a plan names `app/routes/` and declares the TypeScript area by hand,
as t46 did.

Filed 2026-12-15 from t49's Resolution (PR #263). The defect is in the review
tooling (greenbelay), outside this repository; filed here as t25 and t47
were, because the file names are this repository's. The driver routes it to
greenbelay.
