import * as SqlClient from "@effect/sql/SqlClient"
import { Effect } from "effect"

/**
 * The gitea-teams plugin is removed: Gitea is decommissioned and the plugin
 * no longer exists in the registry. Its connected systems are disabled and
 * their unfinished provisioning jobs are failed terminally (attempts 5, so the
 * worker's stale-retry loop never requeues them). Completed history and the
 * seeded gitea catalog rows stay as they are.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`
        UPDATE provisioning_jobs
        SET status = 'failed', attempts = 5, last_error = 'plugin removed'
        WHERE status IN ('pending', 'running', 'failed')
          AND connected_system_id IN (SELECT id FROM connected_systems WHERE plugin_slug = 'gitea-teams')
      `
      yield* sql`UPDATE connected_systems SET status = 'disabled', updated_at = NOW() WHERE plugin_slug = 'gitea-teams'`
    }),
  )
})
