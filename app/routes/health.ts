import { redirect } from "react-router"
import type { Route } from "./+types/health"
import { config } from "~/lib/config.server"
import { runEffect } from "~/lib/runtime.server"
import { presentedMatchesCert } from "~/lib/workflows/cert-reveal.server"

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url)
  const returnTo = url.searchParams.get("return")

  if (returnTo && returnTo.startsWith(config.inviteBaseUrl)) {
    throw redirect(returnTo)
  }

  // Opt-in identity mode (/health?expect=<serial>): does the certificate this
  // device presented match the one a claim page delivers? Plain /health stays
  // the liveness answer it has always been. `match` is true | false | null
  // (null: could not be verified). The presented serial is never echoed.
  const expect = url.searchParams.get("expect")
  if (expect !== null) {
    const match = await runEffect(presentedMatchesCert(request.headers.get("x-forwarded-client-cert"), expect)).catch(
      () => null,
    )
    return Response.json(
      { status: "ok", match },
      { headers: { "Access-Control-Allow-Origin": config.inviteBaseUrl, "Cache-Control": "no-store" } },
    )
  }

  return Response.json({ status: "ok" }, { headers: { "Access-Control-Allow-Origin": config.inviteBaseUrl } })
}
