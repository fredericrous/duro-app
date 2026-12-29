import { Effect } from "effect"
import { errorMessage } from "~/shared/error-message"
import { AppSyncService } from "~/shared/governance/AppSyncService.server"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AdminApplicationsMutation = { intent: "syncFromCluster" }

export type AdminApplicationsResult = { success: true; message: string } | { error: string }

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

export function handleAdminApplicationsMutation(mutation: AdminApplicationsMutation) {
  return Effect.gen(function* () {
    switch (mutation.intent) {
      case "syncFromCluster": {
        const syncService = yield* AppSyncService
        const result = yield* syncService.syncFromCluster()
        return {
          success: true as const,
          message:
            `Synced ${result.total} apps: ${result.created} created, ${result.updated} updated, ${result.disabled} disabled` +
            (result.disableRefused
              ? `; refused to disable ${result.disableRefused} at once (the operator list looks wrong, check it)`
              : ""),
        }
      }
    }
  }).pipe(
    Effect.catchAll((e) => {
      const message = errorMessage(e, "Operation failed")
      return Effect.succeed({ error: message } as AdminApplicationsResult)
    }),
  )
}

// ---------------------------------------------------------------------------
// FormData parser
// ---------------------------------------------------------------------------

export function parseAdminApplicationsMutation(formData: FormData): AdminApplicationsMutation | { error: string } {
  const intent = formData.get("intent") as string

  switch (intent) {
    case "syncFromCluster": {
      return { intent }
    }

    default:
      return { error: "Unknown action" }
  }
}
