---
status: active
branch: prog/follow-ups/casual-acorn-certificate-errors-reach-french-users-in-english
repos: [duro-app]
adrs: []
ticket: duro-app:follow-ups/casual-acorn-certificate-errors-reach-french-users-in-english
plan-id: p-01MAH9MSA8D956MBZV39A94FX9
---

# Certificate errors in the reader's language

## Review panel

👉 **Decide:** none; the person approved the programme.
📍 duro-app · 1 phase · next: Phase 1. Panel: backend, lang:typescript, react, ui-design (sonnet), codex.
**Changed by review:** revoke's not-found is a refusal; causes logged and tested; typed `certFailure`, no casts.
**Verdicts:** 2 approve, 2 approve-with-changes (their finding applied); 0 carried; words 453 → 929 (×2.05, mostly the copy); remove 0, merge 0.
📄 Full reviews: [sidecar](2026-12-23-certificate-errors-in-the-readers-language.reviews.md)

## Picture

```
 today
   mutation --"Certificate not found"--> toast, dialog (English for all)
   mutation --raw Vault or SMTP text --> toast, dialog

 after this plan
   mutation --code "notFound"--> catalog lookup --> toast, dialog (en, fr)
   mutation --raw cause -------> server log only
```

A certificate error used to travel as an English sentence; after this plan it
travels as a code, and the page words it in the reader's language.

## Goal

A French user who hits a certificate error on `/devices` reads it in French, in
the toast and in the claim dialog. No raw CA, database or mail error reaches the
page any more.

## Non-goals

- The preference errors on `/settings` (`error`, not `certError`).
- The admin pages' certificate messages.
- The wording of the retry, cooldown, expired and abandoned messages, which are
  already in the catalog.

## Code review

- duro-app: backend, lang:typescript, react, ui-design

## Behaviour

- `certError` is a `CertErrorCode`, a closed union in the client-safe module
  `app/lib/cert-errors.ts`: `noEmail`, `linkNotFound`, `notFound`, `revoking`,
  `resendTooSoon`, `noPendingSetup`, `expired`, `abandoned`, `issueFailed`,
  `renewFailed`, `sendLinkFailed`, `showLinkFailed`, `revokeFailed`,
  `renameFailed`. `expired` and `abandoned` replace the `reason` field.
  `handleSettingsMutation` returns `Effect<any, …>`, so each cert case in its
  switch adds `satisfies Effect.Effect<SettingsResult, unknown, unknown>`. A cast
  (`{ certError: text } as SettingsResult`) would still let a string through, so
  the cert handlers drop it and build every refusal with a helper typed
  `certFailure(code: CertErrorCode)`. A raw string in `certError` then fails
  `typecheck`.
- The same module maps each code to its catalog key, checked by the compiler.
  `expired` and `abandoned` keep their existing keys; the others get
  `devices.errors.*`, in English and French.
- An unexpected failure answers its intent's `…Failed` code and logs the cause
  on the server with `Effect.logError`, because the page no longer shows it.
  Revoke's two "Certificate not found" refusals, today raised with `Effect.fail`,
  return `notFound` directly: they are not `revokeFailed` and log no error.
- A value the map does not know (an English sentence from the previous release's
  server during a rollout) shows the generic `devices.errors.unknown`. So does
  an `error` answer on this page ("Missing serial number", "Invalid origin"),
  which the same toast and dialog render. The module exports one
  `certErrorKey(value: string)` that applies this fallback; `certToast` and the
  dialog both use it. `ClaimState`'s error arm carries the value, and
  `ClaimLinkDialog` translates it at render.
- `RENEW_WHILE_REVOKING` is removed.
- Copy for `devices.errors.*` (en / fr); each says what failed and, where there is
  one, the next step:
  - `noEmail`: No email address is associated with your account. / Aucune adresse e-mail n’est associée à votre compte.
  - `linkNotFound`: This link no longer exists or has expired. / Ce lien n’existe plus ou a expiré.
  - `notFound`: Certificate not found. Reload the page to see your current devices. / Certificat introuvable. Rechargez la page pour voir vos appareils actuels.
  - `revoking`: A revocation was requested for this certificate, so it can’t be renewed. Add a new device instead. / Une révocation a été demandée pour ce certificat, il ne peut donc pas être renouvelé. Ajoutez plutôt un nouvel appareil.
  - `resendTooSoon`: Please wait a minute before sending the link again. / Patientez une minute avant de renvoyer le lien.
  - `noPendingSetup`: No device setup is waiting. Add a device to start one. / Aucune configuration d’appareil n’est en attente. Ajoutez un appareil pour en commencer une.
  - `issueFailed`: The certificate couldn’t be created. Try again later. / Impossible de créer le certificat. Réessayez plus tard.
  - `renewFailed`: The device couldn’t be renewed. Try again later. / Impossible de renouveler l’appareil. Réessayez plus tard.
  - `sendLinkFailed`: The link couldn’t be sent. Try again later. / Impossible d’envoyer le lien. Réessayez plus tard.
  - `showLinkFailed`: The device link couldn’t be prepared or sent. Try again later. / Impossible de préparer ou d’envoyer le lien de l’appareil. Réessayez plus tard.
  - `revokeFailed`: The certificate couldn’t be revoked. Try again later. / Impossible de révoquer le certificat. Réessayez plus tard.
  - `renameFailed`: The device couldn’t be renamed. Try again later. / Impossible de renommer l’appareil. Réessayez plus tard.
  - `unknown`: Something went wrong. Reload the page and try again. / Une erreur s’est produite. Rechargez la page et réessayez.

## Phases

- [ ] Phase 1: codes, map, texts, rendering and tests:
      `app/lib/cert-errors.ts`, `app/lib/cert-errors.test.ts`,
      `app/lib/mutations/settings.ts`, `app/lib/mutations/settings.test.ts`,
      `app/components/DevicesSection/DevicesSection.tsx`,
      `app/components/DevicesSection/DevicesSection.test.tsx`,
      `app/routes/devices.test.tsx`, `app/locales/en/translation.json`,
      `app/locales/fr/translation.json`

## Decision log

- 2026-12-23: codes, not catalog keys, cross the wire, so the server does not
  depend on where the page keeps its text. decided-by: agent (ADR-0080).
- 2026-12-23: a tab still running the previous release's bundle shows the bare
  code until it is reloaded. Accepted: the window is one rollout.

## Verification

- Each handler refusal and failure in `settings.test.ts` → its code, and a
  forced failure's raw text is absent from the answer and present in one captured
  error log. Another user's or an unknown serial on revoke → `notFound`, no error
  log.
- Every code in `cert-errors.test.ts`, and `unknown` → text present in both
  catalogs (never the key), French different from English.
- `DevicesSection` in French with a `certError` → the French text in the dialog
  and in the toast; with an unknown value → the generic text, never the value.
- `certError: outcome.error` in revoke, and `certError: errorMessage(e, "x")` in
  a `catchAll`, each put back by hand without a cast → `typecheck` fails; no
  `certError` in `settings.ts` is cast.
- Browser, `/devices` in French, a device revoked behind a stale page, then its
  renew button → the dialog shows the French `notFound` or `revoking` text.

## Outcome

Pending.

<!-- panel: repos=duro-app reviewers=backend,lang:typescript,react,ui-design body-sha=9810098969e7 -->
