import { afterEach, describe, expect, it, vi } from "vitest"
import { act, waitFor } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { hydrateRoot } from "react-dom/client"
import type { ReactElement } from "react"

const loaderDataMock = vi.fn((): unknown => undefined)

// Layout renders router-only parts (Meta, Links, Scripts) and reads the root
// loader; none of them need a router to answer the question under test.
vi.mock("react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router")>()),
  useRouteLoaderData: () => loaderDataMock(),
  Meta: () => null,
  Links: () => null,
  Scripts: () => null,
  ScrollRestoration: () => null,
}))
vi.mock("~/shared/i18n.server", () => ({ resolveLocale: vi.fn(() => "en") }))
vi.mock("~/shared/session.server", () => ({ getSession: vi.fn(async () => null) }))
vi.mock("./runtime.server", () => ({ runEffect: vi.fn(async () => null) }))

import { Layout } from "./root"

let root: ReturnType<typeof hydrateRoot> | null = null

afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  delete document.documentElement.dataset.theme
  loaderDataMock.mockReset()
  loaderDataMock.mockReturnValue(undefined)
})

// Layout owns <html>, which React treats as a singleton: a client render would
// stamp its own data-theme over the pre-paint script's. Hydrate the server
// markup instead, as the browser does, with the pre-paint theme already set.
const hydrateDocument = async (ui: ReactElement, prePaintTheme: string) => {
  const markup = renderToString(ui)
  document.documentElement.innerHTML = markup.slice(markup.indexOf(">") + 1, markup.lastIndexOf("</html>"))
  document.documentElement.dataset.theme = prePaintTheme
  await act(async () => {
    root = hydrateRoot(document, ui)
  })
}

describe("root Layout without loader data (an unmatched URL)", () => {
  // The root loader does not run for a 404, so the server paints the default.
  // The pre-paint script has already set html[data-theme] from the cookie; the
  // Layout must adopt it rather than force dark over it (t17).
  it("keeps the theme the pre-paint script set from the cookie", async () => {
    await hydrateDocument(<Layout>404</Layout>, "light")
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("light"))
  })

  it("does not force light over a dark pre-paint theme (control)", async () => {
    await hydrateDocument(<Layout>404</Layout>, "dark")
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"))
  })
})
