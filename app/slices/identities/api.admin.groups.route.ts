import { Effect } from "effect"
import type { Route } from "./+types/api.admin.groups.route"
import { requireApiAuth, requireScope } from "~/shared/api-auth.server"
import { UserManager } from "~/shared/services/UserManager.server"
import { runEffect } from "~/runtime.server"

export async function loader({ request }: Route.LoaderArgs) {
  try {
    const auth = await requireApiAuth(request)
    requireScope(auth, "invites:create")

    const groups = await runEffect(
      Effect.gen(function* () {
        const um = yield* UserManager
        return yield* um.getGroups
      }).pipe(Effect.orDie),
    )

    return Response.json({
      groups: groups.map((g) => ({ id: g.id, name: g.displayName })),
    })
  } catch (err) {
    if (err instanceof Response) throw err
    return Response.json({ error: `Failed to list groups: ${err}` }, { status: 500 })
  }
}
