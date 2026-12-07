---
status: done
branch: prog/follow-ups/t41-release-audit-every-severity
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/t41-release-audit-every-severity
plan-id: p-01M98EJ9EEYFZ8MW1SWKK1CBGQ
---

# Clear every audit advisory a release refuses

## Review panel

👉 **Decide:** none — approve if three patch bumps clear `audit-js`.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript (sonnet-5-5), codex (gpt-6-astra).
**Changed by review:** lockfile rule allows terser peer suffixes; frozen-lockfile and `pnpm why` checks added.
**Verdicts:** 3 approve-with-changes; 2 carried (lockfile-diff check, gate prints no per-lockfile output); words ×1.21.
📄 Full reviews: [reviews](2026-12-07-release-audit-every-severity.reviews.md)

## Picture

```
 package.json                      pnpm-lock.yaml      audit-js at release
 node-forge   ^1.4.3  -> ^1.4.4    1.4.3  -> 1.4.4  \
 minimatch    >=11.0.1 -> ^11.0.10 11.0.9 -> 11.0.10 > refused -> passes
 terser@5     (new)    ^5.51.3     5.51.2 -> 5.51.x  /
```

Three version floors move in the manifest, the lockfile follows, and the gate passes.

## Why

The release for t37 is refused by `audit-js`, which refuses every unwaived
advisory at any severity. At `0cd22b2`, `pnpm audit` at the root reports
three: terser 5.51.2 (moderate), node-forge 1.4.3 (low) and minimatch 11.0.9
(low). `npm audit` in `scripts/mcp` already reports none.

## Behaviour

After the change a release passes `audit-js` with no waiver. The app behaves
as before: all three are patch releases.

## Phases

- [x] Phase 1 — patch the three packages, refresh the lockfile and write the ticket's Resolution: `package.json`, `pnpm-lock.yaml`, `docs/programmes/follow-ups/t41-release-audit-every-severity.md`

## Changes

Then `pnpm install` refreshes the lockfile.

- `dependencies.node-forge`: `^1.4.3` becomes `^1.4.4` (direct dependency).
- `pnpm.overrides.minimatch`: `>=11.0.1` becomes `^11.0.10`. The existing key
  already lifts every older major onto 11, so its floor is raised in place; a
  second `minimatch@11` key would overlap it, and removing it would let the
  older majors back. The caret stops a later 12.x from arriving unreviewed.
- `pnpm.overrides`: add `terser@5` at `^5.51.3`, scoped to its major as t40
  did for cross-spawn and ws.

The only version changes in the lockfile diff are these three packages, plus the override and specifier lines. Keys and references whose peer suffix names terser (vite, vite-node, vitest, @vitest/mocker, vite-plugin-babel, @react-router/dev) are rewritten too, and that is expected.

## Non-goals

- No audit waiver, and no change to the `audit-js` gate.
- No parent bump (vite, greenrack, react-native).
- `scripts/mcp` is checked, not changed.
- No release: t37 cuts it.

## Code review

- duro-app: backend (lang left out: no source change)

## Verification

| Input                                                                                                                                   | Expected                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`                                                                                                        | exit 0, as the Dockerfile runs it                                                               |
| `pnpm audit` at the root                                                                                                                | exit 0, no vulnerabilities                                                                      |
| `npm audit` in `scripts/mcp`                                                                                                            | exit 0, no vulnerabilities                                                                      |
| `greengate run audit-js`                                                                                                                | output shows it ran on both lockfiles and passed, no waiver                                     |
| `pnpm why terser`, `pnpm why minimatch`                                                                                                 | only the patched version of each                                                                |
| `pnpm vitest run` on the cert tests and `app/lib/services/VaultPki.server.test.ts` under `app/lib` (the latter is the node-forge guard) | all pass                                                                                        |
| `pnpm typecheck`, `pnpm lint`, `pnpm build`                                                                                             | exit 0 (lint loads minimatch; build does not run terser, since Vite minifies with esbuild here) |

## Verification results

- `pnpm install --frozen-lockfile`: exit 0.
- `pnpm audit` at the root and `npm audit` in `scripts/mcp`: no vulnerabilities.
- `greengate run --raw audit-js` on the committed tree: `no known vulnerabilities`. It prints no line per lockfile; both are tracked, and the two direct audits are the per-lockfile evidence.
- `pnpm why`: terser 5.51.4, minimatch 11.0.10 only.
- `git diff --text` on the lockfile: only these three versions, terser peer suffixes and override and specifier lines.
- 12 cert and VaultPki test files under `app/lib`: 196 tests passed.
- `pnpm typecheck`, `pnpm lint` (0 errors, 20 warnings), `pnpm build`: exit 0.

## Decision log

- The branch also carries `chore(adr): refresh the fleet pack` (`.adr/packs/decisions.pack`): the worktree-task start step puts a behind pack on the task branch.

## Implementation review

- implementation-review (opus): approve-with-changes; phase ticked and results recorded; 39k tokens, 24 s.
- deliberate: the pack refresh stays on this branch, by the worktree-task start step.
- code-review backend (sonnet): approve, no findings; 60k tokens, 53 s.

<!-- panel: repos=duro-app reviewers=backend,lang:typescript,codex body-sha=1bd0818db0e6 -->
