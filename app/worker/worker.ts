/**
 * Durable provisioning worker — single-replica Deployment that polls
 * provisioning_jobs for pending and retriable-failed rows.
 *
 * Complements the web pod's forkDaemon fast path: the web pod enqueues
 * and forks processing for immediate grants; the worker is the safety net
 * for stranded jobs (pod crash, fiber interrupt, transient LDAP failures).
 *
 * Runs a simple poll loop + a tiny HTTP health server for k8s probes.
 */

import { Effect, Layer, Ref, Schedule } from "effect"
import * as Http from "node:http"
import {
  type CrlDb,
  type CrlPublisherState,
  crlMetricsSnapshot,
  initialCrlPublisherState,
} from "~/slices/certificates/CrlPublisher.server"
import { CrlDbLive } from "~/slices/certificates/CrlDb.server"
import { formatWorkerMetrics } from "~/worker/metrics"
import {
  ProvisioningService,
  ProvisioningServiceLive,
  exhaustedJobCount,
  staleFailedJobs,
} from "~/shared/governance/ProvisioningService.server"
import { backfillAccessGrants } from "~/shared/governance/membership-provisioning.server"
import { expireGrants } from "~/shared/workflows/grant-activation.server"
import { PluginHostLive } from "~/shared/plugins/PluginHost.server"
import { PluginRegistryLive } from "~/shared/plugins/PluginRegistry.server"
import { DbLive } from "~/shared/db/client.server"
import { PrincipalRepoLive } from "~/shared/governance/PrincipalRepo.server"
import { ApplicationRepoLive } from "~/shared/governance/ApplicationRepo.server"
import { RbacRepoLive } from "~/shared/governance/RbacRepo.server"
import { GrantRepoLive } from "~/shared/governance/GrantRepo.server"
import { ConnectedSystemRepoLive } from "~/shared/governance/ConnectedSystemRepo.server"
import { ConnectorMappingRepoLive } from "~/shared/governance/ConnectorMappingRepo.server"
import { AuditServiceLive } from "~/shared/governance/AuditService.server"
import { LldapClientLive } from "~/shared/services/LldapClient.server"
import { OperatorClientLive } from "~/shared/services/OperatorClient.server"
import { AppSyncServiceLive } from "~/shared/governance/AppSyncService.server"
import { makeAppAutoSync } from "~/shared/governance/appAutoSync.server"
import { CertificateRepoLive } from "~/shared/services/CertificateRepo.server"
import { crlPublisherWorkerLoop, revocationSweepLoop } from "~/worker/revocation-loop"
import { config } from "~/shared/config.server"
import { FetchHttpClient } from "@effect/platform"
import { OtelLayer } from "~/shared/telemetry.server"
import * as SqlClient from "@effect/sql/SqlClient"

// Layer composition — same services as AppLayer but without web/oidc/email

const GovernanceRepos = Layer.mergeAll(
  PrincipalRepoLive,
  RbacRepoLive,
  GrantRepoLive,
  ConnectedSystemRepoLive,
  ConnectorMappingRepoLive,
)

const PluginHostWired = PluginHostLive.pipe(
  Layer.provide(
    Layer.mergeAll(GovernanceRepos, ApplicationRepoLive, PluginRegistryLive, LldapClientLive, AuditServiceLive),
  ),
)

const AppSyncWired = AppSyncServiceLive.pipe(
  Layer.provide(Layer.mergeAll(OperatorClientLive, GovernanceRepos, ApplicationRepoLive, PluginRegistryLive)),
)

const WorkerLayer = Layer.mergeAll(
  CertificateRepoLive,
  CrlDbLive,
  GovernanceRepos,
  ApplicationRepoLive,
  AuditServiceLive,
  ProvisioningServiceLive,
  PluginRegistryLive,
  PluginHostWired,
  AppSyncWired,
).pipe(Layer.provideMerge(DbLive), Layer.provide(OtelLayer), Layer.provide(FetchHttpClient.layer))

// Poll loop

// Poll interval — Effect Schedule.spaced accepts DurationInput strings

