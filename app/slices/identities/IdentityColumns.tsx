// Split out of app/slices/identities/admin.identities.route.tsx, which opts out of the React
// Compiler: TanStack Table hands back a mutable table that compiled
// memoization leaves stale. Keep this module opted out with it.
"use no memo"

import { createColumnHelper } from "@tanstack/react-table"
import { css, html } from "react-strict-dom"
import { spacing } from "@greenharness/greenrack-tokens/tokens/spacing.css"
import { colors } from "@greenharness/greenrack-tokens/tokens/colors.css"
import { typography } from "@greenharness/greenrack-tokens/tokens/typography.css"
import { Badge, Checkbox } from "@greenharness/greenrack-ui"
import { enumLabel } from "~/shared/enum-labels"
import type { Identity, IdentityType } from "./identities"
import type { TranslateFn } from "~/shared/translate"

const styles = css.create({
  nameCell: {
    display: "flex",
    flexDirection: "column",
    gap: spacing.xs,
  },
  secondary: {
    color: colors.textMuted,
    fontSize: typography.fontSizeXs,
  },
})

const typeVariant: Record<IdentityType, "default" | "info" | "warning"> = {
  user: "default",
  group: "info",
  service_account: "warning",
  device: "default",
}

const columnHelper = createColumnHelper<Identity>()

export function buildIdentityColumns(t: TranslateFn) {
  return [
    columnHelper.display({
      id: "select",
      enableSorting: false,
      header: ({ table }) => (
        <Checkbox
          checked={table.getIsAllPageRowsSelected()}
          onChange={table.getToggleAllPageRowsSelectedHandler()}
          aria-label={t("admin.users.selectAll")}
        />
      ),
      cell: ({ row }) => {
        if (!row.getCanSelect()) return null
        return (
          <Checkbox
            checked={row.getIsSelected()}
            onChange={row.getToggleSelectedHandler()}
            aria-label={row.original.uid ?? row.original.displayName}
          />
        )
      },
    }),
    columnHelper.accessor("displayName", {
      header: t("admin.cols.displayName"),
      // No fixed px width — a fixed Display Name + Type + max-content Actions
      // left no room for Email/Status at mid widths, collapsing them to a
      // char-per-line. Flexible columns share the row and shrink evenly.
      enableColumnFilter: true,
      enableSorting: true,
      cell: ({ row }) => {
        const { displayName, uid, type, provisioned } = row.original
        return (
          <html.div style={styles.nameCell}>
            <html.span>{displayName}</html.span>
            {type === "user" && uid && <html.span style={styles.secondary}>{uid}</html.span>}
            {type === "user" && !provisioned && (
              <Badge variant="warning" size="sm">
                {t("admin.identities.notProvisioned")}
              </Badge>
            )}
          </html.div>
        )
      },
    }),
    columnHelper.accessor("type", {
      header: t("admin.cols.type"),
      enableSorting: true,
      cell: ({ getValue }) => {
        const type = getValue()
        return <Badge variant={typeVariant[type]}>{enumLabel(t, "principalType", type)}</Badge>
      },
    }),
    columnHelper.accessor("email", {
      header: t("admin.cols.email"),
      enableSorting: true,
      cell: ({ getValue }) => getValue() ?? "—",
    }),
    columnHelper.display({
      id: "status",
      header: t("admin.cols.status"),
      cell: ({ row }) => {
        const { type, enabled, provisioned, activeCertCount } = row.original
        if (type === "user") {
          if (provisioned && !enabled) {
            return <Badge variant="error">{t("admin.identities.disabled")}</Badge>
          }
          return activeCertCount > 0 ? (
            <Badge variant="success">{t("admin.identities.activeCerts", { count: activeCertCount })}</Badge>
          ) : (
            <Badge variant="default">{t("admin.identities.noCerts")}</Badge>
          )
        }
        return (
          <Badge variant={enabled ? "success" : "default"}>{enabled ? t("admin.cols.yes") : t("admin.cols.no")}</Badge>
        )
      },
    }),
    columnHelper.display({
      id: "actions",
      header: t("admin.users.cols.actions"),
      enableSorting: false,
    }),
  ]
}
