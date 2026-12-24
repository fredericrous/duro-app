import { Effect } from "effect"
import type { Route } from "./+types/api.cert.renew.$id"
import { runEffect } from "~/lib/runtime.server"
import { collectRenewal } from "~/lib/workflows/cert-renew-by-possession.server"

export async function loader({ request, params }: Route.LoaderArgs): Promise<Response> {
  const outcome = await runEffect(
    collectRenewal(
      { gatewayKey: request.headers.get("x-duro-gateway-key"), xfcc: request.headers.get("x-forwarded-client-cert") },
      params.id,
      request.headers.get("x-renewal-secret"),
    ).pipe(Effect.orDie),
  )
  const headers = { "Cache-Control": "no-store" }
  switch (outcome._tag) {
    case "Unauthorized":
      return Response.json({ error: "unauthorized" }, { status: 401, headers })
    case "Pending":
      return Response.json({ status: "pending" }, { status: 202, headers: { ...headers, "Retry-After": "5" } })
    case "Gone":
      return Response.json({ error: outcome.reason }, { status: 410, headers })
    case "Cooldown":
      return Response.json(
        { error: "cooldown", nextAvailable: outcome.nextAvailable.toISOString() },
        { status: 409, headers },
      )
    case "IssueFailed":
      return Response.json({ error: "issue_failed" }, { status: 500, headers })
    case "Issued": {
      const { serial, notAfter, certificate, privateKey, caChain, nextDueDate } = outcome
      return Response.json(
        {
          serial,
          notAfter: notAfter.toISOString(),
          certificate,
          privateKey,
          caChain,
          nextDueDate: nextDueDate.toISOString(),
        },
        { status: 201, headers },
      )
    }
  }
}
