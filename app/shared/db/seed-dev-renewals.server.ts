import * as SqlClient from "@effect/sql/SqlClient"
import { Effect } from "effect"

/** The `dev` user's seeded certificate (`seed-dev.server.ts`). */
const DEV_USER = "dev"
const DEV_SERIAL = "aa:bb:cc:dd:00:00:00:01"

/**
 * Renewal requests for the `dev` certificate, so /cert/approve/:id can be
 * looked at in each state without the gateway key and a real client
 * certificate: pending (`/cert/approve/dev-renewal-pending`), expired and
 * collected. The pending one lives an hour from boot, not the real 10
 * minutes, so a browser check started after a slow boot still finds it.
 */
const RENEWAL_REQUESTS = [
  { id: "dev-renewal-pending", state: "pending", code: "BCDFGH", minutes: 60 },
  { id: "dev-renewal-expired", state: "expired", code: "JKLMNP", minutes: -5 },
  { id: "dev-renewal-collected", state: "collected", code: "QRSTVW", minutes: 5 },
] as const

export const seedDevRenewalRequests = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const now = Date.now()
    const created = new Date(now - 60 * 1000).toISOString()
    for (const r of RENEWAL_REQUESTS) {
      const expires = new Date(now + r.minutes * 60 * 1000).toISOString()
      const successor = r.state === "collected" ? "aa:bb:cc:dd:00:00:00:99" : null
      yield* sql`
        INSERT INTO cert_renewal_requests
          (id, predecessor_serial, user_id, requester_ip, user_code, collect_secret_hash,
           created_at, expires_at, state, successor_serial)
        VALUES (${r.id}, ${DEV_SERIAL}, ${DEV_USER}, ${"192.0.2.10"}, ${r.code},
                ${"dev-not-a-secret"}, ${created}, ${expires}, ${r.state}, ${successor})
        ON CONFLICT DO NOTHING
      `
    }
    yield* Effect.log(`dev seed: ${RENEWAL_REQUESTS.length} renewal requests`)
  })
