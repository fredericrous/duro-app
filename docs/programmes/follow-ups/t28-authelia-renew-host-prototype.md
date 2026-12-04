+++
type = "prototype"
mode = "hitl"
status = "open"
blocked_by = ["t27-expired-cert-browser-test"]
repos = ["homelab", "duro-app"]
+++

# Can Authelia serve its OIDC login on a second hostname

## Question

The expired-cert renewal's fresh OIDC login (t20, option 1) needs Authelia
reachable on a host whose listener accepts expired certs
(`auth-renew.daddyshome.fr`), since `https-authelia` keeps its date check.
Does Authelia derive its OIDC issuer from the request host, and does its
session cookie domain cover the second host? If not, the build falls back to
email-only renewal (option 2), which is the person's trade-off to accept.

## Look at

- The t20 Resolution ([t20](t20-renew-expired-cert.md)): options 1 and 2.
- homelab's Authelia config (issuer, `session.cookies`), and
  `security/gateways/envoy-gateway/homelab-gateway.yaml`.
- `app/lib/services/OidcClient.server.ts:73` (`OIDC_ISSUER_URL`).

## Answer looks like

A scratch listener and route that serve the Authelia login on a second host,
and an OIDC round trip from duro through it (issuer, cookie, `auth_time`), with
the observed result. Or the evidence that it cannot work, which selects
option 2 for the person to accept or refuse.

Filed 2026-12-04 from the t20 report (PR #211).
