import { Effect } from "effect"
import type { Route } from "./+types/api.catalog.route"
import { runEffect } from "~/runtime.server"
import { PrincipalRepo } from "~/shared/governance/PrincipalRepo.server"
import { loadAppsCatalogForPrincipal, type AppCatalogEntry } from "./apps-catalog.server"

// On-demand catalog endpoint for the Header dialog. The catalog used to live
// on the dashboard layout loader and fired on every page navigation; this
// endpoint replaces that broad-cast load with a per-action fetch (the dialog
// calls fetcher.load("/api/catalog") when it opens).
export async function loader({ request }: Route.LoaderArgs) {
  const { requireAuth } = await import("~/shared/auth.server")
  const auth = await requireAuth(request)

  if (!auth.sub) {
    return Response.json({ apps: [] as AppCatalogEntry[] })
  }

  const apps = await runEffect(
    Effect.gen(function* () {
      const repo = yield* PrincipalRepo
      const principal = yield* repo.findByExternalId(auth.sub!)
      if (!principal) return [] as AppCatalogEntry[]
      return yield* loadAppsCatalogForPrincipal(principal.id)
    }).pipe(Effect.catchAll(() => Effect.succeed([] as AppCatalogEntry[]))),
  )

  return Response.json({ apps })
}