const pollOnce = Effect.gen(function* () {
  const provisioning = yield* ProvisioningService
  const sql = yield* SqlClient.SqlClient

  // 1. Process the next pending job
  yield* provisioning.processNextPending().pipe(
    Effect.tapErrorCause((cause) =>
      Effect.logError("worker: processNextPending failed").pipe(Effect.annotateLogs({ cause: String(cause) })),
    ),
    Effect.catchAll(() => Effect.void), // logged by the tapErrorCause above; one failed step must not stop the worker loop
  )

  // 2. Retry failed jobs older than 5 minutes
  const staleJobs = yield* staleFailedJobs(3).pipe(
    // Best-effort like every step here, but never SILENTLY so — a broken
    // retry path must be distinguishable from a quiet one in the logs.
    Effect.tapErrorCause((cause) =>
      Effect.logError("worker: stale-failed query failed").pipe(Effect.annotateLogs({ cause: String(cause) })),
    ),
    Effect.catchAll(() => Effect.succeed([] as ReadonlyArray<{ id: string }>)),
  )

  for (const job of staleJobs) {
    yield* sql`UPDATE provisioning_jobs SET status = 'pending' WHERE id = ${job.id}`.pipe(
      Effect.tapErrorCause((cause) =>
        Effect.logError("worker: retry-requeue failed").pipe(Effect.annotateLogs({ cause: String(cause) })),
      ),
      Effect.catchAll(() => Effect.void), // logged by the tapErrorCause above; one failed step must not stop the worker loop
    )
  }

  // 3. Recover stale 'running' jobs — only genuinely-dead ones (crashed pod /
  //    interrupted fiber). External calls are now individually timeout-bounded,
  //    so a live job completes or fails in well under this window; a 15-min
  //    threshold ensures we never reset a job whose fiber is still running (that
  //    would let the atomic claim hand it to a second dispatcher → duplicate).
  yield* sql`
    UPDATE provisioning_jobs
    SET status = 'pending', last_error = 'recovered from stale running state'
    WHERE status = 'running'
      AND started_at < NOW() - INTERVAL '900 seconds'
  `.pipe(
    Effect.tapErrorCause((cause) =>
      Effect.logError("worker: stale-running recovery failed").pipe(Effect.annotateLogs({ cause: String(cause) })),
    ),
    Effect.catchAll(() => Effect.void), // logged by the tapErrorCause above; one failed step must not stop the worker loop
  )

  // 4. Expire + deprovision grants whose expires_at has passed, so an expired
  //    grant doesn't leave real downstream access live.
  yield* expireGrants.pipe(
    Effect.tapErrorCause((cause) =>
      Effect.logError("worker: expireGrants failed").pipe(Effect.annotateLogs({ cause: String(cause) })),
    ),
    Effect.catchAll(() => Effect.void), // logged by the tapErrorCause above; one failed step must not stop the worker loop
  )
})

// NB: no catchAll here — if the loop itself dies (a defect escaping pollOnce's
// per-step recovery), the failure propagates to main and the process EXITS so
// k8s restarts it. The previous version swallowed the crash and idled forever
// with both health probes green: a permanently "healthy" worker doing nothing.
const pollLoop = pollOnce.pipe(
  Effect.repeat(Schedule.spaced("30 seconds")),
  Effect.tapErrorCause((cause) =>
    Effect.logError("worker poll loop crashed").pipe(Effect.annotateLogs({ cause: String(cause) })),
  ),
)

// App sync loop — DashboardApps reach duro without an admin clicking "Sync from
// cluster". Its own cadence (a conditional GET a minute, a forced full sync an
// hour) and its own fiber, so a slow operator never delays provisioning.

const APP_SYNC_EVERY = "60 seconds"
const APP_SYNC_FORCE_EVERY_TICKS = 60

const appSyncLoop = config.operatorApiUrl
  ? // The first tick waits one interval: at a cold start of the whole stack the
    // operator's cache may not be filled yet, and the guards would only refuse it.
    Effect.sleep(APP_SYNC_EVERY).pipe(
      Effect.zipRight(
        makeAppAutoSync({ forceEvery: APP_SYNC_FORCE_EVERY_TICKS }).pipe(
          Effect.repeat(Schedule.spaced(APP_SYNC_EVERY)),
        ),
      ),
      Effect.asVoid,
    )
  : Effect.log("worker: OPERATOR_API_URL unset, app auto-sync off")

// Health server (for k8s liveness/readiness probes)

const HEALTH_PORT = parseInt(process.env.WORKER_HEALTH_PORT ?? "3001", 10)

