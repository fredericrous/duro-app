---
status: done
branch: prog/vertical-slices/still-fire-migrate-duro-app-to-slices
repos: [duro-app, decisions]
adrs: [ADR-0125]
ticket: decisions:vertical-slices/still-fire-migrate-duro-app-to-slices
plan-id: p-01MB1J6YA7F4RR6N6MQDV3XGWT
---

# Migrate duro-app to slices

## Review panel

📍 duro-app, decisions · 3 phases · 1 merge candidate · next: Phase 1, the move. Panel: architect, backend, lang:typescript, platform, po (sonnet-5-6).
**Verdicts:** 4 approve-with-changes, 1 approve; 5 carried; words 936 → 1156 (×1.24).
👉 **Decide:** none — approve if one duro-app PR, move commit first, is small enough to review.
📄 Full reviews: [reviews](2026-12-29-migrate-duro-app-to-slices.reviews.md)
**Changed by review:** ci.yml migration filter and pglite path move too; layouts go to `shared/`; release and observe added. codex (gpt-6-astra): approve-with-changes, 3 carried.

## Picture

```
before                  after
app/                    app/
  routes/     --+         slices/<noun>/  routes, UI, logic, tests
  components/ --+-->                      index.ts, index.server.ts
  hooks/        |         shared/         db, auth, governance, shell UI
  lib/        --+         shell/          health (roots)
                          worker/         unchanged (root)
                          runtime.server.ts, app-layer.server.ts (roots)

slices --> a peer's index --> shared    (shared never imports a slice)
```

The four directories by file kind become slices over one shared kernel.

## Goal

duro-app's `app/` is organised by slices on main, as ADR-0125
(`code.web-app-layout`) decides, and `greenspotter check` holds the slice
contract in CI. No user-visible behaviour changes.

Ticket goal G3: duro-app is organised by slices on main, with its slice contract
green in CI.

## Non-goals

- The AGENTS.md "how to add a slice" section (ticket "How an agent adds a slice").
- `domain/` and `adapters/` directories inside a slice, and any redesign of a
  service or a component.
- Splitting large files. A size warning stays a warning.
- Any other repository's migration (programme N1).

## Code review

- duro-app: backend, react, lang:typescript, platform
- decisions: none — markdown only

## Behaviour

Same pages, same URLs, same redirects, same API answers, same built CSS rules.
One narrow difference: `/devices` accepts only the certificate intents and
`/settings` only the preference intents. Today both accept both, and no page
posts across. A crafted or stale cross post gets `Unsupported action`.

### Where each file goes

Slices (route modules become `<name>.route.tsx` or `.route.ts`; flat):

| Slice                  | What moves there                                                                                                                                                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `certificates`         | CertCheck, CertGate, CertInstallSteps, CertWizard, UnsupportedBrowser, DevicesSection; cert and device libs (not `cert-status` or `client-cert`, which are kernel); CertManager, renewal repo, CRL and Vault services; cert workflows; routes `cert.*`, `devices`, `api.cert.*`, `settings.certificate` |
| `invitations`          | InvitationItemPicker, InvitePasswordReveal, DevToolbar, scratch hook; invite workflows and mutations; stalwart webhook; routes `invite*`, `reinvite`, `admin.invites`, `admin.invitations`, `api.invitations`, `api.admin.invites`, `api.stalwart.delivery`                                             |
| `identities`           | identity and user tables, revoke dialogs, the cert side panel; routes `admin.identities`, `admin.users`, `admin.principals*`, `api.admin.groups`                                                                                                                                                        |
| `applications`         | AppOverview, ApprovalGates, ReadinessBadge, AnimatedNumber, approval policy; application mutations; routes `admin.applications*`                                                                                                                                                                        |
| `plugins`              | routes `admin.plugins*`                                                                                                                                                                                                                                                                                 |
| `catalog`              | AppCard, AppGrid, AppSearchBar, NoAccess, RequestAccess\*, Icon, apps and search libs; routes `home`, `catalog`, `api.catalog`                                                                                                                                                                          |
| `access-requests`      | request workflow and mutations; routes `admin.access-requests*`, `requests`, `api.access-requests`                                                                                                                                                                                                      |
| `grants`               | QuickGrantDialog, grant naming, group mapping repo; routes `admin.grants*`, `admin.group-mappings`, `admin.authz-playground`, `api.authz.*`, `api.grants.export`, `api.principals.$id.grants`                                                                                                           |
| `overview`             | ExpiringSoon, RecentActivity, GovernanceHygiene, dashboard stats; route `admin.dashboard`                                                                                                                                                                                                               |
| `api-keys`, `git-keys` | their section, mutations, client, settings route                                                                                                                                                                                                                                                        |
| `preferences`          | preference mutations; routes `settings._index`, `settings.security`                                                                                                                                                                                                                                     |
| `activity`             | user activity; routes `settings.activity`, `admin.audit`                                                                                                                                                                                                                                                |
| `recovery`             | recovery repo and workflow; routes `recover`, `admin.recovery`                                                                                                                                                                                                                                          |
| `setup`                | bootstrap workflow; routes `setup`, `admin.setup`, `api.bootstrap-invite`                                                                                                                                                                                                                               |

