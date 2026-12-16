import { useTranslation } from "react-i18next"
import { CheckboxGroup, Field, Panel, Stack, Text } from "@greenharness/greenrack-ui"
import { encodeItem, itemGroupPrefix, type ItemKind } from "~/lib/governance/invitation-items"

interface Target {
  readonly id: string
  readonly displayName: string
}

interface AppPanelProps {
  readonly application: { readonly id: string; readonly displayName: string } | null
  readonly roles: ReadonlyArray<Target>
  readonly entitlements: ReadonlyArray<Target>
  readonly selection: ReadonlyArray<string>
  readonly onGroupChange: (prefix: string, picked: string[]) => void
}

interface TargetGroupProps {
  readonly applicationId: string
  readonly kind: ItemKind
  readonly label: string
  readonly targets: ReadonlyArray<Target>
  readonly selection: ReadonlyArray<string>
  readonly onGroupChange: (prefix: string, picked: string[]) => void
}

function TargetGroup({ applicationId, kind, label, targets, selection, onGroupChange }: TargetGroupProps) {
  if (targets.length === 0) return null
  const prefix = itemGroupPrefix(applicationId, kind)
  return (
    <Field.Root>
      <Field.Label>{label}</Field.Label>
      <CheckboxGroup.Root
        value={selection.filter((value) => value.startsWith(prefix))}
        onValueChange={(picked) => onGroupChange(prefix, picked)}
      >
        {targets.map((target) => (
          <CheckboxGroup.Item key={target.id} value={encodeItem({ applicationId, kind, targetId: target.id })}>
            {target.displayName}
          </CheckboxGroup.Item>
        ))}
      </CheckboxGroup.Root>
    </Field.Root>
  )
}

/** The active application's roles and entitlements as checkbox groups. */
export function AppPanel({ application, roles, entitlements, selection, onGroupChange }: AppPanelProps) {
  const { t } = useTranslation()
  if (!application) {
    return (
      <Panel.Root bordered>
        <Panel.Body>
          <Text color="muted">{t("admin.invitations.dialog.pickApp")}</Text>
        </Panel.Body>
      </Panel.Root>
    )
  }
  const shared = { applicationId: application.id, selection, onGroupChange }
  return (
    <Panel.Root bordered>
      <Panel.Header>{application.displayName}</Panel.Header>
      <Panel.Body>
        <Stack gap="md">
          {roles.length === 0 && entitlements.length === 0 ? (
            <Text color="muted">{t("admin.invitations.dialog.nothingToGrant")}</Text>
          ) : null}
          <TargetGroup {...shared} kind="role" label={t("admin.invitations.dialog.roles")} targets={roles} />
          <TargetGroup
            {...shared}
            kind="ent"
            label={t("admin.invitations.dialog.entitlements")}
            targets={entitlements}
          />
        </Stack>
      </Panel.Body>
    </Panel.Root>
  )
}
