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
  importing the owner would make a cycle. `app/shared/` imports only itself,
  `~/runtime.server` and packages, never a slice.
- The files directly in `app/`, `app/shell/` and `app/worker/` wire the app
  together and may import any file.

### Add a slice

1. Check that no slice in `app/slices/` already owns the noun: a new page for
   it goes there. Otherwise make `app/slices/<noun>/`, flat.
2. Write the route module and name its file in `app/routes.ts`, inside the
   layout it renders in. A page under `/settings` or `/admin` also needs its
   item in that layout's side navigation, in `app/shared/layouts/`. A top-level
   page users navigate to needs its link in `app/shared/components/Header/`.
3. Wire a new Effect service's layer in `app/app-layer.server.ts` and in
   `app/test/test-runtime.ts`. A migration goes in
   `app/shared/db/migrations/pg/` and is listed in
   `app/shared/db/client.server.ts`; add a new table to the `TRUNCATE` list in
   that file and in `app/test/test-runtime.ts`.
4. Put each test beside the code it tests; it may also import the helpers in
   `~/test/`. A test of one flow across slices goes in `app/test/flows/`.
5. Add each user-facing string to `app/locales/en/translation.json` and
   `app/locales/fr/translation.json`.
6. Add an entry only when another slice imports this one, or to the peer you
   import from when it has none: `index.ts` for what the client may load,
   `index.server.ts` for server modules. Named exports only, never a route
   module.
7. The slice is done when `greenspotter check app` (without a path it reads
   staged files only), `pnpm typecheck`, `pnpm lint`, `pnpm test` and
   `pnpm build` all exit 0.

<!-- greengate:start -->

## Git hooks (greengate)

This repository enforces pre-commit / pre-push checks. Ask the registry
rather than guessing before assuming a change is safe:

```sh
greengate list --json
greengate list --json --stage pre-push --pushed  # exactly what pushing next gates
```

Each check reports its _effective_ severity (`block`/`warn`, including any
`greengate.severity.*` override) and whether it fires here. The same output
carries `commit_style`: the subject and description limits `commit-msg`
enforces, and where the type's gitmoji is placed. It also carries
`branch_style`: name a branch `<prefix>/<name>` BEFORE creating it —
prefixes are add, automation, build, chore, docs, feat, fix, hotfix, perf, refactor, remove, revert, style, test — because `pre-push` refuses a
new branch that breaks the pattern, at the end of the work instead of the
start.

`git commit` and `git push` both run their checks first, and neither is
instant: pre-commit can invoke formatters, linters or clippy (a workspace
build), and pre-push gates include the test suite. Push with `greengate land`:
it runs every push gate the push owes on a snapshot of the exact commit,
with no connection open, then pushes, and the push itself skips them (git
connects before pre-push runs, and a remote may drop the idle session while a
suite runs). A bare `git push` whose push gates have not run on its tree is
refused at once (`greengate.pushGates refuse`, the default): run `greengate land`, or
`greengate rehearse --wait` (or `greengate run --stamp`) first and push again. Push a
release tag with `greengate land --tag <name>`: it runs the release audits on the
tagged commit first, which a branch rehearsal never does, and refuses a `v*`
tag off the default branch's first-parent line (tag the merge commit; override:
`greengate.releaseBranch`). Where
`greengate.rehearseOnCommit` is on, every commit already starts that rehearsal in
the background and `--wait` only follows it. Give these commands the
longest timeout your tooling allows, never its default: here a check is
killed only after 2m00s of silence or 1h00m in total
(`greengate.idleTimeout` / `greengate.timeout`) — and on Linux and macOS a silent
check whose processes are busy on CPU is not "silent": it can run to the
1h00m ceiling. A check waiting on a cargo or uv lock answers to
`greengate.lockWait` instead, the silence budget stretches with the machine's
load (`greengate.idleLoadScale`), and a heavy check (clippy, a test suite) may
first queue for a host slot (`greengate.hostSlots`) while other worktrees run
theirs. A test suite may legitimately run for most of that. If your tooling caps a foreground command below it,
land with `greengate land --detach` in the foreground: it exits at once and
prints the `greengate land --wait <receipt>` command, which follows the
land and exits with its code; a `--wait` cut short by the cap exits 75 and is run again,
and the land goes on meanwhile. A land run in the background instead is
refused by agent guards: its result is unknown when the call returns. Run
any other such command in the background and read its result when it exits —
while it runs, a line a minute on stderr says which check is alive and
when it last printed. A push killed mid-suite pushed nothing; a commit
killed mid-check committed nothing, and your unstaged work stays parked
until the next run says how to recover it. Neither is the checks failing —
it is the timeout. Run both bare and check the effect (`git log --oneline
-1`, `git ls-remote origin <branch>`): trimming their output with `| tail`
reports the pipe's exit status, so a killed or rejected run reads as
success.

This repository runs in project mode `rnd` (decisions ADR-0094): the
test gates (cargo-test, run-tests-js, go-test, pytest, test-selected) run
at neither commit nor push, so the test suite named above does not run
before the push unless it is declared under another name; every other
gate runs as declared, clippy, go-vet and pyright included. Each stage
names the gates it drops once, in a `skipped by mode rnd` line. A pull
request's CI only verifies the push gate's signed attestation of its
head and posts the status `greensummit/push-gate`, which is its green;
the full suite runs on each merge to main, and a red main is fixed
forward. Run the tests your change needs yourself before pushing.

Never bypass with `--no-verify`. To change enforcement, downgrade it
intentionally instead:

```sh
git config greengate.severity.<check-id> warn
```

`commit-msg` takes neither `hook.skip` nor a severity override. Write the
message it asks for, or change what it asks for — `greengate setup`, or
`greengate.commit.*` directly.

<!-- greengate:end -->
