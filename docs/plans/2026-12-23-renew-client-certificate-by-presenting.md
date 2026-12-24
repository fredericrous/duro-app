---
status: done
branch: feat/cert-renew-by-possession
repos: [duro-app, homelab]
adrs: []
plan-id: p-01MAH9BT5TNM6HZ0QAXJ2JEDDB
---

# Renew a client certificate by presenting it

## Review panel

👉 **Decide:** none — approve if a gateway-injected key guards XFCC and every renewal waits for your fresh-2FA approval.
📍 duro-app, homelab · 5 phases · 2 releases · 5 steps for you · next: break-glass, then the approval-page mockup. Panel: backend, lang:typescript, platform, tui, unix, react, ui-design, ux-research, game-ux (sonnet-5-5), codex.
**Changed by review:** gateway key instead of an Istio policy; approval page with fresh-2FA claims wired through the OIDC callback, a collect secret and owner states; staged, locked, resumable MCP install.
📄 Full reviews: [2026-12-23-renew-client-certificate-by-presenting.reviews.md](2026-12-23-renew-client-certificate-by-presenting.reviews.md)
**Verdicts:** round 1 2 rework, 3 approve-with-changes; your 2FA delta 7 approve-with-changes; final backend approve; 8 carried; words 1256 → about 3000 (mostly blocking/high fixes); remove 0, merge 0.

## Picture

```
 today                               after this plan
 -----                               ---------------
 cert nears expiry                   cert nears expiry (dated note)
   |                                   |
   v                                   v
 person: browser + 2FA in duro       agent: duro_renew_cert
   |  (missed: t182)                   |  presents current cert (mTLS)
   v                                   v
 cert expires -> break-glass         gateway --XFCC + key-->
                                       duro /api/cert/renew: request
                                       |  opens approve page
                                       v
                                     person: fresh 2FA, Approve
                                       |
                                       v
                                     tool collects, proves new cert,
                                     /confirm revokes the old one
```

A renewal used to wait for the person to remember it in a browser; after
this plan an agent starts it with the still-valid certificate, and the
person only approves it with a fresh 2FA login.

## Context

The person's client certificate (`~/.config/mtls/daddyshome-client.*`, also the only
identity in the login Keychain) expired on 2026-12-22 16:22 GMT. Every Forgejo API call
from agents now fails, and the browser is locked out of duro too, so today's recovery is the
homelab break-glass runbook (`docs/operations/mtls-breakglass.md`). Renewal today is a
browser-only flow (`handleRenewCert`, `app/lib/mutations/settings.ts:144-202`) behind duro's
OIDC session and 2FA, so an agent cannot do it, and the homelab ticket
`follow-ups/t182-renew-daddyshome-client-certificate` was missed.

