import { Effect } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { Outlet, redirect } from "react-router"
import type { Route } from "./+types/dashboard.route"
import { requireAuth } from "~/shared/auth.server"
import { checkAuthDecision } from "~/shared/auth-decision.server"
import { isFirstRun } from "~/shared/governance/bootstrap.server"
import { runEffect } from "~/runtime.server"
import { PrincipalRepo } from "~/shared/governance/PrincipalRepo.server"
import { PreferencesRepo } from "~/shared/services/PreferencesRepo.server"
import { CertificateRepo } from "~/shared/services/CertificateRepo.server"
import { expiryStatus } from "~/shared/cert-status"
import { DisplayPrefsProvider } from "~/shared/hooks/useDisplayFormat"
import { LinkTargetProvider } from "~/shared/hooks/useLinkTarget"
import { DEFAULT_LINK_TARGET_MODE } from "~/shared/link-target"

export async function loader({ request }: Route.LoaderArgs) {
  // First-run shortcut: if there are no human users yet, send the visitor
  // to the setup wizard before the OIDC redirect that requireAuth would
  // otherwise trigger. The /admin/setup route is mounted as a sibling of
  // this layout so the redirect cannot loop.
  if (await runEffect(isFirstRun)) {
    throw redirect("/admin/setup")
  }
  const auth = await requireAuth(request)
  const adminDecision = await checkAuthDecision({ auth, application: "duro", action: "admin" })

  // Resolve the governance principal id once for descendants that need it
  // (mostly /requests). The catalog itself moved to per-route loaders + the
  // GET /api/catalog endpoint so it doesn't fire on every navigation.
  let currentPrincipalId: string | null = null
  if (auth.sub) {
    currentPrincipalId = await runEffect(
      Effect.gen(function* () {
        const repo = yield* PrincipalRepo
        const principal = yield* repo.findByExternalId(auth.sub!)
        return principal?.id ?? null
      }).pipe(
        Effect.catchAll((e) =>
          Effect.logWarning("dashboard principal load failed", { error: String(e) }).pipe(
            Effect.as<string | null>(null),
          ),
        ),
      ),
    )
  }

  // Count the items awaiting the user on their "My requests" page — their own
  // in-flight requests plus invitations still open for them — so the header can
  // badge the link and nudge them back to read it. Cheap raw-SQL counts; the
  // badge self-clears as requests are decided and invitations are answered.
  let openRequestItems = 0
  if (currentPrincipalId) {
    openRequestItems = await runEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const [reqs, invs] = yield* Effect.all([
          sql`SELECT count(*)::int AS n FROM access_requests
              WHERE requester_id = ${currentPrincipalId} AND status = 'pending'`,
          sql`SELECT count(*)::int AS n FROM access_invitations
              WHERE invited_principal_id = ${currentPrincipalId} AND status = 'pending'
                AND (expires_at IS NULL OR expires_at > now())`,
        ])
        const n = (r: readonly unknown[]) => ((r[0] as { n?: number } | undefined)?.n ?? 0) as number
        return n(reqs) + n(invs)
      }).pipe(Effect.catchAll(() => Effect.succeed(0))),
    )
  }

  // The user's presentation preferences, read once for the whole dashboard
  // tree: how timestamps render (useDisplayFormat) and how links that leave Duro
  // open (useLinkTarget). Batched into a single runEffect
  // because they are two columns of the same one-row lookup. Falls back to the
  // client/locale defaults and same-tab when unset or on error.
  const userPrefs = await runEffect(
    Effect.gen(function* () {
      const prefs = yield* PreferencesRepo
      const display = yield* prefs.getDisplayPrefs(auth.user!)
      const linkTargetMode = yield* prefs.getLinkTargetMode(auth.user!)
      return { ...display, linkTargetMode }
    }),
  ).catch(() => ({ timezone: null, timeFormat: null, linkTargetMode: DEFAULT_LINK_TARGET_MODE }))

  // Certificates that are expired or expire within a week, so the header can
  // badge "Devices". A cert lapsing is the one piece of account upkeep nobody
  // goes looking for — unbadged, the first sign of it is being locked out.
  let certAlerts = 0
  if (auth.user) {
    certAlerts = await runEffect(
      Effect.gen(function* () {
        const certRepo = yield* CertificateRepo
        const certs = yield* certRepo.listUnrevoked(auth.user!)
        return certs.filter((c) => {
          const status = expiryStatus(c.expiresAt)
          return status === "expired" || status === "imminent"
        }).length
      }).pipe(Effect.catchAll(() => Effect.succeed(0))),
    )
  }

  return {
    user: auth.user,
    email: auth.email,
    groups: auth.groups,
    isAdmin: adminDecision.allow,
    currentPrincipalId,
    openRequestItems,
    certAlerts,
    timezone: userPrefs.timezone,
    timeFormat: userPrefs.timeFormat,
    linkTargetMode: userPrefs.linkTargetMode,
  }
}

export default function DashboardLayout({ loaderData }: Route.ComponentProps) {
  return (
    <DisplayPrefsProvider value={{ timezone: loaderData.timezone, timeFormat: loaderData.timeFormat }}>
      <LinkTargetProvider value={loaderData.linkTargetMode}>
        <Outlet />
      </LinkTargetProvider>
    </DisplayPrefsProvider>
  )
}
