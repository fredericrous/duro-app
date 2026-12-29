import { Effect } from "effect"
import { useNavigate } from "react-router"
import { useTranslation } from "react-i18next"
import { runEffect } from "~/runtime.server"
import { requireAdmin } from "~/shared/admin-guard.server"
import { PluginRegistry } from "~/shared/plugins/PluginRegistry.server"
import { AuditService } from "~/shared/governance/AuditService.server"
import { ConnectedSystemRepo } from "~/shared/governance/ConnectedSystemRepo.server"
import { ApplicationRepo } from "~/shared/governance/ApplicationRepo.server"
import type { PluginAction, PluginManifest } from "~/shared/plugins/contracts"
import type { AuditEvent, ConnectedSystem } from "~/shared/governance/types"
import {
  Badge,
  Button,
  EmptyState,
  Heading,
  Inline,
  LinkButton,
  Panel,
  Stack,
  Table,
  Tag,
  Text,
} from "@greenharness/greenrack-ui"
import { CardSection } from "~/shared/components/CardSection/CardSection"
import { HelpPopover } from "~/shared/components/HelpPopover/HelpPopover"
import { css, html } from "react-strict-dom"
import { spacing } from "@greenharness/greenrack-tokens/tokens/spacing.css"

interface LoaderData {
  manifest: PluginManifest
  installs: Array<{ system: ConnectedSystem; applicationSlug: string; applicationName: string }>
  recentEvents: AuditEvent[]
}

export async function loader({ request, params }: { request: Request; params: { slug: string } }) {
  await requireAdmin(request)
  const slug = params.slug

  const data = await runEffect(
    Effect.gen(function* () {
      const registry = yield* PluginRegistry
      const systems = yield* ConnectedSystemRepo
      const appRepo = yield* ApplicationRepo
      const audit = yield* AuditService

      const plugin = yield* registry.get(slug)

      const allApps = yield* appRepo.list()

      const installs: LoaderData["installs"] = []
      for (const app of allApps) {
        const sys = yield* systems.findByApplicationAndPlugin(app.id, slug)
        if (sys) {
          installs.push({
            system: sys,
            applicationSlug: app.slug,
            applicationName: app.displayName,
          })
        }
      }

      const recentEvents = yield* audit.query({ eventType: undefined, limit: 20 }).pipe(
        Effect.map((events) =>
          events.filter(
            (e) =>
              e.metadata && typeof e.metadata === "object" && (e.metadata as Record<string, unknown>).plugin === slug,
          ),
        ),
        Effect.catchAll(() => Effect.succeed([] as AuditEvent[])),
      )

      return { manifest: plugin.manifest, installs, recentEvents } satisfies LoaderData
    }).pipe(Effect.orDie),
  )

  return data
}

const styles = css.create({
  detailsGrid: {
    display: "grid",
    gridTemplateColumns: "max-content 1fr",
    columnGap: spacing.lg,
    rowGap: spacing.sm,
    padding: spacing.md,
  },
})

