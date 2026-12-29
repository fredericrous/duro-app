import { Effect, ParseResult, Schema } from "effect"

// Enum literals below mirror the CHECK constraints in the migrations
// (0007/0009/0010/0012) — decode failures mean real schema drift, and they
// surface as typed repo errors (each repo's withErr), never as defects.

// ---------------------------------------------------------------------------
// Shared coercions (PGlite returns booleans as 0/1 and dates as Date objects)
// ---------------------------------------------------------------------------

export const Coerced = {
  Boolean: Schema.transform(Schema.Unknown, Schema.Boolean, {
    decode: (v) => !!v,
    encode: (v) => v,
  }),
  NullableString: Schema.NullOr(Schema.String),
  NullableNumber: Schema.NullOr(Schema.Number),
  DateString: Schema.transform(Schema.Unknown, Schema.String, {
    decode: (v) => (v instanceof Date ? v.toISOString() : String(v)),
    encode: (v) => v,
  }),
  NullableDateString: Schema.transform(Schema.Unknown, Schema.NullOr(Schema.String), {
    decode: (v) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v)),
    encode: (v) => v,
  }),
}

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const PrincipalType = Schema.Literal("user", "group", "service_account", "device")
export type PrincipalType = typeof PrincipalType.Type

export const AccessMode = Schema.Literal("open", "request", "invite_only")
export type AccessMode = typeof AccessMode.Type

export const RequestStatus = Schema.Literal("pending", "approved", "rejected", "cancelled", "expired")
export type RequestStatus = typeof RequestStatus.Type

export const ApprovalDecision = Schema.Literal("approved", "rejected")
export type ApprovalDecision = typeof ApprovalDecision.Type

export const ApprovalMode = Schema.Literal("none", "one_of", "all_of")
export type ApprovalMode = typeof ApprovalMode.Type

export const ApprovalScopeType = Schema.Literal("application", "role", "entitlement", "resource")
export type ApprovalScopeType = typeof ApprovalScopeType.Type

export const InvitationStatus = Schema.Literal("pending", "accepted", "declined", "expired")
export type InvitationStatus = typeof InvitationStatus.Type

// NB: 'plugin' was added to the connector_type CHECK by migration 0012.
export const ConnectorType = Schema.Literal("http", "ldap", "scim", "webhook", "plugin")
export type ConnectorType = typeof ConnectorType.Type

export const ConnectorStatus = Schema.Literal("active", "disabled", "error")
export type ConnectorStatus = typeof ConnectorStatus.Type

export const ConnectorDirection = Schema.Literal("push", "pull", "bidirectional")
export type ConnectorDirection = typeof ConnectorDirection.Type

/**
 * Applications whose direct `access` entitlement grants provision through the
 * plugin host, as the app's viewer role. Duro grants are the source of truth
 * for these apps' gateway access.
 */
export const ACCESS_GRANT_APP_SLUGS: ReadonlyArray<string> = ["seerr", "sonarr", "radarr", "prowlarr", "qbittorrent"]

export const JobOperation = Schema.Literal("provision", "deprovision")
export type JobOperation = typeof JobOperation.Type

export const JobStatus = Schema.Literal("pending", "running", "completed", "failed")
export type JobStatus = typeof JobStatus.Type

// ---------------------------------------------------------------------------
// Row schemas (decode DB rows → typed objects)
// ---------------------------------------------------------------------------

export const PrincipalRow = Schema.Struct({
  id: Schema.String,
  principalType: PrincipalType,
  externalId: Coerced.NullableString,
  displayName: Schema.String,
  email: Coerced.NullableString,
  enabled: Coerced.Boolean,
  createdAt: Coerced.DateString,
  updatedAt: Coerced.DateString,
})
export type Principal = typeof PrincipalRow.Type

export const ApplicationRow = Schema.Struct({
  id: Schema.String,
  slug: Schema.String,
  displayName: Schema.String,
  description: Coerced.NullableString,
  accessMode: AccessMode,
  ownerId: Coerced.NullableString,
  enabled: Coerced.Boolean,
  url: Coerced.NullableString,
  homepage: Coerced.NullableString,
  createdAt: Coerced.DateString,
  updatedAt: Coerced.DateString,
  lastSyncedAt: Coerced.NullableDateString,
})
export type Application = typeof ApplicationRow.Type

