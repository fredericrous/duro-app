import { useMemo, useState } from "react"
import { html } from "react-strict-dom"
import { useTranslation } from "react-i18next"
import { Alert, Grid, Stack, Text } from "@greenharness/greenrack-ui"
import { buildItemLabels, countByApp, replaceGroup, withoutItem } from "~/lib/governance/invitation-items"
import { AppList } from "./AppList"
import { AppPanel } from "./AppPanel"
import { SelectionStrip } from "./SelectionStrip"

interface Named {
  readonly id: string
  readonly displayName: string
}

export interface InvitationItemPickerProps {
  readonly applications: ReadonlyArray<Named>
  readonly rolesByApp: Record<string, ReadonlyArray<Named>>
  readonly entitlementsByApp: Record<string, ReadonlyArray<Named>>
  /** Every pick as an encoded item; the one selection state, owned by the caller. */
  readonly selection: ReadonlyArray<string>
  readonly onSelectionChange: (next: string[]) => void
  /** The message shown inline in the items region, when the server refused the picks. */
  readonly errorMessage?: string
}

/**
 * TwoPane picker: applications on the left, the active application's roles and
 * entitlements on the right, picks summarised above. One hidden `item` field per
 * pick is derived from the selection, so what is posted never depends on the filter.
 */
export function InvitationItemPicker({
  applications,
  rolesByApp,
  entitlementsByApp,
  selection,
  onSelectionChange,
  errorMessage,
}: InvitationItemPickerProps) {
  const { t } = useTranslation()
  const [activeAppId, setActiveAppId] = useState("")
  const labels = useMemo(
    () => buildItemLabels(applications, { rolesByApp, entitlementsByApp }),
    [applications, rolesByApp, entitlementsByApp],
  )
  const counts = useMemo(() => countByApp(selection), [selection])
  const active = applications.find((app) => app.id === activeAppId) ?? null

  return (
    <Stack gap="sm">
      <Text variant="label">{t("admin.invitations.dialog.items")}</Text>
      {selection.map((encoded) => (
        <html.input key={encoded} type="hidden" name="item" value={encoded} />
      ))}
      <SelectionStrip
        selection={selection}
        labels={labels}
        onRemove={(encoded) => onSelectionChange(withoutItem(selection, encoded))}
      />
      <Grid layout="split" gap="md">
        <AppList applications={applications} activeAppId={activeAppId} counts={counts} onActivate={setActiveAppId} />
        <AppPanel
          application={active}
          roles={active ? (rolesByApp[active.id] ?? []) : []}
          entitlements={active ? (entitlementsByApp[active.id] ?? []) : []}
          selection={selection}
          onGroupChange={(prefix, picked) => onSelectionChange(replaceGroup(selection, prefix, picked))}
        />
      </Grid>
      {errorMessage ? <Alert variant="error">{errorMessage}</Alert> : null}
    </Stack>
  )
}
