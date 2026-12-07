/**
 * Every code the application page's action can reply with: `true` has a toast
 * text under `admin.applications.action`, `false` is excluded. The route checks
 * this list against the action's reply type.
 */
export const translatedActionCodes = {
  slug_and_name_required: true,
  invalid_settings: true,
  resource_type_and_name_required: true,
  principal_and_role_required: true,
  invalid_gate: true,
  "Unknown intent": false,
  role_created: true,
  entitlement_created: true,
  settings_updated: true,
  resource_created: true,
  // Its text interpolates the sync counts, which a toast code does not carry.
  synced: false,
  sync_failed: true,
  grant_created: true,
  grant_failed: true,
  gate_scope_unknown: true,
  gate_needs_approver: true,
  gate_no_owner: true,
  gate_saved: true,
  gate_cleared: true,
} as const

type Codes = typeof translatedActionCodes

export type TranslatedActionCode = {
  [Code in keyof Codes]: Codes[Code] extends true ? Code : never
}[keyof Codes]

export function isTranslatedActionCode(code: unknown): code is TranslatedActionCode {
  if (typeof code !== "string" || !Object.hasOwn(translatedActionCodes, code)) return false
  return translatedActionCodes[code as keyof Codes]
}
