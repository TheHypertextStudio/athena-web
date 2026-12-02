/**
 * `@docket/athena` — the elicitation contract: how Athena asks for structured data.
 *
 * @remarks
 * Public barrel re-exporting the elicitation control grammar, lifecycle/request schemas,
 * answer validation, Zod schema converter, and MCP interop from `./elicitation/*`.
 */
export {
  ELICITATION_CONTROL_KINDS,
  ELICITATION_RESPONSE_KINDS,
  ElicitationConfirmControl,
  ElicitationControlSchema,
  ElicitationDateTimeControl,
  ElicitationDateTimePrecision,
  ElicitationFileControl,
  ElicitationNumberControl,
  ElicitationOption,
  ElicitationSelectControl,
  ElicitationSpecSchema,
  ElicitationTextControl,
} from './elicitation/grammar';
export type {
  ElicitationControl,
  ElicitationControlKind,
  ElicitationField,
  ElicitationFormControl,
  ElicitationListControl,
  ElicitationResponseKind,
  ElicitationSpec,
  ElicitationVariant,
  ElicitationVariantControl,
} from './elicitation/grammar';
export {
  ELICITATION_DEFAULT_TTL_MS,
  ELICITATION_MAX_TTL_MS,
  ELICITATION_MIN_TTL_MS,
  ELICITATION_RESOLVERS,
  ELICITATION_STATUSES,
  ELICITATION_TIMEOUT_POLICIES,
  ElicitationRequestSchema,
  ElicitationResolver,
  ElicitationStatus,
  ElicitationTimeoutPolicy,
} from './elicitation/request';
export type { ElicitationRequest } from './elicitation/request';
export {
  ElicitationFileAnswer,
  elicitationAnswerSchema,
  elicitationFieldMessage,
  parseElicitationAnswer,
} from './elicitation/answer';
export type { ElicitationFieldError, ElicitationParseResult } from './elicitation/answer';
export { UnsupportedElicitationSchemaError } from './elicitation/conversion-support';
export { elicitationFromZod } from './elicitation/from-zod';
export {
  McpElicitAction,
  elicitationFromMcpRequestedSchema,
  toMcpElicitResult,
} from './elicitation/from-mcp';
export type { McpElicitResult } from './elicitation/from-mcp';
