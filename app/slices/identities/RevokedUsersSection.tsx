// Split out of app/slices/identities/admin.identities.route.tsx, which opts out of the React
// Compiler: TanStack Table hands back a mutable table that compiled
// memoization leaves stale. Keep this module opted out with it.
"use no memo"

import { Table } from "@greenharness/greenrack-ui/table"
import { CardSection } from "~/shared/components/CardSection/CardSection"
import type { Revocation } from "~/shared/services/InviteRepo.server"
import { RevokedUserRow } from "./RevokedUserRow"
import type { TranslateFn } from "~/shared/translate"

export function RevokedUsersSection({ revocations, t }: { revocations: Revocation[]; t: TranslateFn }) {
  return (
    <CardSection title={`${t("admin.users.revokedTitle")} (${revocations.length})`}>
      <Table.Root>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>{t("admin.users.cols.email")}</Table.HeaderCell>
            <Table.HeaderCell>{t("admin.users.cols.username")}</Table.HeaderCell>
            <Table.HeaderCell>{t("admin.users.cols.reason")}</Table.HeaderCell>
            <Table.HeaderCell>{t("admin.users.cols.revoked")}</Table.HeaderCell>
            <Table.HeaderCell>{t("admin.users.cols.by")}</Table.HeaderCell>
            <Table.HeaderCell>{t("admin.users.cols.actions")}</Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {revocations.map((r) => (
            <RevokedUserRow key={r.id} revocation={r} />
          ))}
        </Table.Body>
      </Table.Root>
    </CardSection>
  )
}
