---
status: done
branch: prog/follow-ups/steep-bud-revoked-cert-notice-reads-as-a-renewal
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/steep-bud-revoked-cert-notice-reads-as-a-renewal
plan-id: p-01MAW1AJ58F1TSF9SVNWMQQ70G
---

# Revoked notice says what happened

## Review panel

👉 **Decide:** none — approve if telling people to restart the browser first is the right remedy for a replaced certificate.
📍 duro-app · 1 phase · 1259 words · next: Phase 1. Panel: backend, lang:typescript, react, ui-design (sonnet-5-6), codex.
**Changed by review:** neutral wording when the server emails unasked; the open dialog's delivery is frozen; never-opened certificates do not count.
**Verdicts:** 2 approve, 2 approve-with-changes, codex approve-with-changes; 3 carried into implementation; words 1084 → 1259 (×1.16).
📄 Full reviews: [2026-12-27-revoked-notice-says-what-happened.reviews.md](2026-12-27-revoked-notice-says-what-happened.reviews.md)

## Picture

```
 today: one paragraph                 after this plan: steps, in order
 --------------------                 --------------------------------
 "...was revoked on D.                1. "This device presented an old
  Add a device to get a new one.          certificate, revoked on D.
  If your browser still offers            A renewal replaced it."
  the old certificate, remove it"     2. "Already have the new one?
 [Add a device]                           Quit and reopen the browser."
                                      3. "Otherwise, add a device. By
                                          email only, because ..."
                                      [Add a device]

 dialog: "Sending the link..."        dialog: same, plus why it emails
```

The restart comes before "Add a device" whenever another active certificate exists.

## Goal

A person whose browser still presents a certificate that a renewal replaced learns that the old certificate is the problem and that restarting the browser is the fix, instead of reading the notice as "renew again". The email-only dialog says why it emails.

## Non-goals

- The email-only rule, the page confinement and the revocation check themselves: only words and one display field change.
- Per-platform numbered steps for the certificate test step (the inbox line of 2026-12-23): only its one sentence gains the restart advice here.
- Telling whether the other active certificate is installed on this device: duro cannot know, so the restart step is worded as a condition.
- The vendored decisions pack refresh: ticket equal-beam owns it.

## Code review

- duro-app: backend, lang:typescript, react, ui-design

## Stock option

The notice stays greenrack's `Alert` with `Stack` and `Text`, the dialog line is a `Text`, and the lookup reuses `listValid` and `canonicalSerial`. Nothing new is built.

## Behaviour

`presentedRevokedNotice` adds `replacedBy` to its loader shape, computed only on a proven revoked hit, from `listValid(username)` (unrevoked, unexpired), ignoring certificates whose revocation is in flight (the existing `isRevocationInFlight`, so `pending` and `failed`) and the one behind an unopened claim link (`CertRevealRepo.findLatestLive`, its `serialNumber` while `revealedAt` is null), which is installed nowhere:

- `"renewal"`: one of them was issued to replace the presented certificate (`renewedFromSerial`, compared in canonical form);
- `"other"`: none was, but the user has at least one;
- `null`: there is none, or the lookup failed. The lookup is bounded by `PRESENTED_CERT_TIMEOUT`. A failure or a timeout logs one Warning, a defect one Error, and costs only this field, never the notice or the page.

The notice on `/devices` is up to three paragraphs, then the button when no setup is waiting:

1. "This device presented an old certificate, revoked on {{date}}." With a label: "This device presented an old certificate, “{{label}}”, revoked on {{date}}." Followed by "It was replaced by a renewal." (`renewal`) or "Your account has another active certificate." (`other`).
2. When `replacedBy` is not null: "If this device already has the new certificate, quit the browser completely, reopen it, and choose the new certificate when it asks: a browser keeps its choice until it restarts. If the old one comes back, remove it from this device."
3. What to do otherwise, one of:
   - another certificate, no setup waiting: "Otherwise, add a device.";
   - none, no setup waiting: "Add a device to get a new certificate. Once it is installed, restart the browser so that it offers the new one.";
   - a setup is waiting: "To get a new certificate, use “Email the link again” in the device setup below. Once it is installed, restart the browser so that it offers the new one.", opening with "Otherwise, to get" when paragraph 2 shows.

   Each ends with the reason: "The link goes by email only, so that a lost device can’t get a new certificate from its screen."

The dialog's email states (`pending` with email delivery, and `emailed`) add one muted line inside the `role="status"` region, under its text, so it is announced with it; the spinner stays below the region. What the page asked is stored in the dialog's `session` at each open, retry and resume, beside `blockedUntil`, and titles, layout and reason read it: the revalidation after the send can change the live `presentedRevoked` and must not change an open dialog.

- the page asked for an email, knowing the certificate is revoked: "This device presented a revoked certificate, so the link goes by email only: a lost device can’t get a new certificate from its screen.";
- the server emailed though the page asked for a link (it does not say why: a status it could not settle, or a revocation the page missed): "For security, the link went by email only: a lost device can’t get a new certificate from its screen."

The certificate test step's "Another certificate answered" says: "This browser presented a different certificate, often the old one, and keeps that choice until it restarts. Once the new certificate is installed, quit the browser completely, reopen it, go to {{appName}} and choose the newest certificate when it asks." It does not send the person back to the claim link: the wizard's step and password live in the tab's session, so after a quit that link has no test step.

French says the same everywhere. The three old `body*` keys go; `presentedRevoked.action` stays.

## Phases

