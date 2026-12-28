import { z } from 'zod';
import { OrganizationId, type TeamId } from '@docket/identity-access/ids';
import { WorkTypeId, WorkTypeVersionId } from '../ids';
import type { WorkKind } from '../blueprints/types';
import type { WorkTemplateDefinition } from '../contracts/work-template';
import type { ProgramDefaultSchedule } from '../contracts/work-schedule-defaults';
import { StepKey } from '../contracts/work-template-blueprint';
import { CopySourceIdentity } from './copy-identity';
import type {
  CopyLabelMapping,
  CopyOmission,
  CopyDocumentEdit,
  CopyOfferingChoice,
  CopySuggestedLabelMapping,
} from './copy-types';

/** Authorized frozen source definition; unpublished sources have no physical version/projection fields. */
export interface CopyDefinitionSource {
  readonly identity: CopySourceIdentity;
  readonly kind: WorkKind;
  readonly definition: WorkTemplateDefinition;
  readonly fingerprint: string;
  readonly archived?: boolean;
  readonly defaultSchedules?: readonly ProgramDefaultSchedule[];
  readonly offeredTeamIds?: readonly TeamId[];
  readonly labelSuggestions?: readonly string[];
  readonly offeringSuggestions?: readonly string[];
}
/** Schema for an authored reference slot qualified by its exact owning source. */
export const CopyReferenceSlotSchema = z.strictObject({
  kind: z.enum(['blueprint_step', 'default_schedule']),
  key: StepKey,
});
/** Authored reference slot qualified by its exact owning source. */
export type CopyReferenceSlot = Readonly<z.infer<typeof CopyReferenceSlotSchema>>;
/** Schema for a caller-checked persisted private draft reservation. */
export const CopyDraftReservationSchema = z.strictObject({
  organizationId: OrganizationId,
  workTypeId: WorkTypeId,
  reservedFirstPublicationId: WorkTypeVersionId,
  draftRevision: z.number().int().nonnegative(),
  draftFingerprint: z.string().regex(/^sha256:[a-f0-9]{64}$/),
});
/** Caller-checked persisted private reservation; the pure planner itself grants no authority. */
export type CopyDraftReservation = Readonly<z.infer<typeof CopyDraftReservationSchema>>;
/** Schema for one exact authored reference resolved by the service before planning. */
export const CopyReferenceBindingSchema = z.strictObject({
  source: CopySourceIdentity,
  slot: CopyReferenceSlotSchema,
  target: CopySourceIdentity,
  reservation: CopyDraftReservationSchema.optional(),
});
/** One exact authored reference resolved by the service before planning. */
export type CopyReferenceBinding = Readonly<z.infer<typeof CopyReferenceBindingSchema>>;
/** Schema for destination reservation identity metadata. */
export const ReservedCopyDestinationSchema = z.strictObject({
  kind: z.literal('reserved'),
  source: CopySourceIdentity,
  workTypeId: WorkTypeId,
  reservedFirstPublicationId: WorkTypeVersionId,
});
/** Destination identity metadata only; it does not assert that any publication exists. */
export type ReservedCopyDestination = Readonly<z.infer<typeof ReservedCopyDestinationSchema>>;
/** New source identities qualify existing copy omission/decision shapes without carrying bodies in warnings. */
export type ProspectiveCopyOmission = Omit<CopyOmission, 'source'> & {
  readonly source: CopySourceIdentity;
};
/** Source-qualified approved asset edits. */
export type ProspectiveCopyDocumentEdit = Omit<CopyDocumentEdit, 'source'> & {
  readonly source: CopySourceIdentity;
};
/** Source-qualified destination offering decision. */
export type ProspectiveCopyOfferingChoice = Omit<CopyOfferingChoice, 'source'> & {
  readonly source: CopySourceIdentity;
};
/** Source-qualified explicit catalog label decision. */
export type ProspectiveCopySuggestedLabelMapping = Omit<CopySuggestedLabelMapping, 'source'> & {
  readonly source: CopySourceIdentity;
};
/** Frozen authorized source facts and reviewed decisions; preview requires no destination IDs. */
export interface TemplateCopySourcesInput {
  readonly destinationOrganizationId: OrganizationId;
  readonly roots: readonly CopySourceIdentity[];
  readonly sources: readonly CopyDefinitionSource[];
  readonly bindings: readonly CopyReferenceBinding[];
  readonly labelMappings?: readonly CopyLabelMapping[];
  readonly suggestedLabelMappings?: readonly ProspectiveCopySuggestedLabelMapping[];
  readonly offeringChoices?: readonly ProspectiveCopyOfferingChoice[];
  readonly documentEdits?: readonly ProspectiveCopyDocumentEdit[];
}
/** Exact service-reserved identities allocated only for accepted installation planning. */
export interface ReservedTemplateCopyInput extends TemplateCopySourcesInput {
  readonly destinations: readonly ReservedCopyDestination[];
}
/** A validation-only, dependency-first copy unit, before destination identities are allocated. */
export interface ProspectiveCopyUnit {
  readonly source: CopySourceIdentity;
  readonly sourceFingerprint: string;
  readonly kind: WorkKind;
  /** Reviewed destination fields with honest source-namespace references, never executable pins. */
  readonly previewDefinition: WorkTemplateDefinition;
  readonly offeredTeamIds: readonly TeamId[];
  readonly dependencies: readonly CopySourceIdentity[];
  /** Exact checked references, so multiple versions of one template remain distinguishable. */
  readonly referenceBindings: readonly Pick<CopyReferenceBinding, 'slot' | 'target'>[];
}
/** Safe semantic preview; it contains no invented publication or physical projection identities. */
export interface TemplateCopySourcesPreview {
  readonly reviewFingerprint: string;
  readonly copies: readonly ProspectiveCopyUnit[];
  readonly roots: readonly CopySourceIdentity[];
  readonly omissions: readonly ProspectiveCopyOmission[];
}
/** Canonical draft definition pinned to honest persisted first-publication reservations. */
export interface ReservedPlannedTemplateCopy extends ReservedCopyDestination {
  readonly organizationId: OrganizationId;
  readonly sourceFingerprint: string;
  readonly definition: WorkTemplateDefinition;
  readonly offeredTeamIds: readonly TeamId[];
}
/** Accepted pure plan; canonical writing/publication and authorization remain service work. */
export interface ReservedTemplateCopyPlan {
  readonly reviewFingerprint: string;
  readonly copies: readonly ReservedPlannedTemplateCopy[];
  readonly roots: readonly ReservedCopyDestination[];
  readonly omissions: readonly ProspectiveCopyOmission[];
}
