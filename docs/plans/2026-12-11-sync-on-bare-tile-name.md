---
status: done
branch: fix/sync-slug-bare-name
repos: [duro-app, duro-operator]
adrs: []
ticket: homelab:agents-many-nodes/an-t131-duro-operator-tile-ids-by-namespace
---

# Governance keys applications on the bare tile name

Canonical plan: `docs/plans/2026-12-11-duro-operator-tile-ids-by-namespace.md`
in the homelab repository.

duro-operator now sends tile ids as `<namespace>/<name>`. The governance sync,
the home grid and the catalog take the application slug from the id with
`slugOfTileId` (the part after the last `/`), so existing applications,
grants, plugin systems and the invite-only list keep their bare slugs, and
old and new operators both work. A bare id wins a slug clash, then id order.
No visual change is intended.
