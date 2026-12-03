# Full reviews: guided certificate install

- backend: round 1 approve-with-changes (probe origin and timeout, password expiry, mockup order, phase merge); round 2 and 3 approve-with-changes then approve; round 4 after Codex approve-with-changes, then approve.
- lang:typescript: round 1 approve-with-changes (Safari rule, SSR guard, storage hygiene); round 2 approve-with-changes (iPad, AbortSignal, cors reject).
- react: round 1 approve-with-changes with one blocking (wizard owns step/fetcher/password); round 2 approve-with-changes (iPad, AbortSignal).
- ui-design: round 1 approve-with-changes (components, UnsupportedBrowser props, states); round 2 approve.
- ux-research: round 1 and 2 approve-with-changes (bypass confirm, unbacked step count, Continue gating carried).
- game-ux: round 1 and 2 approve-with-changes (download feedback, recovery card, consumed-card link carried).
- codex (gpt, once): rework — 1 blocking (old revoked certificate passes /health), 4 high, 1 medium; 5 accepted, credentials:"include" rejected.
- Carried into implementation: log lines, success animation, renewal-email hint, `expect` through `canonicalSerial`, malformed `expect` gives match null, real-device and first-click tests.
