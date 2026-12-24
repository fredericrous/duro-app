import { Effect } from "effect"
import type { Route } from "./+types/api.cert.renew"
import { runEffect } from "~/lib/runtime.server"
import { requestRenewal } from "~/lib/workflows/cert-renew-by-possession.server"

/** The address the edge saw: a client can prepend to x-forwarded-for, not append past the gateway. */
function requesterIp(request: Request): string | null {
  const external = request.headers.get("x-envoy-external-address")
  if (external) return external
  return request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || null
}

export async function action({ request }: Route.ActionArgs): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 })
  }
  const outcome = await runEffect(
    requestRenewal(
      { gatewayKey: request.headers.get("x-duro-gateway-key"), xfcc: request.headers.get("x-forwarded-client-cert") },
      requesterIp(request),
    ).pipe(Effect.orDie),
  )
  const headers = { "Cache-Control": "no-store" }
  switch (outcome._tag) {
    case "Unauthorized":
      return Response.json({ error: "unauthorized" }, { status: 401, headers })
    case "NotDue":
      return Response.json({ error: "not_due", dueDate: outcome.dueDate.toISOString() }, { status: 409, headers })
    case "Cooldown":
      return Response.json(
        { error: "cooldown", nextAvailable: outcome.nextAvailable.toISOString() },
        { status: 409, headers },
      )
    case "RequestPending":
      return Response.json(
        { error: "request_pending", expiresAt: outcome.expiresAt.toISOString() },
        { status: 409, headers },
      )
    case "Created": {
      const { requestId, collectSecret, approveUrl, userCode, expiresAt } = outcome
      return Response.json(
        { requestId, collectSecret, approveUrl, userCode, expiresAt: expiresAt.toISOString() },
        { status: 202, headers },
      )
    }
  }
}
