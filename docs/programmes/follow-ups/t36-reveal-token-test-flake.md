+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
repos = ["duro-app"]
+++

# cert.$revealToken test flakes under load

## Question

`app/routes/cert.$revealToken.test.tsx` "forgets the kept password once the
link is consumed" failed once in a full run at a load average near 50 and
passed 48 of 48 alone. Is it a timing assumption in the test?

## Look at

- `app/routes/cert.$revealToken.test.tsx` and the route it drives.
- The t24 plan's Verification, the rebased tree 02eee5415f45 entry.

## Answer looks like

The cause named and the test made deterministic, with a stress loop that
passed. Or the reason it cannot be reproduced.

Filed 2026-12-06 from the t24 verification.

## Resolution

gist: two tests asserted at once what a mount effect settles later; both now wait, 6 runs alone and 3 runs at load 38 pass 48 of 48.

Cause: a timing assumption in the test, not the route. "forgets the kept
password" read `sessionStorage` right after `findByText` found the error card,
but `clearRevealSession` runs in a mount `useEffect`. "offers the same advance
as I'm back" (the flake the inbox saw) fired its hidden/visible
`visibilitychange` pair once, right after the button was found; the
`useReturnedToTab` listener attaches in a mount effect, so under load the pair
could land before it and be lost. Both assertions are now inside `waitFor`
(the second repeats the pair until the label flips). The route is unchanged.