`app/shared/`: everything else from `lib/`, `components/` and `hooks/`, with
`lib/` dropped from the path (`lib/db` → `shared/db`), and routes
`auth.callback`, `auth.logout`, `welcome`.
`app/shared/layouts/`: the `dashboard`, `admin`, `settings` layouts, which read
from no slice.
Roots: `shell/` (the health routes), `worker/`, `root.tsx`, `routes.ts`, the entry files,
`runtime.server.ts`, `app-layer.server.ts`.

## Phases

- [x] Phase 1 — move only. A script moves files with `git mv` and rewrites
      import specifiers, `vi.mock` paths, `./+types/…` imports and route ids
      (`"routes/dashboard"` → `"shared/layouts/dashboard.route"`). `app/routes.ts`,
      `postcss.config.js` (its include globs name the old directories),
      `vitest.config.ts` (coverage exclusions), `app/test/global-setup.ts`,
      `eslint.config.js`, `.github/workflows/ui-handoff.yml`,
      `.github/workflows/ci.yml` (the `migrations` paths filter becomes
      `app/shared/db/migrations/**` and `app/shared/db/client.server.ts`),
      `.claude/skills/verify-duro-app/SKILL.md`, `CLAUDE.md` follow, as does the string-built worker path in `pglite-pool.ts`
      (`"app", "lib", "db"` becomes `"app", "shared", "db"`). One commit,
      typecheck and tests green.
