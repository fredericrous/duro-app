// Split out of app/routes/admin.identities.tsx, which opts out of the React
// Compiler: TanStack Table hands back a mutable table that compiled
// memoization leaves stale. Keep this module opted out with it.
"use no memo"

import { useState, useEffect } from "react"
import { useFetcher } from "react-router"
import { useToast } from "@greenharness/greenrack-ui"
import { certBatchRevokeToast, buildBatchForm } from "~/lib/identities"
import { useFetcherToast } from "~/lib/useFetcherToast"
import type { RevokeTarget } from "./UserColumns"
import type { TranslateFn } from "~/lib/translate"

type Translate = TranslateFn

export function useIdentityRevocation({
  t,
  activeSelectedCerts,
  clearSelectedCerts,
}: {
  t: Translate
  activeSelectedCerts: Set<string>
  clearSelectedCerts: () => void
}) {
  const [revokeTarget, setRevokeTarget] = useState<RevokeTarget | null>(null)
  const [revokeReason, setRevokeReason] = useState("")
  const { toast } = useToast()

  const revokeFetcher = useFetcher()
  const certRevokeFetcher = useFetcher()
  const userCertRevokeFetcher = useFetcher()
  const isRevoking = revokeFetcher.state !== "idle"
  const isRevokingUserCerts = userCertRevokeFetcher.state !== "idle"

  useFetcherToast(revokeFetcher)
  const certsRevokedToast = (data: unknown) => certBatchRevokeToast(data, t)
  useFetcherToast(certRevokeFetcher, { render: certsRevokedToast })
  useFetcherToast(userCertRevokeFetcher, { render: certsRevokedToast })

  const handleRevoke = (user: RevokeTarget) => {
    setRevokeTarget(user)
    setRevokeReason("")
    clearSelectedCerts()
  }

  useEffect(() => {
    if (revokeFetcher.data && "success" in revokeFetcher.data) {
      setRevokeTarget(null)
    }
  }, [revokeFetcher.data])

  const handleConfirmRevoke = () => {
    if (!revokeTarget) return
    revokeFetcher.submit(
      { intent: "revokeUser", username: revokeTarget.id, email: revokeTarget.email, reason: revokeReason },
      { method: "post" },
    )
  }

  const revokeSelectedCerts = () => {
    // Every ticked cert turned non-active while the dialog was open: say so,
    // rather than close as if the revoke went out.
    if (activeSelectedCerts.size === 0) {
      toast({ variant: "warning", message: t("admin.users.certs.noneLeftToRevoke") })
      clearSelectedCerts()
      return
    }
    certRevokeFetcher.submit(buildBatchForm("revokeCertsBatch", "serialNumbers", activeSelectedCerts), {
      method: "post",
    })
    clearSelectedCerts()
  }

  const revokeUserCerts = (usernames: string[]) => {
    userCertRevokeFetcher.submit(buildBatchForm("revokeAllCertsBatch", "usernames", usernames), { method: "post" })
  }

  return {
    revokeTarget,
    setRevokeTarget,
    revokeReason,
    setRevokeReason,
    isRevoking,
    isRevokingUserCerts,
    handleRevoke,
    handleConfirmRevoke,
    revokeSelectedCerts,
    revokeUserCerts,
  }
}
