+++
status = "standing"
+++

# duro-app: follow-ups found while doing other work

## Destination

Every follow-up a session noticed outside its own task is either answered
or closed as not worth doing. Reached when no ticket here is open.

## Notes

- Filed from a session's inbox at its boundary (worktree-task Handoff),
  one task ticket per line.

## Decisions so far

- [t01](t01-first-visit-hook-call-crash.md): the dev server pre-bundles
  every client dependency at startup (`future.unstable_optimizeDeps` plus
  `loader: "jsx"` on the app babel rule), and any "Invalid hook call" is a
  defect.
- [t02](t02-raw-i18n-keys-on-admin.md): the raw keys were the t01 crash,
  not a missing namespace.
- [t03](t03-admin-show-detail-unused.md): admin's `showDetail` is gone. A
  record's detail is its own route, and the `DetailPanel` serves only the
  identities cert panel.
- [t04](t04-settings-admin-a11y-findings.md): the modal Drawer's focus and
  the HeaderCell `label=""` warning are the design system's
  (greenharness/greenrack#200, reaching duro-app with the greenrack
  sweep); the select column label, the scopes group, autocomplete and the
  settings `h1` are fixed in duro-app.
- [t05](t05-launch-deadline-cold-start.md): verify-duro-app Launch waits
  while the server group gains CPU (2 CPU-s per 30 s, 450 s cap), not
  for a fixed 120 s; a start costs about 75 CPU-s cold, 50 warm.
- [t06](t06-server-packages-in-client-graph.md): server packages in the
  dev pre-bundle set are expected and stay. The browser never imports
  them, the production client bundle has none, and filtering them out of
  the scan brings back t01's late re-bundle.
- [t07](t07-duplicate-family-group.md): the dev seed's Family is
  `grp-family`, the principal migration 0026 creates; production never
  had a second one.
- [t08](t08-cert-panel-narrow-screens.md): admin's side content opens
  as a right Drawer below `md` and as a DetailPanel above it; content
  built for it uses `DetailSurface.*` parts and names its route's action.
- [t09](t09-cert-toggle-setstate-in-render.md): the cert toggle calls
  the layout's setters from its click handler, never inside a state
  updater, because StrictMode replays updaters during render.
