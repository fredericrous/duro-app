import { useTranslation } from "react-i18next"
import { Cluster, Tag } from "@greenharness/greenrack-ui"

interface SelectionStripProps {
  readonly selection: ReadonlyArray<string>
  readonly labels: ReadonlyMap<string, string>
  readonly onRemove: (encoded: string) => void
}

/** The picks so far as removable tags; renders nothing while nothing is picked. */
export function SelectionStrip({ selection, labels, onRemove }: SelectionStripProps) {
  const { t } = useTranslation()
  if (selection.length === 0) return null
  return (
    <Cluster gap="xs" aria-label={t("admin.invitations.dialog.selected")}>
      {selection.map((encoded) => (
        <Tag key={encoded} removable onRemove={() => onRemove(encoded)}>
          {labels.get(encoded) ?? encoded}
        </Tag>
      ))}
    </Cluster>
  )
}
