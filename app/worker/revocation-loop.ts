import { Cause, Effect, Layer, Ref, Schedule } from "effect"
import type * as HttpClient from "@effect/platform/HttpClient"
import { VaultCertManagerLive, VaultPkiLive } from "~/slices/certificates/VaultPki.server"
import { VaultCrlLive } from "~/slices/certificates/VaultCrl.server"
import { type CrlPublisherState, crlPublisherLoop } from "~/slices/certificates/CrlPublisher.server"
import { sweepRevocations } from "~/slices/certificates/revocation-sweep.server"

const REVOCATION_SWEEP_EVERY = "10 minutes"

/** A configuration failure is a warning; a defect (a bug) is an error with the full cause. */
const disabledByCause = (cause: Cause.Cause<unknown>, message: string) =>
  Cause.isDie(cause)
    ? Effect.logError(message).pipe(Effect.annotateLogs({ cause: Cause.pretty(cause) }))
    : Effect.logWarning(message).pipe(Effect.annotateLogs({ error: String(Cause.squash(cause)) }))

/**
 * The sweeper's production CertManager: the Vault-backed manager over the
 * given HTTP client. Building it reads NAS_VAULT_ADDR and NAS_VAULT_TOKEN, so
 * it fails with a ConfigError when either is unset.
 */
export const makeRevocationSweeperLayer = (httpClient: Layer.Layer<HttpClient.HttpClient>) =>
  VaultCertManagerLive.pipe(Layer.provide(VaultPkiLive), Layer.provide(httpClient))

/**
 * The worker's revocation loop: sweeps every ten minutes for as long as it
 * runs. A defect inside a sweep is logged and the next tick runs; an
 * unavailable Vault layer (missing configuration) disables the sweeper with a
 * warning instead of failing the worker (`enabled` goes false, for /metrics), which still has provisioning and app
 * sync to run.
 */
export const revocationSweepLoop = (httpClient: Layer.Layer<HttpClient.HttpClient>, enabled: Ref.Ref<boolean>) =>
  sweepRevocations.pipe(
    Effect.tap((attempted) => (attempted > 0 ? Effect.log("worker: revocation sweep", { attempted }) : Effect.void)),
    Effect.catchAllCause((cause) =>
      Effect.logError("worker: revocation sweep failed").pipe(Effect.annotateLogs({ cause: String(cause) })),
    ),
    Effect.repeat(Schedule.spaced(REVOCATION_SWEEP_EVERY)),
    Effect.asVoid,
    Effect.provide(makeRevocationSweeperLayer(httpClient)),
    Effect.catchAllCause((cause) =>
      Cause.isInterruptedOnly(cause)
        ? Effect.failCause(cause)
        : Ref.set(enabled, false).pipe(
            Effect.zipRight(disabledByCause(cause, "worker: revocation sweeper disabled: Vault layer unavailable")),
          ),
    ),
  )

/**
 * The CRL publisher's Vault-backed ports (VaultCrl, and CertManager for
 * re-revoking) over the given HTTP client; fails with a ConfigError when
 * NAS_VAULT_* is unset.
 */
export const makeCrlPublisherVaultLayer = (httpClient: Layer.Layer<HttpClient.HttpClient>) =>
  Layer.mergeAll(VaultCrlLive, VaultCertManagerLive).pipe(Layer.provide(httpClient))

/**
 * The worker's CRL publisher: publishes at start, then ticks every 30 s for as
 * long as it runs (each tick recovers on its own). Missing Vault configuration
 * disables it with a warning instead of failing the worker; /metrics then
 * shows no publish timestamps: only an alert on the absent series (homelab
 * Phase 3b) notices that, a threshold on a missing series never fires.
 * `enabled` goes false then, for /metrics. `CrlDb` comes from the caller (the worker's composition root).
 */
export const crlPublisherWorkerLoop = (
  httpClient: Layer.Layer<HttpClient.HttpClient>,
  state: Ref.Ref<CrlPublisherState>,
  enabled: Ref.Ref<boolean>,
) =>
  crlPublisherLoop(state).pipe(
    Effect.provide(makeCrlPublisherVaultLayer(httpClient)),
    Effect.catchAllCause((cause) =>
      Cause.isInterruptedOnly(cause)
        ? Effect.failCause(cause)
        : Ref.set(enabled, false).pipe(
            Effect.zipRight(disabledByCause(cause, "worker: CRL publisher disabled: Vault layer unavailable")),
          ),
    ),
  )
