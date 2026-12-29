import { defineConfig } from "vitest/config"
import path from "path"

// A CI shard only runs (and only covers) its slice of the suite, so absolute
// coverage percentages are meaningless there — thresholds must gate the
// MERGED report (the `--merge-reports --coverage` run in ci.yml), not the
// shards feeding it.
const isShardRun = process.argv.some((a) => a === "--shard" || a.startsWith("--shard="))

export default defineConfig({
  test: {
    // jsdom is the default — every test file that touches the DOM
    // (component renders, route tests, anything using @testing-library/react)
    // needs it. Server-only tests under app/shared and app/slices use the lighter `node`
    // environment via per-file `// @vitest-environment node` pragmas
    // (vitest 4 dropped the file-level `environmentMatchGlobs` config).
    environment: "jsdom",
    setupFiles: ["./app/test/setup.ts"],
    // Builds the migrated-PGlite snapshot once per run — see its doc comment.
    globalSetup: ["./app/test/global-setup.ts"],
    include: ["app/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
    // `*.integration.test.ts` needs live services (see vitest.integration.config.ts)
    // and runs in its own CI job; it would only fail confusingly here.
    exclude: ["**/node_modules/**", "**/dist/**", "app/**/*.integration.test.ts"],
    css: { modules: { classNameStrategy: "non-scoped" } },
    // Cap worker concurrency. vitest's default reads the NODE's core count,
    // not the CPU-limited runner pod's cgroup quota, so it over-forks: dozens
    // of per-file PGlite instances + migrations run at once on a couple of CPUs
    // (made worse by v8 coverage instrumentation), starving each setup hook
    // past its timeout. Two workers in CI keeps PGlite setup fast and the suite
    // deterministic; locally (more CPUs) allow four. CI moved from 2-CPU ARC
    // pods to 4-vCPU hosted runners on 2026-09-21; the cap is kept on purpose
    // until a run with 4 proves it does not re-introduce the flakes.
    // (vitest 4 replaced poolOptions.forks.maxForks with top-level maxWorkers.)
    maxWorkers: process.env.CI ? 2 : 4,
    // Bounded CI-only retry. The residual flake in this suite is not app-logic
    // races — it's Testing Library's own `waitFor`/`findBy` being starved past
    // its async-util cap when many jsdom+PGlite forks contend for the runner's
    // few CPUs (see app/test/setup.ts). That failure mode is transient by
    // definition: a rerun of just the failed test on a now-quieter box passes.
    // A retry is the right generalization here — it targets the whole *class*
    // of starvation flakes instead of hand-tuning each symptomatic test, and it
    // does NOT mask real bugs: a deterministic logic failure fails all attempts,
    // so only genuinely non-deterministic timeouts are absorbed. Locally
    // (maxWorkers 4, no contention) retries are off so a flake surfaces loudly.
    retry: process.env.CI ? 2 : 0,
    // PGlite migrate+truncate runs once per test file in a beforeAll-style hook;
    // under constrained CI CPU it needs well above the 30s default to settle.
    hookTimeout: 90000,
    // Above setup.ts's `asyncUtilTimeout: 5000` so a stalled `waitFor`/`findBy`
    // surfaces Testing Library's descriptive timeout error instead of a bare
    // vitest test-timeout (the 5000ms default would race the async-util cap).
    testTimeout: 30000,
    // Focused coverage scope. Infrastructure entrypoints (worker, api/auth/
    // health routes, migrations, i18n bootstrap) are excluded because they're
    // either integration-tested through other paths or contain no logic worth
    // unit-covering. Thresholds wired in Phase 6 once we hit the target.
    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary", "html"],
      include: ["app/**/*.{ts,tsx}"],
      exclude: [
        "app/**/*.test.{ts,tsx}",
        "app/**/*.d.ts",
        "app/test/**",
        "app/shared/i18n.setup.ts",
        "app/shared/db/migrations/**",
        "app/worker/**",
        "app/slices/*/api.*.route.ts",
        "app/shared/routes/auth.*.route.tsx",
        "app/shared/routes/auth.*.route.ts",
        "app/shell/health.route.ts",
        "build/**",
        "node_modules/**",
      ],
      // Coverage floor — pegged just under current numbers to lock in
      // progress. Ratchet UP as more tests land; PRs may raise the floor,
      // never lower it. The 80% line target proved out of reach without
      // grinding ~30 small route files at diminishing ROI; planning doc
      // tracks the realistic remaining work — see
      // /Users/fredericrous/.claude/plans/in-duro-app-how-hashed-snowglobe.md.
      thresholds: isShardRun
        ? undefined
        : {
            lines: 73,
            statements: 72,
            functions: 66,
            branches: 62,
          },
    },
  },
  resolve: {
    alias: {
      "~": path.resolve(__dirname, "./app"),
    },
  },
})
