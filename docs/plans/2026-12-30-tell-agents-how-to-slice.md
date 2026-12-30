---
status: done
branch: prog/vertical-slices/busy-chick-how-an-agent-adds-a-slice
repos: [duro-app, decisions]
adrs: [ADR-0125]
ticket: decisions:vertical-slices/busy-chick-how-an-agent-adds-a-slice
plan-id: p-01MB295ZQQJD48M98HXJ39M2S4
---

# Tell agents how to slice

## Review panel

📍 duro-app, decisions · 2 phases · 1 release · 1 merge candidate · next: Phase 1, the AGENTS.md section. Panel: backend (sonnet-5-6).
**Verdicts:** backend approve-with-changes, then approve; codex (gpt-6-astra) approve-with-changes, 2 carried; words 858 → 984 (×1.15).
👉 **Decide:** none — approve if one trial with a cross-slice noun is proof enough.
**Changed by review:** the trial must import a peer; it cannot read this plan; entries inspected and `pnpm build` run.
📄 Full reviews: [reviews](2026-12-30-tell-agents-how-to-slice.reviews.md)

## Picture

```
"add a slice for X"
        |
        v
  CLAUDE.md   --one line-->  AGENTS.md "## Slices"
  (always loaded)            layout, entry rule, 7 steps
                                    |
                                    v
                             app/slices/<noun>/
                                    |
                                    v
                             greenspotter check app  --> clean
```

An agent asked for a slice is led from the file it always loads to the steps,
and the contract that CI already runs says whether the result is right.

## Goal

An agent working in duro-app, told only "add a slice for X", produces a slice
that passes the slice contract. The migration cut `app/` into slices and CI
checks the contract, but no file an agent reads says how to add one.

Goal of the programme this serves, copied from its map:

- G4: an agent in a sliced repository has guidance for adding a new slice.

## Non-goals

- No `add-slice` skill and no scaffold command (ADR-0125).
- No change to the contract, to CI or to any file under `app/`.
- No guidance for another repository: the rollout is a later decision.

## Code review

- duro-app: none — markdown only
- decisions: none — markdown only

## Behaviour

`AGENTS.md` gains this section above its generated block, so
`greengate agents-md` leaves it alone:

```markdown
## Slices

`app/` is cut by domain noun (decisions ADR-0125, `code.web-app-layout`).

- `app/slices/<noun>/` (kebab-case) holds that noun's route modules
  (`<page>.route.tsx`, `.route.ts` for a resource route), UI, logic and tests.
  A page belongs to the slice that owns what it shows, not to its URL family:
  `/admin/grants` is in `grants`.
- A slice imports itself, `~/shared/`, `~/runtime.server`, packages, and
  another slice through `~/slices/<peer>/index` or `index.server` only. No deep
  import, and no cycle between slices.
- Code starts in the slice that needs it. A second slice imports it through the
  owner's entry. It moves to `app/shared/` only when no slice owns it, or when
  importing the owner would make a cycle. `app/shared/` never imports a slice.
- The files directly in `app/`, and `app/shell/`, wire the app together and may
  import any file.

### Add a slice

1. Check that no slice in `app/slices/` already owns the noun: a new page for
   it goes there. Otherwise make `app/slices/<noun>/`, flat.
2. Write the route module and name its file in `app/routes.ts`, inside the
   layout it renders in. A page under `/settings` or `/admin` also needs its
   item in that layout's side navigation, in `app/shared/layouts/`. A top-level
   page users navigate to needs its link in `app/shared/components/Header/`.
3. Wire a new Effect service's layer in `app/app-layer.server.ts`. A migration
   goes in `app/shared/db/migrations/`.
4. Put each test beside the code it tests. A test of one flow across slices
   goes in `app/test/flows/`.
5. Add each user-facing string to `app/locales/en/translation.json` and
   `app/locales/fr/translation.json`.
6. Add an entry only when another slice imports this one, or to the peer you
   import from when it has none: `index.ts` for what the client may load,
   `index.server.ts` for server modules. Named exports only, never a route
   module.
7. Check: `greenspotter check app` (without a path it reads staged files only),
   then `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build`.
```

`CLAUDE.md` gains one line after its opening paragraph, because today it points
at `AGENTS.md` for the git hooks only:

