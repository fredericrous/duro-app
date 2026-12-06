+++
type = "task"
mode = "afk"
status = "closed"
blocked_by = []
due = "2026-12-05"
repos = ["duro-app"]
+++

# Pre-existing drift found during the greenrack sweep

## Question

The sweep found drift that was already on main: `global.css` dark muted `#888` and accent `#3b82f6` differ from the DS values; the cert Drawer does not take focus on open; the 404 page ignores the light theme; verify-duro-app's generated-from hashes are stale for six files. Which are worth fixing, and in which order?

## Look at

- `app/global.css`, the cert Drawer in `app/routes/admin*`, the 404 route.
- `.claude/skills/verify-duro-app/` and its generated-from hashes.

## Answer looks like

One line per item: fix (with its PR) or close as not worth doing, with the reason.

## Resolution

gist: dark muted/accent variables now match the design system, the 404 page follows the light theme, verify-duro-app's hashes are refreshed, and the Drawer focus stays the design system's.

- `app/styles/global.css` dark `#888`, `#3b82f6`, `#2563eb` → `#b0b0b0`, `#6aaffc`, `#93c5fd` (the DS dark values): fix, this PR.
- 404 ignored the light theme: fix, this PR. An unmatched URL renders the root ErrorBoundary without loader data, so `Layout` forced dark over the pre-paint script's `data-theme`; it now adopts the document's. Measured before (dark on a light cookie) and after (light).
- Cert Drawer takes no focus: close, not duro-app's. The modal Drawer (below `md`) leaves focus on its trigger; that is greenharness/greenrack#200 (t04). The wide DetailPanel does take focus.
- verify-duro-app hashes: fix, this PR. Nine files had moved, none changing a Launch/Doctor/Drive step (t05, t11, t12 were verified against them); hashes refreshed.
- Plan: [docs/plans/2026-12-06-pre-existing-visual-drift.md](../../plans/2026-12-06-pre-existing-visual-drift.md).
