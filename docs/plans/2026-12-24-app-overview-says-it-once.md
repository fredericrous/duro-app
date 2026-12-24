---
status: done
branch: prog/follow-ups/clever-bay-app-overview-repeats-the-header-in-english
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/clever-bay-app-overview-repeats-the-header-in-english
plan-id: p-01MAK8DMCGD3FBVRAX99NXSZ85
---

# App overview says it once

## Review panel

👉 **Decide:** none — approve if the readiness badge staying in the Overview is right.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript, react, ui-design (sonnet); ⚠ codex: usage limit.
**Changed by review:** existing route test updated; future sync dates clamped; heading size and header spacing named.
**Verdicts:** round 2: 4 approve; 0 carried; words 680 → 824 (×1.21); remove 0, merge 0.
📄 Full reviews: [reviews](2026-12-24-app-overview-says-it-once.reviews.md)

## Picture

```
 today                               after this plan
 -----                               ---------------
 Jellyfin                            Jellyfin
 jellyfin . (Sur demande)            jellyfin (Sur demande) (Active)
   . (Active)Films et series         Films et series
 [tabs]                              [tabs]
 Jellyfin (request) (Enabled)
   (Configuree)  [Grant access]      Maturite (Configuree)
                                                [Accorder l'acces]
```

The page header states the name and the status badges once; the Overview
keeps only the readiness badge, which the header does not show, in the
reader's language.

## Goal

On `/admin/applications/:id`, an administrator reads the application's name,
access mode and enabled state once, in the page header, with the description on
its own line. The Overview shows no English on the French page.

## Non-goals

- The quick-grant dialog that "Grant access" opens has its own English
  literals; it is another component and goes to a follow-up.
- The owner still shows as its principal id.
- The server's raw error detail after a failed sync's message stays as written.
- "Application details" keeps its slug and description rows: it is the full record.
- No change to the other tabs, or to the dashboard that shares
  `SetupCompleteness` and `StatGrid`.

## Code review

- duro-app: react, lang:typescript, ui-design (backend left out: the only server change is one timestamp in the loader's return)

## Behaviour

- Page header: the name; then one wrapping row with the slug, the access mode
  badge and the enabled badge, separated by a gap instead of middle dots; then
  the description as a paragraph on its own line, absent when there is none.
  The three rows are a `Stack gap="xs"`; the badge row is a `Cluster gap="sm" align="center"`.
- Overview, first row: the label "Readiness" / "Maturité" with the readiness
  badge on the left, the "Grant access" button on the right. The name, the
  access mode badge and the enabled badge are gone from it.
- The rest of the Overview keeps its layout and order. Every string comes from
  the catalog, reusing an existing key where one says the same thing
  (`admin.applications.grantAccess`, `admin.cols.*`, `admin.applications.tabs.roles`,
  `admin.applications.sections.grants`); new keys go under
  `admin.applications.overview` in both languages.
- "Last sync" reads as relative time in the reader's language ("2 hours ago",
  "il y a 2 heures") through greenrack's `relative`, measured from a `now` the
  loader returns, so the server and the browser render the same text. No sync,
  or an unreadable date, reads "Never" / "Jamais". A date after `now` is clamped to `now`, as today.
- With the repeated level 3 heading gone, "Setup completeness" and "Application
  details" become level 3 on this page at their present size (`size="sm"`; level 3 defaults to `md`), so the outline
  skips no level. The dashboard's setup card stays level 4.

## Preview

evidence: the only visible changes are the header break, the dropped repeat and the translated strings, all decided here.

The PR body carries `Mockup: none`.

## Phases

- [x] Phase 1 — `app/components/AppOverview/AppOverview.tsx`,
      `app/components/AppOverview/SetupCompleteness.tsx` (an optional heading level, 4 by default, keeping `size="sm"` at either level; "Application details" likewise),
      `app/routes/` (the application page `admin.applications.$id.tsx`: header block, `now` in the loader),
      `app/locales/en/translation.json`, `app/locales/fr/translation.json`, and the
      route's test file `admin.applications.$id.test.tsx` (new page tests; its `getAllByText("request")` matches
      only the removed Overview badge and becomes "By request"); ticket Resolution in
      `docs/programmes/follow-ups/clever-bay-app-overview-repeats-the-header-in-english.md`.

## Decision log

- 2026-12-24: the readiness badge stays in the Overview, with a label, because
  the header does not show it; moving it up would add a status to all eight
  tabs. decided-by: agent (ADR-0080).
- 2026-12-24: `feat/one-invitation` has not landed and its session is gone. It
  adds a `roleCount` prop to `AppOverview` and edits other lines of the route;
  it rebases when it lands.

## Verification

- Phase 1, tests (in the route's test file, through its `renderPage`, `now` a fixed past instant): render the page with a French catalog, an application with
  a description, a plugin-less starter role set and a last sync two hours before `now` →
  the name appears as one heading; the access mode and enabled labels appear once each;
  each former English literal is absent and its French text present ("Description", the same word in both, excepted); "il y a 2 heures" shows;
  with a null and with an unreadable `lastSyncedAt`, "Jamais"; with a `lastSyncedAt` after `now`, never "dans …"; with a plugin, its slug and version;
  both Overview panel titles are level 3, and `SetupCompleteness` without the prop stays level 4;
  while a sync is in flight, the button reads its French pending text → observed 2026-12-24: all pass, 55 of 55 in the route, tab and Overview test files
- Phase 1, browser on the dev server, French and English, at 1280 and 390 px: the description's top is at or below the
  bottom of the badge row; the Overview's text holds none of the former English literals in French;
  nothing passes the content box at 390 px; the "Last sync" value may wrap between words, inside its card; headings go 2, 3 with no skip caused by this change;
  no console error or hydration warning → observed
  2026-12-24 (tree b6323d127209): description 4 px below the badges in both languages at both widths; no English in
  the French Overview; document width 390 of 390, only the tab scroller's content passes the edge; "il y a 5 secondes"
  stays in its card at both widths; both panel titles level 3 at 20 px, as on the base; the dashboard's headings
  are the same as on the base; no console error, no hydration warning

## Implementation review

- implementation-review: approve-with-changes, fixed (stale test comment); delta approve.
- react: approve. lang:typescript: approve-with-changes, fixed (test setup, import); delta approve.
- ui-design: approve-with-changes, fixed ("Principaux", real ellipsis); delta approve.

## Outcome

The header states the name, badges and description on three rows; the Overview
repeats none of them and reads in the reader's language. The shared "Syncing…"
label on the applications list gained a real ellipsis. relais run
`run-6635a9735264e-561f` was accepted. Left for follow-ups: the quick-grant
dialog's English literals, and the stat values marked up as level 2 headings.

<!-- panel: repos=duro-app reviewers=backend,lang:typescript,react,ui-design body-sha=ca7571c63226 -->
