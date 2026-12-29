// Split out of app/slices/identities/admin.identities.route.tsx, which opts out of the React
// Compiler: TanStack Table hands back a mutable table that compiled
// memoization leaves stale. Keep this module opted out with it.
"use no memo"

import { useState, useEffect, useMemo, useCallback, useRef, type Dispatch, type SetStateAction } from "react"
import type { UserCertificate } from "~/shared/services/CertificateRepo.server"
import { certStatus } from "~/shared/cert-status"
import type { Identity } from "./identities"
import { CertPanelContent } from "./CertPanelContent"
import type { TranslateFn } from "~/shared/translate"

export type BulkRevokeKind = "users" | "certs"

// The layout's setters; stable, unlike the outlet-context object that holds them.
export interface SidePanelControls {
  onOpenChange: (open: boolean) => void
  setContent: (content: React.ReactNode) => void
  onCloseRef: { current: (() => void) | null }
}

export function useCertPanel({
  identities,
  certsByUser,
  t,
  sidePanel,
  setConfirmBulk,
}: {
  identities: Identity[]
  certsByUser: Record<string, UserCertificate[]>
  t: TranslateFn
  sidePanel: SidePanelControls
  setConfirmBulk: Dispatch<SetStateAction<BulkRevokeKind | null>>
}) {
  const [selectedCerts, setSelectedCerts] = useState<Set<string>>(new Set())
  const [certPanelUserId, setCertPanelUserId] = useState<string | null>(null)
  // Set once this page has put content in the layout's panel.
  const panelOpened = useRef(false)
  const headingRef = useRef<HTMLSpanElement>(null)
  // Depend on the stable setters, never the outlet-context object (rebuilt each
  // /admin render), to avoid the setContent→re-render feedback loop (React #185).
  const { onOpenChange, setContent, onCloseRef } = sidePanel

  const closeCertPanel = useCallback(() => {
    setCertPanelUserId(null)
    setSelectedCerts(new Set())
    onOpenChange(false)
    setContent(null)
  }, [onOpenChange, setContent])

  // Assigned in an effect, never during render: a render React discards must
  // not leave the layout calling this page's close.
  useEffect(() => {
    onCloseRef.current = closeCertPanel
    return () => {
      if (onCloseRef.current === closeCertPanel) onCloseRef.current = null
    }
  }, [onCloseRef, closeCertPanel])

  // The next id is computed here, not in a setCertPanelUserId updater: React
  // may run an updater during render (StrictMode replays it), and the layout's
  // setters called from there update AdminLayout while this page renders.
  const toggleCertPanel = useCallback(
    (userId: string) => {
      const next = certPanelUserId === userId ? null : userId
      setCertPanelUserId(next)
      setSelectedCerts(new Set())
      onOpenChange(next !== null)
      if (next === null) setContent(null)
    },
    [certPanelUserId, onOpenChange, setContent],
  )

  const toggleCert = useCallback((serialNumber: string) => {
    setSelectedCerts((prev) => {
      const next = new Set(prev)
      if (next.has(serialNumber)) next.delete(serialNumber)
      else next.add(serialNumber)
      return next
    })
  }, [])

  const clearSelectedCerts = useCallback(() => setSelectedCerts(new Set()), [])

  const panelCerts = useMemo(
    () => (certPanelUserId ? (certsByUser[certPanelUserId] ?? []) : []),
    [certPanelUserId, certsByUser],
  )
  // Only an active cert can be revoked in a batch: a row that became failed or
  // pending after it was ticked has no checkbox, so it must not be counted or
  // submitted with the batch.
  const activeSelectedCerts = useMemo(
    () =>
      new Set(
        panelCerts
          .filter((c) => certStatus(c) === "active" && selectedCerts.has(c.serialNumber))
          .map((c) => c.serialNumber),
      ),
    [panelCerts, selectedCerts],
  )

  useEffect(() => {
    if (certPanelUserId) {
      panelOpened.current = true
      const identity = identities.find((i) => i.uid === certPanelUserId)
      setContent(
        <CertPanelContent
          t={t}
          certPanelUser={identity ? { displayName: identity.displayName } : undefined}
          certPanelUserId={certPanelUserId}
          certPanelCerts={panelCerts}
          selectedCerts={activeSelectedCerts}
          toggleCert={toggleCert}
          onClose={closeCertPanel}
          onRevokeSelected={() => setConfirmBulk("certs")}
          headingRef={headingRef}
        />,
      )
    }
  }, [
    certPanelUserId,
    panelCerts,
    activeSelectedCerts,
    identities,
    setContent,
    t,
    toggleCert,
    closeCertPanel,
    setConfirmBulk,
  ])

  useClosePanelOnLeave(panelOpened, sidePanel)

  return { certPanelUserId, toggleCertPanel, activeSelectedCerts, clearSelectedCerts, headingRef }
}

/**
 * Leaving the page must not leave its panel mounted: the content keeps the
 * page's toggleCert and setConfirmBulk, which no longer exist. Only a panel
 * the page opened is closed, so StrictMode's replay of this cleanup right
 * after the first mount leaves the layout alone.
 */
function useClosePanelOnLeave(
  panelOpened: { current: boolean },
  { setContent, onOpenChange }: Pick<SidePanelControls, "setContent" | "onOpenChange">,
) {
  useEffect(() => {
    return () => {
      if (!panelOpened.current) return
      panelOpened.current = false
      setContent(null)
      onOpenChange(false)
    }
  }, [panelOpened, setContent, onOpenChange])
}
