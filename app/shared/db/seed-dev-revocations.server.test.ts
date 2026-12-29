// @vitest-environment node
import { describe, expect, it, beforeEach } from "vitest"
import { Effect } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { MAX_REVOKE_ATTEMPTS } from "~/shared/services/CertificateRepo.server"
import { seedDevAbandonedRevocation } from "./seed-dev-revocations.server"
import { testRunEffect, truncateAll } from "~/test/test-runtime"

beforeEach(async () => {
  await truncateAll()
})

describe("seedDevAbandonedRevocation", () => {
  it("seeds a row abandoned at exactly the sweeper's cap", async () => {
    const rows = await testRunEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedDevAbandonedRevocation(sql)
        return yield* sql<{ revokeState: string; revokeAttempts: number }>`
          SELECT revoke_state, revoke_attempts FROM user_certificates WHERE serial_number = 'aa:bb:cc:dd:00:00:00:06'`
      }),
    )
    // The seed writes the cap out (an import would close a module cycle):
    // this keeps the two from drifting apart.
    expect(rows.map((r) => [r.revokeState, Number(r.revokeAttempts)])).toEqual([["failed", MAX_REVOKE_ATTEMPTS]])
  })
})
