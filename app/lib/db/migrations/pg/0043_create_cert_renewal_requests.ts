import * as SqlClient from "@effect/sql/SqlClient"
import { Effect } from "effect"

/**
 * Expand step: the requests of renewal-by-possession (a client certificate
 * asking for its own successor). A new table, so the previous release never
 * reads or writes it.
 *
 * At most one live request per predecessor. The index predicate cannot use
 * now(), so the repo marks rows past `expires_at` as `expired` before it
 * inserts.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`
    CREATE TABLE IF NOT EXISTS cert_renewal_requests (
      id TEXT PRIMARY KEY,
      predecessor_serial TEXT NOT NULL,
      user_id TEXT NOT NULL,
      requester_ip TEXT,
      user_code TEXT NOT NULL,
      collect_secret_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('pending', 'approved', 'denied', 'collected', 'expired')),
      approved_at TIMESTAMPTZ,
      successor_serial TEXT
    )
  `
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_cert_renewal_requests_live
    ON cert_renewal_requests (predecessor_serial) WHERE state IN ('pending', 'approved')`
  yield* sql`CREATE INDEX IF NOT EXISTS idx_cert_renewal_requests_successor
    ON cert_renewal_requests (successor_serial)`
})
