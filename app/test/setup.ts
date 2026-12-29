import "@testing-library/jest-dom/vitest"
import "./rsd-mock"
import "~/shared/i18n.setup"
import { afterAll, afterEach, beforeAll } from "vitest"
import { cleanup, configure } from "@testing-library/react"
import { server } from "./msw-server"

// Component-render tests drive a React Router `createRoutesStub`, whose loader
// resolves asynchronously — so assertions wait for the first paint via
// `waitFor`/`findBy`. Testing Library's default async timeout is 1000ms, which
// is comfortably met in isolation (~hundreds of ms) but gets starved when the
// full suite runs the jsdom + PGlite workers in parallel, surfacing as flaky
// `waitFor` timeouts (admin.grants, admin.applications, …). Raise the cap:
// `waitFor` still resolves the instant its condition holds, so green tests
// aren't slowed — only the worst-case ceiling moves. The per-test timeout
// (vitest.config.ts `testTimeout: 30000`) is kept above this so a genuine hang
// still surfaces waitFor's descriptive error rather than a bare test-timeout.
// Paired with a bounded CI-only `retry` (vitest.config.ts) that reruns a test
// starved past this ceiling — the two together are the generic starvation cure.
configure({ asyncUtilTimeout: 8000 })

// jsdom doesn't ship ResizeObserver. @greenharness/greenrack-ui's ScrollArea (and any DS
// component that observes element resizes) crashes without it. A no-op
// polyfill is enough — tests don't assert on resize-driven behaviour.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}

// jsdom doesn't ship matchMedia. `useMediaQuery` (admin.tsx: DetailPanel on
// wide screens, Drawer on narrow; theme and link-target hooks) calls
// window.matchMedia synchronously during render; without this stub it
// throws. The stub always reports a match so admin renders its wide variant
// in tests — the narrow variant is exercised via overrides where it matters.
// The page shell itself (AppShell) is CSS-responsive and needs no query.
if (typeof window !== "undefined" && typeof window.matchMedia === "undefined") {
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

// jsdom doesn't ship pointer capture or hit testing. @greenharness/greenrack-ui's DragDrop
// (5.7+) captures the pointer on its source and finds the zone under the
// release point with document.elementsFromPoint; without these a drag throws.
// jsdom lays nothing out (every rect is 0×0 at the origin), so this only keeps
// a drag from throwing: it returns the elements whose rect holds the point, in
// reverse document order (an approximation of a browser's topmost-first).
// A test that cares which zone is hit spies on it, as ApprovalGates does.
if (typeof Element !== "undefined" && typeof Element.prototype.setPointerCapture !== "function") {
  Element.prototype.setPointerCapture = function () {}
  Element.prototype.releasePointerCapture = function () {}
  Element.prototype.hasPointerCapture = function () {
    return false
  }
}
if (typeof document !== "undefined" && typeof document.elementsFromPoint !== "function") {
  document.elementsFromPoint = (x: number, y: number) =>
    [...document.body.querySelectorAll("*")]
      .filter((el) => {
        const r = el.getBoundingClientRect()
        return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
      })
      .reverse()
}

// Central MSW server: defaults live in msw-server.ts, tests override per
// case via `server.use(...)`. Listening here (not per file) means individual
// test files don't have to bootstrap MSW. `onUnhandledRequest: "error"`
// turns any unexpected fetch into a loud failure so silent network access
// can't sneak past the test suite.
beforeAll(() => server.listen({ onUnhandledRequest: "error" }))
afterEach(() => {
  server.resetHandlers()
  cleanup()
})
afterAll(() => server.close())
