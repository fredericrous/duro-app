#!/usr/bin/env node
/**
 * Duro MCP server — exposes duro operations to Claude CLI via stdio.
 *
 * Wires Claude → `duro_list_groups` / `duro_invite_user` → HTTPS calls to
 * https://join.daddyshome.fr/api/admin/* (skip-mtls HTTPRoute, Bearer-key auth),
 * and `duro_renew_cert` → mTLS calls to https://home.daddyshome.fr (renew.mjs).
 *
 * Env:
 *   DURO_BASE_URL   admin tools only, e.g. https://join.daddyshome.fr
 *   DURO_API_KEY    admin tools only, a `duro_…` key minted via scripts/mint-api-key.ts
 *   DURO_HOME_URL   duro_renew_cert only, default https://home.daddyshome.fr
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"
import { DEFAULT_HOME_URL, renewClientCertificate } from "./renew.mjs"

async function duroFetch(path, init = {}) {
  const baseUrl = process.env.DURO_BASE_URL
  const apiKey = process.env.DURO_API_KEY
  if (!baseUrl || !apiKey) {
    throw new Error("Missing DURO_BASE_URL or DURO_API_KEY env var")
  }
  const res = await fetch(`${baseUrl}${path}`, {
    signal: AbortSignal.timeout(30_000),
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
      ...(init.headers ?? {}),
    },
  })
  const text = await res.text()
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = { raw: text }
  }
  return { ok: res.ok, status: res.status, body: parsed }
}

const server = new McpServer({ name: "duro", version: "0.1.0" })

server.registerTool(
  "duro_list_groups",
  {
    title: "List LLDAP groups",
    description:
      "Returns the list of LLDAP groups (id + name) available for inviting new users. Call this before duro_invite_user to resolve a group name to its id.",
    inputSchema: {},
  },
  async () => {
    const r = await duroFetch("/api/admin/groups", { method: "GET" })
    return {
      content: [{ type: "text", text: JSON.stringify(r.body, null, 2) }],
      isError: !r.ok,
    }
  },
)

server.registerTool(
  "duro_invite_user",
  {
    title: "Invite a new user to duro",
    description:
      "Creates a duro invite for a new user: issues a Vault PKI client cert, emails the invitee a P12 + invite link. The invitee finishes onboarding themselves by setting a password at /invite.",
    inputSchema: {
      email: z.string().email().describe("Invitee email address"),
      groups: z
        .array(
          z.object({
            id: z.number().int().describe("LLDAP group id (from duro_list_groups)"),
            name: z.string().describe("LLDAP group name (from duro_list_groups)"),
          }),
        )
        .min(1)
        .describe("Groups the invitee will be added to. At least one."),
      locale: z.enum(["en", "fr"]).optional().describe("Locale for the invite email. Defaults to en."),
    },
  },
  async (args) => {
    const r = await duroFetch("/api/admin/invites", {
      method: "POST",
      body: JSON.stringify(args),
    })
    return {
      content: [{ type: "text", text: JSON.stringify(r.body, null, 2) }],
      isError: !r.ok,
    }
  },
)

server.registerTool(
  "duro_renew_cert",
  {
    title: "Renew the mTLS client certificate",
    description:
      "Renews the client certificate by presenting the current, still valid one. The person must approve in a browser with a fresh 2FA login: on awaiting_approval, ask them to, then call this tool again. Installs the new files (and the Keychain identity on macOS), then revokes the old certificate.",
    inputSchema: {
      certPath: z.string().optional().describe("Certificate PEM. Defaults to ~/.config/mtls/daddyshome-client.crt."),
      keyPath: z.string().optional().describe("Private key PEM. Defaults to ~/.config/mtls/daddyshome-client.key."),
      keychain: z.boolean().optional().describe("macOS: also replace the Keychain identity. Defaults to true."),
    },
  },
  async (args) => {
    const { isError = false, ...result } = await renewClientCertificate(args, {
      baseUrl: process.env.DURO_HOME_URL || DEFAULT_HOME_URL,
    })
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], isError }
  },
)

await server.connect(new StdioServerTransport())
