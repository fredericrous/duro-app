# Full reviews: Revoked notice says what happened

Every reviewer ran on sonnet unless named otherwise.

## Round 1 (body 069d2de0a2aa)

- **backend** (71k, 101 s): approve-with-changes. #1 blocking, the test-step sentence sent people back to a claim link that has no test step after a quit: accepted, now names the app. #2 high, "couldn't be checked" can be false: accepted, neutral wording. #3 medium, dialog delivery read live: accepted, frozen in `session`. #4 low, name `isRevocationInFlight`: accepted.
- **lang:typescript** (54k, 52 s): approve-with-changes. #1 high, no time limit on the lookup: accepted. #2 medium, no locale parity test exists: accepted, a `jq` key diff. #3 low, "one log line" wrong: accepted. #4 low, test the failed revocation state: accepted.
- **react** (56k, 74 s): approve-with-changes. #1 medium, freeze the asked delivery: accepted. #2 low, put the reason inside the status region: accepted.
- **ui-design** (56k, 66 s): approve-with-changes. #1 high, test-step copy strands someone after a quit: accepted. #2 medium, exclude the unopened claim: accepted. #3 medium, "Otherwise" with a setup waiting: accepted. #4 medium, `Mockup: none`: accepted. #5 low, reason outside the status region: rejected for react#2.

## Round 2 (body 560ccec01544)

- **backend** (52k, 68 s): approve-with-changes. All four resolved. New #1 medium, `findLatestLive` misses expired or reissued claims: carried into implementation as one repository read over every reveal row (`listUnopenedSerials`).
- **lang:typescript** (44k, 55 s): approve-with-changes. All four resolved. #1 medium, the same gap: carried. #2 low, test a failing reveal lookup: carried.
- **react** (30k, 22 s): approve. Both resolved.
- **ui-design** (20k, 9 s): approve. All resolved.

## Codex (high)

- approve-with-changes. #1 medium, a status region that mounts already filled may not be announced: carried into implementation, the dialog keeps one region mounted across its states.
