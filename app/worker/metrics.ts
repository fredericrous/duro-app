import { Option } from "effect"
import type { CrlMetricsSnapshot } from "~/slices/certificates/CrlPublisher.server"

const gauge = (name: string, help: string, value: number) =>
  `# HELP ${name} ${help}\n# TYPE ${name} gauge\n${name} ${value}\n`

/** One HELP/TYPE pair, then one series per label value. */
const labelledGauge = (name: string, help: string, label: string, series: ReadonlyArray<readonly [string, number]>) =>
  `# HELP ${name} ${help}\n# TYPE ${name} gauge\n` +
  series.map(([labelValue, value]) => `${name}{${label}="${labelValue}"} ${value}\n`).join("")

/**
 * The CRL part of the worker's /metrics body. Before the first good publish
 * the three CRL gauges are absent, not 0: a 0 timestamp would read as
 * "expired" and fire the staleness alerts at every restart. The pending and
 * abandoned counts, read from the DB, are always present.
 */
export const formatCrlMetrics = (snapshot: CrlMetricsSnapshot): string =>
  [
    ...Option.match(snapshot.lastGood, {
      onNone: () => [],
      onSome: (cycle) => [
        gauge(
          "duro_crl_next_update_timestamp_seconds",
          "nextUpdate of the last published CRL.",
          cycle.nextUpdateSeconds,
        ),
        gauge(
          "duro_crl_published_timestamp_seconds",
          "When the last validated CRL was published (written or unchanged).",
          cycle.publishedSeconds,
        ),
        gauge(
          "duro_crl_missing_serials",
          "Completed revocations missing from the published CRL.",
          cycle.missingSerials,
        ),
      ],
    }),
    gauge(
      "duro_revocations_pending",
      "Revocations not yet done in Vault (pending or failed), excluding those at the attempt cap.",
      snapshot.pendingRevocations,
    ),
    gauge(
      "duro_revocations_abandoned",
      "Unexpired revocations at the attempt cap: the sweeper gave up and the device stays trusted.",
      snapshot.abandonedRevocations,
    ),
  ].join("")

/** What the worker adds to the CRL snapshot. */
export interface WorkerMetricsSnapshot {
  readonly crl: CrlMetricsSnapshot
  readonly revocationSweepEnabled: boolean
  readonly crlPublisherEnabled: boolean
  readonly provisioningJobsExhausted: number
}

const flag = (enabled: boolean) => (enabled ? 1 : 0)

export const formatWorkerMetrics = (snapshot: WorkerMetricsSnapshot): string =>
  formatCrlMetrics(snapshot.crl) +
  labelledGauge(
    "duro_worker_loop_enabled",
    "1 while the worker loop runs, 0 once it disabled itself (Vault layer unavailable).",
    "loop",
    [
      ["revocation_sweep", flag(snapshot.revocationSweepEnabled)],
      ["crl_publisher", flag(snapshot.crlPublisherEnabled)],
    ],
  ) +
  gauge(
    "duro_provisioning_jobs_exhausted",
    "Failed provisioning jobs that used up their attempts and are no longer retried.",
    snapshot.provisioningJobsExhausted,
  )