export const ResourceRow = Schema.Struct({
  id: Schema.String,
  applicationId: Schema.String,
  parentResourceId: Coerced.NullableString,
  resourceType: Schema.String,
  externalId: Coerced.NullableString,
  displayName: Schema.String,
  path: Coerced.NullableString,
  createdAt: Coerced.DateString,
})
export type Resource = typeof ResourceRow.Type

export const RoleRow = Schema.Struct({
  id: Schema.String,
  applicationId: Schema.String,
  slug: Schema.String,
  displayName: Schema.String,
  description: Coerced.NullableString,
  maxDurationHours: Coerced.NullableNumber,
  createdAt: Coerced.DateString,
})
export type Role = typeof RoleRow.Type

export const EntitlementRow = Schema.Struct({
  id: Schema.String,
  applicationId: Schema.String,
  slug: Schema.String,
  displayName: Schema.String,
  description: Coerced.NullableString,
  createdAt: Coerced.DateString,
})
export type Entitlement = typeof EntitlementRow.Type

export const GrantRow = Schema.Struct({
  id: Schema.String,
  principalId: Schema.String,
  roleId: Coerced.NullableString,
  entitlementId: Coerced.NullableString,
  resourceId: Coerced.NullableString,
  grantedBy: Schema.String,
  reason: Coerced.NullableString,
  expiresAt: Coerced.NullableDateString,
  revokedAt: Coerced.NullableDateString,
  revokedBy: Coerced.NullableString,
  createdAt: Coerced.DateString,
})
export type Grant = typeof GrantRow.Type

/** Principal summary embedded in a grants-export row (group members). */
export const GrantExportMember = Schema.Struct({
  id: Schema.String,
  externalId: Schema.NullOr(Schema.String),
  displayName: Schema.String,
  email: Schema.NullOr(Schema.String),
  principalType: PrincipalType,
})
export type GrantExportMember = typeof GrantExportMember.Type

// json_agg column: PGlite hands back a parsed array, node-postgres may hand
// back the raw JSON string — normalize before validating the member shape.
const GrantExportMembersColumn = Schema.transform(Schema.Unknown, Schema.NullOr(Schema.Array(GrantExportMember)), {
  strict: false,
  decode: (v) => (typeof v === "string" ? JSON.parse(v) : v),
  encode: (v) => v,
})

/**
 * One row of GrantRepo.exportActive() — a grant joined to its grantee,
 * application (via role XOR entitlement), optional resource and the granting
 * principal, with group members pre-aggregated (single-hop, JSON column).
 */
export const GrantExportRow = Schema.Struct({
  id: Schema.String,
  principalId: Schema.String,
  principalExternalId: Coerced.NullableString,
  principalDisplayName: Schema.String,
  principalEmail: Coerced.NullableString,
  principalType: PrincipalType,
  applicationSlug: Schema.String,
  applicationDisplayName: Schema.String,
  roleSlug: Coerced.NullableString,
  roleDisplayName: Coerced.NullableString,
  entitlementSlug: Coerced.NullableString,
  entitlementDisplayName: Coerced.NullableString,
  resourceExternalId: Coerced.NullableString,
  resourceDisplayName: Coerced.NullableString,
  grantedById: Schema.String,
  grantedByExternalId: Coerced.NullableString,
  grantedByDisplayName: Schema.String,
  reason: Coerced.NullableString,
  expiresAt: Coerced.NullableDateString,
  createdAt: Coerced.DateString,
  /** Non-null iff the grantee is a group ('[]' for an empty group). */
  members: GrantExportMembersColumn,
})
export type GrantExportRow = typeof GrantExportRow.Type

