import * as SqlClient from "@effect/sql/SqlClient"
import { Effect } from "effect"

/**
 * One revocation the sweeper gave up on, so the identities cert panel shows
 * its Retry in dev: bob's second certificate, `failed` after 20 attempts.
 * 20 is CertificateRepo's `MAX_REVOKE_ATTEMPTS`, written out: importing it
 * here would close a module cycle through client.server. Re-arming the row
 * (Retry) resets the count; the dev CA then completes it.
 */
export const seedDevAbandonedRevocation = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const now = new Date().toISOString()
    const expires = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString()
    yield* sql`
      INSERT INTO user_certificates (id, invite_id, user_id, username, email, serial_number, issued_at, expires_at,
                                     revoke_state, revoke_error, revoke_attempts)
      VALUES ('cert-aabbccdd00000006', 'invite-cert-aabbccdd00000006', 'bob', 'bob', 'bob@example.com',
              'aa:bb:cc:dd:00:00:00:06', ${now}, ${expires}, 'failed', 'vault 503 (dev seed)', 20)
      ON CONFLICT DO NOTHING
    `
    yield* Effect.log("dev seed: one abandoned revocation")
  })
