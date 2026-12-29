// @vitest-environment node
import { describe, it, expect, beforeEach } from "vitest"
import { Effect } from "effect"
import * as SqlClient from "@effect/sql/SqlClient"
import { parsePreferenceMutation, handlePreferenceMutation } from "./mutations"
import type { AuthInfo } from "~/shared/auth.server"
import { truncateAll, testRunEffect } from "~/test/test-runtime"

const auth: AuthInfo = { sub: "testuser-sub", user: "testuser", email: "test@example.com", groups: ["users"] }

beforeEach(async () => {
  await truncateAll()
})

describe("parsePreferenceMutation", () => {
  it.each(["issueCert", "emailRevealLink", "showClaimLink", "renewCert", "revokeCert", "renameCert"])(
    "refuses the certificate intent %s",
    (intent) => {
      const fd = new FormData()
      fd.append("intent", intent)
      fd.append("serialNumber", "abc-123")
      fd.append("revealToken", "tok-abc")
      expect(parsePreferenceMutation(fd, auth)).toEqual({ error: "Unsupported action" })
    },
  )

  it("parses saveDisplayPrefs, mapping the AUTO sentinel to null", () => {
    const fd = new FormData()
    fd.append("intent", "saveDisplayPrefs")
    fd.append("timezone", "Europe/Paris")
    fd.append("timeFormat", "auto")
    const parsed = parsePreferenceMutation(fd, auth)
    expect(parsed).toEqual({ intent: "saveDisplayPrefs", timezone: "Europe/Paris", timeFormat: null, auth })
  })

  it("rejects saveDisplayPrefs with an unknown timezone", () => {
    const fd = new FormData()
    fd.append("intent", "saveDisplayPrefs")
    fd.append("timezone", "Mars/Olympus")
    fd.append("timeFormat", "24")
    const parsed = parsePreferenceMutation(fd, auth)
    expect(parsed).toEqual({ error: "Invalid display preferences" })
  })

  it.each(["auto", "same_tab", "new_tab"])("parses saveLinkTargetMode %j", (mode) => {
    const fd = new FormData()
    fd.append("intent", "saveLinkTargetMode")
    fd.append("mode", mode)
    expect(parsePreferenceMutation(fd, auth)).toEqual({ intent: "saveLinkTargetMode", mode, auth })
  })

  it.each(["true", "false", "on", "", "sideways"])("rejects saveLinkTargetMode %j", (mode) => {
    // "true"/"false" was the previous release's encoding — a stale bundle must
    // be rejected loudly, not coerced into a wrong-but-plausible mode.
    const fd = new FormData()
    fd.append("intent", "saveLinkTargetMode")
    fd.append("mode", mode)
    expect(parsePreferenceMutation(fd, auth)).toEqual({ error: "Invalid link-target preference" })
  })

  it("rejects saveLinkTargetMode when the field is missing entirely", () => {
    const fd = new FormData()
    fd.append("intent", "saveLinkTargetMode")
    expect(parsePreferenceMutation(fd, auth)).toEqual({ error: "Invalid link-target preference" })
  })

  it("rejects an unknown intent instead of falling through to saveLocale", () => {
    // The old catch-all turned a retired intent from a stale bundle into a
    // baffling "Missing locale".
    const fd = new FormData()
    fd.append("intent", "saveOpenInNewTab")
    fd.append("openInNewTab", "true")
    expect(parsePreferenceMutation(fd, auth)).toEqual({ error: "Unsupported action" })
  })

  it("parses saveTheme with a valid theme", () => {
    const fd = new FormData()
    fd.append("intent", "saveTheme")
    fd.append("theme", "light")
    expect(parsePreferenceMutation(fd, auth)).toEqual({ intent: "saveTheme", theme: "light", auth })
  })

  it("parses saveTheme with the system preference", () => {
    const fd = new FormData()
    fd.append("intent", "saveTheme")
    fd.append("theme", "system")
    expect(parsePreferenceMutation(fd, auth)).toEqual({ intent: "saveTheme", theme: "system", auth })
  })

  it("rejects saveTheme with an unknown theme", () => {
    const fd = new FormData()
    fd.append("intent", "saveTheme")
    fd.append("theme", "neon")
    expect(parsePreferenceMutation(fd, auth)).toEqual({ error: "Invalid theme" })
  })

  it("parses saveLocale as default", () => {
    const fd = new FormData()
    fd.append("locale", "fr")
    const parsed = parsePreferenceMutation(fd, auth)
    expect(parsed).toEqual({ intent: "saveLocale", locale: "fr", auth })
  })

  it("returns error for missing locale", () => {
    const fd = new FormData()
    const parsed = parsePreferenceMutation(fd, auth)
    expect(parsed).toEqual({ error: "Missing locale" })
  })
})

describe("handlePreferenceMutation", () => {
  it("saveLocale persists the new locale to preferences and returns a redirect marker", async () => {
    const outcome = await testRunEffect(
      handlePreferenceMutation({ intent: "saveLocale", locale: "fr", auth }) as unknown as Effect.Effect<
        unknown,
        unknown,
        never
      >,
    )
    expect(outcome).toMatchObject({ _redirect: "/settings" })

    // The locale row should now exist in the preferences table.
    const rows = await testRunEffect(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql<{ locale: string | null }>`
          SELECT locale FROM user_preferences WHERE username = ${auth.user!}`
      }) as Effect.Effect<Array<{ locale: string | null }>, never, never>,
    )
    expect(rows[0]?.locale).toBe("fr")
  })

  it("saveLocale rejects an unsupported language", async () => {
    const outcome = await testRunEffect(
      handlePreferenceMutation({ intent: "saveLocale", locale: "xx", auth }) as unknown as Effect.Effect<
        unknown,
        unknown,
        never
      >,
    )
    expect(outcome).toEqual({ error: "Invalid language" })
  })
})
