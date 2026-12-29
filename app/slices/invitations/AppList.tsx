import { useState } from "react"
import { useTranslation } from "react-i18next"
import { html } from "react-strict-dom"
import { Badge, Field, Input, List, Stack, VisuallyHidden } from "@greenharness/greenrack-ui"

interface AppListProps {
  readonly applications: ReadonlyArray<{ readonly id: string; readonly displayName: string }>
  readonly activeAppId: string
  readonly counts: Readonly<Record<string, number>>
  readonly onActivate: (applicationId: string) => void
}

const matchesName = (name: string, query: string): boolean => name.toLowerCase().includes(query.trim().toLowerCase())

/** Applications with a client-side name filter. The filter only changes which rows render, never the picks. */
export function AppList({ applications, activeAppId, counts, onActivate }: AppListProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState("")
  const shown = applications.filter((app) => matchesName(app.displayName, query))
  return (
    <Stack gap="xs">
      <Field.Root>
        <Field.Label>{t("admin.invitations.dialog.searchApps")}</Field.Label>
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault()
          }}
        />
      </Field.Root>
      <List.Root selectionMode="single" aria-label={t("admin.invitations.dialog.applications")}>
        {shown.length === 0 && <List.Empty>{t("admin.invitations.dialog.noAppMatch")}</List.Empty>}
        {shown.map((app) => (
          <List.Item key={app.id} selected={app.id === activeAppId} onClick={() => onActivate(app.id)}>
            <List.Content>
              <List.Text>{app.displayName}</List.Text>
            </List.Content>
            {counts[app.id] ? (
              <List.Actions>
                <Badge>
                  <html.span aria-hidden>{counts[app.id]}</html.span>
                  <VisuallyHidden>
                    {t("admin.invitations.dialog.pickedCount", { count: counts[app.id] })}
                  </VisuallyHidden>
                </Badge>
              </List.Actions>
            ) : null}
          </List.Item>
        ))}
      </List.Root>
    </Stack>
  )
}
