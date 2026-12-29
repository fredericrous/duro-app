import { redirect } from "react-router"
import type { Route } from "./+types/health.route"
import { config } from "~/shared/config.server"
import { runEffect } from "~/runtime.server"
import { presentedMatchesCert } from "~/slices/certificates/cert-reveal.server"

const MAX_EXPECT_LENGTH = 128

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
    // A serial is a short hex string: anything longer is not one, and costs no Effect work.
    const match =
      expect.length > MAX_EXPECT_LENGTH
        ? null
        : await runEffect(presentedMatchesCert(request.headers.get("x-forwarded-client-cert"), expect)).catch(
            (error: unknown) => {
              // The workflow logs its own failures; this is the runtime itself failing.
              // Never the XFCC or the serial: the message only.
              console.warn("health: the identity check could not run", error instanceof Error ? error.message : "")
              return null
            },
          )
    return Response.json(
      { status: "ok", match },
      { headers: { "Access-Control-Allow-Origin": config.inviteBaseUrl, "Cache-Control": "no-store" } },
    )
  }

  return Response.json({ status: "ok" }, { headers: { "Access-Control-Allow-Origin": config.inviteBaseUrl } })
}
