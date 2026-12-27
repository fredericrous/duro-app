+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# Cert test step gives per-platform restart and removal steps

## Question

The certificate test step's "Another certificate answered"
(`certReveal.testStep.otherBody`, en and fr) now gives the restart advice, but
it is still one paragraph. Replace it with per-platform numbered steps, as the
fail causes already are: desktop removes the old certificate (macOS Keychain
Access, Windows certmgr), quits the browser fully and reopens it to test; iOS
removes the old profile (VPN & Device Management) and reopens the link;
Android removes the old user credential and restarts Chrome. Browsers never
re-offer a choice within a session (selection cached per browser session, TLS
connection reused up to 1h), so the steps must say so.

Inbox line (session 695a3ba6, 2026-12-23), copied verbatim:

> cert test step, "Another certificate answered" (certReveal.testStep.otherBody, en+fr): a dead end, since browsers never re-offer a choice (selection cached per browser session, TLS connection reused up to 1h). Replace with per-platform numbered steps like the fail causes: desktop = remove the old certificate (macOS Keychain Access, Windows certmgr), quit the browser fully (Cmd+Q), reopen and test; iOS = remove the old profile (VPN & Device Management), reopen the link; Android = remove the old user credential, restart Chrome. Seen 2026-12-23 on a renewal after break-glass. After casual-acorn (same strings).

## Look at

- `app/locales/{en,fr}/*.json`: `certReveal.testStep.*`, including the fail causes whose numbered-step shape it should follow.
- The `casual-acorn` ticket in this map: it covers the same strings.
- `docs/programmes/follow-ups/steep-bud-revoked-cert-notice-reads-as-a-renewal.md` (Resolution): the restart advice already in place.

## Answer looks like

Revised en and fr copy for the test step's "Another certificate answered"
state, as per-platform numbered steps (desktop, iOS, Android), each ending in
the reopen or restart step, and naming the removal step for that platform.

## Done when

The test step's other-certificate state lists the platform steps in en and fr,
the locale keys validate, and the component tests that cover the test step
pass.
