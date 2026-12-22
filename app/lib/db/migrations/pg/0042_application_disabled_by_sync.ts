import * as SqlClient from "@effect/sql/SqlClient"
import { Effect } from "effect"

/**
 * Expand step: remember which applications the app sync disabled, so it can
 * enable them again when their DashboardApp comes back. Defaults to false, so a
 * row disabled before this migration stays disabled.
 *
 * The trigger clears the marker on any change of `enabled` that does not set the
 * marker itself. It covers the previous release's writes, which do not know the
 * column, during a rollout or after a rollback.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`ALTER TABLE applications ADD COLUMN IF NOT EXISTS disabled_by_sync BOOLEAN NOT NULL DEFAULT FALSE`
  yield* sql`
    CREATE OR REPLACE FUNCTION applications_clear_disabled_by_sync() RETURNS trigger AS $$
    BEGIN
      IF NEW.enabled IS DISTINCT FROM OLD.enabled
        AND NEW.disabled_by_sync IS NOT DISTINCT FROM OLD.disabled_by_sync THEN
        NEW.disabled_by_sync := FALSE;
      END IF;
      RETURN NEW;
    END
    $$ LANGUAGE plpgsql
  `
  yield* sql`DROP TRIGGER IF EXISTS applications_disabled_by_sync ON applications`
  yield* sql`
    CREATE TRIGGER applications_disabled_by_sync BEFORE UPDATE ON applications
    FOR EACH ROW EXECUTE FUNCTION applications_clear_disabled_by_sync()
  `
})
