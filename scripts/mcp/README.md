# duro MCP server

A stdio MCP server with three tools.

| Tool                                   | Needs                                                                                    |
| -------------------------------------- | ---------------------------------------------------------------------------------------- |
| `duro_list_groups`, `duro_invite_user` | `DURO_BASE_URL`, `DURO_API_KEY`                                                          |
| `duro_renew_cert`                      | a still valid client certificate; `DURO_HOME_URL` (default `https://home.daddyshome.fr`) |

## Install

```sh
npm ci --prefix scripts/mcp
claude mcp add --scope user duro -- node /absolute/path/to/duro-app/scripts/mcp/server.mjs
```

Register the primary checkout, never a worktree: a worktree is removed when its work lands.
User scope gives a session in any repository the tool. For the two admin tools, add their
variables with `-e`, or use `.mcp.json.example` for a project scope registration.

## duro_renew_cert

Inputs: `certPath` and `keyPath` (default `~/.config/mtls/daddyshome-client.{crt,key}`), and
`keychain` (default `true`, macOS only). The `.pem` beside the certificate is rewritten too.

1. The tool opens a renewal request and the approval page. It waits up to 45 seconds, then
   answers `awaiting_approval`: approve with a fresh 2FA login and call it again.
2. The new pair is written to `*.new` files, proven against `/health?expect=<serial>`, and
   installed. The old files are kept as `*.pre-<old-serial>`.
3. The new identity is imported into the Keychain, duro revokes the old certificate, and the
   old identity is deleted.

A pending renewal is recorded in `<certPath>.pending`; calling the tool again resumes it.
`renewal_in_progress` means another process holds a `*.lock` file beside the certificate.
An expired certificate cannot renew itself: use the homelab runbook
`docs/operations/mtls-breakglass.md`.
