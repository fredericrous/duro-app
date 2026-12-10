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
sanitiser would be an allow-list to keep current. Its callers (catalog.tsx and
AppCard.tsx) are unchanged. An empty icon renders nothing; a missing xmlns is
added, since an image needs it. `currentColor` icons now draw black (an image
cannot inherit text colour): accepted, noted as a follow-up.

Tile IDs: duro-app keys a tile by the operator's `id` only as a map key
(`iconBySlug`, `urlBySlug`, `staticBySlug`), a React key and the application
`slug` column; none is a URL path segment, so `<namespace>/<name>` already
works. A loader test locks it.

Verification (observed): the hostile SVG (script + onload=) renders as
`<img src="data:image/svg+xml;charset=utf-8,%3Csvg...">`, no `<script`, `<svg`
or ` onload=` in the markup. `<svg viewBox="0 0 1 1"/>` decodes to contain the
xmlns, also behind an XML prolog and comment; `svg=""` renders "". Tile id
`media/jellyfin` keys both loader maps. Icon renders through `html.img`, no
lint disable. The `currentColor` follow-up is filed with the ticket closure.