- [x] Phase 1 — the field, the words and their tests, one commit: `app/lib/workflows/presented-cert.server.ts` (`replacedBy`, its lookup, the notice type), `app/lib/workflows/presented-cert.server.test.ts`, `app/components/DevicesSection/DevicesSection.tsx` (a small `RevokedNotice` component holding the paragraphs; the dialog line), `app/components/DevicesSection/DevicesSection.test.tsx`, `app/routes/devices.test.tsx`, `app/components/CertWizard/CertWizardSteps.tsx` (`appName` reaches the recovery card), `app/routes/cert.$revealToken.test.tsx`, `app/locales/en/translation.json`, `app/locales/fr/translation.json`. The PR body carries `Mockup: none` (words on existing screens).

## Decision log

- 2026-12-27 — The lookup runs in `presentedRevokedNotice`, not in the loader from its certificate list, because it then costs a query only on the rare hit, is tested on PGlite end to end, and the loader does not change. `presentedCertStatus`, the security check with the 300 ms budget, is untouched. decided-by: agent (ADR-0080)
- 2026-12-27 — A chain whose direct replacement was itself replaced reads as `other`: true, and it gets the same restart step, so no chain walk. decided-by: agent (ADR-0080)
- 2026-12-27 — "Never opened" is read by a new `CertRevealRepo.listUnopenedSerials` (`app/lib/services/CertRevealRepo.server.ts`, its test, and three stubs) instead of `findLatestLive`, which misses expired and reissued links (panel round 2). The restart step has its own words for `other`: no "new" certificate exists there (interface review).

## Verification

- `pnpm vitest run app/lib/workflows/presented-cert.server.test.ts` (PGlite): a revoked certificate with an active successor whose `renewed_from_serial` is the stored colon form → `renewal`; with an unrelated active one → `other`; with only expired, revoked, revocation-pending, revocation-failed, unopened-claim or another user's certificates → `null`; `listValid` failing, never answering (`TestClock`) or dying → the notice with `null`, and exactly one Warning (failure, timeout) or Error (defect) beside the hit's Info line.
- `pnpm vitest run app/routes/devices.test.tsx app/components/DevicesSection/DevicesSection.test.tsx`: `renewal` → the alert says it was replaced by a renewal, and the restart text comes before the "Add a device" text and button; `other` → its own sentence and the restart step; `null` → no replacement sentence and no "already has the new certificate" step; waiting setup → no button and "Email the link again"; the dialog's status region holds the revoked reason in the sending and emailed states, and the neutral reason when the page did not ask, unchanged when a revalidation flips `presentedRevoked` while the dialog is open.
- `pnpm vitest run 'app/routes/cert.$revealToken.test.tsx'`: the `other` outcome names the app to reopen.
- Every key exists in both languages: `diff <(jq -r 'paths(scalars)|join(".")' app/locales/en/translation.json | sort) <(jq -r 'paths(scalars)|join(".")' app/locales/fr/translation.json | sort)` → empty.
- Browser: `/devices` on the dev server with the notice forced by an uncommitted loader stub (dev has no client certificate), at 1280 and 390 px wide, `renewal` and `null`, English and French → three readable paragraphs, no overflow, the button under them; the dialog after "Add a device" shows its reason.
- `pnpm typecheck` and `pnpm lint` → 0 errors.

## Implementation review

- Round 1 (tree 811b29cb): five approve-with-changes, none blocking: implementation-review (114k, 61 s), backend (103k, 65 s), lang:typescript (71k, 47 s), react (65k, 36 s), ui-design (126k, 107 s).
- Fixed: the reveal-failure test now can fail; typed stubs; own restart words for `other`; French "celui-ci"; left-aligned reason; live-region comment; `findLatestLive` recorded in the Decision log.
- Delta (tree 9baaa598): backend, lang:typescript, react, ui-design approve; implementation-review approve-with-changes, one finding: the plan was not closed. Closed since.
- Delta (tree 81f018dc, ticket text only): implementation-review approve-with-changes (42k, 34 s), one wording finding, fixed.
- Confirming Delta (tree 5b95629d): implementation-review approve (27k, 21 s).

## Outcome

Phase 1 is implemented as reviewed. Results on tree `81f018dc226d`, 2026-12-27:

| Check                                                                                                                                    | Expected                                            | Actual                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------- |
| `pnpm run test` (covers the three focused runs above)                                                                                    | all pass                                            | 202 files, 2160 tests passed                         |
| `pnpm typecheck`                                                                                                                         | 0 errors                                            | exit 0                                               |
| `pnpm lint`                                                                                                                              | 0 errors                                            | 0 errors, 11 warnings                                |
| en and fr key sets                                                                                                                       | empty diff                                          | empty diff                                           |
| Browser: `renewal` at 1280 and 390 px, `other` and `none` at 390 px, French `renewal` at 390 px (uncommitted loader stub, since removed) | paragraphs in order, button under them, no overflow | as expected: the page is never wider than the window |
| Browser: French dialog at 390 px after the alert's button                                                                                | the revoked reason in the status region             | shown, dialog inside the window                      |

- Typecheck, lint and the suite ran before the ticket's closing text was added; no file under `app/` changed after them.
- Screenshots: `attestations/81f018dc226d`, then `attestations/5b95629d7a41` for the pushed tree: before and after at 1280 px, `null` at 1280 px and in French at 390 px, and the dialog in English, all as expected. The French `renewal` with a setup waiting was seen on the earlier tree (`attestations/9baaa598584e`), with the same `app/`.
- relais run-6639f4a577631-8319 produced the implementation and ended `budget_exhausted` before its tests finished; the full suite above replaces that missing proof.
- Not checked: a screen reader; a real revoked certificate through the production gateway (dev has no client certificate).

<!-- panel: repos=duro-app adds= reviewers=backend,lang:typescript,react,ui-design body-sha=560ccec01544 -->
