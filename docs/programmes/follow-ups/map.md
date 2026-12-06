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

## Handoff

2026-12-06, boundary: t24 closed (PR #218, merged b86f287).

- Done: [t24](t24-rearm-abandoned-revocation.md).
- Filed 2026-12-06 from the t24 reviews and verification, within the
  Destination:
  [t29](t29-revoke-result-lost-on-panel-close.md) a Revoke result lost
  when the admin panel closes mid-request;
  [t30](t30-revoke-pending-expiry-in-sql.md) `markRevokePending` has no
  expiry predicate (the reveal-link path re-arms an expired row);
  [t31](t31-batch-revoke-reports-skipped.md) batch counts for expired and
  skipped serials;
  [t32](t32-identities-sort-header-keyboard.md) the sort header is not
  keyboard-reachable;
  [t33](t33-revocation-ui-lows.md) the revocation UI lows;
  [t34](t34-revocation-result-types.md) the result-type lows;
  [t35](t35-abandoned-alert-description.md) the homelab alert still says
  nothing retries (repo homelab);
  [t36](t36-reveal-token-test-flake.md) a `cert.$revealToken` test flake
  under load.
- Still open from before: t14 to t17 and t19 (due 2026-12-05, overdue),
  t27 (the person's devices), t28. t20, t22 and t26 are closed; their
  worktrees are left to tear down.

## Not yet specified

- The expired-cert renewal build (t20's sketch): its plan waits on Phase 5
  of `docs/plans/2026-11-25-gateway-enforces-client-cert-revocation.md` in
  homelab, on [t27](t27-expired-cert-browser-test.md) and on
  [t28](t28-authelia-renew-host-prototype.md). It includes marking
  already-expired rows revoked in `revokeAllForUser` and
  `listDueRevocations`.

## Out of scope

- Nothing.
