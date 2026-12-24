import { useFetcher } from "react-router"
import { useTranslation } from "react-i18next"
import { css, html } from "react-strict-dom"
import { Button, Callout, Cluster, Heading, LinkButton, Panel, relative, Stack, Text } from "@greenharness/greenrack-ui"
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
  /** Epoch ms read by the route loader, so server and client render the same relative time. */
  now: number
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
  now,
  onOpenQuickGrant,
  onSwitchTab,
}: AppOverviewProps) {
  const { t, i18n } = useTranslation()
  const syncFetcher = useFetcher()
  const isSyncing = syncFetcher.state !== "idle"

  const principalCount = new Set(grants.map((g) => g.principalId)).size
  const activeGrantCount = grants.length // findActiveForApp already filters

  const stats: Stat[] = [
    { label: t("admin.applications.overview.principalsWithAccess"), value: principalCount },
    { label: t("admin.applications.sections.grants"), value: activeGrantCount },
    { label: t("admin.applications.tabs.roles"), value: roles.length },
    {
      label: t("admin.applications.overview.lastSync"),
      value: formatLastSync(application.lastSyncedAt, now, i18n.language) ?? t("admin.cols.never"),
    },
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
        <Cluster gap="sm" justify="between" align="center">
          <Cluster gap="sm" align="center">
            <Text color="muted">{t("admin.cols.readiness")}</Text>
            <ReadinessBadge
              signals={{
                hasOwner: !!application.ownerId,
                hasDescription: !!(application.description && application.description.trim()),
                hasTarget: roles.length > 0 || entitlements.length > 0,
                hasGrant: grants.length > 0,
              }}
            />
          </Cluster>
          <Button variant="primary" onClick={onOpenQuickGrant}>
            {t("admin.applications.grantAccess")}
          </Button>
        </Cluster>
      </html.div>

      <StatGrid stats={stats} />

      <SetupCompleteness criteria={setupCriteria} headingLevel={3} />

      {showStarterCallout && !pluginInfo && (
        <Callout variant="info">
          <Text>{t("admin.applications.overview.starterRoles")}</Text>
        </Callout>
      )}

      <Panel.Root bordered>
        <Panel.Header>
          <Heading level={3} size="sm">
            {t("admin.applications.overview.details")}
          </Heading>
        </Panel.Header>
        <Panel.Body padded={false}>
          <html.div style={styles.detailsGrid}>
            <Text color="muted">{t("admin.cols.slug")}</Text>
            <Text>{application.slug}</Text>

            <Text color="muted">{t("admin.cols.owner")}</Text>
            <Text>{application.ownerId ?? "—"}</Text>

            <Text color="muted">{t("admin.cols.description")}</Text>
            <Text>{application.description ?? "—"}</Text>

            <Text color="muted">{t("admin.applications.overview.provisioning")}</Text>
            <Text>
              {pluginInfo
                ? `${pluginInfo.pluginSlug} v${pluginInfo.pluginVersion}`
                : t("admin.applications.overview.noProvisioning")}
            </Text>
          </html.div>
        </Panel.Body>
      </Panel.Root>

      <Cluster gap="sm" align="center">
        <syncFetcher.Form method="post">
          <html.input type="hidden" name="intent" value="syncNow" />
          <Button type="submit" variant="secondary" disabled={isSyncing}>
            {isSyncing ? t("admin.applications.syncing") : t("admin.applications.overview.syncNow")}
          </Button>
        </syncFetcher.Form>
        <Button variant="secondary" onClick={() => onSwitchTab("settings")}>
          {t("admin.applications.overview.editSettings")}
        </Button>
        <LinkButton href={`/admin/audit?applicationId=${application.id}`} variant="secondary">
          {t("admin.applications.overview.viewAuditLog")}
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

/** Relative time of the last sync, or null when there is none to show. */
function formatLastSync(iso: string | null, now: number, locale: string): string | null {
  if (!iso) return null
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return null
  // A sync dated after `now` (clock skew) reads as now, never as a future time.
  return relative(Math.min(then, now), { now, locale })
}