- [x] Phase 2 — isolate. Four code moves break the crossings the files alone
      cannot: `app/shared/pending-cert-invite.server.ts`
      (`resolvePendingCertInvite` out of the invite workflow, so auth stays in the
      kernel; presented-cert, client-cert, ClientCaTrust, InviteRepo and
      CertRevealRepo are kernel, as are `CertificateRepo` and `cert-status`);
      `app/slices/certificates/resend-cert.server.ts` (`resendCert`);
      `app/slices/certificates/device-mutations.ts` split from
      `app/slices/preferences/mutations.ts`; `app/shared/components/admin-side-panel.ts`
      (the `admin` layout's context). Then `index.ts` / `index.server.ts` per slice a
      peer imports, `[[architecture.slices]]` in `greenspotter.toml`, and a CI step in
      `.github/workflows/ci.yml` (greenspotter 0.25.0 and ast-grep 0.51.0, pinned by
      sha256). One or two commits.
- [ ] Phase 3 — record. In decisions:
      `docs/adr/0125-a-web-app-is-organised-as-slices.md` gains the pilot outcome
      (PR count, crossings removed, kernel size, what the rule got wrong), and the
      ticket file gets its Resolution. A second PR, after duro-app's merge.

## Decision log

- 2026-12-29 — One duro-app PR with ordered commits (move, then isolate), not
  several PRs: a tree half-moved on main would conflict twice with every open
  branch, and the move commit reviews as renames.
- 2026-12-29 — Contract-less intermediate commits are fine: the slices unit is
  declared in the commit that makes it green.
- 2026-12-29 — CI paths, coverage globs and verify hashes move here although
  "Update duro-app CI paths and coverage globs for slices" names them: without
  them this merge would drop CSS, skew coverage or leave the verify skill stale.
- 2026-12-29 — The CI step sits in `build-and-test`, which in mode `rnd` runs on
  each merge to main, not on the PR; the blocking `greenspotter-check` gate runs at
  pre-commit on staged files, so a whole-tree `greenspotter check` is run on the
  PR head before merge.
- 2026-12-29 — Open branches that touch moved files (`feat/one-invitation`,
  `t45`, `t51`; their owners are gone) rebase through git's rename detection.
- 2026-12-29 — The admin side panel move was first skipped (the layout in
  `shared/` made the import legal), then done after review.
- 2026-12-29 — The CI step was not run on linux/amd64 (no docker on this host).
  Checked instead: the three asset hashes, the archive member paths, public
  repositories, and a planted violation with the local binaries. The first run
  on main is watched.
- 2026-12-29 — CI pins greentopo 3.0.0, the `adr` job's pin, not the latest.
- 2026-12-29 — The UI handoff filter narrows to `.tsx` and `.css`: the slices
  and the kernel now hold server code that needs no mockup.
- 2026-12-29 — The move commit set `pre-commit-lint-js` to warn: its 11
  warnings existed already and the rename put them all in the staged set.
- 2026-12-29 — Phase 2 ran through relais (accepted, one attempt, $1.82); the
  move and the review fixes were done in the session.
- 2026-12-29 — The vendored decisions pack was refreshed: it lacked ADR-0125.

## Implementation review

- implementation-review (opus): approve-with-changes; all fixed over two Deltas and a confirming one. 187k, 119 s.
- backend, react, lang:typescript (sonnet): approve; findings fixed. 163k, 127k, 172k.
- platform (sonnet): approve-with-changes; findings fixed, the unrun CI step recorded above. 170k, 89 s.
- Release fix, 2026-12-30: all five seats; dead waivers removed; delta approve. 418k, 244 s.

## Verification

Run on 2026-12-29. "Before" is ece83a09, "after" the tree pushed.

- `pnpm exec vitest run --coverage` → green, no file lost from coverage.
  Before: 202 files, 2160 tests, lines 83.74%. After the move alone: two
  relative paths broke two files, fixed. Final: 205 files, 2171 tests, lines
  83.74%, thresholds unchanged. Through the rename map, no covered file lost.
- Built CSS → same rules. The move changed only the order of two independent
  `@property` declarations; every other line is in the same order.
- Old-path search → only `app/routes.ts`, which stays.
- `greenspotter check app` → exit 0. At the move commit with the contract: 27
  slice findings and one certificates↔invitations cycle. A planted deep import
  → exit 1, `architecture.slice-isolation`.
- `pnpm typecheck`, `lint`, `format:check`, `build`, `/health` → green.
- `verify-duro-app` launch, doctor, drive (home, catalog, settings, admin) →
  all passed. `browser-check` on seven pages → styled, no console or network
  error, catalog search and client-side navigation work.
- Signed-in posts: `saveTheme` to `/devices` and `issueCert` to `/settings` →
  `Unsupported action`; theme and language on `/settings` → redirect saved;
  `renameCert` on `/devices` → handled (`notFound` for a made-up serial).
- Kernel: no single-slice file outside `db/`, `routes/` and `layouts/`.
  13,080 lines without migrations (ADR-0125 expected about 10k); the plugin
  host is 1,900 of them.
- After merge (checked on the pull request and main): CI, the contract step,
  release and deploy.
- 2026-12-30 — CI and the contract step passed on d923ef69. The release audit
  refused `v1.73.8`: `node-forge` 1.4.4 got high advisories on 2026-12-27.
  A second pull request moves it to 1.6.0, an exception to the one-PR
  decision above, so the release can be cut. On 1.6.0 `pnpm audit --prod`
  reports no advisory at all, and typecheck, tests and build are green;
  `VaultPki.server.test.ts` "issues a fresh cert + writes the P12 secret
  when none exists" issues and writes a real P12 and passes. All three
  waivers were dead and are removed: node-forge (patched), braces
  (GHSA-vfj7-8cjw-p6xm withdrawn 2026-10-23), `@effect/platform` (patched
  version installed, expired 2026-12-19).

## Outcome

15 slices over `app/shared/`. 17 imports cross slices, all through an entry.
One duro-app pull request for the migration, one more for the release.

<!-- panel: repos=duro-app,decisions adds=contract reviewers=architect,backend,lang:typescript,platform,po body-sha=09960be9045a -->
