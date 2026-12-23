+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["duro-app"]
+++

# App detail tabs lack a name and panels

## Question

The app detail tabs have an accessibility gap: `Tabs.List` has no accessible name, and `aria-controls` points to no panel because the content is not in `Tabs.Panel`.

## Look at

- `app/routes/admin.applications.$id.tsx`: `Tabs.Root`, `Tabs.List` and the conditional tab content.
- greenrack's `Tabs.Panel` and `Tabs.List` props.

## Answer looks like

A named tab list and one `Tabs.Panel` per tab.

## Done when

A test finds the tab list by name and the selected tab's panel by role.

Filed 2026-12-23 from the inbox line of 2026-12-07 (session e09346a6). The line's third point, a deep-linked or Review-selected tab not scrolled into view at 390 px, is fixed by t42.
