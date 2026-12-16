import * as SqlClient from "@effect/sql/SqlClient"
import { Effect } from "effect"

/**
 * Expand step: an access invitation becomes a container of (application, role |
 * entitlement) items, one grant per item. The legacy single-target columns on
 * `access_invitations` stay and are filled from the first item, so readers that
 * still look at them keep working. Every existing invitation is backfilled as
 * one item carrying its `grant_id`. Re-running is safe: a backfilled invitation
 * is skipped.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`
    CREATE TABLE IF NOT EXISTS access_invitation_items (
      id TEXT PRIMARY KEY DEFAULT gen_random_uuid(),
      invitation_id TEXT NOT NULL REFERENCES access_invitations(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      application_id TEXT NOT NULL REFERENCES applications(id),
      role_id TEXT REFERENCES roles(id),
      entitlement_id TEXT REFERENCES entitlements(id),
      resource_id TEXT REFERENCES resources(id),
      grant_id TEXT REFERENCES grants(id),
      CONSTRAINT access_invitation_items_one_target CHECK ((role_id IS NULL) <> (entitlement_id IS NULL)),
      CONSTRAINT access_invitation_items_unique_target
        UNIQUE NULLS NOT DISTINCT (invitation_id, role_id, entitlement_id, resource_id)
    )
  `
  yield* sql`CREATE INDEX IF NOT EXISTS idx_access_invitation_items_invitation ON access_invitation_items(invitation_id, position)`
  yield* sql`CREATE INDEX IF NOT EXISTS idx_access_invitation_items_application ON access_invitation_items(application_id)`
  yield* sql`
    INSERT INTO access_invitation_items (invitation_id, position, application_id, role_id, entitlement_id, resource_id, grant_id)
    SELECT ai.id, 0, ai.application_id, ai.role_id, ai.entitlement_id, ai.resource_id, ai.grant_id
    FROM access_invitations ai
    WHERE (ai.role_id IS NULL) <> (ai.entitlement_id IS NULL)
      AND NOT EXISTS (SELECT 1 FROM access_invitation_items i WHERE i.invitation_id = ai.id)
  `
})
