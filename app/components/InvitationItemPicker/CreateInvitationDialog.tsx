import { useEffect, useState } from "react"
import { html } from "react-strict-dom"
import { useFetcher } from "react-router"
import { useTranslation } from "react-i18next"
import { Alert, Button, Dialog, Field, Inline, Input, ScrollArea, Select, Stack } from "@greenharness/greenrack-ui"
import { countByApp, MAX_ITEMS } from "~/lib/governance/invitation-items"
import { useFetcherToast } from "~/lib/useFetcherToast"
import { InvitationItemPicker, type InvitationItemPickerProps } from "./InvitationItemPicker"

interface Named {
  readonly id: string
  readonly displayName: string
}

export interface CreateInvitationDialogProps extends Pick<
  InvitationItemPickerProps,
  "applications" | "rolesByApp" | "entitlementsByApp"
> {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly principals: ReadonlyArray<Named>
  readonly expiryDays: number
}

interface CreateResult {
  readonly success?: string
  readonly error?: string
}

const ITEM_ERRORS: ReadonlyArray<string> = ["items_required", "items_invalid", "items_too_many"]

function PrincipalSelect({ principals }: { principals: ReadonlyArray<Named> }) {
  const { t } = useTranslation()
  return (
    <Field.Root>
      <Field.Label>{t("admin.invitations.dialog.principal")}</Field.Label>
      <Select.Root name="invitedPrincipalId">
        <Select.Trigger aria-label={t("admin.invitations.dialog.principal")}>
          <Select.Value placeholder={t("admin.invitations.dialog.principalPlaceholder")} />
          <Select.Icon />
        </Select.Trigger>
        <Select.Popup>
          {principals.map((p) => (
            <Select.Item key={p.id} value={p.id}>
              <Select.ItemText>{p.displayName}</Select.ItemText>
            </Select.Item>
          ))}
        </Select.Popup>
      </Select.Root>
    </Field.Root>
  )
}

function MessageAndExpiry({ expiryDays }: { expiryDays: number }) {
  const { t } = useTranslation()
  return (
    <>
      <Field.Root>
        <Field.Label>{t("admin.invitations.dialog.message")}</Field.Label>
        <Input name="message" placeholder={t("admin.invitations.dialog.messagePlaceholder")} />
      </Field.Root>
      <Field.Root>
        <Field.Label>{t("admin.invitations.dialog.expiresAt")}</Field.Label>
        <Input name="expiresAt" type="date" />
        <Field.Description>{t("admin.invitations.dialog.expiresHint", { days: expiryDays })}</Field.Description>
      </Field.Root>
    </>
  )
}

/**
 * The create-invitation dialog. It stays open until the server answers with
 * success; an error is shown inside it and the picks are kept.
 */
export function CreateInvitationDialog({
  open,
  onOpenChange,
  applications,
  principals,
  rolesByApp,
  entitlementsByApp,
  expiryDays,
}: CreateInvitationDialogProps) {
  const { t } = useTranslation()
  const fetcher = useFetcher<CreateResult>()
  const [selection, setSelection] = useState<string[]>([])
  const busy = fetcher.state !== "idle"
  const createAnswer = fetcher.data
  const created = createAnswer?.success !== undefined

  useFetcherToast(fetcher, {
    render: (answer) => {
      const success = (answer as CreateResult | null)?.success
      return success ? { variant: "success", message: t(`admin.invitations.success.${success}`) } : null
    },
  })

  useEffect(() => {
    if (!created) return
    onOpenChange(false)
    setSelection([])
  }, [created, createAnswer, onOpenChange])

  const errorCode = createAnswer?.error
  const itemsError = errorCode && ITEM_ERRORS.includes(errorCode) ? errorCode : undefined
  const otherError = errorCode && !itemsError ? errorCode : undefined
  const appCount = Object.keys(countByApp(selection)).length
  const submitLabel =
    appCount > 0 ? t("admin.invitations.dialog.submitApps", { count: appCount }) : t("admin.invitations.dialog.submit")

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal size="lg">
        <Dialog.Header>
          <Dialog.Title>{t("admin.invitations.dialog.title")}</Dialog.Title>
          <Dialog.Close />
        </Dialog.Header>
        <Dialog.Body>
          <fetcher.Form method="post">
            <html.input type="hidden" name="intent" value="createInvitation" />
            <Stack gap="md">
              {itemsError || otherError ? (
                <Alert variant="error">
                  {itemsError
                    ? t(`admin.invitations.error.${itemsError}`, { max: MAX_ITEMS })
                    : t(`admin.invitations.error.${otherError}`, {
                        defaultValue: t("admin.invitations.error.generic"),
                      })}
                </Alert>
              ) : null}
              <ScrollArea.Root>
                <ScrollArea.Viewport maxHeight="pickerMaxH">
                  <ScrollArea.Content>
                    <Stack gap="md">
                      <PrincipalSelect principals={principals} />
                      <InvitationItemPicker
                        applications={applications}
                        rolesByApp={rolesByApp}
                        entitlementsByApp={entitlementsByApp}
                        selection={selection}
                        onSelectionChange={setSelection}
                      />
                      <MessageAndExpiry expiryDays={expiryDays} />
                    </Stack>
                  </ScrollArea.Content>
                </ScrollArea.Viewport>
                <ScrollArea.Scrollbar orientation="vertical">
                  <ScrollArea.Thumb orientation="vertical" />
                </ScrollArea.Scrollbar>
              </ScrollArea.Root>
              <Inline gap="sm" justify="end">
                <Button type="button" variant="secondary" disabled={busy} onClick={() => onOpenChange(false)}>
                  {t("admin.invitations.dialog.cancel")}
                </Button>
                <Button type="submit" variant="primary" disabled={busy}>
                  {busy ? t("admin.invitations.dialog.creating") : submitLabel}
                </Button>
              </Inline>
            </Stack>
          </fetcher.Form>
        </Dialog.Body>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
