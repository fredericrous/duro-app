// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import dns from "node:dns"
import net from "node:net"
import os from "node:os"
import tls from "node:tls"
import { ConfigProvider, Effect, Either, Layer, ManagedRuntime } from "effect"
import { EmailError, EmailService, EmailServiceDev, EmailServiceLive, escapeHtml } from "./EmailService.server"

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
  // Each case uses its own host: nodemailer caches DNS answers per host for
  // the whole module, which would bypass the resolver stubs below.
  const configLayer = (host: string, port?: string) =>
    Layer.setConfigProvider(
      ConfigProvider.fromMap(
        new Map([
          ["SMTP_HOST", host],
          ["SMTP_USER", "user"],
          ["SMTP_PASS", "pass"],
          ...(port ? [["SMTP_PORT", port] as const] : []),
        ]),
      ),
    )

  // A host with both families, as stalwart-mail-external is in the cluster.
  const stubDualStack = () => {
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
      callback: (error: null, addresses: string[]) => void,
    ) => callback(null, ["192.0.2.10"])) as unknown as typeof dns.Resolver.prototype.resolve4)
    vi.spyOn(dns.Resolver.prototype, "resolve6").mockImplementation(((
      _host: string,
      callback: (error: null, addresses: string[]) => void,
    ) => callback(null, ["2001:db8::10"])) as unknown as typeof dns.Resolver.prototype.resolve6)
  }

  const sendThrough = (host: string, port?: string) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const emailService = yield* EmailService
        return yield* Effect.either(emailService.sendNotificationEmail("a@example.com", "S", "H", "B"))
      }).pipe(Effect.provide(Layer.provide(EmailServiceLive, configLayer(host, port)))),
    )

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("dials the IPv4 address of a dual-stack SMTP host on 587 (t44)", async () => {
    stubDualStack()
    const dials: net.NetConnectOpts[] = []
    vi.spyOn(net, "connect").mockImplementation(((options: net.NetConnectOpts) => {
      dials.push(options)
      throw new Error("no network in tests")
    }) as unknown as typeof net.connect)

    const sendOutcome = await sendThrough("smtp587.example.test")

    expect(Either.isLeft(sendOutcome) && sendOutcome.left).toBeInstanceOf(EmailError)
    expect(dials).toHaveLength(1)
    expect(dials[0]).toMatchObject({ host: "192.0.2.10", localAddress: "0.0.0.0" })
  })

  it("dials IPv4 over implicit TLS on 465 and keeps the host name for SNI (t44)", async () => {
    stubDualStack()
    const dials: tls.ConnectionOptions[] = []
    vi.spyOn(tls, "connect").mockImplementation(((options: tls.ConnectionOptions) => {
      dials.push(options)
      throw new Error("no network in tests")
    }) as unknown as typeof tls.connect)

    const sendOutcome = await sendThrough("smtp465.example.test", "465")

    expect(Either.isLeft(sendOutcome) && sendOutcome.left).toBeInstanceOf(EmailError)
    expect(dials).toHaveLength(1)
    expect(dials[0]).toMatchObject({
      host: "192.0.2.10",
      localAddress: "0.0.0.0",
      servername: "smtp465.example.test",
    })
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