export const AccessRequestRow = Schema.Struct({
  id: Schema.String,
  requesterId: Schema.String,
  applicationId: Schema.String,
  roleId: Coerced.NullableString,
  entitlementId: Coerced.NullableString,
  resourceId: Coerced.NullableString,
  justification: Coerced.NullableString,
  requestedDurationHours: Coerced.NullableNumber,
  status: RequestStatus,
  resolvedAt: Coerced.NullableDateString,
  grantId: Coerced.NullableString,
  createdAt: Coerced.DateString,
  expiresAt: Coerced.NullableDateString,
})
export type AccessRequest = typeof AccessRequestRow.Type

export const RequestApprovalRow = Schema.Struct({
  id: Schema.String,
  requestId: Schema.String,
  approverId: Schema.String,
  decision: Schema.NullOr(ApprovalDecision),
  comment: Coerced.NullableString,
  decidedAt: Coerced.NullableDateString,
})
export type RequestApproval = typeof RequestApprovalRow.Type

export const ApprovalPolicyRow = Schema.Struct({
  id: Schema.String,
  applicationId: Schema.String,
  scopeType: ApprovalScopeType,
  scopeId: Coerced.NullableString,
  mode: ApprovalMode,
  rules: Schema.Unknown, // JSONB
  createdAt: Coerced.DateString,
  updatedAt: Coerced.DateString,
})
export type ApprovalPolicy = typeof ApprovalPolicyRow.Type

export const AccessInvitationRow = Schema.Struct({
  id: Schema.String,
  applicationId: Schema.String,
  roleId: Coerced.NullableString,
  entitlementId: Coerced.NullableString,
  resourceId: Coerced.NullableString,
  invitedPrincipalId: Schema.String,
  invitedBy: Schema.String,
  message: Coerced.NullableString,
  status: InvitationStatus,
  grantId: Coerced.NullableString,
  createdAt: Coerced.DateString,
  expiresAt: Coerced.NullableDateString,
  resolvedAt: Coerced.NullableDateString,
})
export type AccessInvitation = typeof AccessInvitationRow.Type

/** One (application, role | entitlement) target of an access invitation; one grant is minted per item. */
export const AccessInvitationItemRow = Schema.Struct({
  id: Schema.String,
  invitationId: Schema.String,
  position: Schema.Number,
  applicationId: Schema.String,
  roleId: Coerced.NullableString,
  entitlementId: Coerced.NullableString,
  resourceId: Coerced.NullableString,
  grantId: Coerced.NullableString,
})
export type AccessInvitationItem = typeof AccessInvitationItemRow.Type

export const AuditEventRow = Schema.Struct({
  id: Schema.String,
  eventType: Schema.String,
  actorId: Coerced.NullableString,
  targetType: Coerced.NullableString,
  targetId: Coerced.NullableString,
  applicationId: Coerced.NullableString,
  metadata: Schema.Unknown, // JSONB
  ipAddress: Coerced.NullableString,
  createdAt: Coerced.DateString,
})
export type AuditEvent = typeof AuditEventRow.Type

export const ApiKeyRow = Schema.Struct({
  id: Schema.String,
  principalId: Schema.String,
  keyHash: Schema.String,
  keyPreview: Coerced.NullableString,
  name: Schema.String,
  scopes: Schema.Unknown, // JSONB
  expiresAt: Coerced.NullableDateString,
  revokedAt: Coerced.NullableDateString,
  createdAt: Coerced.DateString,
})
export type ApiKey = typeof ApiKeyRow.Type

export const GroupMappingRow = Schema.Struct({
  id: Schema.String,
  oidcGroupName: Schema.String,
  principalGroupId: Coerced.NullableString,
  roleId: Coerced.NullableString,
  applicationId: Coerced.NullableString,
  createdAt: Coerced.DateString,
})
export type GroupMapping = typeof GroupMappingRow.Type

export const ConnectedSystemRow = Schema.Struct({
  id: Schema.String,
  applicationId: Schema.String,
  connectorType: ConnectorType,
  config: Schema.Unknown, // JSONB
  status: ConnectorStatus,
  pluginSlug: Coerced.NullableString,
  pluginVersion: Coerced.NullableString,
  lastSyncAt: Coerced.NullableDateString,
  lastError: Coerced.NullableString,
  createdAt: Coerced.DateString,
  updatedAt: Coerced.DateString,
})
export type ConnectedSystem = typeof ConnectedSystemRow.Type

