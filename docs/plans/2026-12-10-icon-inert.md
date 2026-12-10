---
status: done
branch: prog/agents-many-nodes/an-t130-duro-app-icon-inert
repos: [duro-app]
ticket: homelab:agents-many-nodes/an-t130-duro-app-icon-inert
---

# Render a DashboardApp icon inert

Icon.tsx injected the catalog's SVG with `dangerouslySetInnerHTML`, so any
account that can write a DashboardApp could run script on the dashboard origin.

Choice: render an `<img>` from a `data:image/svg+xml` URL. Browsers run no
script and load no subresource in an SVG image, whatever the markup holds; a
sanitiser would be an allow-list to keep current. The one caller (catalog.tsx)
is unchanged.

Tile IDs: duro-app keys a tile by the operator's `id` only as a map key
(`iconBySlug`, `urlBySlug`, `staticBySlug`), a React key and the application
`slug` column; none is a URL path segment, so `<namespace>/<name>` already
works. A loader test locks it.

Verification: Icon.test.tsx (script and `onload=` inert), catalog.test.tsx
(ID with a `/`), vitest on the touched routes.