Outcome: while a certificate is still valid and close to expiry, an agent session starts the
renewal by presenting it to duro, opens an approval page in the person's browser, and finishes
once the person approves with a fresh Authelia 2FA login. A dated note tells sessions when it
is due. No scheduler (the person's choice).

## Goal

`POST https://home.daddyshome.fr/api/cert/renew`, called with the current mTLS client
certificate (forwarded in `x-forwarded-client-cert`), opens a renewal request. The person
approves it on a duro page after a fresh Authelia 2FA login; the caller then collects the
successor with the same certificate, and confirms with the new one, which revokes the
predecessor. Possession alone never yields a certificate. duro's MCP server gets a
`duro_renew_cert` tool that does the whole client side.

## Non-goals

- No automatic scheduler or launchd job; the reminder is a dated note (Phase 5).
- No CSR signing: duro keeps issuing with server-generated keys (`pki-client/issue`, the
  Vault policy grants no `sign`). The key travels once, inside the mTLS response.
- Not a recovery path for an expired certificate: the gateway refuses it at the handshake.
  Break-glass stays the only way back in.
- No change to the browser renewal flow or the reveal-link email.

## Code review

- duro-app: backend, lang:typescript, react, ui-design, unix (added: the MCP tool writes key files and drives `security`)
- homelab: platform (backend, lang:typescript, unix, tui left out: homelab's phases touch only YAML manifests and a ticket)

## Behaviour

**Request** — `POST /api/cert/renew`, no body, presenting the current cert.

1. The certificate guard below, then the due window: 409 `not_due` (body names the date it
   becomes due) unless the cert has 14 days or less left (`CERT_RENEW_DUE_DAYS`, a positive
   integer, default 14), and the 24h cooldown as `handleRenewCert` computes it
   (`settings.ts:122,167-177`): 409 `cooldown`.
2. Create a row in a new table `cert_renewal_requests`: random 128-bit id, predecessor serial
   (stored form), user id, requester IP, a 6-character user code (from `BCDFGHJKLMNPQRSTVWXZ`,
   shown as `XXX-XXX`), the SHA-256 of a collect secret, `created_at`, `expires_at`
   (10 minutes), `state` (`pending` | `approved` | `denied` | `collected` | `expired`),
   `approved_at`, `successor_serial`. At most one live request per predecessor (partial unique
   index on `state IN ('pending','approved')`). The same transaction first marks rows past
   `expires_at` as `expired`, since an index predicate cannot use `now()`. A repeat call while
   one is live gets 409 `request_pending` with `expiresAt` and no id. Approving resets
   `expires_at` to 10 minutes after `approved_at`, so a slow login does not use up the time to
   collect; Approve and Collect refuse a request past `expires_at`.
3. Respond 202 `{requestId, collectSecret, approveUrl, userCode, expiresAt}` (the secret is
   never in a URL, a log or Discord); `approveUrl` is
   `https://home.daddyshome.fr/cert/approve/<id>`. Post to Discord: user, serial, IP, code.

**Approve** — page `/cert/approve/:id` (`app/routes/cert.approve.$id.tsx`), built from
`CenteredCardPage` and `ErrorCard` like the reveal page, and mocked up first with
`/greenrack-mockup` (2-4 directions, the person picks one, committed under
`docs/mockups/cert-approve/`, artboard beside a live screenshot in the PR).

- Requires duro's OIDC session and a **fresh** 2FA login, checked in both loader and action:
  the session's `auth_time` at or after the request's `created_at` (small clock-skew
  allowance) and at most 5 minutes old, and its `amr` naming a second factor. Otherwise duro
  redirects to Authelia with `max_age=0` and `prompt=login`, then back to the page path (never
  the `.data` URL). The redirect marks the return: a return that still fails the check shows an
  `ErrorCard` and does not redirect again. A stale Approve or Deny changes nothing; after the
  new login the page says "You signed in again. Choose Approve or Deny." Before the first
  production renewal (it gates Phase 4), a live login verifies (2026-12-24: Authelia re-asks the password only, and the person accepted a password re-login with the session's earlier second factor; Decision log) that Authelia honours both
  parameters, asks for the second factor again even with a live session, and returns `auth_time`
  and `amr`; if not, it stops and asks the person. The dev
  layer supplies both claims.
- The logged-in user must own the predecessor; anyone else gets 404, as does an unknown id.
- Pending: the user code first after the heading (`Text` variant `code`), with a warning
  `Callout`: "Approve only if you started this renewal and this code matches the one in your
  agent session. Otherwise, deny." Then the device label, the old serial and its expiry, the
  requester IP (wrapping on narrow screens) and the time left as of load. Two full-width
  buttons, "Approve renewal" (primary) and "Deny request" (secondary), neither autofocused,
  each in its own React Router `<Form>` with an `intent` field, whose `onSubmit` sends nothing
  while a decision is in flight (the pair sits in an `aria-busy` region). The action requires `Origin` to equal the home URL's origin exactly
  (`isOriginAllowed` accepts any sibling subdomain), rechecks ownership, state and expiry, sets
  `approved` or `denied`, and audits it.
- After the action the loader reruns, so the owner never gets 404 for their own request; each
  state has no buttons and takes focus on its heading: approved ("Approved. Go back to your
  agent session; it finishes the renewal."), denied ("Denied. Nothing was issued."),
  collected ("The certificate was handed out."), expired (an `ErrorCard`: "Run
  `duro_renew_cert` again."). An action failure shows the error and leaves the request pending.
  Tests select by role and name.

**Collect** — `GET /api/cert/renew/:id`, presenting the SAME predecessor cert (guard, and its
serial must match the request) and the collect secret in an `x-renewal-secret` header
(compared by digest).

- `pending`: 202 with `Retry-After: 5`. `denied` or `expired`: 410. `collected`: 410 (a
  certificate is handed out once).
- `approved`: in one transaction that locks the request and the predecessor row
  (`FOR UPDATE`), recheck the guard, cooldown and revocation, issue through a new
  `CertPemIssuer.issuePem` service beside `CertManager` (Vault and dev layers in `CertManager.server.ts` and
  `VaultPki.server.ts`; returns certificate, key, chain, serial and notAfter and writes nothing
  to Vault KV, as `issueCertAndP12` discards the PEM key) for the predecessor row's `userId`
  (CN = email), store the successor row with `renewed_from_serial`, set the request to
  `collected` with `successor_serial`, audit `cert.issued` with `path: api-renewal`. A failed
  store or recheck revokes the new serial and returns no key (unlike `resendCert`, which
  swallows a failed store).
- Respond 201 `{serial, notAfter, certificate, privateKey, caChain, nextDueDate}` (PEM).

**Confirm** — `POST /api/cert/renew/confirm`, presenting the NEW cert: if it is the `successor_serial` of
a `collected` request whose predecessor is already revoked, answer 200; if it is not yet revoked, revoke the predecessor with
`revokeSerialForUser` and a new `RevokePath` value `api-renewal`
(`cert-revocation.server.ts:7,43-90`). Call `markRevokePending` first, pass the stored row's `serialNumber` (not the XFCC form), and answer a `RevokeFailed` outcome as `revocation_pending` (the sweeper retries), not as success. An unconfirmed predecessor simply expires; it is never
left valid past its own date.

The three API routes first require `x-duro-gateway-key` to equal `DURO_GATEWAY_KEY` (constant-time
compare, never logged) and refuse every request when the variable is unset, so the release is
safe in either merge order. Phase 3 is verified before the first production renewal.
The three API routes share a certificate authorization guard: verify the pki-client issuer, resolve the canonical serial to a row with non-null userId, require the presented certificate's validity interval and the row's expiry to include the current server time, and reject revoked or revoking certificates. Confirm additionally requires a collected request whose successor is the presented cert and whose predecessor belongs to the same user. Run these checks before the already-revoked predecessor shortcut, and revalidate the relevant certificate state at the mutation boundary. Renewal rechecks validity after issuance before returning the successor; a failed check triggers successor revocation. Test expiry across an established connection and confirmation using a revoked successor; neither may mutate the predecessor.

Any other failure is 401 with no detail about which check failed. Each refusal is audited.

**MCP tool `duro_renew_cert`** (`scripts/mcp/server.mjs`), inputs `certPath`, `keyPath`
(defaulting to `~/.config/mtls/daddyshome-client.{crt,key}`), `keychain` (default true):

- The tool works without `DURO_API_KEY` or `DURO_BASE_URL`; the two existing tools still need
  both (the startup checks move into `duroFetch`). Base URL `DURO_HOME_URL`, default
  `https://home.daddyshome.fr`. Phase 2 registers the server at user scope with an absolute
  path, so a session in any repository has the tool.
- Logic lives in `scripts/mcp/renew.mjs` (node builtins only, no import side effects).
- Before inspecting pending state or staging files, acquire a process-shared exclusive lock covering the canonical destination paths. Hold it through renewal, installation, confirmation and cleanup. A competing invocation returns `renewal_in_progress` without modifying files. Define explicit stale-lock recovery after verifying the owning process has exited; release only a lock owned by this invocation. Test two processes, including path aliases, starting together and resuming the same pending operation.
- Order, each step a precondition of the next:
  1. Before connecting, a local `notAfter` in the past stops with the break-glass runbook path
     and mint command.
  2. Request, then approval: the tool records the request id in the marker, opens
     `approveUrl` with `greenbelay open` (else `open`), and returns `awaiting_approval` with the
     URL and user code. It first polls collect, honouring `Retry-After`, for at most 45 seconds,
     so an approval made in that time finishes in the same call. Otherwise the result tells the
     agent to ask the person to approve, then to call `duro_renew_cert` again until
     `expiresAt`. The next run resumes from the marker and repeats the URL and code from it: it
     collects (202 means still pending; 410 deletes the marker and says the request ended). The new `.crt`, `.key` and `.pem` go to `*.new` files in the
     same directory, all 0600 (the `.pem` holds the key; mode is set explicitly, as `writeFile` does not tighten
     an existing file).
  3. Prove the `*.new` pair on a new `https.Agent`: `/health?expect=<new serial>` must answer
     `match === true`; `false`, `null` or unparsable is a failure. 200 alone proves nothing.
  4. Copy the old files to `*.pre-<old-serial>` (0600), rename `*.new` into place.
  5. With `keychain` (macOS only), import the new identity (`security import`). A failed
     import stops before confirm, so the old certificate stays unrevoked. An identity already
     present (same SHA-1) counts as imported, so a rerun can reach confirm.
  6. Confirm with the new pair; then delete the old identity by SHA-1
     (`security delete-identity -Z`).
- Resumable: the tool writes `<certPath>.pending` (0600) when the request is created (request
  id, collect secret, `approveUrl`, `userCode`, `expiresAt`,
  old serial, old identity SHA-1, last completed step; later the new serial; written to a
  temporary file then renamed), updated after each step and removed only after step 6. A
  rerun with `*.new` but no collected step in the marker discards them. The marker is checked
  before step 1. With it the tool does not open a new request: if no collect is recorded, it collects (step 2);
  once it is, if step 3 is not recorded, it runs step 3 on the `*.new` pair
  and renames nothing until that passes; if step 3 is recorded, it finishes any partial rename
  (each file from `*.new` if present, else the installed one). It never overwrites an existing
  backup, and resumes after the last completed step. `match === false` at step 3 deletes `*.new`
  and the marker, so a later run can renew again; `null`, a timeout or an unparsable answer
  keeps them. Confirm is
  idempotent.
- Every HTTPS request and `security` call has a deadline. `security` runs through `execFile`
  with an argument array and captured output (stdout is the JSON-RPC channel).
- Every error says what happened, what is on disk and what is revoked, and the next action:
  `not_due` and `cooldown` give the retry date, `awaiting_approval` the URL and code,
  401 the cert path and serial presented, a Keychain failure the commands to finish by hand.
- Returns serial, notAfter and `nextDueDate`. Before step 4 the live files and the Keychain
  are unchanged.

## Phases

- [x] Phase 1 — duro: renew and confirm workflow, migration, routes, tests:
      `app/lib/workflows/cert-renew-by-possession.server.ts`, its `.test.ts`,
      `app/lib/db/migrations/pg/0043_create_cert_renewal_requests.ts`,
      `app/lib/services/CertRenewalRequestRepo.server.ts`, `app/routes/cert.approve.$id.tsx`,
      its `.test.tsx`, `app/lib/auth.server.ts` (fresh-login redirect), `app/lib/session.server.ts` (`authTime`,
      `amr`), `app/lib/services/OidcClient.server.ts` (live and dev layers: `max_age`/`prompt`
      options, both claims returned), `app/routes/auth.callback.tsx`,
      `app/locales/en/translation.json`, `app/locales/fr/translation.json`,
      `docs/mockups/cert-approve/`, `app/routes/api.cert.renew.$id.ts`,
      `app/lib/services/CertificateRepo.server.ts`, `app/lib/workflows/cert-revocation.server.ts`,
      `app/routes/api.cert.renew.ts`, `app/routes/api.cert.renew.confirm.ts`, `app/routes.ts`,
      `app/lib/services/CertManager.server.ts`, `app/lib/services/VaultPki.server.ts`; also
      `app/lib/config.server.ts` (`CERT_RENEW_DUE_DAYS`, `DURO_GATEWAY_KEY`), `app/lib/services/AppLayer.server.ts`,
      `app/lib/db/client.server.ts`, and for the local check `app/lib/db/seed-dev-renewals.server.ts` and
      `.claude/skills/verify-duro-app/scripts/verify.py`. The live Authelia check ran on 2026-12-24 (Observed, Phase 4 real renewal)
- [x] Phase 2 — duro: MCP tool: `scripts/mcp/server.mjs`, `scripts/mcp/renew.mjs`,
      `scripts/mcp/renew.test.mjs`, `vitest.config.ts`, `.mcp.json.example`,
      `scripts/mcp/README.md` (created if absent)
- [x] Phase 3 — homelab: duro trusts XFCC on the renew API paths only from the gateway. Envoy
      Gateway is not in the mesh, so an Istio identity policy cannot name it. Instead, a separate
      `/api/cert/renew` PathPrefix rule on the `duro-home` HTTPRoute uses an Envoy Gateway
      `HTTPRouteFilter` `credentialInjection` (header `x-duro-gateway-key`, `overwrite: true`)
      from a Secret that an ExternalSecret templates from one `Password` generator
      (`refreshInterval: "0"`) with two keys of the same value: `credential` (read by the filter) and
      `DURO_GATEWAY_KEY` (read by duro through an optional `envFrom` secretRef). No other traffic changes. Files: `kubernetes/homelab/apps/duro/gateway-key.yaml`,
      `httproute.yaml`, `helm-release.yaml`, `kustomization.yaml`
- [x] Phase 4 — release duro through its existing release flow, bump the pinned chart
      `version` in homelab `kubernetes/homelab/apps/duro/helm-release.yaml`, then run the
      production check below: `CHANGELOG.md` (or a `changes/` fragment)
- [x] Phase 5 — the dated note: replace homelab `t182` with a ticket due 14 days before the
      new cert's `notAfter`, saying "run `duro_renew_cert`", and a memory line under "Due soon".
      Each renewal moves both to the next `nextDueDate`:
      `docs/programmes/follow-ups/t182-renew-daddyshome-client-certificate.md` (homelab)

### 🧑 Your steps

- `cd ~/Developer/Perso/homelab/bootstrap && go run ./cmd/bootstrap recover nas mtls-breakglass` — because it reads your Keychain operator items, which macOS asks you to allow
- `open https://home.daddyshome.fr` — because logging in needs your Authelia 2FA device; then issue yourself a new certificate in duro, save its password in a `chmod 600` file (not in chat), and give me the P12 path and that file's path (I extract with `-passin file:`)
- Run the `security delete-identity -Z <SHA1>` line the mint printed — because the break-glass identity should not stay in your Keychain
- Pick the approval page direction on the mockup canvas, before the Phase 1 route is built — because the design is your choice
- Log in once for the Phase 1 Authelia check, and approve the Phase 4 real renewal — because both need your 2FA device

## Rollback

Revert the homelab chart `version` bump to `1.73.4`; the added table and the rows stay, and
revoked predecessors stay revoked. Reverting the Phase 3 commit removes the key, and the new
routes then refuse every request.

## Verification

- Unit (vitest, Phase 1): a request is created inside the window; refusals for a break-glass
  issuer, an unknown serial, a revoked cert, a revocation in flight, outside the window and
  cooldown. Collect: pending 202, denied/expired 410, approved issues once, a second collect
  410, a different cert 401. Approve page: another user 404, a stale `auth_time` or an `amr`
  without a second factor redirects with `max_age=0`, an `auth_time` before the request's
  `created_at` redirects, a return that is still stale shows an error without redirecting
  again, a stale POST changes nothing, a wrong `Origin` changes nothing, Approve and Deny set
  the state and render it, and a callback test shows ID-token `auth_time` and `amr` reaching
  the session. Collect without, or with a wrong, collect secret is 401. Confirm
  revokes the predecessor once and only once; a confirm with the old cert is refused.
- Route test: with `DURO_GATEWAY_KEY` set and the right header, a request with no XFCC, or a malformed one, gets 401. With a valid XFCC, a missing, wrong, different-length or unconfigured key gets 401 and issues nothing (compare SHA-256 digests with `timingSafeEqual`, which throws on unequal lengths).
- Also: two concurrent collects yield one successor; a request past `expires_at` does not block a new one; a failed row store revokes the new serial and returns no key; `match: false` and `match: null` leave the live files untouched.
- MCP tool: the logic lives in `scripts/mcp/renew.mjs` (node builtins only, no import side effects), tested by `scripts/mcp/renew.test.mjs`, with `scripts/**/*.test.mjs` added to `vitest.config.ts` `include`. A local test against a stub HTTPS server: files written only on success, backups
  named by serial, Keychain commands built with the right SHA-1 (`security` stubbed). Resume: a
  run stopped after each step, then rerun, completes without a second renew call; a marker at
  step 2 with a failing proof leaves the live files unchanged.
- Production (Phase 4), with the person's real cert outside the window: the tool gets 409
  `not_due` with the right date, which proves routing, XFCC and identification end to end.
  Then, once that cert is over 24h old, widen the due window through a server env override
  (`CERT_RENEW_DUE_DAYS`, default 14), run one real renewal including the approval page with
  a fresh 2FA login, Keychain import and confirm, and remove the override (set under `web.env`
  in homelab `helm-release.yaml` by a commit, removed by reverting it).
- Phase 3: from a throwaway pod in another namespace, a request with a forged XFCC and no
  key (or a wrong one) to duro's service gets 401; through the gateway it reaches duro's
  cert checks. Home, public, admin-api and `/api/authz/check` still answer.

### Observed (2026-12-24, branch `feat/cert-renew-by-possession`)

- Unit and route tests (Phase 1) → every case above passes → the workflow suite (33 tests), route,
  callback, OIDC and approve-page tests pass, including a hung revoke of a discarded successor cut at
  15 s (it times out without the fix) and a failed decision announced as an alert.
- MCP tool (Phase 2) → stub HTTPS server, `security` stubbed → 19 tests pass, including two processes
  on one pending renewal and locks released when a later lock is unreadable.
- Full suite on the rebased tree → green → 201 files, 2074 of 2075 tests; the one failure was a test
  file edited while the run was going, and passes on the committed tree.
- Approval page in a browser (dev server, seeded requests, 1120 and 390 px) → the CodeFirst order and
  states → code, warning, details, time left, two full-width buttons; Deny shows "Denied" with focus on
  its heading and survives a reload; expired and collected have no buttons; unknown id 404; no console
  error; nothing scrolls sideways at 390. The code matches the artboard after `fix(cert): show the
approval code as the artboard does` (36-48 px mono, wide spacing, inset panel).
- Phase 3 (homelab #2486, merged `d4df4dc`, 2026-12-24) → kustomize build and server dry runs pass before the
  push; after Flux: Secret `duro-gateway-key` holds `credential` and `DURO_GATEWAY_KEY`, its ExternalSecret is
  Ready, `duro-home` is Accepted/ResolvedRefs with the `/api/cert/renew` rule at 120 s; home `/` and `/health`
  200, join `/health` 200, admin-api and `/api/cert/renew` reach duro (404: 1.73.4 has no such route),
  `/api/authz/check` 400 without parameters. Deviation: the key reaches the web container only, through a
  `secretKeyRef` postRenderer patch, not `envFrom` (platform review: the worker serves no route, and `envFrom`
  would expose the `credential` twin). The forged-XFCC 401 check waits for Phase 4's chart.
- Phase 4 production checks (v1.73.6, homelab #2488) passed earlier on 2026-12-24, including the Phase 3 forged-XFCC 401 check and `DURO_GATEWAY_KEY` in the web pod.

### Observed (2026-12-24, Phase 4 real renewal)

- Live Authelia check, first run (12:26 UTC, override #2489 live) → the approval login re-asks the second factor and returns to duro → the password was accepted, then Authelia ended on "Failed to confirm your identity" and never returned. Cause: [authelia#13827](https://github.com/authelia/authelia/issues/13827), `max_age=0` can never be satisfied in v4.39.15; reproduced on a scratch stock v4.39.15 through Authelia's API. Nothing was issued; the request expired and the tool cleared its marker.
- Fix: homelab built and deployed Authelia `v4.39.28-duro3` with upstream PR #13828 applied (homelab #2493, #2494, plan `docs/plans/2026-12-24-sync-authelia-build-upstream.md`). On the repro, `max_age=0` then completes.
- Second run (17:22 UTC) → expected: `awaiting_approval`, then after approval `renewed`, with the files, the Keychain and the revocation updated → actual: `awaiting_approval`, code `TBK-ZDZ`; the person re-entered the password, approved, and the second call returned `renewed`: serial `49D7CD95…1E`, `notAfter` 2027-03-24 17:25:16 UTC, old `6FBC473E…07DB` revoked. The `.crt` and `.pem` hold the new serial, the Keychain holds it and no longer holds `6FBC473E…07DB` (checked with `security find-certificate -a`), and the Forgejo API answers 200 with it.
- Authelia re-asked the password only, not the second factor; the person accepted that (Decision log). `nextDueDate` read 2026-12-14 while the override was live; homelab #2495 reverted it (merged), so the next due date is 2027-03-10 (computed: `notAfter` minus the default 14 days, not read back from the tool).
- Phase 5: homelab follow-up `slim-goat-renew-client-certificate-with-duro-renew-cert`, due 2027-03-10 (homelab #2496, open when this was recorded); t182 was already closed. Memory line: `project_cert_renewal_due_2027_03_10.md` under "Due soon".

## Implementation review

- implementation-review (opus): round 1 approve-with-changes (90k, 115 s), Delta approve-with-changes (50k), confirming approve-with-changes (36k): test names, plan record, Authelia gate, a real-time wait fixed; `aria-disabled` deliberate: greenrack-ui 7.15 `Button` drops it.
- backend, lang:typescript, unix (sonnet): round 1 approve-with-changes (91k/99k/55k), Deltas approve: lock release on a throw, 60 s collect deadline (tested), interruptible discard revoke; deliberate: row mapping (t50), revoke-all race (follow-up).
- react (sonnet): round 1 approve-with-changes (63k), Delta approve-with-changes (26k), confirming approve (16k): one decision at a time, failure as an alert, expired focus on the title.
- ui-design (interface-review, opus): round 1 approve-with-changes (98k), Delta and confirming approve-with-changes: denied icon, expired copy and focus fixed; deliberate: `aria-disabled` (above), the brief tool's missing exemption list (no measure added).
- Browser: CodeFirst order and code styling match at 1120 and 390; Deny verified with Playwright (`attestations/b82caff0d28f/deny-playwright.txt`); the dev-only `DevToolbar` covers the Deny button at 390, which stopped one automated click.
- Proof images (`docs/mockups/cert-approve/artboard.png`, `after.png`): implementation-review Delta approve-with-changes (29k); deliberate: `after.png` is the dark theme the app renders in every theme (the PR caption says so), the artboard's cropped Deny edge and the dev-only toolbar in `after.png` (cosmetic; the order and states match).

## Decision log

- 2026-12-23 — No scheduler; a dated ticket and memory note instead, because the person
  prefers that a session knows when it is due.
- 2026-12-23 — Every renewal needs the person's approval after a fresh 2FA login (the
  person's change after the panel), because possession alone would let a stolen key renew
  itself; this replaces the 4-renewal chain cap and its `issued_via` column.
- 2026-12-23 — Server-generated key, not CSR, because duro and its Vault policy already work
  that way and the response travels over the verified mTLS connection.
- 2026-12-23 — The predecessor is revoked only after the new cert is proven, because a
  failed install must not leave the person with no working certificate.
- 2026-12-23 — Approval page direction picked: `docs/mockups/cert-approve/canvas.html · direction CodeFirst` (committed `b28cf1e7`).
- 2026-12-24 — `issuePem` became its own service, `CertPemIssuer`, beside `CertManager`, so the PEM path does not widen every `CertManager` layer and test double.
- 2026-12-24 — Phase 3's renew rule on the HTTPRoute sets its own request timeout above the MCP tool's 60 s collect deadline: Envoy's default route timeout (15 s) would cut a collect that waits on Vault and lose the key the server already handed out.
- 2026-12-24 — No `aria-disabled` on the decision buttons for now: greenrack-ui 7.15.0's `Button` has no such prop and drops it, so it never reached the page. The form's `onSubmit` guard blocks a second decision; restoring `aria-disabled` waits for a greenrack-ui whose `Button` forwards it (filed as a follow-up).
- 2026-12-24 — The live Authelia check gates Phase 4: before the first production renewal, log in once with `prompt=login`/`max_age=0` and see the second factor asked again and `auth_time`/`amr` in the session. If Authelia ignores either parameter, stop and ask the person.
- 2026-12-24 — Kept from review: rows are mapped as the other repos map theirs (`toRequest(r: any)`), which follow-up t50 already covers; a "revoke all" racing a collect can miss the successor, filed as a follow-up (one per-user lock for both paths).
- 2026-12-24 — A fresh password re-login is enough to approve a renewal; no forced logout to make Authelia ask the second factor again (the person: "i don't think we need the log out"). The approval page's `amr` check passes on the session's earlier second factor.
- 2026-12-24 — Fix Authelia by syncing the homelab build to upstream v4.39.28 plus PR #13828, instead of patching v4.39.15 (the person). The patch is dropped once v4.39.29 ships (homelab follow-up `fair-donkey`).
- 2026-12-23 — Authelia v4.39.15 docs confirm `auth_time` and `amr` are default ID-token claims; second factor shows as `mfa` (or `otp`, `pop`, `hwk`, `swk`, `sms`). Verified live on 2026-12-24: they force a password re-login only, not the second factor; the person accepted that (2026-12-24 line above).

## Handoff

2026-12-24: all phases done. The person's certificate was renewed through `duro_renew_cert` (serial `49D7CD95…1E`, valid to 2027-03-24) and the window override is reverted (homelab #2495). Next renewal: homelab follow-up `slim-goat`, due 2027-03-10, filed by homelab #2496 (to merge with this record).

<!-- panel: repos=duro-app,homelab adds=screen reviewers=backend,lang:typescript,platform,tui,unix,react,ui-design,ux-research,game-ux,codex body-sha=7cf440f09f9d -->
