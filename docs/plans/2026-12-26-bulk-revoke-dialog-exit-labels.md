---
status: done
branch: prog/follow-ups/famed-oar-bulkrevokedialog-relabels-while-closing
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/famed-oar-bulkrevokedialog-relabels-while-closing
plan-id: p-01MASCBXWJ8QMJHEQSJEEYSJ4N
---

# Bulk revoke dialog exit labels

## Review panel

👉 **Decide:** none — a ticket agent's plan, covered by the programme's approval.
📍 duro-app · 2 phases · both phases done. Panel: backend, typescript, react, ui-design (sonnet), codex.
**Changed by review:** guarded state update; focus test while open; browser check on fixtures, whole text, control run.
**Verdicts:** round 2: 4 approve; codex approve-with-changes; 1 carried; words 535 → 654 (×1.22); remove 0, merge 0.
📄 Full reviews: [reviews](2026-12-26-bulk-revoke-dialog-exit-labels.reviews.md)

## Picture

```
              open              exit animation         gone
kind          "users", 3        null, 0                null, 0
today shows   Revoke 3 users    Revoke certs, 0 left   -
after shows   Revoke 3 users    Revoke 3 users         -
```

While the dialog closes, it keeps showing what it showed when it was last open.

## Goal

An admin who closes a bulk revoke dialog sees the same title, sentence and buttons until it is gone. Today they change during the exit animation: "Done" becomes "Cancel", "Confirm revoke" comes back, and the users dialog shows the certs title.

## Non-goals

- `RevokeUserDialog` and greenrack's `Dialog` are unchanged.
- No copy, style or timing change.
- Where focus goes after closing (t43) stays as it is.

## Code review

- duro-app: react (backend left out: client component only; lang:typescript left out: no new type; ui-design left out: no style, copy or layout change)

## Behaviour

- `BulkRevokeDialog` keeps the last open view in state: `kind`, `userCount` and `certCount`, updated during render while `kind` is not null, and only when one of the three differs (an unconditional set would loop). Title, body, warning and buttons render from that view, so it stops changing once `kind` is null.
- The counts are kept too: confirming clears the selection in the same update, so live counts would show 0 during the exit.
- The view's kind replaces `lastKindRef` in the focus check after the exit.
- While the dialog is open, a cert that leaves the active set still changes it to "nothing left", is still announced, and still moves focus to Done. Focus moves only while open, as today: the focus effect stays keyed on the live `kind` and `certCount`, not on the kept view.
- Confirm keeps passing the live `kind`. After Done, Cancel or Confirm it is null during the exit, so a second click while the button fades out revokes nothing, as today. X, Escape and backdrop call `onClose` only after the exit, so `kind` stays live during their fade; that is unchanged.

## Preview

evidence: the only visible change is that the closing dialog stops relabelling, which this plan decides; the open dialog is the same. The PR body carries `Mockup: none`.

## Phases

- [x] Phase 1: keep the open view through the exit, with tests: `app/components/admin/RevokeDialogs.tsx`, `app/components/admin/RevokeDialogs.test.tsx`
- [x] Phase 2: close the ticket: `docs/programmes/follow-ups/famed-oar-bulkrevokedialog-relabels-while-closing.md`

## Decision log

- 2026-12-26: state set during render, not a ref written in an effect, because the view is read during render.
- 2026-12-26: the vendored decisions pack was behind its source, so this branch refreshed it; PR #297 landed the same refresh first, and the rebase dropped the commit.
- 2026-12-26: Codex's carried finding applied in the browser check: the recorder was seeded before the click and removal recorded apart.

## Verification

- Dialog tests with a stateful page whose `onConfirm` sets the counts to 0 and whose `onClose` sets `kind` to null. Each closes the dialog and, before the exit timer ends, compares title, sentence, footer button names and the dialog's whole `textContent` (which covers the warning) with those read while open: certs with none left by Done; certs by Cancel; certs by Confirm; users by Cancel; users by Confirm. All five fail on the current code except certs by Cancel, which guards against a regression.
- A second click on Confirm during the exit calls `onConfirm` with null, never with the kept kind.
- A dialog reopened as the other kind shows that kind's title and count.
- A new test focuses Confirm, rerenders the open certs dialog from 2 certs to 0, and expects focus on Done. It fails if the focus effect is dropped.
- The existing announcement and focus tests pass unchanged.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`.
- Real browser against the local dev server with dev fixtures, never production (Confirm revokes), `/admin/identities`, 1280x800: record the dialog's whole text (title, sentence, warning) and button names on every DOM mutation from the click to its removal, for users by Cancel, users by Confirm and certs by Confirm. Expected: one distinct set per run, no console error. Control: the same recorder on `main`, users by Cancel, records two sets.

### Observed

- Exit tests on the old component: 4 of 5 fail, certs by Cancel passes. With the change: 32 of 32 pass in the dialog and route test files. The second-click and reopen tests pass.
- Without the focus effect, only the new focus test fails.
- Typecheck, lint and tests passed in the relais run (run-6638a63d4aa63-3a1f, accepted) and the commit gate.
- Browser, 1280x800, dev fixtures: users by Cancel, users by Confirm, certs by Cancel and certs by Confirm each recorded 1 content set, and removal was seen. Control on `main`: users by Cancel and certs by Confirm recorded 2 sets, the second "Revoke selected certificates?" with "No active certificate is left to revoke."
- After the rebase, users by Cancel, certs by Confirm and users by Confirm recorded 1 set each again (`attestations/88f2407cfd65`).
- Same exit time (213 ms, 212 ms on `main`), same open dialog size and text. No console error on either server. Pictures: `attestations/cb6422b78397`.
- Not run: closing by X, Escape or backdrop, where `kind` stays set until the exit ends; a screen reader.

## Implementation review

- implementation-review (opus): approve-with-changes; both findings were this plan's record, fixed here (84k, 35 s).
- react (sonnet): approve, no finding (52k, 28 s).
- The rebase onto #296 and #297 changed no file of this branch; delta: implementation-review approve-with-changes (this line, fixed), react approve.

## Interface review

- interface-review (opus): no finding on this change. Two older ones reported as follow-ups: `RevokeUserDialog` drops the user's name while closing, and its reason field has no visible label.

## Outcome

Shipped: a closing bulk revoke dialog keeps what it showed while open.

<!-- panel: repos=duro-app reviewers=backend,language,react,ui-design body-sha=fac6c848e4db -->
