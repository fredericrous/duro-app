import { useState, useMemo } from "react"
import { useTranslation } from "react-i18next"
import type { Route } from "./+types/admin.identities"
import { Effect } from "effect"
import { runEffect } from "~/lib/runtime.server"
import { config } from "~/lib/config.server"
import { requireAdmin, requireAdminAction } from "~/lib/admin-guard.server"
import { UserManager } from "~/lib/services/UserManager.server"
import { InviteRepo } from "~/lib/services/InviteRepo.server"
import { CertificateRepo, type UserCertificate } from "~/lib/services/CertificateRepo.server"
import { PrincipalRepo } from "~/lib/governance/PrincipalRepo.server"
import { handleAdminUsersMutation, parseAdminUsersMutation } from "~/lib/mutations/admin-users"
import { buildIdentities } from "~/lib/identities"
import { ActionBar, Button, EmptyState, Stack } from "@greenharness/greenrack-ui"
import { CardSection } from "~/components/CardSection/CardSection"
import { HelpPopover } from "~/components/HelpPopover/HelpPopover"
import { useAdminSidePanel } from "./admin"
import { IdentitiesTable } from "~/components/admin/IdentitiesTable"
import { BulkRevokeDialog, RevokeUserDialog } from "~/components/admin/RevokeDialogs"
import { RevokedUsersSection } from "~/components/admin/RevokedUsersSection"
import { RevokeCertToasts } from "~/components/admin/RevokeCertToasts"
import { useCertPanel, type BulkRevokeKind } from "~/components/admin/useCertPanel"
import { useIdentitiesTable } from "~/components/admin/useIdentitiesTable"
import { useIdentityRevocation } from "~/components/admin/useIdentityRevocation"

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request)
  const [users, principals, revocations, certsByUser] = await runEffect(
    Effect.gen(function* () {
      const um = yield* UserManager
      const principalRepo = yield* PrincipalRepo
      const inviteRepo = yield* InviteRepo
      const certRepo = yield* CertificateRepo
      const [[allUsers, certs], principalList, revocationList] = yield* Effect.all(
        [
          // Certs need the user list, so fetch users once and chain the lookup.
          Effect.gen(function* () {
            const us = yield* um.getUsers
            const usernames = us.map((u: { id: string }) => u.id)
            const byUser = yield* certRepo.listAllByUsernames(usernames).pipe(Effect.catchAll(() => Effect.succeed({})))
            return [us, byUser] as const
          }),
          principalRepo.list(),
          inviteRepo.findRevocations(),
        ],
        { concurrency: "unbounded" },
      )
      return [allUsers, principalList, revocationList, certs] as const
    }).pipe(Effect.orDie),
  )

  const systemUserIds = [...new Set(users.filter((u: any) => config.isSystemUser(u.id)).map((u: any) => u.id))]
  return { users, principals, revocations, systemUserIds, certsByUser }
}

export async function action({ request }: Route.ActionArgs) {
  const auth = await requireAdminAction(request)

  const formData = await request.formData()
  const parsed = parseAdminUsersMutation(formData as any)
  if ("error" in parsed) return parsed

  if (!auth.sub) return { error: "Cannot identify the acting admin" }

  return await runEffect(handleAdminUsersMutation(parsed, auth.sub))
}

export default function AdminIdentitiesPage({ loaderData }: Route.ComponentProps) {
  "use no memo"
  const { t } = useTranslation()
  const { users, principals, revocations, systemUserIds, certsByUser } = loaderData
  const userCerts = certsByUser as Record<string, UserCertificate[]>

  const identities = useMemo(
    () => buildIdentities(users, principals, userCerts, systemUserIds),
    [users, principals, userCerts, systemUserIds],
  )

  const [confirmBulk, setConfirmBulk] = useState<BulkRevokeKind | null>(null)
  const sidePanel = useAdminSidePanel()
  const panel = useCertPanel({ identities, certsByUser: userCerts, t, sidePanel, setConfirmBulk })
  const revoke = useIdentityRevocation({
    t,
    activeSelectedCerts: panel.activeSelectedCerts,
    clearSelectedCerts: panel.clearSelectedCerts,
  })
  const tableState = useIdentitiesTable(identities, t)
  const { table, selectedUserIds } = tableState

  const confirmBulkRevoke = (kind: BulkRevokeKind | null) => {
    if (kind === "users") {
      revoke.revokeUserCerts(selectedUserIds)
      table.resetRowSelection()
    } else if (kind === "certs") revoke.revokeSelectedCerts()
  }

  const sectionTitle = (
    <>
      {t("admin.identities.title")}
      <HelpPopover termKey="glossary.identities" />
    </>
  )

  if (identities.length === 0 && revocations.length === 0) {
    return (
      <Stack gap="md">
        <CardSection title={sectionTitle}>
          <EmptyState message={t("admin.identities.empty")} />
        </CardSection>
      </Stack>
    )
  }

  return (
    <Stack gap="md">
      <RevokeCertToasts t={t} />
      <IdentitiesTable
        identities={identities}
        tableState={tableState}
        sectionTitle={sectionTitle}
        certPanelUserId={panel.certPanelUserId}
        onRevoke={revoke.handleRevoke}
        onViewCerts={panel.toggleCertPanel}
        t={t}
      />

      {/* Single contextual bar: driven by row selection. Cert-level revoke now
          lives inside the identity's cert detail panel, and single-user revoke
          is a row action → dialog — so this is the only page-level ActionBar. */}
      <ActionBar
        selectedItemCount={selectedUserIds.length}
        selectedLabel={(count) => t("admin.users.certs.usersSelected", { count: Number(count) })}
        onClearSelection={() => table.resetRowSelection()}
      >
        <Button
          variant="danger"
          size="small"
          disabled={revoke.isRevokingUserCerts}
          onClick={() => setConfirmBulk("users")}
        >
          {revoke.isRevokingUserCerts
            ? t("admin.users.actions.revoking")
            : t("admin.users.certs.revokeAllForUsers", { count: selectedUserIds.length })}
        </Button>
      </ActionBar>

      <BulkRevokeDialog
        kind={confirmBulk}
        userCount={selectedUserIds.length}
        certCount={panel.activeSelectedCerts.size}
        onConfirm={confirmBulkRevoke}
        onClose={() => setConfirmBulk(null)}
        returnFocusRef={panel.headingRef}
        t={t}
      />
      <RevokeUserDialog
        target={revoke.revokeTarget}
        reason={revoke.revokeReason}
        onReasonChange={revoke.setRevokeReason}
        isRevoking={revoke.isRevoking}
        onConfirm={revoke.handleConfirmRevoke}
        onClose={() => revoke.setRevokeTarget(null)}
        t={t}
      />

      {revocations.length > 0 && <RevokedUsersSection revocations={revocations} t={t} />}
    </Stack>
  )
}