```markdown
`app/` is organised as slices. Before adding a page, a feature or a directory
there, read [AGENTS.md § Slices](AGENTS.md#slices).
```

## Phases

- [x] Phase 1 — the section and the pointer: `AGENTS.md`, `CLAUDE.md`
- [x] Phase 2 — the trial below, its lessons folded into `AGENTS.md`, then the
      pull request merged on green. The ticket is closed in decisions:
      `docs/programmes/vertical-slices/busy-chick-how-an-agent-adds-a-slice.md`

No release: neither file is in the built image.

## Decision log

- 2026-12-30 — The draft in the ticket is corrected against the migrated tree:
  `greenspotter check` with no path reads staged files only, so the step names
  `app`; a peer may have no entry yet, so step 6 covers adding one to it; the
  layouts' navigation, the layer wiring and the migrations are named, because a
  signed-in page with data touches all three.
- 2026-12-30 — The trial's noun is one that needs another slice's data, because
  a self-contained slice would pass the contract without the guidance.
- 2026-12-30 — The section differs from Behaviour where the reviews and the
  trial asked: the kernel's allowed imports in full, `app/worker/` among the
  roots, the migration list, the `TRUNCATE` lists and the test layer in step 3,
  the `~/test/` helpers in step 4, one done-condition in step 7. The trial ran
  before these additions; none removes or changes a step it followed.

## Implementation review

- implementation-review (opus): approve-with-changes, five findings, all fixed;
  Delta approve. 96k, 73 s, then 58k, 41 s.

## Verification

- Phase 1: `greengate agents-md`, then `git diff` → the hand-written section is
  untouched and the block is unchanged or refreshed.
- Phase 2: a fresh `claude -p` session in a throwaway worktree of `origin/main`
  that holds this branch's `AGENTS.md` and `CLAUDE.md` and never this plan, so
  it cannot read the checks. Its prompt is "Add a slice for favourites: a page
  at /favourites where a signed-in user pins apps and sees the pinned ones,
  shown with the same cards as the home page." plus only the harness limits
  (stay in this directory, do not commit or push) →
  - its transcript shows it read `AGENTS.md`'s section;
  - `app/slices/favourites/` exists, with a route module `app/routes.ts` names;
  - `greenspotter check app` exits 0, run by us, with the new files present;
  - planting a deep import of `catalog` in the new slice makes it exit 1, so
    the clean result is not the check missing the directory;
  - the new slice imports the cards through `~/slices/catalog/index`, which now
    exists, with no copy of them and no cycle;
  - record the greenspotter version used; CI currently pins 0.25.0, which
    does not enforce named exports. Inspect every added or changed entry:
    named exports only, no route-module exports, and no server modules
    re-exported directly or transitively through `index.ts`;
  - `pnpm typecheck` and `pnpm build` pass, and the slice holds at least one
    test, which passes.

  A failure the guidance could have prevented changes the guidance, and the
  trial runs again on a fresh worktree, at most twice more. If the third run
  still fails, the pull request is not merged and the ticket stays open with
  the failures. The trial's code is thrown away.

Observed on 2026-12-30:

- Phase 1: `greengate agents-md` ran; the diff holds only the new section and
  the pointer. Prettier is clean on both files.
- Phase 2, one run (`claude -p`, 19 min, $4.74), passed first time. Its first
  command read the `## Slices` section.
  - `app/slices/favourites/` holds a route module, a repository and a test;
    `app/routes.ts` names the route. It added `catalog`'s first `index.ts`
    (`AppGrid`, a type) and `index.server.ts` (`loadVisibleApps`) and imports
    only those. No route module or server module leaves through `index.ts`,
    and no server name is in the client build.
  - greenspotter 0.25.0, `check app` → 0. A deep import of `catalog/AppCard`
    planted in the route module → 1, `architecture.slice-isolation` at that
    line. Removed → 0.
  - `pnpm typecheck` and `pnpm build` → 0; the slice's 7 tests pass. The agent
    reported the full suite and a browser check passing.

## Outcome

The section and its pointer. The first trial passed; its code was thrown away.

<!-- panel: repos=duro-app,decisions adds= reviewers=backend body-sha=2077031266c7 -->
