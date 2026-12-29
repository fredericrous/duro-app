import { useCallback, useEffect, useState } from "react"
import { useFetcher, useFetchers } from "react-router"
import type { ToastOptions } from "@greenharness/greenrack-ui"
import type { TranslateFn } from "~/shared/translate"
import { useFetcherToast } from "~/shared/useFetcherToast"

const PREFIX = "revoke-cert:"

/** The fetcher key a cert row posts its Revoke / Retry under. */
export const revokeFetcherKey = (serialNumber: string) => `${PREFIX}${serialNumber}`

function render(data: unknown, t: TranslateFn): ToastOptions | null {
  if (data == null || typeof data !== "object" || !("error" in data)) return null
  // A Retry whose CA call fails again is the expected outcome while the CA is
  // down: the row goes back to the sweeper, so say so. Any other error (not
  // found, already revoked, forbidden) is shown as the action words it.
  if ("retrying" in data && data.retrying === true) {
    return { variant: "error", message: t("admin.users.certs.revokeFailedRetrying") }
  }
  // A stale panel can still offer Retry on a row that has since expired.
  if ("reason" in data && data.reason === "expired") {
    return { variant: "error", message: t("admin.users.certs.revokeExpired") }
  }
  // A permanent CA refusal: the sweeper will not retry it, so no promise.
  if ("reason" in data && data.reason === "abandoned") {
    return { variant: "error", message: t("admin.users.certs.revokeAbandoned") }
  }
  return { variant: "error", message: String(data.error) }
}

/** Follows one keyed fetcher until it settles, toasts its answer, then asks to go. */
function Watcher({ fetcherKey, t, onDone }: { fetcherKey: string; t: TranslateFn; onDone: (key: string) => void }) {
  const fetcher = useFetcher({ key: fetcherKey })
  useFetcherToast(fetcher, { render: (data) => render(data, t) })
  // Declared after the toast hook, so its effect has already fired in the commit
  // that sees the fetcher idle.
  useEffect(() => {
    // Settled: its toast effect (above) has run, so this watcher is done. In the
    // rare race where the request settled before this mounted, the answer is
    // dropped; the row's status still shows it after the revalidation.
    if (fetcher.state === "idle") onDone(fetcherKey)
  }, [fetcher.state, fetcherKey, onDone])
  return null
}

/**
 * Toasts the answer of every cert Revoke / Retry, from the identities page
 * rather than the row: the row unmounts when the panel closes or another user
 * opens, and its answer (revoked, refused, will be retried) must still show.
 * A row's fetcher is keyed; the page watches any such request in flight with
 * a fetcher of its own under the same key, which outlives the row.
 */
export function RevokeCertToasts({ t }: { t: TranslateFn }) {
  const fetchers = useFetchers()
  const [keys, setKeys] = useState<string[]>([])
  const inFlight = fetchers
    .filter((f) => f.key?.startsWith(PREFIX) && f.state !== "idle")
    .map((f) => f.key)
    .join("\n")
  useEffect(() => {
    if (!inFlight) return
    setKeys((prev) => {
      const add = inFlight.split("\n").filter((k) => !prev.includes(k))
      return add.length ? [...prev, ...add] : prev
    })
  }, [inFlight])
  const remove = useCallback((key: string) => setKeys((prev) => prev.filter((x) => x !== key)), [])
  return (
    <>
      {keys.map((k) => (
        <Watcher key={k} fetcherKey={k} t={t} onDone={remove} />
      ))}
    </>
  )
}
