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

## Handoff

2026-11-20, boundary: t12 closed (`fix/verify-origin-suffix`).

- Done: [t12](t12-verify-origin-403.md): a verify run's admin
  mutations answer 200 from `127.0.0.1`; `features/admin.md` step 5
  drives a cert Revoke.
- Live state: nothing in flight.
- Next, in order: t14 to t17, filed 2026-11-22 from the greenrack
  sweep's inbox, all due 2026-12-05.
- [t18](t18-audit-actor-on-sub.md): filed 2026-11-26 from the
  cert-revocation Phase 1 inbox: align audit `actorId` on `auth.sub`.
- [t19](t19-tls-verification-off.md): filed 2026-11-26 from the
  cert-revocation Phase 2 checks: the chart sets
  `NODE_TLS_REJECT_UNAUTHORIZED=0` for every duro process.
- [t20](t20-renew-expired-cert.md): filed 2026-11-26 from the
  cert-revocation Phase 1 inbox: offer renewal for an expired, unrevoked
  cert, after the plan's Phase 5.
- [t21](t21-cert-row-dates-as-strings.md), [t22](t22-presented-cert-defect-log-and-small-button.md):
  filed 2026-11-28 from the revoked-cert-notice inbox lines. t20 gained
  the person's 14-day renewal rule.
- [t23](t23-revoke-user-actor-principal-id.md), [t24](t24-rearm-abandoned-revocation.md):
  filed 2026-11-28 from half-built-audit: `revokeUser`'s actor, and an
  admin re-arm for abandoned revocations.
- [t25](t25-hook-shim-greengate-skew.md): filed 2026-12-04 from the
  PR #209 land: the pre-push shim runs another worktree's greengate.
- Lessons: drive admin mutations through the brief's URL; `localhost`
  is no longer needed. A feature file's mutation step is what catches
  an origin or CSRF regression: GET journeys never send an Origin.

## Not yet specified

- The expired-cert renewal build (t20's sketch): its plan waits on Phase 5
  of `docs/plans/2026-11-25-gateway-enforces-client-cert-revocation.md` in
  homelab, on [t27](t27-expired-cert-browser-test.md) and on
  [t28](t28-authelia-renew-host-prototype.md). It includes marking
  already-expired rows revoked in `revokeAllForUser` and
  `listDueRevocations`.

## Out of scope

- Nothing.
