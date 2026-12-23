# Full reviews: certificate errors in the reader's language

Round 1 (sonnet): four `approve-with-changes`, all findings accepted.

- backend (57k, 88 s): revoke's not-found refusals return `notFound`; the logged
  cause is asserted; the browser check names its trigger.
- lang:typescript (51k, 89 s): same first and third; `satisfies` on the
  dispatcher's cert cases.
- react (61k, 78 s): same first; texts name the next step; one `certErrorKey`.
- ui-design (53k, 66 s): same first; en/fr copy; `unknown` in the catalog test.

Round 2 (sonnet): ui-design `approve` (26k, 18 s). backend (40k, 59 s),
lang:typescript (29k, 164 s) and react (41k, 31 s) `approve-with-changes` on one
shared finding, accepted: `as SettingsResult` casts hide a raw string, so refusals
go through `certFailure`. backend on the final body: `approve` (20k, 12 s).

Codex: `approve-with-changes`. The cast finding, accepted; "`prog/` branch prefix
is forbidden", rejected: it is the drive's own prefix, used by earlier merges.
