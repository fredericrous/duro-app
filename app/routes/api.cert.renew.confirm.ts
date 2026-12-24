import { Effect } from "effect"
import type { Route } from "./+types/api.cert.renew.confirm"
import { runEffect } from "~/lib/runtime.server"
import { confirmRenewal } from "~/lib/workflows/cert-renew-by-possession.server"

export async function action({ request }: Route.ActionArgs): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 })
  }
  const outcome = await runEffect(
    confirmRenewal({
      gatewayKey: request.headers.get("x-duro-gateway-key"),
      xfcc: request.headers.get("x-forwarded-client-cert"),
    }).pipe(Effect.orDie),
  )
  const headers = { "Cache-Control": "no-store" }
  switch (outcome._tag) {
    case "Unauthorized":
      return Response.json({ error: "unauthorized" }, { status: 401, headers })
    case "Revoked":
      return Response.json({ status: "revoked" }, { status: 200, headers })
    case "RevocationPending":
      return Response.json({ status: "revocation_pending" }, { status: 202, headers })
    case "Expired":
      return Response.json({ status: "predecessor_expired" }, { status: 200, headers })
  }
}
