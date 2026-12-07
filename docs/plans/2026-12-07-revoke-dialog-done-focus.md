---
status: done
branch: prog/follow-ups/t43-revoke-dialog-tests-and-done-focus
repos: [duro-app]
ticket: duro-app:follow-ups/t43-revoke-dialog-tests-and-done-focus
plan-id: p-01M98HADB5W3WACTNXV9X57A7X
---

# Revoke dialog labels and focus after Done

## Review panel

👉 **Decide:** none — a ticket agent's plan, covered by the programme's approval.
📍 duro-app · 2 phases · next: Phase 1. Panel: backend, typescript, react, ui-design (sonnet-5-5), codex.
**Changed by review:** last dialog kind kept in a ref; stateful test harness; browser check states expected results.
**Verdicts:** round 2: 2 approve, 2 approve-with-changes; codex approve-with-changes; 4 carried; additions fix unverifiable statements.
📄 Full reviews: [reviews](2026-12-07-revoke-dialog-done-focus.reviews.md)

## Picture

```
cert panel                          bulk dialog (certs)
+--------------------------+        +-----------------------+
| [heading: certs, Alice] <---------| Done / X / Esc / Confirm
|  cert rows               | focus, +-----------------------+
|  (Revoke selected) gone  | only if nothing holds it
+--------------------------+
```

When the dialog closes and its opener is gone, focus moves to the cert panel's heading.

## Goal

An admin who closes the bulk cert-revoke dialog keeps their place: focus lands on the cert panel's heading, not on the page body (except Escape on wide screens, where greenrack also closes the panel). Tests pin the dialogs' "Done" and localized Close labels.

## Non-goals

- The "users" bulk dialog (opened from the page's ActionBar) keeps today's focus behaviour.
- No change to greenrack's Dialog, DetailPanel or Drawer.
- No copy change: `admin.users.certs.revokeAbandoned` already names the "Retry revocation" button in en and fr (checked by hand).

## Code review

- duro-app: react

## Behaviour

- `BulkRevokeDialog` takes `returnFocusRef`. Its `Dialog.Root` gets `onExitComplete`, which runs after greenrack's own hand-back to the opener. `kind` is already null by then, so the last non-null kind is kept in a ref written in an effect.
- It focuses the ref only when the closed dialog was the "certs" one and nothing holds focus (`document.activeElement` is the body or null). An opener still in the page that had focus when the dialog opened keeps it. Where a click does not focus buttons (Safari on macOS), the heading takes focus instead, which is accepted.
- This covers Done, X and "Confirm revoke": each can leave the "Revoke selected" opener unmounted. Escape too in the narrow Drawer; on wide screens greenrack's DetailPanel also closes on that Escape (read from source, not run), so no heading is left. That is greenrack's, checked in the browser and reported, not fixed here.
- The target is the cert panel's heading text, a `tabIndex={-1}` span inside `DetailSurface.Title`, so it exists in the DetailPanel (wide) and the Drawer (narrow). `useCertPanel` owns the ref and returns it to the route. The ref is a required prop of `CertPanelContent`, so missing wiring fails typecheck.

## Preview

evidence: the only visible change is where focus lands after the dialog closes, which this plan decides; the browser check reports the focused element and screenshots at 1280 and 390. The PR body carries `Mockup: none` (no new screen or layout).

## Phases

- [x] Phase 1: focus return and tests: `app/components/admin/RevokeDialogs.tsx`, `app/components/admin/RevokeDialogs.test.tsx`, `app/components/admin/CertPanelContent.tsx`, `app/components/admin/CertPanelContent.test.tsx`, `app/components/admin/AdminDetailSurface.test.tsx`, `app/components/admin/useCertPanel.tsx`, `app/routes/admin.identities.tsx`, `app/routes/admin.identities.test.tsx`
- [x] Phase 2: close the ticket: `docs/programmes/follow-ups/t43-revoke-dialog-tests-and-done-focus.md`

## Decision log

- 2026-12-07: the heading over the cert list as target, because after "nothing to revoke" there may be no checkbox left to focus.
- 2026-12-07: the target is a span because `DetailPanel.Title` and `Drawer.Title` take children only; it announces the text, not a heading. A focusable title is a greenrack gap, reported.
- 2026-12-07: t34 edits `CertPanelContent.tsx`, `useCertPanel.tsx` and `RevokeDialogs.tsx` on its own branch. Rebase before pushing; if t34 landed, rerun every Verification entry.
- 2026-12-07: no `changes/` fragment: the repository has neither `changes/` nor `CHANGELOG.md`.
- 2026-12-07: implemented by hand; the relais run (run-6620cdbd023c2-170b7) lost its driver when the headless session ended its turn, and left no change.

## Verification

- Dialog test, certCount 0: a button named "Done" exists, none named "Cancel". Reverting the label to `common.cancel` fails it.
- Dialog tests with a `t` that echoes the key: the header Close of both dialogs is named `common.close`. Dropping `aria-label` fails it (greenrack's default is "Close", so an English `t` would not).
- Dialog tests with a stateful harness (starts closed, the opener gets `.focus()` before opening, `onClose` sets `kind` to null): opener removed and Done clicked, the target gets focus; opener still present, the opener has it; a "users" dialog with its opener removed leaves the target unfocused. Dropping `onExitComplete` fails the first, dropping the kind check the third.
- Route test with a stub `action`: open the panel, tick a cert, `.focus()` then click "Revoke selected", confirm, then wait for focus on the span inside the panel heading (pins the wiring).
- `pnpm typecheck`, `pnpm lint`, `pnpm test`.
- Real browser, 1280x800 and 390x844: two tabs, open the dialog in tab A, revoke the ticked certs in tab B, return to tab A, wait for "Done" (revalidates on `visibilitychange`, else within 45 s), press Enter on it. Expected: `document.activeElement` is the heading span, with a visible, unclipped focus ring; no console errors. Repeat with Escape and report the focused element and whether the panel stayed open.

### Observed

- Tests: `pnpm typecheck` and `pnpm lint` exit 0 (warnings only); `pnpm test` 185 files, 1846 tests pass, before the rebase over t37's docs-only commits.
- Mutations, each red on its named test: Done back to Cancel; no `onExitComplete` (dialog and route tests); no kind check; each header Close without `aria-label`; no `headingRef` in `useCertPanel` (TS2741).
- Browser, tree 1808b4c2, two tabs, Enter on Done at 1280 and 390: base has focus on BODY, branch on the title span with `:focus-visible`; no console or network error (`attestations/1808b4c213cc`). The title stays a level 2 heading that names the panel.
- Escape at 1280 (earlier tree, same app code): the panel closes and the dialog stays open, focus on the row's "Certificates" button. greenrack's, filed. Escape at 390 and a screen reader: not checked.

## Implementation review

- implementation-review (opus): approve-with-changes; one low, the unused fragment path in Phase 1, removed. 50k, 49 s.
- code-review-react (sonnet): approve; closing-dialog relabel is older and filed. 65k, 108 s.

## Interface review

- Medium, users dialog still drops focus: `deliberate: plan Non-goal, filed as follow-up`. Low, span not heading, and null ref after panel close: `deliberate: greenrack gaps, filed`.

<!-- panel: repos=duro-app reviewers=backend,lang:typescript,react,ui-design body-sha=4fef440caf8a -->
