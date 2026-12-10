/**
 * The application slug of a dashboard tile. The operator qualifies tile ids as
 * `<namespace>/<name>` (an older one sent the bare name); governance keys
 * applications, grants, plugin systems and the invite-only list on the bare
 * name, so the namespace is dropped wherever a tile id meets a slug.
 */
export const slugOfTileId = (id: string): string => id.slice(id.lastIndexOf("/") + 1)
