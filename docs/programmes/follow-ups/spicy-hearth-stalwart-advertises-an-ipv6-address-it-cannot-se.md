+++
type = "task"
mode = "afk"
status = "open"
blocked_by = []
repos = ["homelab"]
+++

# Stalwart advertises an IPv6 address it cannot serve

## Question

homelab: `stalwart-mail-external` advertises an IPv6 ClusterIP that no Stalwart listener serves (all bind `0.0.0.0`). The ambient mesh accepts then resets, so IPv6-first clients fail. Bind `[::]`, or make the Service single-stack?

## Look at

- In the homelab repository: `kubernetes/homelab/apps/stalwart/service.yaml` (`stalwart-mail-external`, `ipFamilyPolicy: PreferDualStack`) and the Stalwart network listeners' `bind`.
- t44 in this programme.

## Answer looks like

A merged homelab change with one of the two options.

## Done when

From a mesh pod, a connection to `stalwart-mail-external` over every address family it advertises completes TLS.

Filed 2026-12-23 from the inbox line of 2026-12-07 (session c15c0d16). t44 named the same follow-up; duro-app works around it with `localAddress`.
