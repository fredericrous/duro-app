---
status: done
plan-id: p-01M8YYJXV9S5SM5903B29T9GN6
branch: feat/cert-install-guide
repos: [duro-app]
adrs: []
---

# Guided certificate install on /cert/:token

## Review panel

👉 **Decide:** scope grew ×1.8 after Codex: a `/health?expect=` serial check and a reveal-burn fix, shipped as a first backend PR. Approve both?
📍 duro-app · 3 phases · 2 PRs · 2 steps for you · next: Phase 1 moves to the branch. Panel: backend, typescript, react, ui-design, ux-research, game-ux (all sonnet), codex.
**Changed by review:** guard renders on the server and never mounts the scratch card; presented certificate must match the reveal's serial; mockups land before the page.
**Verdicts:** 6 approve-with-changes, codex rework (5 accepted, 1 rejected), backend approve; words 1213 → 2184 (×1.80); remove 0, merge 1 (rejected, then split in two PRs).
📄 Full reviews: 2026-12-03-guided-cert-install.reviews.md

## Picture

```
 today                          after this plan
 -----                          ---------------
 link --> /cert/:token          link --> /cert/:token
            |                              |
   scratch (password burned)         [browser guard]
            |                         |           |
   download (Chrome iOS:           wrong:       right:
   nothing happens)                stop, copy   1 reveal
            |                      link, open   2 download
   Safari: "already revealed"      Safari -->   3 install
            |                                   4 test (match) --> ready
   stuck, new certificate
```

The user used to burn the one-time password in whichever browser opened the link and end stuck; after this plan a wrong browser is stopped before the reveal, and the right one is walked through install and a live test.

## Context

