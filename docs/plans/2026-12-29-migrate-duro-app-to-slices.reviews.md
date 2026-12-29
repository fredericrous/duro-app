## Full reviews (reference)

- architect (sonnet): r1 approve-with-changes (layouts in shared; cert-status and
  CertificateRepo in the kernel; whole-tree check before merge), 69k, 142 s;
  r2 approve, 34k, 38 s.
- backend (sonnet): r1 approve-with-changes (ci.yml migration filter; platform
  review; cross-post checks; old-path search), 52k, 59 s; r2
  approve-with-changes, 42k, 60 s. Carried: the old-path search must not match
  `app/routes.ts`.
- typescript (sonnet): r1 approve-with-changes (ci.yml filter; unmocked parser
  tests; route-id search), 76k, 132 s; r2 approve-with-changes, 56k, 79 s.
  Carried: use `app/(routes([^.[:alnum:]_-]|$)|(components|hooks|lib)([^[:alnum:]_-]|$))`
  and `~/(lib|components|hooks|routes)/` in the search.
- platform (sonnet): r1 approve-with-changes (ci.yml filter; pglite worker path;
  gate wording; rollback), 52k, 65 s; r2 approve-with-changes, 43k, 60 s.
  Carried: rewrite comments that name old paths; a rollback sets the chart
  `version` in homelab `apps/duro/helm-release.yaml`.
- po (sonnet): r1 approve-with-changes (release and observe; kernel ownership
  check; /devices drive), 42k, 60 s; r2 approve-with-changes, 21k, 25 s.
  Carried: after deploy, `/health/ready` is 200 and signed-in pages render.
- codex (gpt-6-astra): approve-with-changes, three medium, all carried: the CI
  step also installs a pinned greentopo and is probed with a planted violation
  (exit 1); run `test:coverage` and compare the covered files through the
  rename map; compare built CSS with rule order kept, not sorted.
