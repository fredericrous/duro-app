import * as SqlClient from "@effect/sql/SqlClient"
import { Effect } from "effect"

/**
 * Expand step: a provisioning job for a group grant carries the member it acts
 * on, so a revoke after the membership rows are gone still knows whom to remove.
 * Nullable and unreferenced by older code, which keeps inserting rows without
 * it. A null value means the grant's own principal is the target.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`ALTER TABLE provisioning_jobs ADD COLUMN IF NOT EXISTS member_principal_id TEXT REFERENCES principals(id)`
})
