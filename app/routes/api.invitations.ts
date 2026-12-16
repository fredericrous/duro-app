import { Effect } from "effect"
import type { Route } from "./+types/api.invitations"
import { requireApiAuth, requireScope } from "~/lib/api-auth.server"
import { AccessInvitationRepo } from "~/lib/governance/AccessInvitationRepo.server"
import { loadItemCatalog } from "~/lib/governance/invitation-items.server"
import { encodeItem, parseInvitationItems, toItemInput, type ItemKind } from "~/lib/governance/invitation-items"
import { runEffect } from "~/lib/runtime.server"

interface ItemBody {
  readonly applicationId?: unknown
  readonly roleId?: unknown
  readonly entitlementId?: unknown
}

const asText = (value: unknown): string => (typeof value === "string" ? value.trim() : "")

/** One JSON item, as the wire string the shared parser decodes; unusable shapes become an invalid string. */
function toWireItem(item: ItemBody): string {
  const applicationId = asText(item.applicationId)
  const roleId = asText(item.roleId)
  const entitlementId = asText(item.entitlementId)
  if (Boolean(roleId) === Boolean(entitlementId)) return ""
  const kind: ItemKind = roleId ? "role" : "ent"
  return encodeItem({ applicationId, kind, targetId: roleId || entitlementId })
}

/** The request's item list: `items[]`, or the legacy single `{applicationId, roleId|entitlementId}`. */
function wireItemsOf(body: { items?: unknown } & ItemBody): string[] {
  const list = Array.isArray(body.items) ? body.items : [body]
  return list.map((item) => toWireItem((item ?? {}) as ItemBody))
}

export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 })
  }

  try {
    const auth = await requireApiAuth(request)
    requireScope(auth, "invitations:create")

    const body = await request.json()
    const { invitedPrincipalId, message } = body
    if (!invitedPrincipalId) {
      return Response.json({ error: "Missing required field: invitedPrincipalId" }, { status: 400 })
    }

    const wireItems = wireItemsOf(body)
    const outcome = await runEffect(
      Effect.gen(function* () {
        const parsed = parseInvitationItems(wireItems, yield* loadItemCatalog(wireItems))
        if (!parsed.ok) return { ok: false as const, error: parsed.error }
        const repo = yield* AccessInvitationRepo
        const invitation = yield* repo.create({
          items: parsed.items.map(toItemInput),
          invitedPrincipalId,
          invitedBy: auth.principalId,
          message,
        })
        return { ok: true as const, invitation }
      }).pipe(Effect.orDie),
    )

    if (!outcome.ok) return Response.json({ error: outcome.error }, { status: 400 })
    return Response.json(outcome.invitation)
  } catch (err) {
    if (err instanceof Response) throw err
    return Response.json({ error: `Invitation creation failed: ${err}` }, { status: 500 })
  }
}
