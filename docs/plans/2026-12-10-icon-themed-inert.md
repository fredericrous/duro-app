---
status: done
branch: prog/agents-many-nodes/an-t139-duro-app-themed-inert-icons
repos: [duro-app]
ticket: homelab:agents-many-nodes/an-t139-duro-app-themed-inert-icons
---

# Draw currentColor icons in the theme colour, still inert

an-t130 renders a DashboardApp icon as an `<img>` from a data URL, which is
inert but paints `currentColor` black (unreadable in dark mode).

Choice: an icon whose every paint value (fill, stroke, stop-color, ..., in
attributes, `style=` or a `<style>` block) is `currentColor`, `none`, `inherit`,
`transparent` or `url(...)`, with at least one `currentColor`, is drawn as a CSS `mask-image` (the same data URL) over a
span with `background-color: currentColor`. No SVG DOM, no script, no
subresource; the colour follows the surrounding text colour in both themes.
Any other icon (a fixed colour anywhere) stays an `<img>` and keeps its own colours. The `holds-until`
note in `Icon.tsx` is removed. Callers are unchanged.

Rejected: rewriting `currentColor` to a token before encoding (the theme is
only known in the browser; a data URL cannot follow a theme switch).

Verification (observed): vitest renders a `currentColor` icon with `<script>`
and `onload=` as a `<span>` with no `<svg>`, `<script>` or `onload`. In a real
browser (dev server, temporary route, not committed): dark star
rgb(229,229,229) on rgb(15,15,15); light star rgb(26,26,26) on white; the
hostile icon paints, `window.__pwned` is undefined; a colour icon stays an
`<img>` (red in both themes).
