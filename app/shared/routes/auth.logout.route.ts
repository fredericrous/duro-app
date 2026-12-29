import { redirect } from "react-router"
import type { Route } from "./+types/auth.logout.route"
import { clearSessionCookie } from "~/shared/session.server"
import { runEffect } from "~/runtime.server"
import { OidcClient } from "~/shared/services/OidcClient.server"
import { Effect } from "effect"

export async function loader(_args: Route.LoaderArgs) {
  const endSessionUrl = await runEffect(
    Effect.gen(function* () {
      const oidc = yield* OidcClient
      return yield* oidc.getEndSessionUrl()
    }).pipe(Effect.orDie),
  )
  const postLogoutUri = new URL(process.env.OIDC_REDIRECT_URI!).origin

  const logoutUrl = new URL(endSessionUrl)
  logoutUrl.searchParams.set("post_logout_redirect_uri", postLogoutUri)

  throw redirect(logoutUrl.toString(), {
    headers: { "Set-Cookie": clearSessionCookie() },
  })
}