- [t10](t10-admin-h1-and-unnamed-field.md): the admin layout gives each
  page a visually hidden `h1` named after its rail item, as settings
  does. The unnamed field is greenrack's `Combobox.Input`
  (greenharness/greenrack#203).
- [t11](t11-launch-ignores-dep-reload.md): verify-duro-app fails on
  vite's `optimized dependencies changed. reloading` line in Launch,
  Doctor and Drive, reading the log once the server group is quiet,
  since the line comes about 1 s after ready.
- [t18](t18-audit-actor-on-sub.md): every audit `actorId` is the resolved
  principal UUID (`audit_events.actor_id` references `principals.id`), not
  the OIDC `sub` or the display name; a missing identity answers 403.
- [t13](t13-rail-collapses-with-cert-panel.md): the admin rail giving way
  to the Menu button while the 480 px cert panel is open, below a
  viewport of about 1296 px, is intended: a 360 px panel keeps the rail
  but squeezes the identities table into 279 px rows.
- [t12](t12-verify-origin-403.md): verify-duro-app's Launch sets
  `ALLOWED_ORIGIN_SUFFIX=127.0.0.1`, the host it serves, so admin
  mutations from the brief's URL pass the origin check; the brief stays
  on 127.0.0.1.
- [t24](t24-rearm-abandoned-revocation.md): a person's revoke request
  re-arms an abandoned revocation (`revoke_attempts` reset); admin gets
  "Retry revocation" on an unexpired failed row of the cert panel, audited
  as `cert.revocation_rearmed`; an expired failed row is refused, and a
  permanent CA refusal promises no retry (PR #218).
- [t14](t14-action-row-overflows-at-390.md): the app overview action row
  is a greenrack `Cluster` that wraps at 390 px touch and stays one line
  at 1280 (PR #223).
- [t15](t15-dockerfile-comment-and-apk-pin.md): apk packages pinned to
  Alpine 3.25 with the base `node:24-alpine3.25`; the stale @duro-app
  comment is gone (PR #222).
- [t16](t16-greenrack-7-4.md): nothing to do, duro-app already runs
  greenrack 7.15 (PR #221).
- [t17](t17-pre-existing-visual-drift.md): the 404 page follows the theme
  cookie, and the dark muted and accent variables match the design
  system; the Drawer focus stays greenrack's (PR #224).
- [t19](t19-tls-verification-off.md): TLS verification can come back once
  the NAS Vault CA is in duro's bundle; the chart builds the bundle
  (`NODE_EXTRA_CA_CERTS`, `internalCA.extra`), homelab does the rest
  (PR #220).
- [t36](t36-reveal-token-test-flake.md): the cert reveal flake was a timing
  assumption in its two tests, not the route; both now wait with `waitFor`,
  and the route is unchanged (PR #227).
- [t49](t49-plan-review-dollar-filename.md): the plan review's span
  matcher refuses any backticked path containing `$`, so it does not
  recognise `app/routes/cert.$revealToken.test.tsx`; name the directory
  (`app/routes/`) and declare the area by hand until greenbelay accepts
  such a name (PR #263).
- [t32](t32-identities-sort-header-keyboard.md): the identities sort
  header is a real button (Tab, Enter, Space) whose name carries a hidden
  "sorted ascending/descending"; greenrack's HeaderCell takes no
  `aria-sort`, so the cell carries none until it gains one (PR #230).
- [t50](t50-reenable-returning-synced-app.md): the sync re-enables only
  the apps it disabled itself (`applications.disabled_by_sync`, migration
  0042, cleared by a trigger on any other change of `enabled`); an app a
  person switched off stays off, and apps the sync disabled before 0042
  stay disabled (PR #273).

## Handoff

2026-12-27, fold: steep-bud-revoked-cert-notice-reads-as-a-renewal closed
(PR #306, merged). Filed three open tickets within the Destination:
[chalky-cabin](chalky-cabin-cert-test-step-gives-per-platform-restart-and-re.md)
(the cert test step's per-platform steps, from the 2026-12-23 inbox line of
session 695a3ba6, which is now in this ticket), [gutsy-mirror](gutsy-mirror-check-the-revoked-notice-on-devices-with-a-real.md)
(the notice with a real revoked certificate through production, after the next
release) and [prime-tent](prime-tent-screen-reader-announces-the-email-only-reason-in.md)
(a screen reader announces the email-only reason). Open and ready: chalky-cabin,
gutsy-mirror, prime-tent, silky-dune.

2026-12-25, tick (finish event): `feat/one-invitation` (head `fda0cc87`, never
pushed, no PR) is held on the person and was not landed. Its plan
(`docs/plans/2026-12-23-one-invitation-email-role-extras.md` on that branch)
stops at its Handoff step 4, the preview Approve / Request changes / Hold
question, which the person has not been asked yet. The branch is 60 commits
behind `main`, and per the 2026-12-07 lesson, merging main means the review and
browser check run again on the new head. Five Clock-refactor files are still
uncommitted in `/Users/fredericrous/Developer/Perso/duro-app-wt-one-invitation`.
Leave them there: Handoff step 1 commits them. To resume, follow that plan's
Handoff steps 1–5 in that worktree, then bring the branch onto `main`.

2026-12-24, fold: clever-bay-app-overview-repeats-the-header-in-english closed
(PR #289, merged). Filed [silky-dune](silky-dune-grant-access-dialog-has-english-literals.md)
(the "Grant access" dialog has English literals, not covered by #289), within the
Destination. The previous session's four leftovers were not in the data this fold
read, so they were not filed. Open and ready: silky-dune.

2026-12-22, boundary: [t53](t53-sync-apps-size.md) closed (PR #275): `syncApps`
split into create, update and disable-sweep steps with no behaviour change; the
size warning is gone and the sync tests pass. Its answer leaves no open step.
The missing `claude-sonnet-5-6` price that refused its relais run
(`native_unpriced`) is already filed as relais follow-ups f296 and f295, so
nothing is filed here. Open and ready: t27, t37.

2026-12-22, boundary: [t51](t51-release-sync-marker-and-check.md) is held on
the person: `v1.73.5` is released, but the client certificate for
git.daddyshome.fr has expired, so homelab PR 2429 cannot be merged. The
renewal is homelab follow-ups t182; t51's Handoff has the resume steps, and
its plan is on its branch. Filed, within the Destination:
[t54](t54-chart-published-from-main-not-tag.md) (the chart is published from
`main`, not from the release tag). The web pod that stays not-ready after
losing a migration race is answered by t52 (PR #276): it now waits for the
lock. 1.73.5 predates that fix, so t51's plan still handles the race by hand.
Open and ready: t45, t48, t54.

2026-12-22, boundary: t50 closed (PR #273, not released yet). Filed, from
its leftovers, within the Destination:
[t51](t51-release-sync-marker-and-check.md) (release #273 and check the
marker in production, listing the disabled rows nothing will bring back),
[t52](t52-migration-runner-lock.md) (web and worker pods may run a migration
at once) and [t53](t53-sync-apps-size.md) (`syncApps` over the size limit).
The missing `claude-sonnet-5-6` price, which refused t50's relais run
(`native_unpriced`), is already relais follow-ups f296 (the person's) and
f295. Open and ready: t45, t48, t51, t52, t53.

2026-12-22, boundary: filed [t50](t50-reenable-returning-synced-app.md)
from homelab follow-ups t180 (PR #2404), within the Destination: a
sync-disabled app whose DashboardApp comes back is never re-enabled. Open and
ready: t45, t48, t50.

2026-12-15, boundary: t49 closed (PR #263): the plan review's span matcher
refuses any `$` in a backticked path, so it drops
`app/routes/cert.$revealToken.test.tsx`; name the directory until greenbelay
accepts it. Filed
[lemon-brush](lemon-brush-greenbelay-dollar-span-matcher.md) (the guard in
greenbelay's `path_in_span` should refuse `$` only where it starts shell
syntax), a tool defect filed here as t25 and t47 were; the driver routes it
to greenbelay. Open and ready as of that date: t45, t47, t48, lemon-brush.

2026-12-14, boundary: t46 closed (PR #258): a timed-out `waitFor` could leak
the visibility spy, and the hydration test's `console.error` spy had the same
shape; both restores now run in `finally`. Filed, from t46's Resolution:
[t47](t47-land-snapshot-rewrites-live-node-modules.md) (greengate's land
snapshot rewrote this checkout's `node_modules` links; the cause is in
greengate, filed here as t25 was),
[t48](t48-embedded-db-test-timeout-under-load.md) (a 30 s timeout under very
high load, unrelated to t46) and
[t49](t49-plan-review-dollar-filename.md) (the plan review does not recognise
a `$` file name). Open and ready: t45, t47, t48, t49.

2026-12-13, boundary: t32 closed (PR #230). Filed
[t45](t45-sort-headers-keyboard-siblings.md): the same click-only sort on
four other admin tables, within the Destination. t36 also closed (PR #227);
filed [t46](t46-reveal-test-mock-restore-on-timeout.md), within the
Destination: the implementation review of #227 flagged that a timed-out
`waitFor` skips the visibility spy's restore; not checked. Open and ready:
t45, t46.

2026-12-07, boundary: t29 to t36 and t38 to t43 closed (PRs #225 to #245;
homelab #1469, #1479, #1483, #1485).

- Filed 2026-12-07, within the Destination:
  [t44](t44-mailer-smtp-host-tls-fails.md) the mailer cannot open TLS to
  `SMTP_HOST` by name (found by t37; invite mail likely fails in production).
- Held on the person: [t37](t37-homelab-tls-verification-on.md), the
  signed-in checks (cert issue, admin revoke, OIDC login, invite mail); its
  Handoff lists the steps. Expect the invite mail to fail on t44's fault.
- The person's: [t27](t27-expired-cert-browser-test.md), the expired-cert
  test on their own devices; [t28](t28-authelia-renew-host-prototype.md)
  waits on it.
- Open and ready: t44.
- Lessons: a merge of main into a held UI branch changes its tree, so the
  preview, implementation review and browser check run again on the new
  head; a homelab PR held as trust-root merges only by a one-time lift of
  the approval rule, at the person's word, restored at once.

## Not yet specified

- The expired-cert renewal build (t20's sketch): its plan waits on Phase 5
  of `docs/plans/2026-11-25-gateway-enforces-client-cert-revocation.md` in
  homelab, on [t27](t27-expired-cert-browser-test.md) and on
  [t28](t28-authelia-renew-host-prototype.md). It includes marking
  already-expired rows revoked in `revokeAllForUser` and
  `listDueRevocations`.

## Out of scope

- Nothing.
