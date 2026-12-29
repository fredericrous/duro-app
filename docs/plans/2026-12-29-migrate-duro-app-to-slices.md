---
status: active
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

- [ ] Phase 1 — move only. A script moves files with `git mv` and rewrites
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
- [ ] Phase 2 — isolate. Four code moves break the crossings the files alone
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

## Verification

- Phase 1: `pnpm typecheck`, `pnpm test`, `pnpm build` → green, with the same
  test count as before the move.
- Phase 1: sorted CSS rules of the built bundle before and after → identical.
- Phase 1: `git grep -nE "app/(routes|components|hooks|lib)\b|~/(lib|components|hooks)/|[\"']routes/|['\"]\./routes/" -- . ':!docs'`
  → no hit; every relative and `~/` `vi.mock` specifier resolves to a file.
- Phase 2: `greenspotter check` → no finding, exit 0; a planted deep import from
  one slice into another → one `architecture.slice-isolation` finding.
- Phase 2: `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm format:check`,
  `pnpm build` and the CI smoke (`/health`) → green.
- Phase 2: the built client bundle holds no server module → build passes.
- Phase 2: every file in `app/shared/` has two consumers or falls in a kernel
  category ADR-0125 names; a single-owner file moves to its slice. The kernel's
  line count is recorded against the ADR's estimate of about 10k.
- Phase 2: unmocked parser tests: the device parser given `saveTheme`, and the
  preference parser given `revokeCert`, each → `Unsupported action`.
- Phase 2: `verify-duro-app` launch, doctor and drive (home, catalog, settings,
  admin, devices) → all pass.
- Phase 2: a signed-in POST of `intent=saveTheme` to `/devices` and of
  `intent=issueCert` to `/settings` → `Unsupported action`, nothing written;
  each on its own page → succeeds.
- After merge: main's CI run, its contract step included → success.
- Release (`tag-release`) and deploy, then `/health/ready` and the pages home,
  catalog, devices, settings and admin on the deployed version → all answer.
  Any failure → redeploy the previous tag.
- Rollback: revert the whole duro-app PR (`git revert -m 1 <merge sha>`, or the
  squash commit). No migration or data write is involved, and nothing deploys
  until a `v*` tag.

## Outcome

<!-- panel: repos=duro-app,decisions adds=contract reviewers=architect,backend,lang:typescript,platform,po body-sha=09960be9045a -->