export default function AdminPluginDetailPage({ loaderData }: { loaderData: Awaited<ReturnType<typeof loader>> }) {
  const { t } = useTranslation()
  const { manifest, installs, recentEvents } = loaderData
  const navigate = useNavigate()
  const none = t("admin.pluginDetail.none")

  return (
    <Stack gap="md">
      <Inline justify="between" align="center">
        <Stack gap="xs">
          <Heading level={2}>
            {manifest.displayName}
            <HelpPopover termKey="glossary.plugins" />
          </Heading>
          <Inline gap="sm">
            <Badge variant="default">{manifest.slug}</Badge>
            <Badge variant="default">v{manifest.version}</Badge>
            <Badge variant={manifest.imperative ? "warning" : "success"}>
              {manifest.imperative ? t("admin.pluginDetail.imperative") : t("admin.pluginDetail.declarative")}
            </Badge>
          </Inline>
        </Stack>
        <Button variant="secondary" onClick={() => navigate("/admin/plugins")}>
          {t("admin.pluginDetail.back")}
        </Button>
      </Inline>

      <Text>{manifest.description}</Text>

      <Panel.Root bordered>
        <Panel.Header>
          <Heading level={4}>{t("admin.pluginDetail.manifest")}</Heading>
        </Panel.Header>
        <Panel.Body padded={false}>
          <html.div style={styles.detailsGrid}>
            <Text color="muted">{t("admin.pluginDetail.capabilities")}</Text>
            <Inline gap="xs">
              {manifest.capabilities.map((cap: string) => (
                <Tag key={cap} size="sm">
                  {cap}
                </Tag>
              ))}
            </Inline>

            <Text color="muted">{t("admin.pluginDetail.allowedDomains")}</Text>
            <Text>{manifest.allowedDomains.length > 0 ? manifest.allowedDomains.join(", ") : none}</Text>

            <Text color="muted">{t("admin.pluginDetail.vaultSecrets")}</Text>
            <Text>{manifest.vaultSecrets.length > 0 ? manifest.vaultSecrets.join(", ") : none}</Text>

            <Text color="muted">{t("admin.pluginDetail.timeout")}</Text>
            <Text>{manifest.timeoutMs / 1000}s</Text>

            <Text color="muted">{t("admin.pluginDetail.lldapPatterns")}</Text>
            <Text>{manifest.ownedLldapGroups.length > 0 ? manifest.ownedLldapGroups.join(", ") : none}</Text>
          </html.div>
        </Panel.Body>
      </Panel.Root>

      {Object.keys(manifest.permissionStrategy.byRoleSlug).length > 0 && (
        <CardSection title={t("admin.pluginDetail.permissionStrategy")}>
          <Stack gap="sm">
            {Object.entries(manifest.permissionStrategy.byRoleSlug).map(
              ([roleSlug, actions]: [string, readonly PluginAction[]]) => (
                <Inline key={roleSlug} gap="sm" align="center">
                  <Badge variant="info">{roleSlug}</Badge>
                  <Text>{"\u2192"}</Text>
                  <Text>
                    {actions
                      .map((a: PluginAction) => `${a.op}(${"group" in a ? a.group : "url" in a ? a.url : ""})`)
                      .join(", ")}
                  </Text>
                </Inline>
              ),
            )}
          </Stack>
        </CardSection>
      )}

      <CardSection title={t("admin.pluginDetail.installedOn", { count: installs.length })}>
        {installs.length === 0 ? (
          <EmptyState message={t("admin.pluginDetail.notInstalled")} />
        ) : (
          <Table.Root>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t("admin.pluginDetail.cols.application")}</Table.HeaderCell>
                <Table.HeaderCell>{t("admin.pluginDetail.cols.status")}</Table.HeaderCell>
                <Table.HeaderCell>{t("admin.pluginDetail.cols.version")}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {installs.map((i) => (
                <Table.Row key={i.system.id}>
                  <Table.Cell>
                    <Stack gap="xs">
                      <Text>{i.applicationName}</Text>
                      <Text color="muted" variant="caption">
                        {i.applicationSlug}
                      </Text>
                    </Stack>
                  </Table.Cell>
                  <Table.Cell>
                    <Badge variant={i.system.status === "active" ? "success" : "default"}>{i.system.status}</Badge>
                  </Table.Cell>
                  <Table.Cell>
                    <Text>{i.system.pluginVersion ?? "?"}</Text>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        )}
      </CardSection>

      <CardSection title={t("admin.pluginDetail.recentActivity", { count: recentEvents.length })}>
        {recentEvents.length === 0 ? (
          <EmptyState message={t("admin.pluginDetail.noActivity")} />
        ) : (
          <Table.Root>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{t("admin.pluginDetail.cols.event")}</Table.HeaderCell>
                <Table.HeaderCell>{t("admin.pluginDetail.cols.operation")}</Table.HeaderCell>
                <Table.HeaderCell>{t("admin.pluginDetail.cols.grant")}</Table.HeaderCell>
                <Table.HeaderCell>{t("admin.pluginDetail.cols.time")}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {recentEvents.map((e) => {
                const meta = (e.metadata ?? {}) as Record<string, unknown>
                return (
                  <Table.Row key={e.id}>
                    <Table.Cell>
                      <Badge
                        variant={
                          e.eventType.includes("completed")
                            ? "success"
                            : e.eventType.includes("failed")
                              ? "error"
                              : e.eventType.includes("skipped")
                                ? "warning"
                                : "default"
                        }
                      >
                        {e.eventType.replace("plugin.action.", "")}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell>
                      <Text>{String(meta.operation ?? "—")}</Text>
                    </Table.Cell>
                    <Table.Cell>
                      <Text variant="caption">{e.targetId ?? "—"}</Text>
                    </Table.Cell>
                    <Table.Cell>
                      <Text variant="caption">{new Date(e.createdAt).toLocaleString()}</Text>
                    </Table.Cell>
                  </Table.Row>
                )
              })}
            </Table.Body>
          </Table.Root>
        )}
      </CardSection>

      <Inline gap="sm">
        <LinkButton href={`/admin/audit?source=plugin:${manifest.slug}`} variant="secondary">
          {t("admin.pluginDetail.viewAuditLog")}
        </LinkButton>
      </Inline>
    </Stack>
  )
}
