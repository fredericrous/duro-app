import { useRouteLoaderData } from "react-router"
import { Duration, Effect } from "effect"
import type { Route } from "./+types/devices"
import { requireAuth } from "~/lib/auth.server"
import { runEffect } from "~/lib/runtime.server"
import { isOriginAllowed } from "~/lib/config.server"
import { CertificateRepo, type UserCertificate } from "~/lib/services/CertificateRepo.server"
import { findPendingClaim } from "~/lib/workflows/cert-reveal.server"
import { deviceBudget } from "~/lib/workflows/device-budget.server"
import { emailOnly, presentedCertStatus, presentedRevokedNotice } from "~/lib/workflows/presented-cert.server"
import { emailOnlyWhileRevoked, parseSettingsMutation, handleSettingsMutation } from "~/lib/mutations/settings"
import { Header } from "~/components/Header/Header"
import { DevicesSection } from "~/components/DevicesSection/DevicesSection"
import { PageShell } from "@greenharness/greenrack-ui"

export function meta() {
  return [{ title: "Devices - Duro" }]
}

export async function loader({ request }: Route.LoaderArgs) {
  const auth = await requireAuth(request)
  const xfcc = request.headers.get("x-forwarded-client-cert")
  // The certificate this device presented, when it is one of the user's own
  // and revoked: the page then says so and offers a new one.
  const presentedRevokedLookup = presentedRevokedNotice(xfcc, auth.user)
  const { budget, certificates, certificatesFailed, pendingClaim, pendingClaimFailed, presentedRevoked } =
    await runEffect(
      Effect.gen(function* () {
        const certRepo = yield* CertificateRepo
        const budget = yield* deviceBudget(auth.user!)
        // Unrevoked rather than valid: an expired certificate has to stay on
        // screen, because renewing it is the whole point of coming here.
        const listing = yield* certRepo.listUnrevoked(auth.user!).pipe(
          Effect.map((certificates) => ({ certificates, certificatesFailed: false })),
          Effect.catchAll((cause) =>
            Effect.logError("devices: listing certificates failed").pipe(
              Effect.annotateLogs({ cause: String(cause) }),
              Effect.as({ certificates: [] as UserCertificate[], certificatesFailed: true }),
            ),
          ),
        )
        const { certificates, certificatesFailed } = listing
        // Existence and expiry ONLY. The claim link is a bearer secret, so it
        // never rides a GET — the showClaimLink POST hands it over.
        const claim = yield* findPendingClaim(auth.user!).pipe(
          Effect.map((pendingClaim) => ({ pendingClaim, pendingClaimFailed: false })),
          Effect.catchAll((cause) =>
            Effect.logError("devices: checking for a pending claim failed").pipe(
              Effect.annotateLogs({ cause: String(cause) }),
              Effect.as({ pendingClaim: null, pendingClaimFailed: true }),
            ),
          ),
        )
        const { pendingClaim, pendingClaimFailed } = claim
        const presentedRevoked = yield* presentedRevokedLookup
        return { budget, certificates, certificatesFailed, pendingClaim, pendingClaimFailed, presentedRevoked }
      }),
    )
  return {
    email: auth.email,
    budget,
    certificates,
    certificatesFailed,
    pendingClaim,
    pendingClaimFailed,
    presentedRevoked,
  }
}

export async function action({ request }: Route.ActionArgs) {
  if (!isOriginAllowed(request.headers.get("Origin"))) {
    return Response.json({ error: "Invalid origin" }, { status: 403 })
  }
  const auth = await requireAuth(request)
  const formData = await request.formData()
  const parsed = parseSettingsMutation(formData as unknown as FormData, auth)
  if ("error" in parsed) return parsed
  // A device presenting its user's revoked certificate gets new-device links
  // by email only, whatever the form asked (emailOnlyWhileRevoked), and so does
  // one whose certificate status could not be told: this is a security rule,
  // so it fails closed. 6 s (above the CA fetch's own 5 s, so a dead Vault answers
  // `unknown` rather than racing it), not the page-load 300 ms: only a few writes pay it.
  const status = await runEffect(
    presentedCertStatus(request.headers.get("x-forwarded-client-cert"), auth.user, { timeout: Duration.seconds(6) }),
  )
  const mutation = emailOnly(status) ? emailOnlyWhileRevoked(parsed) : parsed
  return await runEffect(handleSettingsMutation(mutation).pipe(Effect.orDie))
}

export default function DevicesPage({ loaderData }: Route.ComponentProps) {
  const dashboardData = useRouteLoaderData("routes/dashboard") as { user?: string; isAdmin?: boolean } | undefined
  const user = dashboardData?.user ?? ""
  const isAdmin = dashboardData?.isAdmin ?? false

  return (
    <PageShell
      maxWidth="lg"
      header={<Header user={user} isAdmin={isAdmin} restricted={loaderData.presentedRevoked !== null} />}
    >
      <DevicesSection
        budget={loaderData.budget}
        certificates={loaderData.certificates}
        pendingClaim={loaderData.pendingClaim}
        certificatesFailed={loaderData.certificatesFailed}
        pendingClaimFailed={loaderData.pendingClaimFailed}
        presentedRevoked={loaderData.presentedRevoked}
      />
    </PageShell>
  )
}
