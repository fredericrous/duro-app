/**
 * Why a certificate action was refused or failed. The server answers one of
 * these codes, never a sentence: the page words it in the reader's language.
 * Client-safe, so the mutation and the page share it.
 */
export type CertErrorCode =
  | "noEmail"
  | "linkNotFound"
  | "notFound"
  | "revoking"
  | "resendTooSoon"
  | "noPendingSetup"
  | "expired"
  | "abandoned"
  | "issueFailed"
  | "renewFailed"
  | "sendLinkFailed"
  | "showLinkFailed"
  | "revokeFailed"
  | "renameFailed"

const CERT_ERROR_KEYS: Record<CertErrorCode, string> = {
  noEmail: "devices.errors.noEmail",
  linkNotFound: "devices.errors.linkNotFound",
  notFound: "devices.errors.notFound",
  revoking: "devices.errors.revoking",
  resendTooSoon: "devices.errors.resendTooSoon",
  noPendingSetup: "devices.errors.noPendingSetup",
  expired: "devices.list.revokeExpired",
  abandoned: "devices.list.revokeAbandoned",
  issueFailed: "devices.errors.issueFailed",
  renewFailed: "devices.errors.renewFailed",
  sendLinkFailed: "devices.errors.sendLinkFailed",
  showLinkFailed: "devices.errors.showLinkFailed",
  revokeFailed: "devices.errors.revokeFailed",
  renameFailed: "devices.errors.renameFailed",
}

const isCertErrorCode = (answeredError: string): answeredError is CertErrorCode =>
  Object.hasOwn(CERT_ERROR_KEYS, answeredError)

/**
 * The catalog key for an error answer. A value that is not a code (the previous
 * release's English sentence during a rollout, or a parser's `error`) gets the
 * generic message, so it is never shown as is.
 */
export function certErrorKey(answeredError: string): string {
  return isCertErrorCode(answeredError) ? CERT_ERROR_KEYS[answeredError] : "devices.errors.unknown"
}
