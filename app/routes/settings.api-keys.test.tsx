import { describe, expect, it, vi, beforeEach } from "vitest"
import { Effect, Layer, Logger, LogLevel } from "effect"

vi.mock("~/lib/auth.server", () => ({
  requireAuth: vi.fn(),
}))
vi.mock("~/lib/runtime.server", () => ({
  runEffect: vi.fn(),
}))
vi.mock("~/lib/mutations/settings-api-keys.server", () => ({
  parseSettingsApiKeysMutation: vi.fn(),
  handleSettingsApiKeysMutation: vi.fn(),
}))

import { requireAuth } from "~/lib/auth.server"
import { runEffect } from "~/lib/runtime.server"
import { parseSettingsApiKeysMutation, handleSettingsApiKeysMutation } from "~/lib/mutations/settings-api-keys.server"
import { ApiKeyRepo, ApiKeyRepoError } from "~/lib/governance/ApiKeyRepo.server"
import { PrincipalRepo } from "~/lib/governance/PrincipalRepo.server"
import { action, loader } from "./settings.api-keys"
import { callAction, callLoader, expectData } from "~/test/route-utils"

// Error-level log lines the loader emitted, read through a replacement logger.
const errorLogs: string[] = []
const captureLogger = Logger.replace(
  Logger.defaultLogger,
  Logger.make(({ logLevel, message }) => {
    if (logLevel === LogLevel.Error) errorLogs.push(String(message))
  }),
)

const mockRequireAuth = vi.mocked(requireAuth)
const mockRunEffect = vi.mocked(runEffect)
const mockParse = vi.mocked(parseSettingsApiKeysMutation)
const mockHandle = vi.mocked(handleSettingsApiKeysMutation)

beforeEach(() => {
  vi.clearAllMocks()
  errorLogs.length = 0
  mockRequireAuth.mockResolvedValue({ user: "alice", email: "a@x", sub: "s" } as never)
})

const layerWith = (listForPrincipal: () => Effect.Effect<unknown[], ApiKeyRepoError>) =>
  Layer.mergeAll(
    Layer.succeed(ApiKeyRepo, { listForPrincipal } as never),
    Layer.succeed(PrincipalRepo, { findByExternalId: () => Effect.succeed({ id: "p1" }) } as never),
  )

describe("/settings/api-keys loader", () => {
  it("returns the principal's API keys", async () => {
    mockRunEffect.mockImplementation(((effect: Effect.Effect<unknown, never, never>) =>
      Effect.runPromise(
        effect.pipe(Effect.provide(captureLogger), Effect.provide(layerWith(() => Effect.succeed([{ id: "k1" }])))),
      )) as never)
    const apiKeysPage = expectData<{ apiKeys: unknown[]; loadFailed: boolean }>(await callLoader(loader))
    expect(apiKeysPage.apiKeys).toEqual([{ id: "k1" }])
    expect(apiKeysPage.loadFailed).toBe(false)
  })

  it("flags a repository failure and logs the cause instead of returning an empty list", async () => {
    mockRunEffect.mockImplementation(((effect: Effect.Effect<unknown, never, never>) =>
      Effect.runPromise(
        effect.pipe(
          Effect.provide(captureLogger),
          Effect.provide(layerWith(() => Effect.fail(new ApiKeyRepoError({ message: "db down" })))),
        ),
      )) as never)
    const apiKeysPage = expectData<{ apiKeys: unknown[]; loadFailed: boolean }>(await callLoader(loader))
    expect(apiKeysPage).toEqual({ apiKeys: [], loadFailed: true })
    expect(errorLogs).toHaveLength(1)
  })
})

describe("/settings/api-keys action", () => {
  it("routes createApiKey through the mutation and returns its result", async () => {
    mockParse.mockReturnValue({ intent: "createApiKey", auth: {} } as never)
    mockHandle.mockReturnValue("api-keys-effect" as never)
    mockRunEffect.mockResolvedValue({ apiKeyCreated: true, id: "k1", rawKey: "raw" } as never)

    const result = await callAction(action, { formData: { intent: "createApiKey", name: "ci", expiresInDays: "30" } })
    const data = expectData<{ apiKeyCreated?: boolean; id?: string }>(result)
    expect(data).toEqual({ apiKeyCreated: true, id: "k1", rawKey: "raw" })
    expect(mockRunEffect).toHaveBeenCalledWith("api-keys-effect")
  })

  it("short-circuits with apiKeyError when the parser rejects", async () => {
    mockParse.mockReturnValue({ error: "Name is required" } as never)
    const result = await callAction(action, { formData: { intent: "createApiKey", name: "" } })
    const data = expectData<{ apiKeyError?: string }>(result)
    expect(data).toEqual({ apiKeyError: "Name is required" })
    expect(mockHandle).not.toHaveBeenCalled()
  })
})