export const ConnectorMappingRow = Schema.Struct({
  id: Schema.String,
  connectedSystemId: Schema.String,
  localRoleId: Coerced.NullableString,
  localEntitlementId: Coerced.NullableString,
  externalRoleIdentifier: Schema.String,
  direction: ConnectorDirection,
  createdAt: Coerced.DateString,
})
export type ConnectorMapping = typeof ConnectorMappingRow.Type

export const ProvisioningJobRow = Schema.Struct({
  id: Schema.String,
  connectedSystemId: Schema.String,
  grantId: Schema.String,
  memberPrincipalId: Coerced.NullableString,
  operation: JobOperation,
  status: JobStatus,
  attempts: Schema.optionalWith(Schema.Number, { default: () => 0 }),
  lastError: Coerced.NullableString,
  startedAt: Coerced.NullableDateString,
  completedAt: Coerced.NullableDateString,
  createdAt: Coerced.DateString,
})
export type ProvisioningJob = typeof ProvisioningJobRow.Type

// ---------------------------------------------------------------------------
// Row decoders — effectful: a decode failure is a typed ParseError the caller
// maps into its repo error (see each repo's withErr), NOT a thrown defect.
// The previous decodeUnknownSync versions threw inside Effect.map, so a row
// drifting from the schema bypassed every catchAll downstream.
// ---------------------------------------------------------------------------

/** Unary effectful decoder (safe to pass point-free to Effect.forEach). */
const rowDecoder = <A, I>(
  schema: Schema.Schema<A, I>,
): ((row: unknown) => Effect.Effect<A, ParseResult.ParseError>) => {
  const decode = Schema.decodeUnknown(schema)
  return (row) => decode(row)
}

export const decodePrincipal = rowDecoder(PrincipalRow)
export const decodeApplication = rowDecoder(ApplicationRow)
export const decodeResource = rowDecoder(ResourceRow)
export const decodeRole = rowDecoder(RoleRow)
export const decodeEntitlement = rowDecoder(EntitlementRow)
export const decodeGrant = rowDecoder(GrantRow)
export const decodeGrantExportRow = rowDecoder(GrantExportRow)
export const decodeAccessRequest = rowDecoder(AccessRequestRow)
export const decodeRequestApproval = rowDecoder(RequestApprovalRow)
export const decodeApprovalPolicy = rowDecoder(ApprovalPolicyRow)
export const decodeAccessInvitation = rowDecoder(AccessInvitationRow)
export const decodeAccessInvitationItem = rowDecoder(AccessInvitationItemRow)
export const decodeAuditEvent = rowDecoder(AuditEventRow)
export const decodeApiKey = rowDecoder(ApiKeyRow)
export const decodeGroupMapping = rowDecoder(GroupMappingRow)
export const decodeConnectedSystem = rowDecoder(ConnectedSystemRow)
export const decodeConnectorMapping = rowDecoder(ConnectorMappingRow)
export const decodeProvisioningJob = rowDecoder(ProvisioningJobRow)

// ---------------------------------------------------------------------------
// AuthzEngine types
// ---------------------------------------------------------------------------

export const AccessCheckSchema = Schema.Struct({
  subject: Schema.NonEmptyString,
  application: Schema.NonEmptyString,
  action: Schema.NonEmptyString,
  resourceId: Schema.optional(Schema.String),
  context: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.String })),
})
export type AccessCheck = typeof AccessCheckSchema.Type

export interface AccessDecision {
  readonly allow: boolean
  readonly matchedGrantIds: readonly string[]
  readonly reasons: readonly string[]
  readonly diagnostics?: {
    readonly principalId: string
    readonly groupIds: readonly string[]
    readonly candidateGrantCount: number
    readonly evaluationMs: number
  }
}

// ---------------------------------------------------------------------------
// Approval policy rule types (stored as JSONB in approval_policies.rules)
// ---------------------------------------------------------------------------

export interface ApprovalPolicyRule {
  readonly approverType: "app_owner" | "principal"
  readonly approverPrincipalId?: string
}
