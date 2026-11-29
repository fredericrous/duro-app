import { describe, expect, it } from "vitest"
import { Option } from "effect"
import { formatCrlMetrics, formatWorkerMetrics } from "./metrics"

describe("formatCrlMetrics", () => {
  it("omits the CRL gauges before the first good publish, always shows the pending and abandoned counts", () => {
    const body = formatCrlMetrics({ lastGood: Option.none(), pendingRevocations: 2, abandonedRevocations: 1 })
    expect(body).not.toContain("duro_crl_")
    expect(body).toContain("# TYPE duro_revocations_pending gauge\nduro_revocations_pending 2\n")
    expect(body).toContain("# TYPE duro_revocations_abandoned gauge\nduro_revocations_abandoned 1\n")
    expect(body).toContain("excluding those at the attempt cap")
  })

  it("shows all CRL gauges after a good publish", () => {
    const body = formatCrlMetrics({
      lastGood: Option.some({ nextUpdateSeconds: 1796272455, publishedSeconds: 1795667656, missingSerials: 0 }),
      pendingRevocations: 0,
      abandonedRevocations: 0,
    })
    expect(body).toMatch(/^duro_crl_next_update_timestamp_seconds 1796272455$/m)
    expect(body).toMatch(/^duro_crl_published_timestamp_seconds 1795667656$/m)
    expect(body).toMatch(/^duro_crl_missing_serials 0$/m)
    expect(body).toMatch(/^duro_revocations_pending 0$/m)
  })
})

describe("formatWorkerMetrics", () => {
  const crl = { lastGood: Option.none(), pendingRevocations: 2, abandonedRevocations: 1 }
  const sharedBody = (loopSeries: string) =>
    [
      "# HELP duro_revocations_pending Revocations not yet done in Vault (pending or failed), excluding those at the attempt cap.",
      "# TYPE duro_revocations_pending gauge",
      "duro_revocations_pending 2",
      "# HELP duro_revocations_abandoned Unexpired revocations at the attempt cap: the sweeper gave up and the device stays trusted.",
      "# TYPE duro_revocations_abandoned gauge",
      "duro_revocations_abandoned 1",
      "# HELP duro_worker_loop_enabled 1 while the worker loop runs, 0 once it disabled itself (Vault layer unavailable).",
      "# TYPE duro_worker_loop_enabled gauge",
      loopSeries,
      "# HELP duro_provisioning_jobs_exhausted Failed provisioning jobs that used up their attempts and are no longer retried.",
      "# TYPE duro_provisioning_jobs_exhausted gauge",
      "duro_provisioning_jobs_exhausted 3",
      "",
    ].join("\n")

  it("writes one HELP/TYPE pair and both loop series when both loops are enabled", () => {
    const body = formatWorkerMetrics({
      crl,
      revocationSweepEnabled: true,
      crlPublisherEnabled: true,
      provisioningJobsExhausted: 3,
    })
    expect(body).toBe(
      sharedBody(
        'duro_worker_loop_enabled{loop="revocation_sweep"} 1\nduro_worker_loop_enabled{loop="crl_publisher"} 1',
      ),
    )
  })

  it("shows 0 for a disabled loop", () => {
    const body = formatWorkerMetrics({
      crl,
      revocationSweepEnabled: true,
      crlPublisherEnabled: false,
      provisioningJobsExhausted: 3,
    })
    expect(body).toBe(
      sharedBody(
        'duro_worker_loop_enabled{loop="revocation_sweep"} 1\nduro_worker_loop_enabled{loop="crl_publisher"} 0',
      ),
    )
  })
})