Renewing a device on /devices only emailed the link, and the certificate page gave a new device no help once it opened the link in the wrong browser. On 2026-12-03 a user renewed an iPhone, scanned the QR from the dialog they had to reopen by hand, then opened the link in Chrome on iOS, where the download silently does nothing. The password is single-use and is burned on the first scratch, so a user who scratches in the wrong browser cannot recover. Android Firefox has the same dead end (own NSS store, no PKCS#12 import).

The invite flow (`/invite/:token`) already solves part of this: `app/lib/cert-store.ts` (`certStore`, `certPlatform`, `chromeIntentUrl`), `UnsupportedBrowser`, the `certInstall.<platform>` copy and a `checkCert` probe against `${homeUrl}/health` (CORS-allowed for the join origin). /cert/:token uses none of it. This plan reuses that stack and adds the guided steps.

## Goal

A person who opens a device-certificate link on a phone is walked through reveal → download → install → test, in the right browser, with one clear action per screen. Wrong-browser users are stopped before the one-time password is burned. Renewing a device opens the same QR dialog a new device gets.

## Non-goals

- No change to the invite flow's own UI (only its probe is moved to a shared helper).
- No persisted server-side installation-complete state. The browser decides completion from a read-only probe that identifies the certificate actually presented. For the certificate wizard, extend /health with an explicit identity-check mode using gateway-sanitized XFCC, ClientCaTrust and canonicalSerial; return only the presented serial and verification status, with no-store. Expose the expected serial from the reveal loader. Require a matching serial, a verified client-CA issuer and an unrevoked certificate before completion; missing legacy serials or unavailable verification remain unverified. Keep the existing invite probe contract separate. Add health contract tests covering a revoked old certificate, another valid certificate, missing identity, an untrusted issuer and the matching replacement.
- No desktop mockups: desktop browsers keep today's single install paragraph, followed by the test step.
- No email-me-the-steps action (mockup C showed one; dropped as out of scope).

## Code review

- duro-app: backend, lang:typescript, react, ui-design (tui and unix left out: no command line)

## Behaviour

Picked directions: B (one step per screen, wrong-browser full stop) with C's final "Test my certificate" step. Artboards: `docs/mockups/cert-install-guide/B-Wizard.dc.html`, `C-Checklist.dc.html`, plus a new `D-Android.dc.html`.

1. **/devices, Renew** opens the "Install the renewed certificate" QR dialog at once (done). The dialog carries a standing hint: iPhone/iPad open the link in Safari, Android in Chrome. That hint is `Mockup: none`.
2. **/cert/:token** is one wizard component that owns `step`, the reveal fetcher and the password (the `startedUnrevealed` branch split goes). Header: "Step n of 4" as an `<ol>` with `aria-current="step"`, focus moved to each step's heading; built from greenrack `SteppedList` (a plain `<ol>` with tokens when it lacks `aria-current`; the gap goes upstream); tokens only. Desktop counts the same 4 steps with one install paragraph in step 3; the guard shows no count.
   - **Classification on the server.** The loader reads the `user-agent` and returns `{platform, guard}` with `Vary: User-Agent`; the guard renders in the SSR HTML, so `PasswordCard` is never mounted for a wrong browser. Only storage (step, password) is read after mount, behind a neutral skeleton with no scratch card.
   - **Guard.** iOS in anything but Safari (Safari = iPhone/iPad/iPod UA with `Safari/` and `Version/` and none of CriOS, FxiOS, EdgiOS, OPiOS, GSA, FBAN, FBAV, Instagram, Line; an iPad sending a Macintosh UA reads as desktop to the loader and is upgraded to iOS Safari by a mount effect when `maxTouchPoints` > 1, desktop copy behind the skeleton until then; Chrome on iPad in desktop mode is an accepted gap), or Firefox on Android (`certStore` = "none"). iOS gets "Switch to Safari first", Copy link and two numbered steps. Android gets `UnsupportedBrowser` with its Open-in-Chrome link. `UnsupportedBrowser` gains optional `steps` and `onContinue` props and its own `certReveal.guard.*` copy; the invite flow's `invite.cert.unsupported.*` text is untouched. "I'm already in Safari" is offered only for an unclassified iOS UA, never for a recognized unsupported browser or embedded app. Derive this permission from the same classification result that blocks CriOS, FxiOS, EdgiOS, OPiOS, GSA, FBAN, FBAV, Instagram and Line. Before bypass, explain that the password shows once and a wrong browser cannot recover it. Add a no-bypass case for every recognized exclusion.
   - **1 Reveal.** Scratch card and "name this device". Treat scratch completion and successful password receipt as separate states. Do not reuse the independent localStorage scratch flag as proof of password receipt; ignore legacy scratch flags in this wizard. Advance only after a successful reveal response containing the password. After an uncertain failure, revalidate: an unconsumed token permits an explicit retry, while a revealed token without a locally retained password uses the existing recovery path. Never automatically repeat the burn POST. Test a failed request followed by reload with a stale scratch flag, using the real ScratchCard lifecycle or a mock that honors initialRevealed. The password is also kept in `sessionStorage` under a per-token key with a 30-minute expiry, dropped on read once expired, and wiped on a passing test, on the consumed/expired error paths, and by a "Clear password" link. A loader `revealed: true` page hydrates step and password from storage after mount; a new tab has none and shows the existing consumed card.
   - **2 Download.** Download button, the password beside it as selectable text with a Copy button, and on iOS explain both outcomes: if Safari asks to download a profile, tap Allow; if it saves certificate.p12, open it from Downloads/Files to start profile installation. After the tap, explain where to find the download before offering another download; Continue is enabled only after the first tap.
   - **3 Install.** Numbered platform steps: iOS (Settings → Profile Downloaded → Install → passcode → .p12 password → Install; fallback General → VPN & Device Management) and Android (Settings → Security → Encryption & credentials → Install a certificate → VPN & app user certificate). Desktop selects instructions using both certPlatform and certStore: for store === "own", show the existing certInstall.firefox import instructions; otherwise show certInstall.<platform>, with a fallback for an unknown platform. Cover desktop Firefox and the iOS saved-file path in the instruction tests. The password stays above the step list. The primary button "I installed it" always advances to step 4, which runs the probe; when the tab regains visibility, "I'm back, test now" is offered as the same advance.
   - **4 Test.** A shared probe `fetch(`${homeUrl}/health`, {mode: "cors", cache: "no-store", signal})` where `cert-probe.ts` builds the 8 s timeout from an `AbortController` and `setTimeout` (`AbortSignal.timeout` is missing before Safari 16), run only while step 4 is mounted, once per visit, re-run by a nonce for "Reload and test again". Before building, confirm /cert/:token is served from the origin `health.ts` allows (inviteBaseUrl), else add that origin there. Success requires the verified presented certificate to match this reveal's expected certificate; HTTP OK alone is insufficient. Contract: the loader returns the reveal row's canonical serial; the probe calls `/health?expect=<canonical serial>` (opt-in; plain `/health` and its `return` redirect stay unchanged for liveness probes). The handler parses XFCC with `parseXfccCert`, compares `canonicalSerial`, and requires `ClientCaTrust.clientCaVerdict` to say issued, inside a 300 ms budget as in `presentedCertStatus`. It answers `{status:"ok", match: true|false|null}` (null = could not verify: no certificate, CA unknown or timeout) with the same Access-Control-Allow-Origin and `Cache-Control: no-store`, and never echoes or logs the presented serial or the XFCC. match=false shows the recovery card with "select the replacement"; null shows "try again"; a reveal row with no serial fails closed to the recovery card. Only then show "<device> is ready", the renewal revoke note and "Open duro" as the single primary button, and wipe the password. An old or different certificate stays in the recovery card with the password retained and guidance to select the replacement. Failure: one recovery card (a cors reject cannot tell a network error from a missing certificate) listing the likely causes in order, keeps the password visible, offers Download again, and "Reload and test again". The button is disabled with a Spinner and a LiveRegion announcement while the probe runs.
3. The old `BrowserAdvice` banner is removed; the guard replaces it.

## Reveal delivery prerequisite

Make recordClaimedPlatform best-effort inside consumeReveal: catch its failure (all causes, with a warning log, inside `recordClaimedPlatform` itself so `nameDeviceFromReveal` is covered too) so a successful password consumption still returns the password and proceeds to the existing superseded-certificate revocation path. Add a workflow regression test that makes setClaimedPlatform fail after consumption and asserts the password reaches the action response. Include app/lib/workflows/cert-reveal.server.ts and its workflow tests in Phase 3. This does not claim to make a lost HTTP response recoverable.

## Phases

- [x] Phase 1 — Renewal opens the QR dialog and the dialog carries the browser hint (written in the live checkout; moves to the branch): `app/components/DevicesSection/DevicesSection.tsx`, `app/components/DevicesSection/DevicesSection.test.tsx`, `app/lib/mutations/settings.ts`, `app/lib/mutations/settings.test.ts`, `app/locales/en/translation.json`, `app/locales/fr/translation.json`
- [x] Phase 2 — Mockups first (ui.mockup-handoff): commit B and C, draw and check D-Android, delete A, rebuild the canvas: `docs/mockups/cert-install-guide/B-Wizard.dc.html`, `docs/mockups/cert-install-guide/C-Checklist.dc.html`, `docs/mockups/cert-install-guide/D-Android.dc.html`
- [x] Phase 3 — two PRs, backend first (`app/routes/health.ts`, `app/routes/health.test.ts`, `app/lib/workflows/cert-reveal.server.ts` and `app/lib/workflows/cert-reveal.server.test.ts` ship alone: a public endpoint and a burn path), then the guided page (the rest of this list): classification in `app/lib/cert-store.ts` with `app/lib/cert-store.test.ts`, the shared probe `app/lib/cert-probe.ts` (used by `app/routes/invite.tsx` and `app/routes/invite-create-account.tsx`), `app/routes/cert.$revealToken.tsx`, `app/routes/cert.$revealToken.test.tsx`, `app/components/CertInstallSteps/CertInstallSteps.tsx`, `app/components/CertInstallSteps/CertInstallSteps.test.tsx`, `app/components/UnsupportedBrowser/UnsupportedBrowser.tsx`, `app/routes/health.ts`, `app/routes/health.test.ts`, `app/lib/workflows/cert-reveal.server.ts`, `app/lib/workflows/cert-reveal.server.test.ts`, `app/locales/en/translation.json`, `app/locales/fr/translation.json`, and `changes/cert-install-guide.md`; the throwaway `app/lib/cert-browser.ts` and `app/lib/cert-browser.test.ts` are deleted

### 🧑 Your steps

- `open a /cert/:token link on a real iPhone, once in Chrome and once in Safari` — only a physical device shows the Safari profile prompt and Settings flow
- `open a /cert/:token link on a real Android phone in Firefox and in Chrome` — only a device has the system certificate store

## Decision log

- 2026-12-03 — Reuse `cert-store.ts`, `UnsupportedBrowser`, `certInstall.*` and the `/health` probe from the invite flow instead of adding a parallel browser classifier, because the invite flow already solved platform and Firefox detection and the same copy must not drift.
- 2026-12-03 — Keep the revealed password in `sessionStorage` for the tab session, keyed per token with a 30-minute expiry and wiped on a passing test, because a reload after the Settings detour otherwise strands the user. Person chose this over memory-only and a server grace window.
- 2026-12-03 — Wrong browser blocks the reveal rather than warning above it, because the password is single-use and a warning above a scratch card does not stop the scratch.
- 2026-12-03 — Direction B with C's final test step chosen by the person ("let's go with your recommendations").

## Verification

Carried into implementation, not edited into the body (the person owns the real-device tests, listed in Your steps): log lines for guard-shown, guard-bypassed and probe pass/fail per platform; a success animation; the browser hint in the renewal email; a first-click test of the guard and a five-person real-iPhone test.

- Phase 1: on /devices click Renew on a device → QR dialog opens immediately with "Install the renewed certificate", QR and Copy link; rate-limited device shows the cooldown title. Unit tests for the dialog and the mutation (link delivery returns `certLinkReady`, email delivery still returns `certSent`).
- Phase 3: RTL tests with `getByRole` only, one user-agent per case, and the SSR HTML for a CriOS user-agent has no scratch card and no hydration warning. Cases: iOS Chrome guard (no bypass), iOS Safari 1–4, iPad-as-Mac Safari, Android Firefox guard, Android Chrome, desktop; reload mid-flow resumes step and password without a new POST; probe runs once per visit to step 4 (ok, non-ok, reject, timeout, with `AbortSignal.timeout` stubbed away), success clears the key, failure shows the recovery card; invite tests pass unchanged; health contract tests (revoked old certificate, another valid certificate, no identity, untrusted issuer, CA verdict unknown or timeout gives match null, no `expect` parameter keeps today's response, matching replacement); a failed `recordClaimedPlatform` still returns the password; a failed reveal followed by a reload with a stale scratch flag offers a retry. At 320×568 the "I installed it" button needs at most one scroll and the password stays above the step list. Then a real-browser check through `browser-check` at phone width with iPhone and Android Chrome user-agents, compared with the artboards.
- Phase 2: `greenrack mockup check docs/mockups/cert-install-guide/*.dc.html` passes; the PR body carries `## Mockup` with the artboard beside the screenshot.

## Outcome so far

PR 1 of 2 (backend half of Phase 3) merged as #206. PR 2 (`feat/cert-install-guide`) carries Phases 1, 2 and the guided page. Phase 3 is ticked with the guided page in PR 2 (#207).

Observed, Phase 1: Renew opens the QR dialog for the replacement certificate; `DevicesSection.test.tsx` ("opens the QR dialog for the replacement certificate", "explains the per-cert rate limit inside the dialog") and `settings.test.ts` (link delivery → `certLinkReady`, email delivery → `certSent`) pass with typecheck and eslint at 0 warnings.

Observed, Phase 2: `greenrack mockup check` (7.11.0) exits 0 on B-Wizard, C-Checklist and D-Android; A-Stepper deleted; canvas rebuilt.

Observed, guided page (browser-check, dev server, 390×844, dark theme):

- iPhone Chrome UA → "Switch to Safari first" with Copy link and two steps; no scratch card or reveal control; no bypass.
- Android Firefox UA → "Open this page in Chrome" with Copy link; no scratch card. The Open-in-Chrome link is absent because the dev page URL is http and `chromeIntentUrl` builds only for https (the unit test covers the https link).
- iPhone Safari UA → steps 1–4 walked: reveal (focus + Enter clears the foil; a synthetic click did not), name saved, download 200 `application/x-pkcs12`, Continue enabled after the tap, step 3 iOS steps with the password above the list, step 4 recovery card "Not detected yet" (the dev server presents no client certificate). Reload at step 3 resumed step and password with no new POST.
- At 320×568 "I installed it" needs one scroll (bottom 686 px); the password stays above the step list. At 390×844 it is fully visible.
- Not walked: Android Chrome and desktop, because the dev user's daily device budget ran out during the check; both are covered by the route tests.

Observed, backend half: `app/lib/workflows/cert-reveal.server.test.ts` and `app/routes/health.test.ts` pass with typecheck and eslint; with the `recordClaimedPlatform` catch removed, both regression tests fail (the password is lost), restored afterwards. `presentedMatchesCert` answers true for the expected certificate in any serial spelling, false for another, a revoked or other-CA one, null for no certificate, empty or over-long `expect`, CA unknown, lookup failure and a 300 ms overrun (TestClock, the CA check still finishes). Plain `/health` is unchanged.

## Implementation review

- implementation-review (opus), round 1 then Delta: approve-with-changes; 2 blocking fixed (logged health catch, banner removed), 1 medium fixed (timeout test); 2 low `deliberate: test title and non-Error log text, no behaviour at stake`.
- code-review-backend (sonnet): approve after Delta; timeout test and logged catch fixed; interruption swallowed in `recordClaimedPlatform` and the missing route-plus-workflow test `deliberate`.
- code-review-language typescript (sonnet): approve after Delta; length cap added, log added; `boolean | null` and `as never` fakes `deliberate`.
- PR 2 (#207): implementation-review (opus) round 1 approve-with-changes, then three Deltas, final approve; code-review backend, typescript, react and interface (ui-design) approve-with-changes, then Deltas approve. Fixed: flag and selector arguments (lookups), placeholder names, probe cancellation and body timeout, session expiry not renewed, focus and alerts (guard, retest, reveal failure, Clear password), the device-name field name, install step numbers (react-strict-dom resets list-style, so the number is drawn). `deliberate`: Continue hint on Android and desktop, small Clear link, layout shift while checking, amber-text browser note in the Renew dialog instead of a boxed callout.

## Decision log (addendum)

- 2026-12-04 — The PR's mockup proof (artboard and live screenshots) is committed under `docs/mockups/cert-install-guide/proof/` and linked from the PR body, because this session could not publish the canvas as an Artifact (no claude.ai login) and the PR check needs a canvas URL and two images. The screenshot of step 2 shows the password of a throwaway dev certificate.
- 2026-12-04 — The step header is "Step n of 4" (hidden from assistive tech), a `Meter`, and a visually hidden `<ol>` with `aria-current="step"`, not `SteppedList`: greenrack's `SteppedList` is a drill-down picker, not a progress list. The gap goes upstream.
- 2026-12-04 — The guard keeps `UnsupportedBrowser`'s callout (a warning on this page, an error on the invite page) under its own h1, rather than mockup B's centred full-stop layout, so both flows share one component. "Test again" re-runs the probe in place instead of a page reload.
- 2026-12-04 — A step 2 resumed after a reload enables Continue and says where an earlier download went: the tap is not remembered, and a second download is not needed.
- 2026-12-04 — Two files not listed in Phase 3: `app/lib/cert-reveal-session.ts` (the tab session) and `app/components/CertWizard/CertWizardSteps.tsx` (the four steps), to keep the route under the lint gate's size and complexity limits.
- 2026-12-03 — The identity check lives in `cert-reveal.server.ts` as `presentedMatchesCert`, not in `presented-cert.server.ts`, because it answers a question about a reveal's certificate. No `changes/` fragment: the repository has no `changes/` directory or `CHANGELOG.md`.

<!-- panel: repos=duro-app adds=screen reviewers=backend,lang:typescript,react,ui-design,ux-research,game-ux,codex body-sha=b25d5bb45ce7 -->
