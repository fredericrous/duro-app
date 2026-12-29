/**
 * The wire format of an invitation item, shared by the admin dialog, the admin
 * action and the invitations API: `<applicationId>|role|<roleId>` or
 * `<applicationId>|ent|<entitlementId>`. Pure: no server imports, so the
 * browser bundle can use it too.
 */

export const MAX_ITEMS = 20

export type ItemKind = "role" | "ent"

export interface ParsedItem {
  readonly applicationId: string
  readonly kind: ItemKind
  readonly targetId: string
}

/** The roles and entitlements each application offers, as far as validation needs them. */
export interface ItemCatalog {
  readonly rolesByApp: Readonly<Record<string, ReadonlyArray<{ readonly id: string }>>>
  readonly entitlementsByApp: Readonly<Record<string, ReadonlyArray<{ readonly id: string }>>>
}

export type ItemsErrorCode = "items_required" | "items_invalid" | "items_too_many"

export type ItemsResult =
  | { readonly ok: true; readonly items: ReadonlyArray<ParsedItem> }
  | { readonly ok: false; readonly error: ItemsErrorCode }

const SEPARATOR = "|"

export const encodeItem = (item: ParsedItem): string => [item.applicationId, item.kind, item.targetId].join(SEPARATOR)

/** The shared prefix of every encoded item of one kind in one application. */
export const itemGroupPrefix = (applicationId: string, kind: ItemKind): string =>
  `${applicationId}${SEPARATOR}${kind}${SEPARATOR}`

/** Decode one encoded item, or null when it is not `<app>|role|<id>` / `<app>|ent|<id>`. */
export function parseItem(raw: string): ParsedItem | null {
  const parts = raw.split(SEPARATOR)
  if (parts.length !== 3) return null
  const [applicationId, kind, targetId] = parts.map((part) => part.trim())
  if (!applicationId || !targetId) return null
  if (kind !== "role" && kind !== "ent") return null
  return { applicationId, kind, targetId }
}

/** The distinct application ids named by well-formed items, so a caller loads only their catalogs. */
export const mentionedAppIds = (rawValues: ReadonlyArray<string>): string[] => [
  ...new Set(rawValues.flatMap((raw) => parseItem(raw)?.applicationId ?? [])),
]

const belongsToApp = (item: ParsedItem, catalog: ItemCatalog): boolean => {
  const offered = item.kind === "role" ? catalog.rolesByApp : catalog.entitlementsByApp
  return (offered[item.applicationId] ?? []).some((target) => target.id === item.targetId)
}

const dedupe = (items: ReadonlyArray<ParsedItem>): ParsedItem[] => {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = encodeItem(item)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * Decode and validate the repeated `item` fields: each must be well formed and
 * name a role or entitlement that belongs to its own application; duplicates
 * collapse; 1 to MAX_ITEMS remain.
 */
export function parseInvitationItems(rawValues: ReadonlyArray<string>, catalog: ItemCatalog): ItemsResult {
  const parsed = rawValues.map(parseItem)
  const wellFormed = parsed.filter((item): item is ParsedItem => item !== null)
  if (wellFormed.length !== parsed.length) return { ok: false, error: "items_invalid" }
  const items = dedupe(wellFormed)
  if (items.length === 0) return { ok: false, error: "items_required" }
  if (items.length > MAX_ITEMS) return { ok: false, error: "items_too_many" }
  if (!items.every((item) => belongsToApp(item, catalog))) return { ok: false, error: "items_invalid" }
  return { ok: true, items }
}

/** Replace the encoded items starting with `prefix` by `picked`; every other item is kept. */
export function replaceGroup(
  selection: ReadonlyArray<string>,
  prefix: string,
  picked: ReadonlyArray<string>,
): string[] {
  return [...selection.filter((value) => !value.startsWith(prefix)), ...picked]
}

export const withoutItem = (selection: ReadonlyArray<string>, encoded: string): string[] =>
  selection.filter((value) => value !== encoded)

/** How many picks each application has. */
export function countByApp(selection: ReadonlyArray<string>): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const parsed of selection.map(parseItem)) {
    if (parsed) counts[parsed.applicationId] = (counts[parsed.applicationId] ?? 0) + 1
  }
  return counts
}

interface Named {
  readonly id: string
  readonly displayName: string
}

/** Label every offered item ("Immich · Viewer") by its encoded form, so a tag does no lookups. */
export function buildItemLabels(
  applications: ReadonlyArray<Named>,
  catalog: {
    readonly rolesByApp: Record<string, ReadonlyArray<Named>>
    readonly entitlementsByApp: Record<string, ReadonlyArray<Named>>
  },
): Map<string, string> {
  const labels = new Map<string, string>()
  for (const app of applications) {
    const groups: ReadonlyArray<readonly [ItemKind, ReadonlyArray<Named>]> = [
      ["role", catalog.rolesByApp[app.id] ?? []],
      ["ent", catalog.entitlementsByApp[app.id] ?? []],
    ]
    for (const [kind, targets] of groups) {
      for (const target of targets) {
        labels.set(
          encodeItem({ applicationId: app.id, kind, targetId: target.id }),
          `${app.displayName} · ${target.displayName}`,
        )
      }
    }
  }
  return labels
}

/** What the repository stores for one item: a role or an entitlement, never both. */
export type ItemInput = {
  readonly applicationId: string
  readonly resourceId?: string
} & (
  | { readonly roleId: string; readonly entitlementId?: undefined }
  | { readonly entitlementId: string; readonly roleId?: undefined }
)

/** The repository's item input for a parsed item. */
export const toItemInput = (item: ParsedItem): ItemInput =>
  item.kind === "role"
    ? { applicationId: item.applicationId, roleId: item.targetId }
    : { applicationId: item.applicationId, entitlementId: item.targetId }
