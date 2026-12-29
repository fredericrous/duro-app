// @vitest-environment node
import { describe, expect, it } from "vitest"
import i18next from "i18next"
import "~/shared/i18n.setup"
import { certErrorKey, type CertErrorCode } from "./cert-errors"

// A Record, so a code added to the union and not listed here fails typecheck.
const CODES = Object.keys({
  noEmail: true,
  linkNotFound: true,
  notFound: true,
  revoking: true,
  resendTooSoon: true,
  noPendingSetup: true,
  expired: true,
  abandoned: true,
  issueFailed: true,
  renewFailed: true,
  sendLinkFailed: true,
  showLinkFailed: true,
  revokeFailed: true,
  renameFailed: true,
} satisfies Record<CertErrorCode, true>)

describe("certErrorKey", () => {
  it.each([...CODES, "an unknown value"])("%s has a text in en, and a different one in fr", (value) => {
    const key = certErrorKey(value)
    for (const lng of ["en", "fr"]) {
      expect(i18next.exists(key, { lng, fallbackLng: [] })).toBe(true)
      expect(i18next.t(key, { lng })).not.toBe(key)
    }
    expect(i18next.t(key, { lng: "fr" })).not.toBe(i18next.t(key, { lng: "en" }))
  })

  it.each(CODES)("%s is not answered with the generic text", (code) => {
    expect(certErrorKey(code)).not.toBe("devices.errors.unknown")
  })

  it("keeps the existing texts for the expired and abandoned refusals", () => {
    expect(certErrorKey("expired")).toBe("devices.list.revokeExpired")
    expect(certErrorKey("abandoned")).toBe("devices.list.revokeAbandoned")
  })

  it.each(["Certificate not found", "Invalid origin", "toString", ""])("gives %j the generic text", (value) => {
    expect(certErrorKey(value)).toBe("devices.errors.unknown")
  })
})
