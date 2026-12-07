// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import dns from "node:dns"
import net from "node:net"
import os from "node:os"
import { ConfigProvider, Effect, Layer, ManagedRuntime } from "effect"
import { EmailService, EmailServiceDev, EmailServiceLive, escapeHtml } from "./EmailService.server"

// The Live variant uses nodemailer + reads /certs/ca.crt + renders
// React Email templates with i18n — full mockable surface but expensive.
// The Dev variant is what every test that touches the invite/cert flows
// indirectly uses; covering it locks down the contract.

describe("EmailService (Dev)", () => {
  const rt = ManagedRuntime.make(EmailServiceDev)

  it("sendInviteEmail resolves without throwing (logs only in dev)", async () => {
    const debug = vi.spyOn(console, "log").mockImplementation(() => {})
    await rt.runPromise(
      Effect.gen(function* () {
        const e = yield* EmailService
        yield* e.sendInviteEmail("alice@example.com", "tok", "admin", "en")
      }),
    )
    debug.mockRestore()
  })

  it("sendInviteEmail with no locale uses default", async () => {
    await rt.runPromise(
      Effect.gen(function* () {
        const e = yield* EmailService
        yield* e.sendInviteEmail("bob@example.com", "tok", "admin")
      }),
    )
  })

  it("sendInviteEmail returns a deterministic Message-ID built from the invite id", async () => {
    const debug = vi.spyOn(console, "log").mockImplementation(() => {})
    const messageId = await rt.runPromise(
      Effect.gen(function* () {
        const e = yield* EmailService
        return yield* e.sendInviteEmail("a@example.com", "tok", "admin", "en", "open-1", "inv-42")
      }),
    )
    // Webhook correlation depends on this exact shape: <invite-{id}@suffix>.
    expect(messageId).toMatch(/^<invite-inv-42@/)
    debug.mockRestore()
  })

  it("sendCertRenewalEmail resolves without throwing", async () => {
    await rt.runPromise(
      Effect.gen(function* () {
        const e = yield* EmailService
        yield* e.sendCertRenewalEmail("alice@example.com", "fr", "reveal-tok")
      }),
    )
  })

  it("sendNotificationEmail resolves without throwing (logs only in dev)", async () => {
    const debug = vi.spyOn(console, "log").mockImplementation(() => {})
    await rt.runPromise(
      Effect.gen(function* () {
        const e = yield* EmailService
        yield* e.sendNotificationEmail("alice@example.com", "Subject", "Heading", "Body", {
          text: "Go",
          url: "https://x/requests",
        })
      }),
    )
    debug.mockRestore()
  })
})

describe("EmailService (Live) transport", () => {
  // SMTP_PORT is left unset (587), so nodemailer dials through net.connect.
  const configLayer = Layer.setConfigProvider(
    ConfigProvider.fromMap(
      new Map([
        ["SMTP_HOST", "smtp.example.test"],
        ["SMTP_USER", "user"],
        ["SMTP_PASS", "pass"],
      ]),
    ),
  )

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("dials the IPv4 address of a dual-stack SMTP host (t44)", async () => {
    // A host with both families, as stalwart-mail-external is in the cluster.
    vi.spyOn(os, "networkInterfaces").mockReturnValue({
      eth0: [
        {
          address: "192.0.2.5",
          netmask: "255.255.255.0",
          family: "IPv4",
          mac: "00:00:00:00:00:01",
          internal: false,
          cidr: "192.0.2.5/24",
        },
        {
          address: "2001:db8::5",
          netmask: "ffff:ffff:ffff:ffff::",
          family: "IPv6",
          mac: "00:00:00:00:00:01",
          internal: false,
          cidr: "2001:db8::5/64",
          scopeid: 0,
        },
      ],
    })
    vi.spyOn(dns.Resolver.prototype, "resolve4").mockImplementation(((
      _host: string,
      cb: (e: null, a: string[]) => void,
    ) => cb(null, ["192.0.2.10"])) as never)
    vi.spyOn(dns.Resolver.prototype, "resolve6").mockImplementation(((
      _host: string,
      cb: (e: null, a: string[]) => void,
    ) => cb(null, ["2001:db8::10"])) as never)
    const dials: net.NetConnectOpts[] = []
    vi.spyOn(net, "connect").mockImplementation(((opts: net.NetConnectOpts) => {
      dials.push(opts)
      throw new Error("no network in tests")
    }) as never)

    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const e = yield* EmailService
          return yield* Effect.either(e.sendNotificationEmail("a@example.com", "S", "H", "B"))
        }),
      ).pipe(Effect.provide(Layer.provide(EmailServiceLive, configLayer))),
    )

    expect(result._tag).toBe("Left")
    expect(dials).toHaveLength(1)
    expect(dials[0]).toMatchObject({ host: "192.0.2.10", localAddress: "0.0.0.0" })
  })
})

describe("escapeHtml", () => {
  it("escapes the three HTML-significant characters", () => {
    expect(escapeHtml(`<b>a & b</b>`)).toBe("&lt;b&gt;a &amp; b&lt;/b&gt;")
  })
  it("leaves plain text unchanged", () => {
    expect(escapeHtml("just text")).toBe("just text")
  })
})
