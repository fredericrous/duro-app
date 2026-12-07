// Split out of app/routes/admin.identities.tsx, which opts out of the React
// Compiler: TanStack Table hands back a mutable table that compiled
// memoization leaves stale. Keep this module opted out with it.
"use no memo"

import { useEffect, useRef, type RefObject } from "react"
import { Button, Dialog, Inline, Input, LiveRegion, Stack, Text } from "@greenharness/greenrack-ui"
import type { BulkRevokeKind } from "./useCertPanel"
import type { RevokeTarget } from "./UserColumns"

type Translate = (key: string, opts?: Record<string, unknown>) => string

export function BulkRevokeDialog({
  kind,
  userCount,
  certCount,
  onConfirm,
  onClose,
  returnFocusRef,
  t,
}: {
  kind: BulkRevokeKind | null
  userCount: number
  certCount: number
  onConfirm: (kind: BulkRevokeKind | null) => void
  onClose: () => void
  /** Focused once the "certs" dialog is gone and its opener went with the selection. */
  returnFocusRef: RefObject<HTMLElement | null>
  t: Translate
}) {
  // Every ticked cert left the active set: nothing can be revoked, so no warning or confirm.
  const noneLeft = kind === "certs" && certCount === 0
  // The Confirm button can be the focused element when the last active cert
  // turns non-active mid-dialog; removing it would drop focus to the page, so
  // focus moves to Cancel instead.
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (noneLeft) cancelRef.current?.focus()
  }, [noneLeft])
  // `kind` is already null when the exit finishes, so remember which dialog it was.
  const lastKindRef = useRef<BulkRevokeKind | null>(kind)
  useEffect(() => {
    if (kind !== null) lastKindRef.current = kind
  }, [kind])
  // Runs after the Dialog handed focus back to its opener. "Revoke selected"
  // unmounts once nothing is selected, which would leave focus on the body.
  const focusIfDropped = () => {
    const active = document.activeElement
    if (lastKindRef.current === "certs" && (active === null || active === document.body)) {
      returnFocusRef.current?.focus()
    }
  }
  return (
    <Dialog.Root open={kind !== null} onOpenChange={(o) => !o && onClose()} onExitComplete={focusIfDropped}>
      <Dialog.Portal size="sm">
        <Dialog.Header>
          <Dialog.Title>
            {kind === "users"
              ? t("admin.users.certs.confirmRevokeUsersTitle")
              : noneLeft
                ? t("admin.users.certs.noneLeftTitle")
                : t("admin.users.certs.confirmRevokeCertsTitle")}
          </Dialog.Title>
          <Dialog.Close aria-label={t("common.close")} />
        </Dialog.Header>
        <Dialog.Body>
          <Stack gap="md">
            {/* Always mounted so the change to "nothing left" mid-dialog is announced. */}
            <LiveRegion>
              <Text as="p">
                {kind === "users"
                  ? t("admin.users.certs.confirmRevokeUsersBody", { count: userCount })
                  : certCount === 0
                    ? t("admin.users.certs.noneLeftToRevoke")
                    : t("admin.users.certs.confirmRevokeCertsBody", { count: certCount })}
              </Text>
            </LiveRegion>
            {!noneLeft && (
              <Text as="p" color="muted" variant="bodySm">
                {t("admin.users.certs.confirmRevokeWarning")}
              </Text>
            )}
          </Stack>
        </Dialog.Body>
        <Dialog.Footer>
          <Inline gap="sm">
            <Button ref={cancelRef} variant="secondary" onClick={onClose}>
              {noneLeft ? t("common.done") : t("common.cancel")}
            </Button>
            {!noneLeft && (
              <Button
                variant="danger"
                onClick={() => {
                  onConfirm(kind)
                  onClose()
                }}
              >
                {t("admin.users.actions.confirmRevoke")}
              </Button>
            )}
          </Inline>
        </Dialog.Footer>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

// Single-user revoke — a row action opens this dialog with the reason
// field inside it (replacing the old swapping revoke ActionBar).
export function RevokeUserDialog({
  target,
  reason,
  onReasonChange,
  isRevoking,
  onConfirm,
  onClose,
  t,
}: {
  target: RevokeTarget | null
  reason: string
  onReasonChange: (reason: string) => void
  isRevoking: boolean
  onConfirm: () => void
  onClose: () => void
  t: Translate
}) {
  return (
    <Dialog.Root open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal size="sm">
        <Dialog.Header>
          <Dialog.Title>{t("admin.users.actions.confirmRevokeUserTitle")}</Dialog.Title>
          <Dialog.Close aria-label={t("common.close")} />
        </Dialog.Header>
        <Dialog.Body>
          <Stack gap="md">
            <Text as="p">
              {t("admin.users.actions.confirmRevokeUserBody", {
                user: target?.displayName ?? target?.id,
              })}
            </Text>
            <Input
              name="reason"
              type="text"
              value={reason}
              onChange={(e) => onReasonChange((e.target as HTMLInputElement).value)}
              placeholder={t("admin.users.actions.reasonPlaceholder")}
            />
          </Stack>
        </Dialog.Body>
        <Dialog.Footer>
          <Inline gap="sm">
            <Button variant="secondary" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button variant="danger" disabled={isRevoking} onClick={onConfirm}>
              {isRevoking ? t("admin.users.actions.revoking") : t("admin.users.actions.confirmRevoke")}
            </Button>
          </Inline>
        </Dialog.Footer>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