// /health/ready hits the DB so kubelet can detect a wedged pool and
// restart the worker. /health (and /) stay as cheap liveness checks
// — the process being up does not imply the pool is healthy.
// /metrics serves the CRL publisher's and worker loops' gauges in Prometheus text format, on the
// same port, scraped through the worker Service's ServiceMonitor.
const startHealthServer = (
  crlState: Ref.Ref<CrlPublisherState>,
  revocationSweepEnabled: Ref.Ref<boolean>,
  crlPublisherEnabled: Ref.Ref<boolean>,
) =>
  Effect.gen(function* () {
    const runtime = yield* Effect.runtime<SqlClient.SqlClient | CrlDb>()
    const runProbe = <A>(eff: Effect.Effect<A, unknown, SqlClient.SqlClient | CrlDb>) =>
      Effect.runPromise(Effect.provide(eff, runtime))
    const metrics = Effect.gen(function* () {
      const crl = yield* crlMetricsSnapshot(crlState)
      const exhausted = yield* exhaustedJobCount()
      return formatWorkerMetrics({
        crl,
        revocationSweepEnabled: yield* Ref.get(revocationSweepEnabled),
        crlPublisherEnabled: yield* Ref.get(crlPublisherEnabled),
        provisioningJobsExhausted: exhausted,
      })
    }).pipe(Effect.timeout("3 seconds"))
    return yield* Effect.acquireRelease(
      Effect.sync(() => {
        const server = Http.createServer((req, res) => {
          if (req.url === "/metrics") {
            runProbe(metrics).then(
              (body) => {
                res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" })
                res.end(body)
              },
              (err) => {
                res.writeHead(503, { "Content-Type": "text/plain" })
                res.end(`metrics unavailable: ${String(err)}`)
              },
            )
            return
          }
          if (req.url === "/health/ready") {
            runProbe(
              Effect.gen(function* () {
                const sql = yield* SqlClient.SqlClient
                yield* sql`SELECT 1`
              }).pipe(Effect.timeout("3 seconds")),
            ).then(
              () => {
                res.writeHead(200, { "Content-Type": "application/json" })
                res.end(JSON.stringify({ status: "ready" }))
              },
              (err) => {
                res.writeHead(503, { "Content-Type": "application/json" })
                res.end(JSON.stringify({ status: "not_ready", error: String(err) }))
              },
            )
            return
          }
          res.writeHead(200, { "Content-Type": "text/plain" })
          res.end("ok")
        })
        server.listen(HEALTH_PORT, () => {
          console.log(`worker health server on :${HEALTH_PORT}`)
        })
        return server
      }),
      (server) => Effect.sync(() => server.close()),
    )
  })

// Main

// Grants made before access enforcement existed get their jobs. A grant that
// already has a provision job is skipped, so a restart adds none (replicas that
// start together may add harmless duplicate provision jobs). A grant whose app has
// no connected system yet, because the first app sync has not run, is reported
// unresolved and picked up by a later pass. A failure is logged and never stops
// the worker: the next pass retries it.
const runAccessBackfill = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const report = yield* backfillAccessGrants(sql)
  yield* Effect.log("access backfill done").pipe(
    Effect.annotateLogs({
      grantsEnqueued: String(report.grantsEnqueued),
      jobsEnqueued: String(report.jobsEnqueued),
      alreadyProvisioned: String(report.grantsAlreadyProvisioned),
      unresolved: String(report.unresolved.length),
      failed: String(report.failed.length),
    }),
  )
  for (const grant of report.unresolved) {
    yield* Effect.logWarning("access backfill: grant resolves to no connected system").pipe(
      Effect.annotateLogs({ grantId: grant.grantId, application: grant.applicationSlug }),
    )
  }
}).pipe(
  Effect.catchAll((error) =>
    Effect.logError("access backfill failed").pipe(Effect.annotateLogs({ error: String(error) })),
  ),
)

const ACCESS_BACKFILL_EVERY = "10 minutes"

const accessBackfillLoop = runAccessBackfill.pipe(Effect.repeat(Schedule.spaced(ACCESS_BACKFILL_EVERY)), Effect.asVoid)

const main = Effect.gen(function* () {
  yield* Effect.log("duro worker starting")
  const crlState = yield* Ref.make(initialCrlPublisherState)
  const revocationSweepEnabled = yield* Ref.make(true)
  const crlPublisherEnabled = yield* Ref.make(true)
  yield* startHealthServer(crlState, revocationSweepEnabled, crlPublisherEnabled)
  // Once at start and then on a schedule, on its own fiber: the first pass can
  // run before app sync has created the connected systems of the five apps.
  yield* Effect.forkScoped(accessBackfillLoop)
  // The sync loop never fails (each tick recovers), so the poll loop alone
  // decides whether the worker lives: its crash still exits the process.
  yield* Effect.forkScoped(appSyncLoop)
  // Retries cert revocations left pending or failed, on its own fiber so a slow
  // Vault never delays provisioning. Its Vault layer is built inside the loop:
  // unset NAS_VAULT_* disables the sweeper, never the worker.
  yield* Effect.forkScoped(revocationSweepLoop(FetchHttpClient.layer, revocationSweepEnabled))
  // Publishes the pki-client CRL for Envoy: at start, every 6 h, and after a
  // revocation completes. Its own fiber; unset NAS_VAULT_* disables it only.
  yield* Effect.forkScoped(crlPublisherWorkerLoop(FetchHttpClient.layer, crlState, crlPublisherEnabled))
  yield* pollLoop
}).pipe(Effect.scoped)

// runPromise (not runFork) + explicit exit: a fatal error tears the process
// down so the orchestrator restarts it, instead of leaving a live process
// with a dead loop behind green probes.
void Effect.runPromise(
  main.pipe(
    Effect.provide(WorkerLayer),
    Effect.tapErrorCause((cause) => Effect.logError("worker fatal", { cause: String(cause) })),
  ),
).catch(() => {
  process.exit(1)
})
