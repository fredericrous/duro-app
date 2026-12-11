/**
 * The application slug of a dashboard tile. The operator qualifies tile ids as
 * `<namespace>/<name>` (an older one sent the bare name); governance keys
 * applications, grants, plugin systems and the invite-only list on the bare
 * name, so the namespace is dropped wherever a tile id meets a slug.
 */
export const slugOfTileId = (id: string): string => id.slice(id.lastIndexOf("/") + 1)

/** A bare id sorts before a qualified one, then by id: the winner when slugs collide. */
export const byTileIdPrecedence = (a: { id: string }, b: { id: string }): number =>
  Number(a.id.includes("/")) - Number(b.id.includes("/")) || a.id.localeCompare(b.id)

/**
 * Index tiles by application slug. When two share a bare name the first by
 * `byTileIdPrecedence` wins, the same one the governance sync keeps.
 */
export const tilesBySlug = <T extends { id: string }>(tiles: readonly T[]): Map<string, T> => {
  const out = new Map<string, T>()
  for (const t of [...tiles].sort(byTileIdPrecedence)) {
    const slug = slugOfTileId(t.id)
    if (!out.has(slug)) out.set(slug, t)
  }
  return out
}
