import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { CertInstallSteps } from "./CertInstallSteps"
import { t } from "~/test/test-utils"

describe("CertInstallSteps", () => {
  it("numbers the iPhone steps through Settings, with the fallback place", () => {
    render(<CertInstallSteps platform="ios" store="system" />)
    expect(screen.getByRole("list")).toHaveAttribute("role", "list")
    const items = screen.getAllByRole("listitem")
    expect(items).toHaveLength(5)
    expect(items[0]).toHaveTextContent(t("certReveal.installStep.ios1"))
    // react-strict-dom resets list-style, so each step carries its own number.
    expect(items[0]).toHaveTextContent(/^1\./)
    expect(items[4]).toHaveTextContent(/^5\./)
    // The <ol> already announces the position, so the drawn number is hidden.
    expect(items[0].querySelector('[aria-hidden="true"]')).toHaveTextContent("1.")
    expect(screen.getByText(t("certReveal.installStep.iosFallback"))).toBeInTheDocument()
  })

  it("numbers the Android steps through Encryption & credentials", () => {
    render(<CertInstallSteps platform="android" store="system" />)
    const items = screen.getAllByRole("listitem")
    expect(items).toHaveLength(4)
    expect(items[2]).toHaveTextContent(t("certReveal.installStep.android3"))
  })

  it("gives desktop Firefox its own store's import, not the keychain's", () => {
    render(<CertInstallSteps platform="macos" store="own" />)
    expect(screen.getByText(/Firefox keeps its own certificate store/)).toBeInTheDocument()
    expect(screen.queryByRole("list")).not.toBeInTheDocument()
  })

  it("gives a desktop its platform's paragraph", () => {
    render(<CertInstallSteps platform="windows" store="system" />)
    expect(screen.getByText(/Certificate Import Wizard/)).toBeInTheDocument()
  })

  it("falls back to a generic line for a platform it cannot place", () => {
    render(<CertInstallSteps platform={null} store="system" />)
    expect(screen.getByText(t("certReveal.installStep.unknown"))).toBeInTheDocument()
  })
})
