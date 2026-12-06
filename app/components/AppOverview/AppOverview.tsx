import { useFetcher } from "react-router"
import { useTranslation } from "react-i18next"
import { css, html } from "react-strict-dom"
import {
  Badge,
  Button,
  Callout,
  Cluster,
  Heading,
  Inline,
  LinkButton,
  Panel,
  Stack,
  Text,
} from "@greenharness/greenrack-ui"
import { spacing } from "@greenharness/greenrack-tokens/tokens/spacing.css"
import { hasStarterTemplate } from "~/lib/governance/defaultRbac"
import type { Application, Entitlement, Grant, Role } from "~/lib/governance/types"
import { StatGrid, type Stat } from "./StatGrid"
import { SetupCompleteness, type SetupCriterion } from "./SetupCompleteness"
import { ReadinessBadge } from "~/components/ReadinessBadge/ReadinessBadge"

interface AppOverviewProps {
  application: Application
  roles: ReadonlyArray<Role>
  entitlements: ReadonlyArray<Entitlement>
  grants: ReadonlyArray<Grant>
  pluginInfo: { pluginSlug: string; pluginVersion: string } | null
  onOpenQuickGrant: () => void
  onSwitchTab: (tab: string) => void
}

const styles = css.create({
  detailsGrid: {
    display: "grid",
    gridTemplateColumns: "max-content 1fr",
    columnGap: spacing.lg,
    rowGap: spacing.sm,
    padding: spacing.md,
  },
  headerRow: {
    width: "100%",
  },
})

export function AppOverview({
  application,
  roles,
  entitlements,
  grants,
  pluginInfo,
  onOpenQuickGrant,
  onSwitchTab,
}: AppOverviewProps) {
  const { t } = useTranslation()
  const syncFetcher = useFetcher()
  const isSyncing = syncFetcher.state !== "idle"

  const principalCount = new Set(grants.map((g) => g.principalId)).size
  const activeGrantCount = grants.length // findActiveForApp already filters

  const stats: Stat[] = [
    { label: "Principals with access", value: principalCount },
    { label: "Active grants", value: activeGrantCount },
    { label: "Roles", value: roles.length },
    { label: "Last sync", value: formatLastSync(application.lastSyncedAt) },
  ]

  const showStarterCallout = hasStarterTemplate(
    roles.map((r) => r.slug),
    entitlements.map((e) => e.slug),
  )

  const setupCriteria: SetupCriterion[] = [
    { id: "owner", done: !!application.ownerId, onFix: () => onSwitchTab("settings") },
    {
      id: "description",
      done: !!(application.description && application.description.trim()),
      onFix: () => onSwitchTab("settings"),
    },
    { id: "roles", done: roles.length > 0, onFix: () => onSwitchTab("roles") },
    { id: "entitlements", done: entitlements.length > 0, onFix: () => onSwitchTab("entitlements") },
    { id: "grants", done: grants.length > 0, onFix: onOpenQuickGrant },
  ]

  return (
    <Stack gap="md">
      <html.div style={styles.headerRow}>
        <Inline justify="between" align="center">
          <Inline gap="sm" align="center">
            <Heading level={3}>{application.displayName}</Heading>
            <Badge
              variant={
                application.accessMode === "open"
                  ? "success"
                  : application.accessMode === "request"
                    ? "warning"
                    : "default"
              }
            >
              {application.accessMode}
            </Badge>
            <Badge variant={application.enabled ? "success" : "default"}>
              {application.enabled ? "Enabled" : "Disabled"}
            </Badge>
            <ReadinessBadge
              signals={{
                hasOwner: !!application.ownerId,
                hasDescription: !!(application.description && application.description.trim()),
                hasTarget: roles.length > 0 || entitlements.length > 0,
                hasGrant: grants.length > 0,
              }}
            />
          </Inline>
          <Button variant="primary" onClick={onOpenQuickGrant}>
            Grant access
          </Button>
        </Inline>
      </html.div>

      <StatGrid stats={stats} />

      <SetupCompleteness criteria={setupCriteria} />

      {showStarterCallout && !pluginInfo && (
        <Callout variant="info">
          <Text>
            Starter roles created from the default template. These are placeholder labels — review entitlements before
            granting production access. Connect a provisioning plugin to automate role-to-permission mapping.
          </Text>
        </Callout>
      )}

      <Panel.Root bordered>
        <Panel.Header>
          <Heading level={4}>Application details</Heading>
        </Panel.Header>
        <Panel.Body padded={false}>
          <html.div style={styles.detailsGrid}>
            <Text color="muted">Slug</Text>
            <Text>{application.slug}</Text>

            <Text color="muted">Owner</Text>
            <Text>{application.ownerId ?? "—"}</Text>

            <Text color="muted">Description</Text>
            <Text>{application.description ?? "—"}</Text>

            <Text color="muted">Provisioning</Text>
            <Text>
              {pluginInfo
                ? `${pluginInfo.pluginSlug} v${pluginInfo.pluginVersion}`
                : "None (grants are governance-only)"}
            </Text>
          </html.div>
        </Panel.Body>
      </Panel.Root>

      <Cluster gap="sm" align="center">
        <syncFetcher.Form method="post">
          <html.input type="hidden" name="intent" value="syncNow" />
          <Button type="submit" variant="secondary" disabled={isSyncing}>
            {isSyncing ? "Syncing…" : "Sync now"}
          </Button>
        </syncFetcher.Form>
        <Button variant="secondary" onClick={() => onSwitchTab("settings")}>
          Edit settings
        </Button>
        <LinkButton href={`/admin/audit?applicationId=${application.id}`} variant="secondary">
          View audit log
        </LinkButton>
      </Cluster>

      {syncFetcher.data && "message" in syncFetcher.data && (
        <Callout variant="success">
          <Text>{String(t(`admin.applications.action.${syncFetcher.data.message}`, syncFetcher.data))}</Text>
        </Callout>
      )}
      {syncFetcher.data && "error" in syncFetcher.data && (
        <Callout variant="error">
          <Text>
            {t(`admin.applications.action.${syncFetcher.data.error}`)}
            {"detail" in syncFetcher.data && syncFetcher.data.detail ? `: ${syncFetcher.data.detail}` : ""}
          </Text>
        </Callout>
      )}
    </Stack>
  )
}

function formatLastSync(iso: string | null): string {
  if (!iso) return "Never"
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return "Never"
  const diffSec = Math.max(0, Math.floor((Date.now() - then) / 1000))
  if (diffSec < 60) return "just now"
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  return `${Math.floor(diffSec / 86400)}d ago`
}
